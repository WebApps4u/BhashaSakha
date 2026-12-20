import { useCallback, useEffect, useRef, useState } from 'react'

const RECHECK_MS = 30_000

/**
 * True while translation is out of service. Checked when the page opens and after a failed translation
 * (`recheckOn` changes); while it is down, every half minute, so the notice goes away by itself.
 */
export function useServiceDown(recheckOn: unknown) {
  const [down, setDown] = useState(false)
  const alive = useRef(true)

  const check = useCallback(async () => {
    try {
      const json = (await (await fetch('/api/health/ai')).json()) as { can_translate?: boolean }
      if (alive.current) setDown(json.can_translate === false)
    } catch {
      // Not reachable from here (for example no internet): that is not the service being down.
    }
  }, [])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    void check()
  }, [check, recheckOn])

  useEffect(() => {
    if (!down) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void check()
    }, RECHECK_MS)
    return () => window.clearInterval(timer)
  }, [check, down])

  return down
}
