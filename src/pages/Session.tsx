import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '@/lib/supabaseClient'
import { useAuthStore } from '@/store/authStore'
import EditorPanel from '@/components/session/EditorPanel'
import { buildTxt, buildVtt, downloadTextFile, type Segment } from '@/utils/exporters'
import { useSpeechCaptions } from '@/hooks/useSpeechCaptions'
import LiveTab from '@/components/session/LiveTab'
import SessionHeader from '@/components/session/SessionHeader'
import { useSettingsStore } from '@/store/settingsStore'
import { isOwnVoice, playServerTts, stopTts } from '@/utils/tts'
import { extractRisks } from '@/utils/risk'

type SessionRow = {
  id: string
  owner_id: string
  title: string
  source_lang: string
  target_langs: string[]
  visibility: 'private' | 'public'
  session_mode: 'general' | 'banking' | 'interview'
}

type SegmentRow = Segment & {
  session_id: string
  is_edited: boolean
  detected_lang?: string | null
  created_at: string
  updated_at: string
}

type TranslationRow = {
  id: string
  segment_id: string
  target_lang: string
  text: string
}

type RiskRow = {
  id: string
  segment_id: string
  risk_type: string
  value_redacted: string
  confirmed: boolean
}

type CaseFormRow = {
  id: string
  session_id: string
  created_by: string
  form_json: any
  created_at: string
}

const formatCaseFormForCrm = (form: any) => {
  const lines: string[] = []
  const get = (k: string) => {
    const v = form?.[k]
    if (v == null) return ''
    if (typeof v === 'string') return v.trim()
    return JSON.stringify(v)
  }

  const section = (title: string) => {
    if (lines.length) lines.push('')
    lines.push(title.toUpperCase())
  }

  section('Banking Case Form')
  const caseType = get('case_type')
  const intent = get('customer_intent')
  const product = get('product')
  if (caseType) lines.push(`Case Type: ${caseType}`)
  if (intent) lines.push(`Customer Intent: ${intent}`)
  if (product) lines.push(`Product: ${product}`)

  const summary = get('summary')
  if (summary) {
    section('Summary')
    lines.push(summary)
  }

  const critical = Array.isArray(form?.critical_fields) ? form.critical_fields : []
  if (critical.length) {
    section('Critical Fields')
    for (const c of critical) {
      const type = String(c?.type ?? 'other')
      const value = String(c?.value_redacted ?? '')
      const confirmed = !!c?.confirmed
      const notes = String(c?.notes ?? '').trim()
      lines.push(`- ${type}: ${value}${confirmed ? ' (CONFIRMED)' : ''}${notes ? ` — ${notes}` : ''}`)
    }
  }

  const actions = Array.isArray(form?.actions) ? form.actions : []
  if (actions.length) {
    section('Actions')
    for (const a of actions) {
      const action = String(a?.action ?? '').trim()
      const owner = String(a?.owner ?? '').trim()
      const due = String(a?.due ?? '').trim()
      lines.push(`- ${action}${owner ? ` [${owner}]` : ''}${due ? ` (Due: ${due})` : ''}`)
    }
  }

  const flags = Array.isArray(form?.risk_flags) ? form.risk_flags : []
  if (flags.length) {
    section('Risk Flags')
    for (const f of flags) lines.push(`- ${String(f)}`)
  }

  return lines.join('\n')
}

