import { useEffect, useRef, useState } from 'react'
import { useBrowserCaptions, type SpeechStatus } from '@/hooks/useBrowserCaptions'
import { loadLanguageSettings } from '@/hooks/useLanguages'
import { serverSpeechReady, useServerCaptions } from '@/hooks/useServerCaptions'

export type { SpeechStatus }

type Engine = 'server' | 'browser'

// The server's speech model is strong in English and Hindi; the browser recognizer knows the other languages better.
const SERVER_LANGS = new Set(['en', 'hi'])
const serverSpeaks = async (lang: string) => {
  const base = lang.trim().toLowerCase().split('-')[0]
  return !base || (SERVER_LANGS.has(base) && (await loadLanguageSettings()).ownServer.includes(base))
}

/**
 * Speech to text for the whole app. The speech server is the main engine; the browser's own
 * recognizer takes over when the server is not set up, is down, or does not know the language.
 */
export function useSpeechCaptions({
  enabled,
  onFinal,
  lang,
}: {
  enabled: boolean
  onFinal: (payload: { text: string; startMs: number; endMs: number }) => Promise<void> | void
  lang?: string
}) {
  const [engine, setEngineState] = useState<Engine>('browser')
  const engineRef = useRef<Engine>('browser')
  const [serverReady, setServerReady] = useState(false)
  const langRef = useRef('en-US')

  const setEngine = (e: Engine) => {
    engineRef.current = e
    setEngineState(e)
  }

  const browser = useBrowserCaptions({ enabled, onFinal, lang })
  const browserRef = useRef(browser)
  browserRef.current = browser

  const server = useServerCaptions({
    onFinal,
    onUnavailable: () => void switchToBrowser(),
  })
  const serverRef = useRef(server)
  serverRef.current = server
  const switchingRef = useRef(false)

  // Checked ahead of time, so pressing the mic button does not have to wait for it.
  useEffect(() => {
    if (!enabled) return
    let alive = true
    void serverSpeechReady().then((ok) => alive && setServerReady(ok))
    return () => {
      alive = false
    }
  }, [enabled])

  const switchToBrowser = async () => {
    if (engineRef.current !== 'server' || switchingRef.current) return
    if (!browserRef.current.isSupported) {
      serverRef.current.setError('Speech recognition is slow right now. Some words may be missing.')
      return
    }
    switchingRef.current = true
    try {
      // The server hook still finishes phrases already recorded; it is not awaited here because
      // this runs from inside its own queue.
      serverRef.current.pause()
      setEngine('browser')
      await browserRef.current.start(langRef.current)
    } finally {
      switchingRef.current = false
    }
  }

  const start = async (overrideLang?: string, { detect = false }: { detect?: boolean } = {}) => {
    if (!enabled) return
    const wanted = (overrideLang || lang || '').trim() || 'en-US'
    langRef.current = wanted
    const useServer = (detect || (await serverSpeaks(wanted))) && (await serverSpeechReady())
    if (useServer) {
      if (serverRef.current.status !== 'idle') await serverRef.current.stop()
      setEngine('server')
      try {
        await serverRef.current.start(detect ? '' : wanted)
      } catch (err) {
        const denied = err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'NotFoundError')
        if (denied || !browserRef.current.isSupported) {
          serverRef.current.setError(denied ? 'The microphone is blocked or missing. Allow it in your browser and try again.' : 'The microphone could not be started.')
          return
        }
        setEngine('browser')
        await browserRef.current.start(wanted)
      }
      return
    }
    setEngine('browser')
    await browserRef.current.start(wanted)
  }

  const restart = async (overrideLang?: string) => {
    if (!enabled) return
    const wanted = (overrideLang || lang || '').trim() || 'en-US'
    langRef.current = wanted
    if (engineRef.current === 'browser') return browserRef.current.restart(wanted)
    if ((await serverSpeaks(wanted)) || !browserRef.current.isSupported) serverRef.current.setLang(wanted)
    else await switchToBrowser()
  }

  const active = engine === 'server' ? server : browser

  return {
    isSupported: browser.isSupported || serverReady,
    status: active.status,
    interim: active.interim,
    micLevel: active.micLevel,
    error: active.error,
    setError: active.setError,
    start,
    restart,
    pause: () => (engineRef.current === 'server' ? serverRef : browserRef).current.pause(),
    resume: () => (engineRef.current === 'server' ? serverRef : browserRef).current.resume(),
    stop: async () => {
      // After a mid-sentence switch both may hold words that still have to be delivered.
      await Promise.all([serverRef.current.stop(), browserRef.current.stop()])
    },
    /** performance.now() of the latest speech heard, or null when the engine only reports words. */
    lastVoiceAt: () => (engineRef.current === 'server' ? serverRef.current.lastVoiceAt() : null),
    isTranscribing: () => serverRef.current.isTranscribing(),
  }
}
