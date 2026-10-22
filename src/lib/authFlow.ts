import type { User } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabaseClient'

/** Only same-site paths are allowed as post-login destinations (no open redirects). */
export const safeNextPath = (raw: string | null | undefined, fallback = '/dashboard') => {
  if (!raw) return fallback
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return fallback
  if (raw.startsWith('/login') || raw.startsWith('/auth')) return fallback
  return raw
}

const ensureWelcomeSession = async (userId: string) => {
  const { data: existing } = await supabase.from('sessions').select('id').eq('owner_id', userId).limit(1)
  if ((existing ?? []).length) return

  const { data: created, error: sessionErr } = await supabase
    .from('sessions')
    .insert({
      owner_id: userId,
      title: 'Welcome demo session',
      source_lang: 'auto',
      target_langs: ['en', 'hi'],
      visibility: 'private',
      started_at: new Date().toISOString(),
    })
    .select('id')
    .single()
  if (sessionErr || !created?.id) return

  const { data: seg } = await supabase
    .from('transcript_segments')
    .insert({
      session_id: created.id,
      seq: 1,
      speaker_label: 'Speaker 1',
      start_ms: 0,
      end_ms: 1500,
      text: 'Hello! This is a demo segment.',
      is_final: true,
      is_edited: false,
      detected_lang: 'en',
    })
    .select('id')
    .single()

  if (!seg?.id) return
  await supabase.from('translations').upsert({
    segment_id: seg.id,
    target_lang: 'hi',
    text: 'Namaste! Yeh demo segment hai.',
  })
}

/**
 * Runs after any successful sign-in (email or Google): makes sure the profile exists without
 * overwriting a name the user already has, refuses blocked accounts, and sets up the welcome demo.
 */
export const completeSignIn = async (user: User) => {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>
  const name = [meta.full_name, meta.name].find((v) => typeof v === 'string' && v.trim()) as string | undefined
  const avatar = [meta.avatar_url, meta.picture].find((v) => typeof v === 'string' && v.trim()) as string | undefined

  await supabase
    .from('profiles')
    .upsert({ id: user.id, email: user.email ?? '', display_name: name ?? user.email ?? '', avatar_url: avatar ?? null }, { onConflict: 'id', ignoreDuplicates: true })

  const { data: prof } = await supabase.from('profiles').select('is_blocked').eq('id', user.id).maybeSingle()
  if ((prof as { is_blocked?: boolean } | null)?.is_blocked) {
    await supabase.auth.signOut()
    throw new Error('Your account is blocked. Contact support.')
  }

  // Only for brand-new accounts (as before: the demo was created at sign-up, not on every sign-in).
  const isNewAccount = Date.now() - new Date(user.created_at).getTime() < 15 * 60_000
  if (isNewAccount) await ensureWelcomeSession(user.id)
}
