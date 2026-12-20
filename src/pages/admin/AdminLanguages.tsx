import { useEffect, useState } from 'react'
import { Save } from 'lucide-react'
import { adminApi } from '@/lib/adminApi'
import { LANGUAGES } from '@/utils/languages'

type Engine = 'macmini' | 'cloud' | 'off'
const SETTINGS_KEY = 'ai.languages'
const TESTED = new Set(['en', 'hi'])
const defaultEngine = (code: string): Engine => (TESTED.has(code) ? 'macmini' : 'cloud')

const toDraft = (value: unknown): Record<string, Engine> =>
  Object.fromEntries(
    LANGUAGES.map((l) => {
      const saved = (value as Record<string, unknown> | null)?.[l.code]
      return [l.code, saved === 'macmini' || saved === 'cloud' || saved === 'off' ? saved : defaultEngine(l.code)]
    }),
  )

export default function AdminLanguages() {
  const [draft, setDraft] = useState<Record<string, Engine> | null>(null)
  const [saved, setSaved] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      try {
        const r = await adminApi<{ settings: Array<{ key: string; value: unknown }> }>('/settings')
        const d = toDraft(r.settings.find((s) => s.key === SETTINGS_KEY)?.value)
        setDraft(d)
        setSaved(JSON.stringify(d))
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not load the settings')
      }
    })()
  }, [])

  const dirty = !!draft && JSON.stringify(draft) !== saved

  const save = async () => {
    if (!draft) return
    setSaving(true)
    setError(null)
    try {
      await adminApi(`/settings/${SETTINGS_KEY}`, { method: 'PUT', body: { value: draft } })
      setSaved(JSON.stringify(draft))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="max-w-2xl">
          <h1 className="text-lg font-semibold">Languages</h1>
          <p className="mt-1 text-sm text-slate-600">
            Choose who handles each language. <b>Mac mini</b> is free and does not use up a user&apos;s monthly limit; Gemini steps in
            when it is down or its answer fails the safety check. <b>Gemini</b> counts towards the limit. <b>Hidden</b> removes the
            language from the app&apos;s lists.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void save()}
          disabled={!dirty || saving}
          className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800 disabled:opacity-40"
        >
          <Save className="h-4 w-4" />
          {saving ? 'Saving…' : dirty ? 'Save changes' : 'Saved'}
        </button>
      </div>

      {error ? <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</div> : null}

      {!draft && !error ? <div className="h-40 animate-pulse rounded-2xl bg-slate-100" /> : null}
      {draft ? (
        <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white shadow-sm">
          {LANGUAGES.map((l) => (
            <li key={l.code} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-slate-900">{l.label}</div>
                {TESTED.has(l.code) ? (
                  <div className="text-xs text-emerald-700">Text and voice work on the Mac mini</div>
                ) : draft[l.code] === 'macmini' ? (
                  <div className="text-xs text-amber-700">Not tested on the Mac mini: may be wrong. Voice still uses the cloud or the browser.</div>
                ) : null}
              </div>
              <select
                aria-label={`Who handles ${l.label}`}
                value={draft[l.code]}
                onChange={(e) => setDraft({ ...draft, [l.code]: e.target.value as Engine })}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="macmini">Mac mini</option>
                <option value="cloud">Gemini</option>
                {l.code !== 'en' ? <option value="off">Hidden</option> : null}
              </select>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-xs text-slate-500">Changes reach the app within about a minute. People with the app already open see them after a refresh.</p>
    </div>
  )
}
