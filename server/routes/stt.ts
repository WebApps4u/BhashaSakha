import { Router, type NextFunction, type Request, type Response } from 'express'
import multer from 'multer'
import { createClient } from '@supabase/supabase-js'
import { cloudIsOn, getLanguagePolicy, usesMacMini } from '../lib/languagePolicy.js'
import { getMacMiniConnection, macMiniAvailable, transcribeMacMini } from '../lib/macMini.js'

// Speech to text: the Mac mini first, Gemini for a clip the Mac mini could not handle.
// The browser's own recognizer takes over after that (see src/hooks/useSpeechCaptions.ts).
const router = Router()
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024, files: 1 } })

const getSupabaseUrl = () => process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? ''
const getSupabaseAnonKey = () => process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY ?? ''
const getSupabaseServiceRoleKey = () => (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()
const getGeminiApiKey = () => (process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY ?? '').trim()

const client = (key: string) => createClient(getSupabaseUrl(), key, { auth: { persistSession: false, autoRefreshToken: false } })
const serviceClient = () => (getSupabaseUrl() && getSupabaseServiceRoleKey() ? client(getSupabaseServiceRoleKey()) : null)

const verifyUser = async (req: Request) => {
  if (!getSupabaseUrl() || !getSupabaseAnonKey()) return { ok: false as const, status: 500, error: 'Supabase not configured' }
  const auth = req.header('authorization') ?? ''
  const token = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length).trim() : ''
  if (!token) return { ok: false as const, status: 401, error: 'Unauthorized' }
  const { data, error } = await client(getSupabaseAnonKey()).auth.getUser(token)
  if (error || !data.user) return { ok: false as const, status: 401, error: 'Unauthorized' }
  return { ok: true as const, userId: data.user.id }
}

// Per user and server instance: a speaker rarely produces more than 20 phrases a minute.
const recent = new Map<string, number[]>()
const allow = (userId: string, max = 40) => {
  if (recent.size > 5000) recent.clear()
  const now = Date.now()
  const hits = (recent.get(userId) ?? []).filter((t) => now - t < 60_000)
  const ok = hits.length < max
  if (ok) hits.push(now)
  recent.set(userId, hits)
  return ok
}

const transcribeGemini = async (audio: Buffer, mimeType: string, language: string) => {
  const apiKey = getGeminiApiKey()
  if (!apiKey) return null
  const controller = new AbortController()
  const t = setTimeout(() => controller.abort(), 20_000)
  try {
    const model = (process.env.GEMINI_MODEL_STT ?? 'gemini-2.5-flash').trim()
    const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: `Transcribe this speech verbatim${language ? ` (language: ${language})` : ''}. Return only the words spoken, or an empty reply if there is no speech.` },
              { inlineData: { mimeType: mimeType.split(';')[0].trim(), data: audio.toString('base64') } },
            ],
          },
        ],
        generationConfig: { temperature: 0, ...(/2\.5-flash/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}) },
      }),
    })
    if (!resp.ok) return null
    const data = (await resp.json()) as any
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text
    return typeof text === 'string' ? text.trim() : ''
  } catch {
    return null
  } finally {
    clearTimeout(t)
  }
}

/** Tells the app whether to record for the server or to use the browser's recognizer. */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const v = await verifyUser(req)
    if (!v.ok) {
      res.status(v.status).json({ success: false, error: v.error })
      return
    }
    const conn = await getMacMiniConnection(serviceClient())
    let enabled = !!conn && macMiniAvailable('stt')
    if (conn && enabled) {
      const controller = new AbortController()
      const t = setTimeout(() => controller.abort(), 3_000)
      try {
        const r = await fetch(`${new URL(conn.baseUrl).origin}/health`, { signal: controller.signal })
        const health = (await r.json()) as any
        enabled = r.ok && health?.stt === true
      } catch {
        enabled = false
      } finally {
        clearTimeout(t)
      }
    }
    res.setHeader('Cache-Control', 'no-store')
    res.status(200).json({ success: true, enabled })
  } catch {
    res.status(200).json({ success: true, enabled: false })
  }
})

const receive = (req: Request, res: Response, next: NextFunction) =>
  upload.single('audio')(req, res, (err: unknown) => {
    if (err) res.status(413).json({ success: false, error: 'The recording is too long.' })
    else next()
  })

const requireUser = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const v = await verifyUser(req)
    if (!v.ok) {
      res.status(v.status).json({ success: false, error: v.error })
      return
    }
    if (!allow(v.userId)) {
      res.status(429).json({ success: false, error: 'Too many requests. Please wait a moment.' })
      return
    }
    next()
  } catch (err) {
    next(err)
  }
}

router.post('/', requireUser, receive, async (req: Request, res: Response): Promise<void> => {
  try {
    const file = (req as any).file as { buffer: Buffer; mimetype: string } | undefined
    if (!file || file.buffer.length < 500) {
      res.status(400).json({ success: false, error: 'audio is required' })
      return
    }
    const rawLang = String((req.body as any)?.lang ?? '').trim()
    const language = /^[a-z]{2,3}(-[a-z0-9]+)*$/i.test(rawLang) ? rawLang.toLowerCase().split('-')[0] : ''

    const supabase = serviceClient()
    const allowed = !language || usesMacMini(await getLanguagePolicy(supabase), language)
    const conn = allowed ? await getMacMiniConnection(supabase) : null
    const startedAt = Date.now()
    const own = conn ? await transcribeMacMini({ conn, audio: file.buffer, mimeType: file.mimetype, language }) : null
    res.setHeader('Server-Timing', `macmini;dur=${Date.now() - startedAt}`)
    if (own) {
      res.status(200).json({ success: true, text: own.text, language: own.language, provider: 'macmini' })
      return
    }
    const text = (await cloudIsOn(supabase)) ? await transcribeGemini(file.buffer, file.mimetype, language) : null
    if (text != null) {
      res.status(200).json({ success: true, text, language: null, provider: 'gemini' })
      return
    }
    res.status(503).json({ success: false, error: 'Speech recognition is busy right now.' })
  } catch (err) {
    res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Server error' })
  }
})

export default router
