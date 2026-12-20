import { Loader2, Mic, Pause, Square } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpeechStatus } from '@/hooks/useSpeechCaptions'
import type { LiveStatusKey } from '@/lib/liveStatus'
import { cn } from '@/lib/utils'

const SLOW_MS = 8000
const WORKING: LiveStatusKey[] = ['starting', 'detecting', 'writing', 'translating', 'finishing']

/** The one big button, and a line that always says what the app is doing. */
export default function LiveControls({
  status,
  statusKey,
  busy,
  disabled,
  floating,
  onPrimary,
  onPause,
}: {
  status: SpeechStatus
  statusKey: LiveStatusKey
  busy: boolean
  disabled: boolean
  /** At the bottom of the screen, below the conversation. */
  floating: boolean
  onPrimary: () => void
  onPause: () => void
}) {
  const { t } = useTranslation()
  const listening = status === 'listening'
  const working = WORKING.includes(statusKey)

  const [slow, setSlow] = useState(false)
  useEffect(() => {
    setSlow(false)
    if (!working) return
    const timer = window.setTimeout(() => setSlow(true), SLOW_MS)
    return () => window.clearTimeout(timer)
  }, [statusKey, working])

  const action = listening ? t('live.stop') : status === 'paused' ? t('live.resume') : t('live.tapToSpeak')

  return (
    <div
      className={cn(
        'flex flex-col items-center gap-4',
        floating && 'fixed inset-x-0 bottom-0 z-30 border-t border-neutral-200 bg-white/95 px-6 pb-6 pt-4 backdrop-blur dark:border-neutral-800 dark:bg-black/95',
      )}
    >
      <div className={cn('flex flex-col items-center gap-4', floating ? 'order-1' : 'order-2')}>
        <div role="status" aria-live="polite" className="min-h-[3.25rem] text-center">
          <div className="flex items-center justify-center gap-2 text-lg font-medium text-black dark:text-white">
            {listening && !working ? <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-600" /> : null}
            {t(`live.status.${statusKey}`)}
          </div>
          <div className="mt-0.5 text-sm text-neutral-600 dark:text-neutral-400">{slow ? t('live.status.slow') : t(`live.statusHint.${statusKey}`, { defaultValue: '' })}</div>
        </div>
      </div>

      <div className={cn('grid grid-cols-[3.5rem_auto_3.5rem] items-center gap-6', floating ? 'order-2' : 'order-1')}>
        <div />
        <button
          type="button"
          onClick={onPrimary}
          disabled={disabled || busy}
          aria-label={action}
          className={cn(
            'relative flex items-center justify-center rounded-full text-white shadow-lg transition focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-neutral-400 disabled:cursor-not-allowed disabled:opacity-50',
            floating ? 'h-20 w-20' : 'h-36 w-36',
            listening ? 'bg-red-600 hover:bg-red-700' : 'bg-black hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200',
          )}
        >
          {busy ? (
            <Loader2 className={cn('animate-spin', floating ? 'h-8 w-8' : 'h-12 w-12')} />
          ) : listening ? (
            <Square className="h-7 w-7 fill-current" />
          ) : (
            <Mic className={floating ? 'h-8 w-8' : 'h-14 w-14'} />
          )}
        </button>
        {listening ? (
          <button
            type="button"
            onClick={onPause}
            disabled={busy}
            aria-label={t('live.pause')}
            title={t('live.pause')}
            className="flex h-14 w-14 items-center justify-center rounded-full border border-neutral-300 text-black transition hover:bg-neutral-100 dark:border-neutral-700 dark:text-white dark:hover:bg-neutral-900"
          >
            <Pause className="h-6 w-6" />
          </button>
        ) : (
          <div />
        )}
      </div>
      {floating && statusKey !== 'ready' ? <div className="order-3 -mt-2 text-sm text-neutral-600 dark:text-neutral-400">{action}</div> : null}
    </div>
  )
}
