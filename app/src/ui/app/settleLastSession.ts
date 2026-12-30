import { joinNeverJoined, withNeverJoined } from '../../domain/neverJoined'
import { type Deps, recover } from '../../domain/pieces'
import type { WriterLock } from '../../domain/ports'
import { unsaved } from '../stores/unsaved'
import { settleAside } from './settle'
import { replayNames } from './storeNames'

/**
 * At launch (0010): text a crash left in working copies, then words put aside, then chapters and days that never
 * joined their piece, then new names.
 */
export async function settleLastSession(deps: Deps, lock: WriterLock): Promise<void> {
  try {
    await recover(deps)
  } catch {
    // Nothing to recover is not a reason to stop; a store that cannot open shows on the first save.
  }
  await settleAside({ deps, lock })
  await joinLost(deps, lock)
  await replayNames(deps)
}

/**
 * Joins what never joined its piece (domain/neverJoined.ts), each piece by itself and only when nothing else may be
 * writing it: this window can hold it, and no words put aside still wait for it, which may carry the very chapter or
 * day with its title and place. Otherwise, or if storage refuses, it is left as it is for the next launch. Never throws.
 */
async function joinLost(deps: Deps, lock: WriterLock): Promise<void> {
  const pieceIds = await withNeverJoined(deps).catch((): string[] => [])
  for (const pieceId of pieceIds) {
    const held = await lock.hold(pieceId, async () => {}).catch(() => null)
    if (!held) continue
    let mine = true
    void held.lost.then(() => {
      mine = false
    })
    // An odd entry is never written from, and would wait for ever: it holds nothing back.
    const waits = (): boolean => unsaved.all().some((u) => u.pieceId === pieceId && !u.odd)
    await joinNeverJoined(deps, pieceId, () => mine && !waits()).catch(() => {})
    held.release()
  }
}
