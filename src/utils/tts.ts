import type { TtsGenderPreference } from '@/store/settingsStore'
import { supabase } from '@/lib/supabaseClient'

const normalize = (v: string) => v.trim().toLowerCase()

const normalizeLangTag = (lang: string) => {
  const v = normalize(lang)
  if (!v) return ''
  if (v.includes('-')) return v
  const m: Record<string, string> = {
    en: 'en-us',
    hi: 'hi-in',
    mr: 'mr-in',
    bn: 'bn-in',
    ta: 'ta-in',
    te: 'te-in',
    kn: 'kn-in',
    gu: 'gu-in',
    pa: 'pa-in',
    or: 'or-in',
    ml: 'ml-in',
  }
  return m[v] ?? v
}

const inferGender = (voice: SpeechSynthesisVoice): 'female' | 'male' | 'unknown' => {
  const s = normalize(`${voice.name} ${voice.voiceURI}`)
  const female = /(female|woman|girl|feminine)/i.test(s)
  const male = /(male|man|boy|masculine)/i.test(s)
  if (female && !male) return 'female'
  if (male && !female) return 'male'
  return 'unknown'
}

let requestSeq = 0

const waitForVoices = (timeoutMs = 800) => {
  if (typeof window === 'undefined') return Promise.resolve([] as SpeechSynthesisVoice[])
  const synth = window.speechSynthesis
  if (!synth) return Promise.resolve([] as SpeechSynthesisVoice[])
  const existing = synth.getVoices()
  if (existing.length) return Promise.resolve(existing)

  return new Promise<SpeechSynthesisVoice[]>((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      window.removeEventListener('voiceschanged', onChanged)
      resolve(synth.getVoices())
    }
    const onChanged = () => finish()
    window.addEventListener('voiceschanged', onChanged)
    setTimeout(finish, timeoutMs)
  })
}

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export function speakTts({
  text,
  lang,
  voiceUri,
  gender,
  rate,
  pitch,
  volume,
}: {
  text: string
  lang: string
  voiceUri: string
  gender: TtsGenderPreference
  rate: number
  pitch: number
  volume: number
}) {
  if (typeof window === 'undefined') return Promise.resolve(false)
  if (!('speechSynthesis' in window)) return Promise.resolve(false)
  const trimmed = text.trim()
  if (!trimmed) return Promise.resolve(false)

  const id = ++requestSeq
  return (async () => {
    const synth = window.speechSynthesis
    await waitForVoices()
    if (id !== requestSeq) return false

    const utter = new SpeechSynthesisUtterance(trimmed)
    utter.lang = normalizeLangTag(lang)
    utter.rate = Math.min(2, Math.max(0.5, rate))
    utter.pitch = Math.min(2, Math.max(0, pitch))
    utter.volume = Math.min(1, Math.max(0, volume))

    const voices = synth.getVoices()
    const lowerLang = normalize(utter.lang)

    let selected: SpeechSynthesisVoice | undefined
    if (voiceUri) {
      selected = voices.find((v) => v.voiceURI === voiceUri)
    }

    if (!selected) {
      const langMatches = voices.filter((v) => normalize(v.lang).startsWith(lowerLang))
      const defaults = langMatches.filter((v) => v.default)

      const pickByGender = (list: SpeechSynthesisVoice[]) => {
        if (gender === 'any') return undefined
        return list.find((v) => inferGender(v) === gender)
      }

      selected = pickByGender(langMatches) ?? pickByGender(defaults) ?? defaults[0] ?? langMatches[0]
    }

    if (!selected) {
      selected = voices.find((v) => v.default) ?? voices[0]
    }

    if (selected) {
      utter.voice = selected
      utter.lang = selected.lang || utter.lang
    }

    synth.cancel()
    await tick(30)
    if (id !== requestSeq) return false
    synth.speak(utter)

    await tick(250)
    if (id !== requestSeq) return false
    if (!synth.speaking && !synth.pending) {
      synth.cancel()
      await tick(30)
      if (id !== requestSeq) return false
      synth.speak(utter)
    }

    // Chrome does not always report the end, so there is a limit as well.
    const deadline = Date.now() + 4000 + trimmed.length * 150
    while (id === requestSeq && (synth.speaking || synth.pending) && Date.now() < deadline) await tick(100)
    return true
  })()
}

/** How long one sentence may hold up the next ones if the browser never reports its end. */
const MAX_PLAY_MS = 90_000

let audioEl: HTMLAudioElement | null = null
let generation = 0
let waiting = 0
let playQueue: Promise<unknown> = Promise.resolve()
const requests = new Set<AbortController>()
let finishCurrent: (() => void) | null = null

