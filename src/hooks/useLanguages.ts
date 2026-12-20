import { useEffect, useState } from 'react'
import { LANGUAGES } from '@/utils/languages'

type LanguageSettings = { hidden: string[]; ownServer: string[] }
const DEFAULTS: LanguageSettings = { hidden: [], ownServer: ['en', 'hi'] }

let pending: Promise<LanguageSettings> | null = null
/** The admin's language settings, loaded once per page load. Never throws. */
export const loadLanguageSettings = () => {
  pending ??= fetch('/api/languages')
    .then(async (res) => {
      const json = (await res.json()) as { hidden?: unknown; own_server?: unknown }
      const list = (v: unknown, fallback: string[]) => (Array.isArray(v) ? v.map(String) : fallback)
      return res.ok ? { hidden: list(json.hidden, []), ownServer: list(json.own_server, DEFAULTS.ownServer) } : DEFAULTS
    })
    .catch(() => DEFAULTS)
  return pending
}

/** Languages to offer. One that is already selected stays listed even if the admin hid it later. */
export function useLanguages(selected: string[] = []) {
  const [hidden, setHidden] = useState<string[]>([])
  useEffect(() => {
    let alive = true
    void loadLanguageSettings().then((s) => alive && setHidden(s.hidden))
    return () => {
      alive = false
    }
  }, [])
  return LANGUAGES.filter((l) => !hidden.includes(l.code) || selected.includes(l.code))
}
