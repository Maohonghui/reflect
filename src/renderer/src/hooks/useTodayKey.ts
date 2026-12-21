import { useEffect, useState } from 'react'
import { currentTodayKey } from '../lib/format'

/** Today's local date key, refreshed automatically when the app stays open past midnight. */
export function useTodayKey(): string {
  const [today, setToday] = useState(currentTodayKey)
  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = currentTodayKey()
      setToday((previous) => (previous === next ? previous : next))
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [])
  return today
}
