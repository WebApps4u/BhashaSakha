import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { useSettingsStore } from '@/store/settingsStore'
import { isOwnVoice, playServerTts, stopTts } from '@/utils/tts'
import { extractRisks } from '@/utils/risk'
import type { SessionMode } from '@/lib/liveSections'

type SegmentRow = {
  id: string
  seq: number
  speaker_label: string
  detected_lang?: string | null
  text: string
}

type TranslationRow = {
  id?: string
  segment_id: string
  target_lang: string
  text: string
}

export function useLiveController({
  userId,
  privacy,
  sourceLang,
  sessionMode,
  isTranslateOn,
  targetLangs,
  speakerLabel,
  ttsEnabled,
  ttsLang,
}: {
  userId: string | null
  privacy: 'private' | 'shareable'
  sourceLang: string
  sessionMode: SessionMode
  isTranslateOn: boolean
  targetLangs: string[]
  speakerLabel: string
  ttsEnabled: boolean
  ttsLang: string
}) {
  const ttsGender = useSettingsStore((s) => s.ttsGender)
  const ttsRate = useSettingsStore((s) => s.ttsRate)
  const ttsPitch = useSettingsStore((s) => s.ttsPitch)
  const ttsVolume = useSettingsStore((s) => s.ttsVolume)
  const ttsStylePrompt = useSettingsStore((s) => s.ttsStylePrompt)

  const [sessionId, setSessionId] = useState<string | null>(null)
  const [shareUrl, setShareUrl] = useState('')
  const [error, setError] = useState<string | null>(null)

  const sessionIdRef = useRef<string | null>(null)
  useEffect(() => {
    sessionIdRef.current = sessionId
  }, [sessionId])

  const [segments, setSegments] = useState<SegmentRow[]>([])
  const [translationsBySegmentId, setTranslationsBySegmentId] = useState<Record<string, TranslationRow[]>>({})
  const [translatingIds, setTranslatingIds] = useState<Record<string, true>>({})
  const nextSeqRef = useRef(1)

  const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve())
  const speakOrderRef = useRef<Promise<void>>(Promise.resolve())
  /** Database segment id -> id of the line on screen. */
  const localIdRef = useRef<Record<string, string>>({})

  // Switching the voice off has to silence phrases that are already on their way.
  const ttsRef = useRef({ enabled: ttsEnabled })
  ttsRef.current.enabled = ttsEnabled
  useEffect(() => {
    if (!ttsEnabled) stopTts()
  }, [ttsEnabled])
  useEffect(
    () => () => {
      ttsRef.current.enabled = false
      stopTts()
    },
    [],
  )

  const desiredVisibility = useMemo(() => (privacy === 'shareable' ? 'public' : 'private'), [privacy])

  const insertSegmentViaServer = async ({
    seq,
    speakerLabel: spk,
    startMs,
    endMs,
    text,
  }: {
    seq: number
    speakerLabel: string
    startMs: number
    endMs: number
    text: string
  }) => {
    const { data: sessionData } = await supabase.auth.getSession()
    const accessToken = sessionData.session?.access_token ?? ''
    if (!accessToken) throw new Error('Unauthorized')

    const resp = await fetch('/api/live/segment', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        session_id: sessionIdRef.current,
        privacy,
        source_lang: sourceLang,
        session_mode: sessionMode,
        target_langs: isTranslateOn ? targetLangs : [],
        seq,
        speaker_label: spk,
        start_ms: startMs,
        end_ms: endMs,
        text,
      }),
    })

    const json = (await resp.json().catch(() => null)) as any
    if (!resp.ok || !json?.success) {
      throw new Error(String(json?.error ?? `Failed to save segment (${resp.status})`))
    }

    const sid = String(json.session_id)
    const segId = String(json.segment_id)
    if (!sessionIdRef.current) {
      sessionIdRef.current = sid
      setSessionId(sid)
      setShareUrl(`${window.location.origin}/s/${sid}`)
    }
    return { sessionId: sid, segmentId: segId }
  }

  const translateOnly = async (text: string, targets: string[]) => {
    const { data: sessionData } = await supabase.auth.getSession()
    const accessToken = sessionData.session?.access_token ?? ''

    const resp = await fetch('/api/translate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify({ text, targets, source_lang: sourceLang }),
    })

    const json = (await resp.json()) as {
      success?: boolean
      detected_language?: string
      translations?: Record<string, string>
      error?: string
      details?: string
      tried_models?: string[]
    }

    if (!resp.ok || !json.success) {
      const tried = json.tried_models?.length ? ` Tried: ${json.tried_models.join(', ')}` : ''
      const details = json.details ? ` ${json.details}` : ''
      throw new Error((json.error ?? 'Translation failed') + tried + details)
    }

    return {
      detected: json.detected_language ?? 'und',
      translations: json.translations ?? {},
    }
  }

  const persistTranslation = async (segId: string, detected: string, translations: Record<string, string>) => {
    await supabase.from('transcript_segments').update({ detected_lang: detected }).eq('id', segId)

    const translationRows = Object.entries(translations).map(([lang, translatedText]) => ({
      segment_id: segId,
      target_lang: lang,
      text: translatedText,
    }))

    if (!translationRows.length) return
    const { error: upsertErr } = await supabase.from('translations').upsert(translationRows, { onConflict: 'segment_id,target_lang' })
    if (upsertErr) throw upsertErr
  }

  const onFinal = async ({ text, startMs, endMs }: { text: string; startMs: number; endMs: number }) => {
    if (!userId || isOwnVoice(text)) return

    // The line keeps this id on screen; the database row gets its own.
    const id = crypto.randomUUID()
    const seq = nextSeqRef.current++
    setSegments((prev) => [...prev, { id, seq, speaker_label: speakerLabel, detected_lang: null, text }].sort((a, b) => a.seq - b.seq))

    // One after the other: the first phrase creates the session that the others belong to.
    const saved = saveQueueRef.current.then(() => insertSegmentViaServer({ seq, speakerLabel, startMs, endMs, text }))
    saveQueueRef.current = saved.catch(() => undefined)

    const translated = isTranslateOn && targetLangs.length > 0 ? translateOnly(text, targetLangs) : null
    if (translated) {
      setTranslatingIds((prev) => ({ ...prev, [id]: true }))
      const shown = translated
        .then((result) => {
          const rows = Object.entries(result.translations).map(([lang, t]) => ({ segment_id: id, target_lang: lang, text: t }))
          setTranslationsBySegmentId((prev) => ({ ...prev, [id]: rows }))
          // It works again: an earlier message is out of date.
          setError(null)
          return rows
        })
        .finally(() => {
          setTranslatingIds((prev) => {
            const next = { ...prev }
            delete next[id]
            return next
          })
        })

      // Spoken in the order it was said, even when a later phrase is translated first.
      speakOrderRef.current = speakOrderRef.current.then(async () => {
        const rows = await shown.catch(() => null)
        const speakText = ttsRef.current.enabled ? rows?.find((r) => r.target_lang === ttsLang)?.text : ''
        if (!speakText) return
        void playServerTts({ text: speakText, lang: ttsLang, gender: ttsGender, rate: ttsRate, pitch: ttsPitch, volume: ttsVolume, stylePrompt: ttsStylePrompt, sourceText: text })
      })
      void shown.catch((err) => setError(err instanceof Error ? err.message : 'Translation failed'))
    }

    try {
      const { segmentId } = await saved
      localIdRef.current[segmentId] = id

      if (sessionMode === 'banking') {
        const risks = extractRisks(text)
        if (risks.length) {
          const rows = risks.map((r) => ({
            segment_id: segmentId,
            risk_type: r.type,
            value_raw: r.raw,
            value_redacted: r.redacted,
            confirmed: false,
          }))
          await supabase.from('segment_risks').insert(rows)
        }
      }

      // Not awaited: the next phrase and the stop button do not have to wait for the translation.
      void translated
        ?.then(
          (r) => persistTranslation(segmentId, r.detected, r.translations),
          () => undefined, // already reported above
        )
        .catch((err) => setError(err instanceof Error ? err.message : 'Live capture failed'))
    } catch (err) {
      // The words and their translation stay on screen; only saving them failed.
      setError(err instanceof Error ? err.message : 'Live capture failed')
    }
  }

  const endSession = async () => {
    if (!sessionId) return
    await supabase.from('sessions').update({ ended_at: new Date().toISOString() }).eq('id', sessionId)
  }

  useEffect(() => {
    if (!userId || !sessionId) return
    void (async () => {
      await supabase
        .from('sessions')
        .update({
          visibility: desiredVisibility,
          source_lang: sourceLang,
          session_mode: sessionMode,
          target_langs: isTranslateOn ? targetLangs : [],
        })
        .eq('id', sessionId)
    })()
  }, [desiredVisibility, isTranslateOn, sessionId, sessionMode, sourceLang, targetLangs, userId])

  useEffect(() => {
    if (!sessionId) return
    const channel = supabase
      .channel(`live:${sessionId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'translations' }, async (payload) => {
        const row = payload.new as TranslationRow
        if (!row?.id || !row.segment_id) return
        const { data: seg } = await supabase
          .from('transcript_segments')
          .select('session_id')
          .eq('id', row.segment_id)
          .maybeSingle()
        if (!seg || seg.session_id !== sessionId) return

        const lineId = localIdRef.current[row.segment_id]
        if (!lineId) return
        setTranslationsBySegmentId((prev) => {
          const rest = (prev[lineId] ?? []).filter((r) => r.target_lang !== row.target_lang)
          return { ...prev, [lineId]: [...rest, row] }
        })
      })
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [sessionId])

  return {
    sessionId,
    shareUrl,
    error,
    setError,
    segments,
    translationsBySegmentId,
    translatingIds,
    onFinal,
    endSession,
  }
}
