import { Router, type Request, type Response } from 'express'
import { createClient } from '@supabase/supabase-js'
import { cloudIsOn, getLanguagePolicy } from '../lib/languagePolicy.js'

// Public: which languages the pickers should hide, and which ones the speech server should listen to.
const router = Router()

router.get('/', async (_req: Request, res: Response): Promise<void> => {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? ''
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()
  const supabase = url && key ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) : null
  const [policy, cloud] = await Promise.all([getLanguagePolicy(supabase), cloudIsOn(supabase)])
  const withEngine = (engine: string) => Object.keys(policy).filter((code) => policy[code] === engine)
  res.setHeader('Cache-Control', 'public, max-age=30')
  res.status(200).json({ success: true, hidden: withEngine('off'), own_server: withEngine('macmini'), cloud })
})

export default router
