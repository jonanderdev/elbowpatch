import { useCallback, useEffect, useRef } from 'react'
import type { Deps } from '../../domain/pieces'
import type { WriterLock } from '../../domain/ports'
import { type Opened, startsFrom } from '../page/fields'
import { unsaved, useUnsaved } from '../stores/unsaved'
import { openAt } from './openAt'
import { type SettleSeams, settleAside } from './settle'

/** How soon words put aside are tried again while any wait, in ms: so they are settled once storage works again. */
const AGAIN = 5000

/** One round of trying again. `onSettled`: it stored or kept some, in the round or later than the round waits. */
export async function settleRound(seams: SettleSeams, onSettled: () => void): Promise<void> {
  let some = false
  let over = false
  await settleAside({
    ...seams,
    settled() {
      // One that lands after the round stopped waiting for it says so by itself.
      if (over) onSettled()
      else some = true
    },
  })
  over = true
  if (some) onSettled()
}

/**
 * Settling words put aside while the app runs (0020, settle.ts): again and again while any wait, and for a section
 * before it opens or is reshaped. The launch settles them itself, before this starts (settleLastSession).
 */
export function useSettling(o: {
  deps: Deps
  lock: WriterLock
  /** Not while the app starts. */
  ready: boolean
  /** Whether this window holds the piece right now. */
  holds(pieceId: string): boolean
  /** A round that tries again stored or kept some: what the library shows may have changed, a piece new to it too. */
  onSettled?(): void
}): {
  /** Settles what is put aside, for these sections or for all, as far as it can be. Never throws. */
  settle(sectionIds?: string[]): Promise<void>
  /** Reads a piece to open (openAt), with what is put aside for that section settled first. */
  open(pieceId: string, wanted?: string): Promise<Opened | null>
} {
  const now = useRef(o)
  now.current = o
  const settle = useCallback(
    (sectionIds?: string[]) => settleAside({ deps: now.current.deps, lock: now.current.lock, holds: (id) => now.current.holds(id) }, sectionIds),
    [],
  )
  const open = useCallback(
    async (pieceId: string, wanted?: string) => {
      const { deps } = now.current
      let found = await openAt(deps, pieceId, wanted)
      const waiting = found ? unsaved.waitingIn(found.piece, found.sectionId) : []
      if (waiting.length === 0) return found
      // Only what someone else left: a page open here settles its own by saving.
      if (waiting.some((u) => !unsaved.ofOpenPage(u))) {
        await settle([...new Set(waiting.map((u) => u.sectionId))])
        found = await openAt(deps, pieceId, wanted)
      }
      // What could not be settled, or is this window's own, starts the page if it was written from what is stored.
      const aside = found && startsFrom(found, await unsaved.openElsewhere())
      return found && aside ? { ...found, aside } : found
    },
    [settle],
  )

  const aside = useUnsaved()
  const waiting = o.ready && aside.some((u) => !u.odd)
  useEffect(() => {
    if (!waiting) return
    let going = false
    const again = setInterval(() => {
      if (going) return
      going = true
      const { deps, lock } = now.current
      void settleRound({ deps, lock, holds: (id) => now.current.holds(id) }, () => now.current.onSettled?.()).finally(() => {
        going = false
      })
    }, AGAIN)
    return () => clearInterval(again)
  }, [waiting])

  return { settle, open }
}