export default function Session() {
  const navigate = useNavigate()
  const params = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const sessionId = params.sessionId
  const tab = (searchParams.get('tab') ?? 'live') as 'live' | 'edit'

  const { user, isReady } = useAuthStore()

  const [session, setSession] = useState<SessionRow | null>(null)
  const [segments, setSegments] = useState<SegmentRow[]>([])
  const [translationsBySegmentId, setTranslationsBySegmentId] = useState<Record<string, TranslationRow[]>>({})
  const [risksBySegmentId, setRisksBySegmentId] = useState<Record<string, RiskRow[]>>({})
  const [caseForms, setCaseForms] = useState<CaseFormRow[]>([])
  const [caseBusy, setCaseBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [exportBusy, setExportBusy] = useState(false)
  const [shareBusy, setShareBusy] = useState(false)

  const [speakerLabel, setSpeakerLabel] = useState('Speaker 1')
  const [targetLangs, setTargetLangs] = useState<string[]>([])
  const [ttsEnabled, setTtsEnabled] = useState(false)
  const [ttsLang, setTtsLang] = useState('')
  const [translatingSegmentIds, setTranslatingSegmentIds] = useState<Record<string, true>>({})

  const ttsGender = useSettingsStore((s) => s.ttsGender)
  const ttsRate = useSettingsStore((s) => s.ttsRate)
  const ttsPitch = useSettingsStore((s) => s.ttsPitch)
  const ttsVolume = useSettingsStore((s) => s.ttsVolume)
  const ttsStylePrompt = useSettingsStore((s) => s.ttsStylePrompt)

  const isOwner = useMemo(() => !!user && !!session && user.id === session.owner_id, [session, user])
  const shareUrl = useMemo(() => (session ? `${window.location.origin}/s/${session.id}` : ''), [session])

  const nextSeqRef = useRef<number>(1)

  useEffect(() => {
    if (!ttsEnabled) stopTts()
  }, [ttsEnabled])
  useEffect(() => () => stopTts(), [])

  useEffect(() => {
    if (!isReady) return
    if (!user) navigate('/auth')
  }, [isReady, navigate, user])

  useEffect(() => {
    if (!sessionId) return
    let mounted = true

    const load = async () => {
      setLoading(true)
      setError(null)

      const { data: sessionData, error: sessionErr } = await supabase
        .from('sessions')
        .select('id,owner_id,title,visibility,source_lang,target_langs,session_mode')
        .eq('id', sessionId)
        .single()
      if (!mounted) return
      if (sessionErr) {
        setError(sessionErr.message)
        setLoading(false)
        return
      }
      const s = sessionData as SessionRow
      setSession(s)
      setTargetLangs(Array.isArray(s.target_langs) ? s.target_langs : [])
      setTtsLang(Array.isArray(s.target_langs) && s.target_langs.length ? s.target_langs[0] : '')

      const { data: segData, error: segErr } = await supabase
        .from('transcript_segments')
        .select('id,seq,speaker_label,detected_lang,start_ms,end_ms,text,session_id,is_edited,created_at,updated_at')
        .eq('session_id', sessionId)
        .order('seq', { ascending: true })
      if (!mounted) return
      if (segErr) {
        setError(segErr.message)
      } else {
        const list = (segData ?? []) as SegmentRow[]
        setSegments(list)
        nextSeqRef.current = list.reduce((m, s) => Math.max(m, s.seq), 0) + 1

        const ids = list.map((x) => x.id)
        if (ids.length) {
          const { data: tData } = await supabase
            .from('translations')
            .select('id,segment_id,target_lang,text')
            .in('segment_id', ids)
          const map: Record<string, TranslationRow[]> = {}
          for (const row of (tData ?? []) as TranslationRow[]) {
            map[row.segment_id] = map[row.segment_id] ? [...map[row.segment_id], row] : [row]
          }
          setTranslationsBySegmentId(map)

          const { data: rData } = await supabase
            .from('segment_risks')
            .select('id,segment_id,risk_type,value_redacted,confirmed')
            .in('segment_id', ids)
          const rmap: Record<string, RiskRow[]> = {}
          for (const row of (rData ?? []) as RiskRow[]) {
            rmap[row.segment_id] = rmap[row.segment_id] ? [...rmap[row.segment_id], row] : [row]
          }
          setRisksBySegmentId(rmap)

          if (s.session_mode === 'banking' && user?.id && user.id === s.owner_id) {
            const inserts: Array<{ segment_id: string; risk_type: string; value_raw: string; value_redacted: string; confirmed: boolean }> = []
            for (const seg of list) {
              const existing = rmap[seg.id] ?? []
              const existingKey = new Set(existing.map((x) => `${x.risk_type}|${x.value_redacted}`))
              const computed = extractRisks(seg.text)
              for (const r of computed) {
                const key = `${r.type}|${r.redacted}`
                if (existingKey.has(key)) continue
                inserts.push({ segment_id: seg.id, risk_type: r.type, value_raw: r.raw, value_redacted: r.redacted, confirmed: false })
              }
            }

            if (inserts.length) {
              const { data: inserted } = await supabase
                .from('segment_risks')
                .insert(inserts)
                .select('id,segment_id,risk_type,value_redacted,confirmed')

              const insertedRows = (inserted ?? []) as RiskRow[]
              if (insertedRows.length) {
                setRisksBySegmentId((prev) => {
                  const next = { ...prev }
                  for (const row of insertedRows) {
                    next[row.segment_id] = next[row.segment_id] ? [...next[row.segment_id], row] : [row]
                  }
                  return next
                })
              }
            }
          }

          const { data: cfData } = await supabase
            .from('banking_case_forms')
            .select('id,session_id,created_by,form_json,created_at')
            .eq('session_id', sessionId)
            .order('created_at', { ascending: false })
            .limit(5)
          setCaseForms((cfData ?? []) as CaseFormRow[])
        }
      }
      setLoading(false)
    }

    void load()
    return () => {
      mounted = false
    }
  }, [sessionId])

  useEffect(() => {
    if (!sessionId) return
    const channel = supabase
      .channel(`segments:${sessionId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'transcript_segments', filter: `session_id=eq.${sessionId}` },
        (payload) => {
          const row = payload.new as SegmentRow
          if (!row?.id) return
          setSegments((prev) => {
            const idx = prev.findIndex((p) => p.id === row.id)
            if (idx >= 0) {
              const next = prev.slice()
              next[idx] = row
              return next.sort((a, b) => a.seq - b.seq)
            }
            return [...prev, row].sort((a, b) => a.seq - b.seq)
          })

          if (payload.eventType === 'INSERT') {
            void (async () => {
              const { data: tData } = await supabase
                .from('translations')
                .select('id,segment_id,target_lang,text')
                .eq('segment_id', row.id)
              const rows = (tData ?? []) as TranslationRow[]
              if (!rows.length) return
              setTranslationsBySegmentId((prev) => ({ ...prev, [row.id]: rows }))
            })()
          }
        }
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [sessionId])

  useEffect(() => {
    if (!sessionId) return
    const channel = supabase
      .channel(`translations:${sessionId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'translations' },
        async (payload) => {
          const row = payload.new as TranslationRow
          if (!row?.id || !row.segment_id) return

          const { data: seg } = await supabase
            .from('transcript_segments')
            .select('session_id')
            .eq('id', row.segment_id)
            .maybeSingle()

          if (!seg || seg.session_id !== sessionId) return

          setTranslationsBySegmentId((prev) => {
            const list = prev[row.segment_id] ?? []
            const idx = list.findIndex((x) => x.id === row.id)
            const nextList = idx >= 0 ? list.map((x) => (x.id === row.id ? row : x)) : [...list, row]
            return { ...prev, [row.segment_id]: nextList }
          })
          setTranslatingSegmentIds((prev) => {
            const next = { ...prev }
            delete next[row.segment_id]
            return next
          })
        }
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [sessionId])

  const speech = useSpeechCaptions({
    enabled: isOwner,
    onFinal: async ({ text, startMs, endMs }) => {
      if (!sessionId || isOwnVoice(text)) return
      const seq = nextSeqRef.current++

      const optimistic: SegmentRow = {
        id: crypto.randomUUID(),
        session_id: sessionId,
        seq,
        speaker_label: speakerLabel,
        start_ms: startMs,
        end_ms: endMs,
        text,
        is_edited: false,
        detected_lang: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
      setSegments((prev) => [...prev, optimistic].sort((a, b) => a.seq - b.seq))

      const { data, error: insertErr } = await supabase
        .from('transcript_segments')
        .insert({
          session_id: sessionId,
          seq,
          speaker_label: speakerLabel,
          start_ms: startMs,
          end_ms: endMs,
          text,
          is_final: true,
          is_edited: false,
        })
        .select('id')
        .single()

      if (insertErr) {
        setError(insertErr.message)
        setSegments((prev) => prev.filter((s) => s.id !== optimistic.id))
        return
      }

      setSegments((prev) => prev.map((s) => (s.id === optimistic.id ? { ...s, id: data.id } : s)))

      if (session?.session_mode === 'banking') {
        const risks = extractRisks(text)
        if (risks.length) {
          const rows = risks.map((r) => ({
            segment_id: data.id,
            risk_type: r.type,
            value_raw: r.raw,
            value_redacted: r.redacted,
            confirmed: false,
          }))
          const { data: inserted } = await supabase
            .from('segment_risks')
            .insert(rows)
            .select('id,segment_id,risk_type,value_redacted,confirmed')
          const riskRows = (inserted ?? []) as RiskRow[]
          if (riskRows.length) {
            setRisksBySegmentId((prev) => ({ ...prev, [data.id]: riskRows }))
          }
        }
      }

      if (!targetLangs.length) return

      setTranslatingSegmentIds((prev) => ({ ...prev, [data.id]: true }))

      try {
        const { data: sessionData } = await supabase.auth.getSession()
        const accessToken = sessionData.session?.access_token ?? ''
        const resp = await fetch('/api/translate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          },
          body: JSON.stringify({ text, targets: targetLangs }),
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
          setError((json.error ?? 'Translation failed') + tried + details)
          return
        }

        const detected = json.detected_language ?? 'und'
        await supabase.from('transcript_segments').update({ detected_lang: detected }).eq('id', data.id)

        const translationRows = Object.entries(json.translations ?? {}).map(([lang, translatedText]) => ({
          segment_id: data.id,
          target_lang: lang,
          text: translatedText,
        }))

        if (translationRows.length) {
          const { data: upserted, error: upsertErr } = await supabase
            .from('translations')
            .upsert(translationRows, { onConflict: 'segment_id,target_lang' })
            .select('id,segment_id,target_lang,text')
          if (upsertErr) throw upsertErr
          const rows = (upserted ?? []) as TranslationRow[]
          setTranslationsBySegmentId((prev) => ({ ...prev, [data.id]: rows }))
            setTranslatingSegmentIds((prev) => {
              const next = { ...prev }
              delete next[data.id]
              return next
            })

          if (ttsEnabled && ttsLang) {
            const speakText = rows.find((r) => r.target_lang === ttsLang)?.text
            if (speakText) {
              await playServerTts({ text: speakText, lang: ttsLang, gender: ttsGender, rate: ttsRate, pitch: ttsPitch, volume: ttsVolume, stylePrompt: ttsStylePrompt, sourceText: text })
            }
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Translation failed')
        setTranslatingSegmentIds((prev) => {
          const next = { ...prev }
          delete next[data.id]
          return next
        })
      }
    },
  })

  useEffect(() => {
    if (speech.error) setError(speech.error)
  }, [speech.error])

  const toggleRiskConfirmed = async (riskId: string, next: boolean) => {
    let reason: string | null = null
    if (!next) {
      reason = window.prompt('Reason for unconfirming this field (required):')
      if (!reason || reason.trim().length < 3) {
        setError('Override reason required')
        return
      }
    }

    const { data, error: upErr } = await supabase
      .rpc('toggle_segment_risk_confirmed', { risk_id: riskId, confirm: next, override_reason: reason })
      .single()

    if (upErr || !data) {
      setError(upErr?.message ?? 'Failed to update risk')
      return
    }

    const row = data as RiskRow
    setRisksBySegmentId((prev) => {
      const list = prev[row.segment_id] ?? []
      const idx = list.findIndex((r) => r.id === row.id)
      const nextList = idx >= 0 ? list.map((r) => (r.id === row.id ? row : r)) : [...list, row]
      return { ...prev, [row.segment_id]: nextList }
    })
  }

  const generateCaseForm = async () => {
    if (!sessionId) return
    setCaseBusy(true)
    setError(null)
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const accessToken = sessionData.session?.access_token ?? ''
      const resp = await fetch('/api/case-form', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({ session_id: sessionId }),
      })
      const json = (await resp.json()) as { success?: boolean; form?: CaseFormRow; error?: string }
      if (!resp.ok || !json.success || !json.form) {
        setError(json.error ?? 'Failed to generate case form')
        return
      }
      setCaseForms((prev) => [json.form!, ...prev].slice(0, 5))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate case form')
    } finally {
      setCaseBusy(false)
    }
  }

  useEffect(() => {
    if (!isOwner || !sessionId) return
    if (!session) return
    if (targetLangs.join(',') === (session.target_langs ?? []).join(',')) return

    void (async () => {
      const { error: updateErr } = await supabase.from('sessions').update({ target_langs: targetLangs }).eq('id', sessionId)
      if (updateErr) setError(updateErr.message)
      setSession((s) => (s ? { ...s, target_langs: targetLangs } : s))
    })()
  }, [isOwner, session, sessionId, targetLangs])

  const enableShare = async () => {
    if (!isOwner) return
    setShareBusy(true)
    setError(null)
    try {
      const { error: updateErr } = await supabase.from('sessions').update({ visibility: 'public' }).eq('id', sessionId)
      if (updateErr) throw updateErr
      setSession((s) => (s ? { ...s, visibility: 'public' } : s))
      await navigator.clipboard.writeText(shareUrl)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to enable sharing')
    } finally {
      setShareBusy(false)
    }
  }

  const uploadLatestVtt = async () => {
    if (!user || !isOwner) return
    setExportBusy(true)
    setError(null)
    try {
      const exportId = crypto.randomUUID()
      const content = buildVtt(segments)
      const path = `user/${user.id}/session/${sessionId}/exports/${exportId}.vtt`
      const { error: uploadErr } = await supabase
        .storage
        .from('session-exports')
        .upload(path, new Blob([content], { type: 'text/vtt' }), { upsert: true })
      if (uploadErr) throw uploadErr
      const { error: insertErr } = await supabase.from('exports').insert({
        session_id: sessionId,
        requested_by: user.id,
        format: 'vtt',
        status: 'completed',
        storage_path: path,
        completed_at: new Date().toISOString(),
      })
      if (insertErr) throw insertErr
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload export')
    } finally {
      setExportBusy(false)
    }
  }

  if (loading) {
    return <div className="h-48 animate-pulse rounded-2xl bg-slate-100 dark:bg-white/10" />
  }

  if (!sessionId || !session) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-white/5">
        <div className="text-sm text-slate-600 dark:text-slate-300">Session not found.</div>
        <div className="mt-3">
          <Link className="text-sm font-medium text-slate-900 underline dark:text-slate-50" to="/dashboard">
            Back to dashboard
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <SessionHeader
        title={session.title || 'Untitled session'}
        visibility={session.visibility}
        tab={tab}
        canEdit={isOwner}
        supportsSpeech={speech.isSupported}
        onTab={(nextTab) => setSearchParams({ tab: nextTab })}
      />

      {error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-100">
          {error}
        </div>
      ) : null}

      {tab === 'live' ? (
        <>
          {session.session_mode === 'banking' ? (
            <div className="minimal-card">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-bold uppercase tracking-widest text-black dark:text-white">Banking Case Form</div>
                  <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">Generates a structured record from transcript + confirmed fields.</div>
                </div>
                <div className="flex items-center gap-3">
                  <button type="button" disabled={!isOwner || caseBusy} onClick={() => void generateCaseForm()} className="minimal-btn-primary disabled:opacity-50">
                    {caseBusy ? 'Generating…' : 'Generate'}
                  </button>
                  {caseForms[0]?.form_json ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void navigator.clipboard.writeText(formatCaseFormForCrm(caseForms[0].form_json))}
                        className="minimal-btn-outline"
                      >
                        Copy for CRM
                      </button>
                      <button
                        type="button"
                        onClick={() => void navigator.clipboard.writeText(JSON.stringify(caseForms[0].form_json, null, 2))}
                        className="minimal-btn-outline"
                      >
                        Copy JSON
                      </button>
                    </>
                  ) : null}
                </div>
              </div>

              {caseForms[0]?.form_json ? (
                <div className="mt-8 space-y-8">
                  <div className="grid gap-6 md:grid-cols-2">
                    {(['product', 'case_type', 'customer_intent', 'summary'] as const).map((k) => (
                      <div key={k} className="border border-neutral-100 p-5 dark:border-neutral-900">
                        <div className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">{k.replace(/_/g, ' ')}</div>
                        <div className="mt-2 text-sm text-black dark:text-white whitespace-pre-wrap">
                          {typeof (caseForms[0].form_json as any)?.[k] === 'string'
                            ? String((caseForms[0].form_json as any)[k])
                            : (caseForms[0].form_json as any)?.[k]
                              ? JSON.stringify((caseForms[0].form_json as any)[k])
                              : ''}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="grid gap-6 md:grid-cols-2">
                    <div className="border border-neutral-100 p-5 dark:border-neutral-900">
                      <div className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">Critical fields</div>
                      <div className="mt-3 space-y-2">
                        {(Array.isArray((caseForms[0].form_json as any)?.critical_fields) ? (caseForms[0].form_json as any).critical_fields : []).map((c: any, i: number) => (
                          <div key={i} className="flex items-start justify-between gap-3 border border-neutral-100 px-3 py-2 text-sm dark:border-neutral-900">
                            <div className="text-neutral-700 dark:text-neutral-200">
                              <div className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">{String(c?.type ?? 'other')}</div>
                              <div className="mt-1 text-black dark:text-white">{String(c?.value_redacted ?? '')}</div>
                              {c?.notes ? <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{String(c.notes)}</div> : null}
                            </div>
                            <div className={
                              'text-[10px] font-bold uppercase tracking-widest ' +
                              (c?.confirmed ? 'text-black dark:text-white' : 'text-neutral-400')
                            }>
                              {c?.confirmed ? 'Confirmed' : 'Unconfirmed'}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="border border-neutral-100 p-5 dark:border-neutral-900">
                      <div className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">Actions</div>
                      <div className="mt-3 space-y-2">
                        {(Array.isArray((caseForms[0].form_json as any)?.actions) ? (caseForms[0].form_json as any).actions : []).map((a: any, i: number) => (
                          <div key={i} className="border border-neutral-100 px-3 py-2 text-sm dark:border-neutral-900">
                            <div className="text-black dark:text-white">{String(a?.action ?? '')}</div>
                            <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                              {a?.owner ? `Owner: ${String(a.owner)}` : ''}{a?.due ? `  •  Due: ${String(a.due)}` : ''}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {(Array.isArray((caseForms[0].form_json as any)?.risk_flags) ? (caseForms[0].form_json as any).risk_flags : []).length ? (
                    <div className="border border-neutral-100 p-5 dark:border-neutral-900">
                      <div className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">Risk flags</div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {(caseForms[0].form_json as any).risk_flags.map((f: any, i: number) => (
                          <span key={i} className="border border-neutral-200 px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-neutral-600 dark:border-neutral-800 dark:text-neutral-300">
                            {String(f)}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="mt-6 text-xs text-neutral-500 dark:text-neutral-400">No case form generated yet.</div>
              )}
            </div>
          ) : null}

        <LiveTab
          isOwner={isOwner}
          status={speech.status}
          micLevel={speech.micLevel}
          interim={speech.interim}
          segments={segments.map((s) => ({ id: s.id, seq: s.seq, speaker_label: s.speaker_label, detected_lang: s.detected_lang, text: s.text, is_edited: s.is_edited }))}
          translationsBySegmentId={translationsBySegmentId}
          risksBySegmentId={risksBySegmentId}
          canConfirm={isOwner}
          onToggleRiskConfirmed={(riskId, next) => void toggleRiskConfirmed(riskId, next)}
          speakerLabel={speakerLabel}
          onSpeakerLabel={setSpeakerLabel}
          targetLangs={targetLangs}
          onTargetLangs={setTargetLangs}
          ttsEnabled={ttsEnabled}
          onTtsEnabled={setTtsEnabled}
          ttsLang={ttsLang}
          onTtsLang={setTtsLang}
          isTranslating={Object.keys(translatingSegmentIds).length > 0}
          shareEnabled={session.visibility === 'public'}
          shareUrl={shareUrl}
          shareBusy={shareBusy}
          exportBusy={exportBusy}
          onStart={() => void speech.start()}
          onPause={speech.pause}
          onResume={() => void speech.resume()}
          onStop={() => {
            void (async () => {
              await speech.stop()
              if (isOwner) {
                await supabase.from('sessions').update({ ended_at: new Date().toISOString() }).eq('id', sessionId)
              }
            })()
          }}
          onEnableShare={() => void enableShare()}
          onCopyShare={() => void navigator.clipboard.writeText(shareUrl)}
          onExportTxt={() => downloadTextFile(`session-${sessionId}.txt`, buildTxt(segments), 'text/plain')}
          onExportVtt={() => downloadTextFile(`session-${sessionId}.vtt`, buildVtt(segments), 'text/vtt')}
          onUploadVtt={() => void uploadLatestVtt()}
        />
        </>
      ) : (
        <EditorPanel
          sessionId={sessionId}
          isOwner={isOwner}
          segments={segments}
          onSegmentUpdated={(seg) => setSegments((prev) => prev.map((p) => (p.id === seg.id ? seg : p)))}
        />
      )}
    </div>
  )
}
