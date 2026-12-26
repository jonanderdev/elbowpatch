import { type Deps, renameStored } from '../../domain/pieces'
import { type KeptName, names } from '../stores/names'
import { unsaved } from '../stores/unsaved'

/**
 * Puts the name kept for a piece into the database, and lets go of it once it is there. Refused, it stays kept and the
 * library says so; it never throws. It is read again inside the transaction, so a newer one is never written over; a
 * piece gone for good stays gone. No lock is taken: it changes the title alone, and the text is the lock's. Safe to
 * run twice.
 */
export async function storeName(deps: Deps, kept: KeptName): Promise<boolean> {
  let now: KeptName | undefined = kept
  try {
    await renameStored(deps, kept.piece.id, () => {
      now = names.get(kept.piece.id)
      return now?.title
    })
    // An older name a closing page left with its words would come back with them.
    if (now && names.stored(now)) unsaved.renamed(kept.piece)
    return true
  } catch {
    names.failed(kept)
    return false
  }
}

/** At launch, after the words: names the last session could not store before it closed. */
export async function replayNames(deps: Deps): Promise<void> {
  for (const kept of names.all()) await storeName(deps, kept)
}
