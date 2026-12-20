import { useEffect, useState } from 'react'
import { LANGUAGES } from '@/utils/languages'

/** `cloud` false: only the languages of the owner's own server can be translated. */
type LanguageSettings = { hidden: string[]; ownServer: string[]; cloud: boolean }
const DEFAULTS: LanguageSettings = { hidden: [], ownServer: ['en', 'hi'], cloud: true }

let pending: Promise<LanguageSettings> | null = null
/** The admin's language settings, loaded once per page load. Never throws. */
export const loadLanguageSettings = () => {
  pending ??= fetch('/api/languages')
    .then(async (res) => {
      const json = (await res.json()) as { hidden?: unknown; own_server?: unknown; cloud?: unknown }
      const list = (v: unknown, fallback: string[]) => (Array.isArray(v) ? v.map(String) : fallback)
      return res.ok ? { hidden: list(json.hidden, []), ownServer: list(json.own_server, DEFAULTS.ownServer), cloud: json.cloud !== false } : DEFAULTS
    })
    .catch(() => DEFAULTS)
  return pending
}

/** Languages to offer. One that is already selected stays listed even if the admin hid it later. */
export function useLanguages(selected: string[] = []) {
  const [settings, setSettings] = useState<LanguageSettings>(DEFAULTS)
  useEffect(() => {
    let alive = true
    void loadLanguageSettings().then((s) => alive && setSettings(s))
    return () => {
      alive = false
    }
  }, [])
  return LANGUAGES.filter(
    (l) => selected.includes(l.code) || (!settings.hidden.includes(l.code) && (settings.cloud || settings.ownServer.includes(l.code))),
  )
}
