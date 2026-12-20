import { Router, type Request, type Response } from 'express'
import { createClient } from '@supabase/supabase-js'
import { cloudIsOn } from '../lib/languagePolicy.js'
import { checkMacMini, getMacMiniConnection } from '../lib/macMini.js'

// Public, without details: is the owner's AI server answering? Used by the notice in the app and by the
// scheduled check that emails the owner (.github/workflows/ai-server-check.yml).
const router = Router()

type Health = { ok: boolean; can_translate: boolean; services: { translate: boolean; voice: boolean; listen: boolean } }
// One real check at most per period, however many people have the page open.
const OK_TTL_MS = 60_000
const DOWN_TTL_MS = 20_000
let last: { at: number; value: Health } | null = null
let running: Promise<Health> | null = null

const check = async (): Promise<Health> => {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? ''
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()
  const supabase = url && key ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) : null
  const [conn, cloud] = await Promise.all([getMacMiniConnection(supabase), cloudIsOn(supabase)])
  // No connection: no key, or switched off by the owner on purpose. Fine as long as the cloud is on.
  const services = conn ? await checkMacMini(conn) : { translate: cloud, voice: cloud, listen: cloud }
  return { ok: services.translate && services.voice && services.listen, can_translate: services.translate || cloud, services }
}

router.get('/', async (_req: Request, res: Response): Promise<void> => {
  try {
    if (!last || Date.now() - last.at > (last.value.ok ? OK_TTL_MS : DOWN_TTL_MS)) {
      running ??= check().finally(() => {
        running = null
      })
      last = { value: await running, at: Date.now() }
    }
    res.setHeader('Cache-Control', last.value.ok ? 'public, max-age=0, s-maxage=30' : 'no-store')
    res.status(last.value.ok ? 200 : 503).json({ success: last.value.ok, ...last.value })
  } catch {
    res.setHeader('Cache-Control', 'no-store')
    res.status(500).json({ success: false, error: 'The check itself failed.' })
  }
})

export default router
