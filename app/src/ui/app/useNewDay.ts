import { useEffect, useRef } from 'react'
import { isoDay } from '../../domain/words'

/** How often to look at the date, in ms. */
const LOOK = 60_000

/**
 * Says when the day shown is over: at midnight, and on coming back to the app on a later day. It looks every minute
 * rather than wait for midnight once, since a timer stands still while the computer sleeps.
 */
export function useNewDay(shown: string, onNewDay: () => void): void {
  const now = useRef(onNewDay)
  now.current = onNewDay
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const look = (): void => {
      if (isoDay(new Date()) !== shown) now.current()
    }
    const wait = (): void => {
      const midnight = new Date().setHours(24, 0, 0, 0)
      timer = setTimeout(
        () => {
          look()
          wait()
        },
        Math.min(LOOK, midnight - Date.now()),
      )
    }
    wait()
    document.addEventListener('visibilitychange', look)
    window.addEventListener('focus', look)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', look)
      window.removeEventListener('focus', look)
    }
  }, [shown])
}
