import { ArrowLeftRight, ChevronDown, ExternalLink, Settings, Share2, Volume2, VolumeX } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useLanguages } from '@/hooks/useLanguages'
import { cn } from '@/lib/utils'

export type LiveMode = 'transcribe' | 'translate'

function LangSelect({ label, value, onChange, allowAuto }: { label: string; value: string; onChange: (value: string) => void; allowAuto?: boolean }) {
  const { t } = useTranslation()
  const languages = useLanguages([value])
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-center text-sm text-neutral-600 dark:text-neutral-400">{label}</span>
      <span className="relative block">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-14 w-full appearance-none truncate rounded-xl border border-neutral-300 bg-white pl-3 pr-9 text-center text-lg font-medium text-black outline-none transition-colors hover:border-black focus-visible:border-black focus-visible:ring-2 focus-visible:ring-neutral-400 dark:border-neutral-700 dark:bg-black dark:text-white dark:hover:border-white"
        >
          {allowAuto ? <option value="auto">{t('live.autoDetect')}</option> : null}
          {languages.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
        <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
      </span>
    </label>
  )
}

/** The languages: the only choice most people ever make here. */
export function LiveLanguages({
  translate,
  sourceLang,
  onSourceLang,
  targetLang,
  onTargetLang,
  onSwap,
}: {
  translate: boolean
  sourceLang: string
  onSourceLang: (value: string) => void
  targetLang: string
  onTargetLang: (value: string) => void
  onSwap: () => void
}) {
  const { t } = useTranslation()
  if (!translate) {
    return (
      <div className="mx-auto w-full max-w-xs">
        <LangSelect label={t('live.iSpeak')} value={sourceLang} onChange={onSourceLang} allowAuto />
      </div>
    )
  }
  return (
    <div className="mx-auto grid w-full max-w-xl grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-3">
      <LangSelect label={t('live.iSpeak')} value={sourceLang} onChange={onSourceLang} allowAuto />
      <button
        type="button"
        onClick={onSwap}
        disabled={sourceLang === 'auto'}
        aria-label={t('live.swap')}
        title={t('live.swap')}
        className="flex h-14 w-14 items-center justify-center rounded-full border border-neutral-300 text-black transition hover:border-black hover:bg-black hover:text-white disabled:opacity-30 dark:border-neutral-700 dark:text-white dark:hover:bg-white dark:hover:text-black"
      >
        <ArrowLeftRight className="h-5 w-5" />
      </button>
      <LangSelect label={t('live.translateTo')} value={targetLang} onChange={onTargetLang} />
    </div>
  )
}

function Choice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={title}>
      <div className="mb-2 text-sm font-medium text-black dark:text-white">{title}</div>
      <div className="grid gap-2 sm:grid-cols-2">{children}</div>
    </div>
  )
}

function Option({ active, label, hint, onClick }: { active: boolean; label: string; hint: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'rounded-xl border px-4 py-3 text-left transition',
        active ? 'border-black bg-neutral-100 dark:border-white dark:bg-neutral-900' : 'border-neutral-200 hover:border-neutral-400 dark:border-neutral-800 dark:hover:border-neutral-600',
      )}
    >
      <span className="block text-base font-medium text-black dark:text-white">{label}</span>
      <span className="mt-0.5 block text-sm text-neutral-600 dark:text-neutral-400">{hint}</span>
    </button>
  )
}

const pill =
  'inline-flex min-h-11 items-center gap-2 rounded-full border border-neutral-300 px-4 text-sm font-medium text-black transition hover:border-black disabled:opacity-40 dark:border-neutral-700 dark:text-white dark:hover:border-white'

/** The voice switch, and everything else behind "More". */
export function LiveOptions({
  mode,
  onMode,
  privacy,
  onPrivacy,
  voiceOn,
  onVoice,
  canShare,
  onOpenShare,
  editorHref,
  onSettings,
}: {
  mode: LiveMode
  onMode: (mode: LiveMode) => void
  privacy: 'private' | 'shareable'
  onPrivacy: (privacy: 'private' | 'shareable') => void
  voiceOn: boolean
  onVoice: (on: boolean) => void
  canShare: boolean
  onOpenShare: () => void
  editorHref: string | null
  onSettings: () => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <div className="mx-auto w-full max-w-xl">
      <div className="flex flex-wrap items-center justify-center gap-3">
        {mode === 'translate' ? (
          <button type="button" aria-pressed={voiceOn} onClick={() => onVoice(!voiceOn)} className={pill}>
            {voiceOn ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5 text-neutral-500" />}
            {voiceOn ? t('live.voiceOn') : t('live.voiceOff')}
          </button>
        ) : null}
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={pill}>
          {t('live.more')}
          <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} />
        </button>
      </div>

      {open ? (
        <div className="mt-4 space-y-5 rounded-2xl border border-neutral-200 p-5 text-left dark:border-neutral-800">
          <Choice title={t('live.whatToDo')}>
            <Option active={mode === 'translate'} label={t('live.translate')} hint={t('live.translateHint')} onClick={() => onMode('translate')} />
            <Option active={mode === 'transcribe'} label={t('live.writeOnly')} hint={t('live.writeOnlyHint')} onClick={() => onMode('transcribe')} />
          </Choice>
          <Choice title={t('live.whoCanSee')}>
            <Option active={privacy === 'private'} label={t('live.private')} hint={t('live.privateHint')} onClick={() => onPrivacy('private')} />
            <Option active={privacy === 'shareable'} label={t('live.shareable')} hint={t('live.shareableHint')} onClick={() => onPrivacy('shareable')} />
          </Choice>
          <div className="flex flex-wrap gap-3">
            {privacy === 'shareable' ? (
              <button type="button" onClick={onOpenShare} disabled={!canShare} className={pill}>
                <Share2 className="h-4 w-4" />
                {t('live.share')}
              </button>
            ) : null}
            {editorHref ? (
              <Link to={editorHref} className={pill}>
                <ExternalLink className="h-4 w-4" />
                {t('live.openEditor')}
              </Link>
            ) : null}
            <button type="button" onClick={onSettings} className={pill}>
              <Settings className="h-4 w-4" />
              {t('settings.title')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
