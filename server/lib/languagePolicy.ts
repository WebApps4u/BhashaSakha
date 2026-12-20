// Which AI serves each language. Set on the admin "Languages" page (app_settings, key "ai.languages").
// macmini = the owner's own server first, the cloud as backup; cloud = cloud only; off = hidden from the pickers.

type SupabaseLike = { from: (table: string) => any }

export type LanguageEngine = 'macmini' | 'cloud' | 'off'
export type LanguagePolicy = Record<string, LanguageEngine>

export const LANGUAGE_SETTINGS_KEY = 'ai.languages'
const DEFAULTS: LanguagePolicy = { en: 'macmini', hi: 'macmini' }

export const baseLang = (code: string) => code.trim().toLowerCase().split('-')[0]

/** Unknown values are ignored; a language that is not listed uses the cloud. English can never be hidden. */
export const parseLanguagePolicy = (value: unknown): LanguagePolicy => {
  const out: LanguagePolicy = { ...DEFAULTS }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [code, engine] of Object.entries(value as Record<string, unknown>)) {
      if (engine === 'macmini' || engine === 'cloud' || engine === 'off') out[baseLang(code)] = engine
    }
  }
  if (out.en === 'off') out.en = 'cloud'
  return out
}

let cache: { at: number; value: LanguagePolicy } | null = null
const TTL_MS = 20_000

export const getLanguagePolicy = async (supabase: SupabaseLike | null): Promise<LanguagePolicy> => {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value
  if (supabase) {
    try {
      const { data, error } = await supabase.from('app_settings').select('value').eq('key', LANGUAGE_SETTINGS_KEY).maybeSingle()
      if (!error) {
        cache = { at: Date.now(), value: parseLanguagePolicy((data as any)?.value) }
        return cache.value
      }
    } catch {
      // keep the last known settings
    }
  }
  return cache?.value ?? DEFAULTS
}

export const usesMacMini = (policy: LanguagePolicy, lang: string) => policy[baseLang(lang)] === 'macmini'
