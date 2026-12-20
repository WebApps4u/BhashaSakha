// The owner's self-hosted gateway (LLM, speech-to-text, text-to-speech) on an OpenAI-compatible API.
// It is the main provider; the cloud providers are the fallback. Everything here is inert until a key
// exists, so the app behaves exactly as before when the gateway is not configured.
import { decryptSecret } from './cryptoVault.js'

type SupabaseLike = { from: (table: string) => any }

export const MAC_MINI_PROVIDER_KEY = 'macmini'

export const macMiniBaseUrl = () => (process.env.MACMINI_BASE_URL ?? 'https://llm.proj.si/v1').trim().replace(/\/$/, '')

const hostOf = (url: string) => {
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return ''
  }
}

export const isMacMiniProvider = (provider: { key: string; base_url: string | null }) => {
  if (provider.key === MAC_MINI_PROVIDER_KEY) return true
  const host = hostOf(provider.base_url ?? '')
  return !!host && host === hostOf(macMiniBaseUrl())
}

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

let keyCache: { at: number; baseUrl: string; apiKey: string } | null = null
const KEY_TTL_MS = 60_000

/**
 * Connection for the voice endpoints: the key saved for the Mac mini on the admin "AI providers" page
 * (pausing that provider also pauses voice), else MACMINI_API_KEY. Null when not configured.
 */
export const getMacMiniConnection = async (supabase: SupabaseLike | null): Promise<{ baseUrl: string; apiKey: string } | null> => {
  if (keyCache && Date.now() - keyCache.at < KEY_TTL_MS) return keyCache.apiKey ? { baseUrl: keyCache.baseUrl, apiKey: keyCache.apiKey } : null
  let baseUrl = macMiniBaseUrl()
  let apiKey = ''
  let paused = false
  if (supabase) {
    try {
      const { data, error } = await supabase.from('ai_providers').select('id,key,base_url,status')
      if (error) throw new Error(error.message)
      const provider = ((data ?? []) as any[]).find((p) => isMacMiniProvider(p))
      if (provider) {
        paused = provider.status !== 'active'
        baseUrl = String(provider.base_url || baseUrl).replace(/\/$/, '')
        const { data: keys } = await supabase
          .from('ai_provider_keys')
          .select('key_ciphertext')
          .eq('provider_id', provider.id)
          .eq('status', 'active')
          .order('priority', { ascending: false })
          .limit(1)
        const cipher = (keys ?? [])[0]?.key_ciphertext
        if (cipher) apiKey = decryptSecret(cipher)
      }
    } catch (err) {
      console.error('[macmini] could not load the saved key:', err instanceof Error ? err.message : err)
    }
  }
  if (paused) apiKey = ''
  else if (!apiKey) apiKey = (process.env.MACMINI_API_KEY ?? '').trim()
  keyCache = { at: Date.now(), baseUrl, apiKey }
  return apiKey ? { baseUrl, apiKey } : null
}

const request = async (url: string, init: RequestInit, timeoutMs: number) => {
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

export const macMiniModel = () => (process.env.MACMINI_MODEL ?? 'qwen3.5:9b').trim()