let speaking = false
const speakingListeners = new Set<() => void>()
const setSpeaking = (on: boolean) => {
  if (speaking === on) return
  speaking = on
  speakingListeners.forEach((l) => l())
}
/** For useSyncExternalStore: whether the app's voice is playing. */
export const isSpeaking = () => speaking
export const onSpeakingChange = (listener: () => void) => {
  speakingListeners.add(listener)
  return () => {
    speakingListeners.delete(listener)
  }
}

const wordsOf = (s: string) => s.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)

/** What the voice said last, with the sentence it was translated from. `until` is Infinity while it speaks. */
let spoken: Array<{ texts: string[]; until: number }> = []
const OWN_VOICE_MS = 4000

/**
 * True when the microphone has most likely picked up the app's own voice. The speech model often turns
 * that back into the original language, so the original sentence is compared as well.
 */
export const isOwnVoice = (heard: string) => {
  const words = wordsOf(heard)
  if (words.length < 3) return false
  const now = Date.now()
  return spoken.some((s) => {
    if (s.until < now) return false
    return s.texts.some((t) => {
      const known = new Set(wordsOf(t))
      return words.filter((w) => known.has(w)).length / words.length >= 0.6
    })
  })
}

/** Stops the voice and forgets everything still waiting to be spoken. */
export const stopTts = () => {
  generation++
  requests.forEach((c) => c.abort())
  requests.clear()
  audioEl?.pause()
  finishCurrent?.()
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    requestSeq++
    window.speechSynthesis.cancel()
  }
}

/** Plays to the end. Resolves false when the browser refuses to play it. */
const playBlob = async (blob: Blob, volume: number) => {
  if (!audioEl) audioEl = new Audio()
  const el = audioEl
  const url = URL.createObjectURL(blob)
  let timer = 0
  try {
    const ended = new Promise<void>((resolve) => {
      finishCurrent = resolve
      el.onended = () => resolve()
      el.onerror = () => resolve()
      timer = window.setTimeout(resolve, MAX_PLAY_MS)
    })
    el.src = url
    el.volume = Math.min(1, Math.max(0, volume))
    // Someone who talks without a break gets ahead of the voice: catch up a little instead of skipping words.
    el.playbackRate = waiting > 2 ? 1.3 : waiting > 1 ? 1.15 : 1
    await el.play()
    await ended
    return true
  } catch {
    return false
  } finally {
    window.clearTimeout(timer)
    finishCurrent = null
    URL.revokeObjectURL(url)
  }
}

/**
 * Speaks a text after the ones before it. The audio is fetched right away, so the next sentence
 * is ready when the current one ends. Resolves when this text has been spoken.
 */
export async function playServerTts({
  text,
  lang,
  gender,
  rate,
  pitch,
  volume,
  stylePrompt,
  sourceText = '',
}: {
  text: string
  lang: string
  gender: TtsGenderPreference
  rate: number
  pitch: number
  volume: number
  stylePrompt?: string
  /** The sentence this is a translation of, see isOwnVoice. */
  sourceText?: string
}) {
  if (typeof window === 'undefined') return false
  const trimmed = text.trim()
  if (!trimmed) return false

  const mine = generation
  const genderParam = gender === 'female' ? 'FEMALE' : gender === 'male' ? 'MALE' : 'NEUTRAL'

  const load = async (): Promise<Blob | null> => {
    const controller = new AbortController()
    requests.add(controller)
    const timer = window.setTimeout(() => controller.abort(), 30_000)
    try {
      const token = (await supabase.auth.getSession()).data.session?.access_token ?? ''
      if (!token) return null
      const resp = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ text: trimmed, lang, gender: genderParam, rate, pitch, style: String(stylePrompt ?? '').slice(0, 240) || undefined }),
        signal: controller.signal,
      })
      return resp.ok ? await resp.blob() : null
    } catch {
      return null
    } finally {
      window.clearTimeout(timer)
      requests.delete(controller)
    }
  }

  waiting++
  const audio = load()
  const turn = playQueue.then(async () => {
    try {
      const blob = await audio
      if (mine !== generation) return false
      const entry = { texts: [trimmed, sourceText], until: Infinity }
      spoken = [...spoken.slice(-2), entry]
      setSpeaking(true)
      try {
        if (blob && (await playBlob(blob, volume))) return true
        if (mine !== generation) return false
        return await speakTts({ text: trimmed, lang, voiceUri: '', gender, rate, pitch, volume })
      } finally {
        entry.until = Date.now() + OWN_VOICE_MS
        setSpeaking(false)
      }
    } finally {
      waiting--
    }
  })
  playQueue = turn.catch(() => undefined)
  return turn
}
