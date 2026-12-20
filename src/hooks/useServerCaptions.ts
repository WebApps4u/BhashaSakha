import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import type { SpeechStatus } from '@/hooks/useBrowserCaptions'

type FinalPayload = { text: string; startMs: number; endMs: number }

const TICK_MS = 50
const MIN_LEVEL = 0.012
const MIN_VOICE_MS = 200
const PHRASE_END_MS = 700
const SOFT_MAX_MS = 10_000 // after this, a short breath is enough to end the phrase
const HARD_MAX_MS = 20_000 // the speech server accepts clips of up to 30 s
const IDLE_RECYCLE_MS = 6_000
const CLIP_TIMEOUT_MS = 40_000

/** Shown in place of live words while someone speaks: the server returns whole phrases. */
const SPEAKING_MARK = '…'

const recorderMime = () => {
  if (typeof MediaRecorder === 'undefined') return null
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported(m)) ?? null
}

export const canRecord = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && recorderMime() != null

const authToken = async () => (await supabase.auth.getSession()).data.session?.access_token ?? ''

let statusCache: { at: number; value: Promise<boolean> } | null = null
/** Whether the speech server is up (cached for a minute). Never throws. */
export const serverSpeechReady = () => {
  if (!canRecord()) return Promise.resolve(false)
  if (statusCache && Date.now() - statusCache.at < 60_000) return statusCache.value
  const value = (async () => {
    const controller = new AbortController()
    const t = window.setTimeout(() => controller.abort(), 4000)
    try {
      const token = await authToken()
      if (!token) return false
      const res = await fetch('/api/stt', { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
      const json = (await res.json().catch(() => null)) as { enabled?: boolean } | null
      return res.ok && json?.enabled === true
    } catch {
      return false
    } finally {
      window.clearTimeout(t)
    }
  })()
  statusCache = { at: Date.now(), value }
  return value
}
const markServerDown = () => {
  statusCache = { at: Date.now(), value: Promise.resolve(false) }
}

type Clip = { recorder: MediaRecorder; chunks: Blob[]; startedAt: number; voiceMs: number; voiceFrom: number; voiceTo: number }

/** Records one phrase at a time and has the server turn it into text. */
export function useServerCaptions({
  onFinal,
  onUnavailable,
}: {
  onFinal: (payload: FinalPayload) => Promise<void> | void
  /** The speech server failed while listening; the caller decides what takes over. */
  onUnavailable: () => void
}) {
  const [status, setStatusState] = useState<SpeechStatus>('idle')
  const [interim, setInterim] = useState('')
  const [micLevel, setMicLevel] = useState(0)
  const [error, setError] = useState<string | null>(null)

  const onFinalRef = useRef(onFinal)
  onFinalRef.current = onFinal
  const onUnavailableRef = useRef(onUnavailable)
  onUnavailableRef.current = onUnavailable

  const statusRef = useRef<SpeechStatus>('idle')
  const generationRef = useRef(0)
  const langRef = useRef('')
  const streamRef = useRef<MediaStream | null>(null)
  const contextRef = useRef<AudioContext | null>(null)
  const timerRef = useRef<number | null>(null)
  const clipRef = useRef<Clip | null>(null)
  const originRef = useRef(0)
  const lastVoiceAtRef = useRef(0)
  const waitingRef = useRef(0)
  const queueRef = useRef<Promise<void>>(Promise.resolve())
  const deliveriesRef = useRef(new Set<Promise<void>>())

  const setStatus = (s: SpeechStatus) => {
    statusRef.current = s
    setStatusState(s)
  }

  const transcribe = async (blob: Blob, lang: string): Promise<{ text: string; own: boolean } | null> => {
    const controller = new AbortController()
    const t = window.setTimeout(() => controller.abort(), CLIP_TIMEOUT_MS)
    try {
      const form = new FormData()
      form.append('audio', blob, 'speech')
      if (lang) form.append('lang', lang)
      const res = await fetch('/api/stt', { method: 'POST', headers: { Authorization: `Bearer ${await authToken()}` }, body: form, signal: controller.signal })
      const json = (await res.json().catch(() => null)) as { success?: boolean; text?: string; provider?: string } | null
      if (!res.ok || !json?.success) return null
      return { text: String(json.text ?? '').trim(), own: json.provider === 'macmini' }
    } catch {
      return null
    } finally {
      window.clearTimeout(t)
    }
  }

  const send = (blob: Blob, clip: Clip) => {
    waitingRef.current++
    const result = transcribe(blob, langRef.current)
    // Phrases are transcribed in parallel but always delivered in the order they were spoken.
    queueRef.current = queueRef.current
      .then(async () => {
        const r = await result
        if (r?.text) {
          const startMs = Math.max(0, Math.round(clip.voiceFrom - originRef.current))
          const endMs = Math.max(startMs + 200, Math.round(clip.voiceTo - originRef.current))
          const p = Promise.resolve(onFinalRef.current({ text: r.text, startMs, endMs })).catch(() => undefined)
          deliveriesRef.current.add(p)
          void p.finally(() => deliveriesRef.current.delete(p))
        }
        if (!r || !r.own) {
          markServerDown()
          if (statusRef.current === 'listening') onUnavailableRef.current()
        }
      })
      .catch(() => undefined)
      .finally(() => {
        waitingRef.current--
        if (!waitingRef.current && !clipRef.current?.voiceMs) setInterim('')
      })
  }

  const openClip = () => {
    const stream = streamRef.current
    const mimeType = recorderMime()
    if (!stream || !mimeType) return
    const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32_000 })
    const clip: Clip = { recorder, chunks: [], startedAt: performance.now(), voiceMs: 0, voiceFrom: 0, voiceTo: 0 }
    recorder.ondataavailable = (e) => {
      if (e.data.size) clip.chunks.push(e.data)
    }
    clipRef.current = clip
    recorder.start()
  }

  /** Ends the current clip; resolves once it has been handed to the queue (or dropped as silence). */
  const closeClip = () => {
    const clip = clipRef.current
    clipRef.current = null
    if (!clip || clip.recorder.state === 'inactive') return Promise.resolve()
    return new Promise<void>((resolve) => {
      clip.recorder.onstop = () => {
        const blob = new Blob(clip.chunks, { type: clip.recorder.mimeType })
        // Anything smaller is an empty container without sound.
        if (clip.voiceMs >= MIN_VOICE_MS && blob.size >= 1000) send(blob, clip)
        resolve()
      }
      clip.recorder.stop()
    })
  }

  /** Detaches the microphone now and returns the function that switches it off. */
  const detachMic = () => {
    const stream = streamRef.current
    const context = contextRef.current
    if (timerRef.current) window.clearInterval(timerRef.current)
    timerRef.current = null
    streamRef.current = null
    contextRef.current = null
    setMicLevel(0)
    return () => {
      stream?.getTracks().forEach((t) => t.stop())
      void context?.close().catch(() => undefined)
    }
  }

  const start = async (lang: string) => {
    if (statusRef.current !== 'idle') return
    const generation = ++generationRef.current
    langRef.current = lang
    setError(null)
    setInterim('')
    lastVoiceAtRef.current = 0

    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    if (generation !== generationRef.current) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }
    streamRef.current = stream
    const context = new AudioContext()
    contextRef.current = context
    void context.resume().catch(() => undefined)
    const analyser = context.createAnalyser()
    analyser.fftSize = 2048
    context.createMediaStreamSource(stream).connect(analyser)
    const data = new Uint8Array(analyser.fftSize)

    originRef.current = performance.now()
    setStatus('listening')
    openClip()

    let floor = 0.006
    let loudTicks = 0
    let last = performance.now()
    timerRef.current = window.setInterval(() => {
      const clip = clipRef.current
      if (!clip) return
      const now = performance.now()
      const elapsed = Math.min(1000, now - last)
      last = now

      analyser.getByteTimeDomainData(data)
      let sum = 0
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128
        sum += v * v
      }
      const level = Math.sqrt(sum / data.length)
      setMicLevel(level)
      // Follow the room's background noise: quickly down, slowly up.
      floor = level < floor ? level : floor + (level - floor) * 0.002
      loudTicks = level > Math.max(MIN_LEVEL, floor * 2.5) ? loudTicks + 1 : 0

      if (loudTicks >= 2) {
        if (!clip.voiceMs) {
          clip.voiceFrom = now
          setInterim(SPEAKING_MARK)
        }
        clip.voiceMs += elapsed
        clip.voiceTo = now
        lastVoiceAtRef.current = now
      }

      const age = now - clip.startedAt
      const quiet = clip.voiceMs ? now - clip.voiceTo : 0
      const phraseOver = clip.voiceMs > 0 && (quiet >= PHRASE_END_MS || (age >= SOFT_MAX_MS && quiet >= 200) || age >= HARD_MAX_MS)
      if (phraseOver || (!clip.voiceMs && !loudTicks && age >= IDLE_RECYCLE_MS)) {
        if (clip.voiceMs < MIN_VOICE_MS && !waitingRef.current) setInterim('')
        void closeClip()
        openClip()
      }
    }, TICK_MS)
  }

  const halt = async (next: SpeechStatus) => {
    generationRef.current++
    setStatus(next)
    const closed = closeClip()
    const switchOff = detachMic()
    await closed
    switchOff()
  }

  const pause = () => {
    if (statusRef.current === 'listening') void halt('paused')
  }

  /** Stops and waits until everything said so far has been delivered. */
  const stop = async () => {
    await halt('idle')
    await queueRef.current
    await Promise.allSettled([...deliveriesRef.current])
    setInterim('')
  }

  const resume = async () => {
    if (statusRef.current !== 'paused') return
    setStatus('idle')
    await start(langRef.current)
  }

  useEffect(
    () => () => {
      generationRef.current++
      statusRef.current = 'idle'
      const recorder = clipRef.current?.recorder
      clipRef.current = null
      if (recorder && recorder.state !== 'inactive') recorder.stop()
      if (timerRef.current) window.clearInterval(timerRef.current)
      streamRef.current?.getTracks().forEach((t) => t.stop())
      void contextRef.current?.close().catch(() => undefined)
    },
    [],
  )

  return {
    status,
    interim,
    micLevel,
    error,
    setError,
    start,
    pause,
    resume,
    stop,
    setLang: (lang: string) => {
      langRef.current = lang
    },
    /** performance.now() of the latest speech heard, 0 if none since start. */
    lastVoiceAt: () => lastVoiceAtRef.current,
    /** True while spoken phrases are still being turned into text. */
    isTranscribing: () => waitingRef.current > 0,
  }
}
