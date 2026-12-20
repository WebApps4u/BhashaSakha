// The owner's self-hosted gateway (LLM, speech-to-text, text-to-speech) on an OpenAI-compatible API.
// It is the main provider; the cloud providers are the fallback. Everything here is inert until
// MACMINI_API_KEY is set, so the app behaves exactly as before when the gateway is not configured.

type SupabaseLike = { from: (table: string) => any }

export const MAC_MINI_PROVIDER_KEY = 'macmini'

export const macMiniBaseUrl = () => (process.env.MACMINI_BASE_URL ?? 'https://llm.proj.si/v1').trim().replace(/\/$/, '')

/** Requests for this provider always go to MACMINI_BASE_URL, whatever address an admin page has stored. */
export const isMacMiniProvider = (provider: { key: string }) => provider.key === MAC_MINI_PROVIDER_KEY

// After a failure the gateway is skipped briefly, so one outage does not add a timeout to every request.
const COOLDOWN_MS = 45_000
export type MacMiniService = 'llm' | 'stt' | 'tts'
const downUntil = new Map<MacMiniService, number>()
export const macMiniAvailable = (service: MacMiniService) => (downUntil.get(service) ?? 0) <= Date.now()
/** Records a failed call. Only outages and bad keys trip the cooldown; "busy" (429) and bad input do not. */
export const noteMacMiniFailure = (service: MacMiniService, status: number) => {
  if (status === 0 || status === 401 || status === 403 || status >= 500) downUntil.set(service, Date.now() + COOLDOWN_MS)
}
export const noteMacMiniSuccess = (service: MacMiniService) => {
  downUntil.delete(service)
}

let pausedCache: { at: number; paused: boolean } | null = null
const PAUSED_TTL_MS = 60_000

/** The key lives only in the hosting environment: never in the database, the admin pages or the browser. */
export const macMiniApiKey = () => (process.env.MACMINI_API_KEY ?? '').trim()

/**
 * Connection for the voice endpoints. Null when no key is set, or when the Mac mini is disabled on the
 * admin "AI providers" page (so one switch turns off both AI and voice).
 */
export const getMacMiniConnection = async (supabase: SupabaseLike | null): Promise<{ baseUrl: string; apiKey: string } | null> => {
  const apiKey = macMiniApiKey()
  if (!apiKey) return null
  if (supabase && (!pausedCache || Date.now() - pausedCache.at >= PAUSED_TTL_MS)) {
    try {
      const { data, error } = await supabase.from('ai_providers').select('key,status').eq('key', MAC_MINI_PROVIDER_KEY).maybeSingle()
      if (!error) pausedCache = { at: Date.now(), paused: !!data && (data as any).status !== 'active' }
    } catch {
      // keep the last known state
    }
  }
  return pausedCache?.paused ? null : { baseUrl: macMiniBaseUrl(), apiKey }
}

/**
 * The gateway answers 429 right away when all its slots are taken. A slot is usually free again within a
 * few seconds, so waiting for one beats spending the cloud quota.
 */
export const retryWhileBusy = async <T extends { status: number }>(call: () => Promise<T>, maxWaitMs: number): Promise<T> => {
  const until = Date.now() + maxWaitMs
  for (;;) {
    const result = await call()
    // Spread out, so that waiting requests do not all come back at the same moment.
    const pause = 500 + Math.random() * 500
    if (result.status !== 429 || Date.now() + pause > until) return result
    await new Promise((r) => setTimeout(r, pause))
  }
}
const VOICE_BUSY_WAIT_MS = 4_000

const request = (url: string, init: RequestInit, timeoutMs: number) => retryWhileBusy(() => requestOnce(url, init, timeoutMs), VOICE_BUSY_WAIT_MS)

const requestOnce = async (url: string, init: RequestInit, timeoutMs: number) => {
  const controller = new AbortController()
  const t = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const resp = await fetch(url, { ...init, signal: controller.signal })
    const buf = Buffer.from(await resp.arrayBuffer())
    return { ok: resp.ok, status: resp.status, buf, contentType: resp.headers.get('content-type') ?? '' }
  } catch {
    return { ok: false, status: 0, buf: Buffer.alloc(0), contentType: '' }
  } finally {
    clearTimeout(t)
  }
}

// ---------------------------------------------------------------------------
// Text to speech (English and Hindi voices only)
// ---------------------------------------------------------------------------

const MAX_TTS_CHARS = 1000

// Interview panelists ask for Gemini voice names; each maps to one voice here.
const VOICE_BY_GEMINI_NAME: Record<string, string> = {
  aoede: 'af_heart',
  kore: 'af_bella',
  leda: 'bf_emma',
  zephyr: 'af_sarah',
  puck: 'am_michael',
  charon: 'bm_george',
  orus: 'bm_george',
  fenrir: 'am_michael',
}

const hasDevanagari = (s: string) => /[\u0900-\u097F]/.test(s)
const hasOtherIndicScript = (s: string) => /[\u0980-\u0DFF]/.test(s)

