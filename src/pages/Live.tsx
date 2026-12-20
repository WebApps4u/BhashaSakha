import { useMemo, useState, useSyncExternalStore } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { useAuthStore } from '@/store/authStore'
import { useSpeechCaptions } from '@/hooks/useSpeechCaptions'
import { useLanguageDetector } from '@/hooks/useLanguageDetector'
import { useServiceDown } from '@/hooks/useServiceStatus'
import { getLanguageLabel } from '@/utils/languages'
import { isSpeaking, onSpeakingChange } from '@/utils/tts'
import { liveStatus } from '@/lib/liveStatus'
import { LiveLanguages, LiveOptions, type LiveMode } from '@/components/live/LiveHeader'
import LiveLines from '@/components/live/LiveLines'
import LiveControls from '@/components/live/LiveControls'
import LiveShareModal from '@/components/live/LiveShareModal'
import LiveSettingsModal from '@/components/live/LiveSettingsModal'
import { useLiveController } from '@/hooks/useLiveController'
import { useTranslation } from 'react-i18next'
import { useSettingsStore } from '@/store/settingsStore'
import { DEFAULT_LIVE_PATH, getLiveSection, type LiveSection } from '@/lib/liveSections'

export default function Live() {
  const { category } = useParams()
  const section = getLiveSection(category)
  if (!section) return <Navigate to={DEFAULT_LIVE_PATH} replace />
  if (section.id === 'interview') return <Navigate to={section.path} replace />

  return <LiveWorkspace section={section} />
}

