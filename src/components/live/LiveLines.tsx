import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { HighlightedText } from '@/components/live/LiveCanvas'
import { cn } from '@/lib/utils'

/** The conversation: what was said, with its translation right below it. */
export default function LiveLines({
  lines,
  interim,
  showTranslation,
  translatingIds,
  highlightRisks,
}: {
  lines: Array<{ id: string; text: string; translation: string }>
  interim: string
  showTranslation: boolean
  translatingIds: Record<string, true>
  highlightRisks: boolean
}) {
  const { t } = useTranslation()
  const endRef = useRef<HTMLDivElement | null>(null)
  const lastTranslation = lines[lines.length - 1]?.translation

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [lines.length, interim, lastTranslation])

  return (
    <div className="mx-auto w-full max-w-3xl px-6 pb-64 pt-8">
      <div className="space-y-8">
        {lines.map((l) => (
          <div key={l.id} className="border-l-2 border-neutral-200 pl-5 dark:border-neutral-800">
            <div className={cn(showTranslation ? 'text-lg text-neutral-500 dark:text-neutral-400' : 'text-2xl text-black dark:text-white md:text-3xl')}>
              <HighlightedText text={l.text} enabled={highlightRisks} />
            </div>
            {showTranslation ? (
              <div className="mt-2 text-2xl leading-snug text-black dark:text-white md:text-4xl">
                {l.translation ? (
                  <HighlightedText text={l.translation} enabled={highlightRisks} />
                ) : translatingIds[l.id] ? (
                  <span className="animate-pulse text-neutral-400 dark:text-neutral-500">{t('live.status.translating')}</span>
                ) : (
                  <span className="text-base text-neutral-500 dark:text-neutral-400">{t('live.notTranslated')}</span>
                )}
              </div>
            ) : null}
          </div>
        ))}
        {interim ? <div className="animate-pulse pl-5 text-lg text-neutral-500 dark:text-neutral-400">{interim}</div> : null}
      </div>
      <div ref={endRef} className="scroll-mb-64" />
    </div>
  )
}