/** The voice for this text, or null when the Mac mini has no suitable one. */
export const macMiniVoiceFor = ({ text, lang, gender, requestedVoice }: { text: string; lang: string; gender: string; requestedVoice: string }) => {
  const base = lang.toLowerCase().split('-')[0]
  if (text.length > MAX_TTS_CHARS || hasOtherIndicScript(text)) return null
  const male = gender === 'MALE'
  if (base === 'hi') return male ? 'hm_omega' : 'hf_alpha'
  if (base !== 'en' || hasDevanagari(text)) return null
  return VOICE_BY_GEMINI_NAME[requestedVoice.toLowerCase()] ?? (male ? 'am_michael' : 'af_heart')
}

export const synthMacMini = async ({ conn, text, voice, speed }: { conn: { baseUrl: string; apiKey: string }; text: string; voice: string; speed: number }) => {
  if (!macMiniAvailable('tts')) return null
  const r = await request(
    `${conn.baseUrl}/audio/speech`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${conn.apiKey}` },
      body: JSON.stringify({ input: text, voice, speed: Math.min(2, Math.max(0.5, speed || 1)), response_format: 'mp3' }),
    },
    12_000,
  )
  if (!r.ok || r.buf.length < 200 || /json|html/i.test(r.contentType)) {
    noteMacMiniFailure('tts', r.ok ? 502 : r.status)
    console.error('[macmini] tts failed, using fallback:', r.status)
    return null
  }
  noteMacMiniSuccess('tts')
  return { buf: r.buf, contentType: 'audio/mpeg' }
}

// ---------------------------------------------------------------------------
// Speech to text
// ---------------------------------------------------------------------------

export const transcribeMacMini = async ({
  conn,
  audio,
  mimeType,
  language,
}: {
  conn: { baseUrl: string; apiKey: string }
  audio: Buffer
  mimeType: string
  language: string
}): Promise<{ text: string; language: string | null } | null> => {
  if (!macMiniAvailable('stt')) return null
  const type = mimeType.split(';')[0].trim() || 'audio/webm'
  const ext = /mp4|m4a|aac/.test(type) ? 'm4a' : /ogg/.test(type) ? 'ogg' : /wav/.test(type) ? 'wav' : 'webm'
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(audio)], { type }), `speech.${ext}`)
  if (language) form.append('language', language)
  form.append('response_format', 'json')
  const r = await request(`${conn.baseUrl}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${conn.apiKey}` }, body: form }, 15_000)
  if (r.ok) {
    try {
      const parsed = JSON.parse(r.buf.toString('utf8')) as any
      if (typeof parsed?.text === 'string') {
        noteMacMiniSuccess('stt')
        return { text: parsed.text.trim(), language: typeof parsed.language === 'string' ? parsed.language : null }
      }
    } catch {
      // not JSON: treated as a failure below
    }
  }
  noteMacMiniFailure('stt', r.ok ? 502 : r.status)
  console.error('[macmini] stt failed, using fallback:', r.status)
  return null
}

/** One short plain-text chat answer (used for language detection). Null when unavailable. */
export const askMacMini = async ({ conn, prompt, maxTokens }: { conn: { baseUrl: string; apiKey: string }; prompt: string; maxTokens: number }) => {
  if (!macMiniAvailable('llm')) return null
  const r = await request(
    `${conn.baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${conn.apiKey}` },
      body: JSON.stringify({ model: macMiniModel(), messages: [{ role: 'user', content: prompt }], temperature: 0, max_tokens: maxTokens, reasoning_effort: 'none' }),
    },
    8_000,
  )
  if (!r.ok) {
    noteMacMiniFailure('llm', r.status)
    return null
  }
  try {
    const content = (JSON.parse(r.buf.toString('utf8')) as any)?.choices?.[0]?.message?.content
    return typeof content === 'string' && content.trim() ? content.trim() : null
  } catch {
    return null
  }
}

/**
 * A real round trip through all three services, for the alert and the notice in the app. "Busy" (429)
 * counts as working. It ignores the cooldown, so it also notices when a service has come back.
 */
export const checkMacMini = async (conn: { baseUrl: string; apiKey: string }) => {
  const auth = { Authorization: `Bearer ${conn.apiKey}` }
  const json = { 'Content-Type': 'application/json', ...auth }
  const up = (r: { ok: boolean; status: number }) => r.ok || r.status === 429
  const [chat, voice] = await Promise.all([
    requestOnce(
      `${conn.baseUrl}/chat/completions`,
      { method: 'POST', headers: json, body: JSON.stringify({ model: macMiniModel(), messages: [{ role: 'user', content: 'Say OK' }], temperature: 0, max_tokens: 5, reasoning_effort: 'none' }) },
      20_000,
    ),
    requestOnce(`${conn.baseUrl}/audio/speech`, { method: 'POST', headers: json, body: JSON.stringify({ input: 'Good morning.', voice: 'af_heart', speed: 1, response_format: 'mp3' }) }, 20_000),
  ])
  let listen = true // unknown when there is no audio to try it with
  if (voice.ok) {
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(voice.buf)], { type: 'audio/mpeg' }), 'speech.mp3')
    form.append('language', 'en')
    form.append('response_format', 'json')
    listen = up(await requestOnce(`${conn.baseUrl}/audio/transcriptions`, { method: 'POST', headers: auth, body: form }, 20_000))
  }
  if (chat.ok) noteMacMiniSuccess('llm')
  if (voice.ok) noteMacMiniSuccess('tts')
  return { translate: up(chat), voice: up(voice), listen }
}

export const macMiniModel = () => (process.env.MACMINI_MODEL ?? 'qwen3.5:9b').trim()