function LiveWorkspace({ section }: { section: LiveSection }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { user, isReady } = useAuthStore()

  const [mode, setMode] = useState<LiveMode>('translate')
  const [privacy, setPrivacy] = useState<'private' | 'shareable'>('private')

  const sessionMode = section.id

  const [sourceLang, setSourceLang] = useState('en')
  const [targetLang, setTargetLang] = useState('hi')
  const [targetLangs, setTargetLangs] = useState<string[]>(['hi'])

  const [speakerLabel, setSpeakerLabel] = useState('Speaker 1')
  const ttsEnabled = useSettingsStore((s) => s.ttsEnabled)
  const setTtsEnabled = useSettingsStore((s) => s.setTtsEnabled)
  const [ttsLang, setTtsLang] = useState('hi')

  const [showSettings, setShowSettings] = useState(false)
  const [showShare, setShowShare] = useState(false)
  const [busy, setBusy] = useState<'starting' | 'stopping' | null>(null)

  const isTranslateOn = mode === 'translate'
  const speechLang = useMemo(() => (sourceLang === 'auto' ? 'en-US' : sourceLang), [sourceLang])

  const live = useLiveController({
    userId: user?.id ?? null,
    privacy,
    sourceLang,
    sessionMode,
    isTranslateOn,
    targetLangs,
    speakerLabel,
    ttsEnabled,
    ttsLang,
  })

  const detector = useLanguageDetector()

  const [autoDetectLockedLang, setAutoDetectLockedLang] = useState<string | null>(null)

  const speech = useSpeechCaptions({
    enabled: !!user,
    lang: speechLang,
    onFinal: async (payload) => {
      if (sourceLang !== 'auto') {
        await live.onFinal(payload)
        return
      }

      if (autoDetectLockedLang) {
        await live.onFinal(payload)
        return
      }

      const { language, error } = await detector.detectFromText(payload.text)
      if (!language) {
        if (error) live.setError(error)
        await live.onFinal(payload)
        return
      }

      setAutoDetectLockedLang(language)
      setSourceLang(language)

      await live.onFinal(payload)
      await speech.restart(language)
    },
  })

  const lines = useMemo(
    () =>
      live.segments
        .slice()
        .sort((a, b) => a.seq - b.seq)
        .map((s) => {
          const rows = live.translationsBySegmentId[s.id] ?? []
          return { id: s.id, text: s.text, translation: (rows.find((r) => r.target_lang === targetLang) ?? rows[0])?.text ?? '' }
        }),
    [live.segments, live.translationsBySegmentId, targetLang],
  )

  const editorHref = live.sessionId ? `/session/${live.sessionId}` : null
  const canShare = !!live.sessionId && privacy === 'shareable'

  const toggleSpeech = async () => {
    if (speech.status === 'idle') {
      live.setError(null)
      setAutoDetectLockedLang(null)
      if (sourceLang === 'auto') {
        await speech.start('en-IN', { detect: true })
      } else {
        await speech.start()
      }
      return
    }

    if (speech.status === 'paused') {
      live.setError(null)
      await speech.resume()
      return
    }

    if (speech.status === 'listening') {
      await speech.stop()
      await live.endSession()
    }
  }

  const primaryAction = async () => {
    if (!isReady || busy) return
    if (!user) {
      navigate('/login')
      return
    }
    setBusy(speech.status === 'listening' ? 'stopping' : 'starting')
    try {
      await toggleSpeech()
    } finally {
      setBusy(null)
    }
  }

  const swap = () => {
    if (sourceLang === 'auto') return
    const a = sourceLang
    const b = targetLang
    setSourceLang(b)
    setTargetLang(a)
    setTargetLangs((prev) => {
      const rest = prev.filter((x) => x !== b)
      return Array.from(new Set([a, ...rest]))
    })
    setTtsLang(a)
  }

  const speaking = useSyncExternalStore(onSpeakingChange, isSpeaking)
  const down = useServiceDown(live.error)

  const isListening = speech.status === 'listening'
  const lastVoiceAt = speech.lastVoiceAt()
  const statusKey = liveStatus({
    signedIn: !isReady || !!user,
    supported: speech.isSupported,
    busy,
    status: speech.status,
    detecting: detector.isDetecting,
    hearing: lastVoiceAt == null ? !!speech.interim : lastVoiceAt > 0 && performance.now() - lastVoiceAt < 600,
    speaking,
    writing: speech.isTranscribing(),
    translating: Object.keys(live.translatingIds).length > 0,
  })

  // Before the first words the button is in the middle of the page; after that it stays at the bottom.
  const hasConversation = isListening || speech.status === 'paused' || lines.length > 0
  const problem = down ? null : (live.error ?? speech.error)

  const controls = (
    <LiveControls
      status={speech.status}
      statusKey={statusKey}
      busy={busy != null || detector.isDetecting}
      disabled={!isReady || (!!user && !speech.isSupported)}
      floating={hasConversation}
      onPrimary={() => void primaryAction()}
      onPause={speech.pause}
    />
  )
  const languages = (
    <LiveLanguages
      translate={isTranslateOn}
      sourceLang={sourceLang}
      // Choosing the other side's language means: turn it around.
      onSourceLang={(v) => (v === targetLang ? swap() : setSourceLang(v))}
      targetLang={targetLang}
      onTargetLang={(v) => {
        if (v === sourceLang) return swap()
        setTargetLang(v)
        setTargetLangs((prev) => [v, ...prev.filter((x) => x !== v)])
        setTtsLang(v)
      }}
      onSwap={swap}
    />
  )
  const options = (
    <LiveOptions
      mode={mode}
      onMode={setMode}
      privacy={privacy}
      onPrivacy={setPrivacy}
      voiceOn={ttsEnabled}
      onVoice={setTtsEnabled}
      canShare={canShare}
      onOpenShare={() => setShowShare(true)}
      editorHref={editorHref}
      onSettings={() => setShowSettings(true)}
    />
  )

  return (
    <div className="relative min-h-[calc(100dvh-70px)] bg-white dark:bg-black">
      {down || problem ? (
        <div className="mx-auto max-w-xl px-6 pt-6">
          <div
            role="alert"
            className={
              down
                ? 'rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-base text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100'
                : 'rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-base text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-100'
            }
          >
            {down ? (
              <>
                <div className="font-medium">{t('live.downTitle')}</div>
                <div className="mt-0.5 text-sm">{t('live.downText')}</div>
              </>
            ) : (
              problem
            )}
          </div>
        </div>
      ) : null}

      {hasConversation ? (
        <>
          <div className="space-y-5 border-b border-neutral-200 px-6 py-5 dark:border-neutral-800">
            {isListening ? (
              <div className="text-center text-base font-medium text-neutral-700 dark:text-neutral-300">
                {isTranslateOn ? `${sourceLang === 'auto' ? t('live.autoDetect') : getLanguageLabel(sourceLang)} → ${getLanguageLabel(targetLang)}` : getLanguageLabel(sourceLang)}
              </div>
            ) : (
              <>
                {languages}
                {options}
              </>
            )}
          </div>
          <LiveLines
            lines={lines}
            interim={speech.interim}
            showTranslation={isTranslateOn}
            translatingIds={live.translatingIds}
            highlightRisks={sessionMode === 'banking'}
          />
          {controls}
        </>
      ) : (
        <div className="mx-auto flex max-w-2xl flex-col gap-9 px-6 py-10 sm:py-14">
          <div className="text-center">
            <h1 className="text-3xl font-medium tracking-tight text-black dark:text-white sm:text-4xl">
              {section.id === 'general' ? t('live.simpleTitle') : t(`live.sections.${section.id}.title`, { defaultValue: section.title })}
            </h1>
            <p className="mt-2 text-base text-neutral-600 dark:text-neutral-400">
              {section.id === 'general' ? t('live.simpleSubtitle') : t(`live.sections.${section.id}.description`, { defaultValue: section.description })}
            </p>
          </div>
          {languages}
          {controls}
          {options}
        </div>
      )}

      <LiveShareModal open={showShare} shareUrl={live.shareUrl} onClose={() => setShowShare(false)} />
      <LiveSettingsModal
        open={showSettings}
        speakerLabel={speakerLabel}
        onSpeakerLabel={setSpeakerLabel}
        targetLang={targetLang}
        onTargetLang={(v) => {
          setTargetLang(v)
          setTargetLangs((prev) => [v, ...prev.filter((x) => x !== v)])
        }}
        targetLangs={targetLangs}
        onTargetLangs={setTargetLangs}
        ttsEnabled={ttsEnabled}
        onTtsEnabled={setTtsEnabled}
        ttsLang={ttsLang}
        onTtsLang={setTtsLang}
        editorHref={editorHref}
        onClose={() => setShowSettings(false)}
      />

    </div>
  )
}
