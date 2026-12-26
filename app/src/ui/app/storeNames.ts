import { type Deps, rename, storedPiece } from '../../domain/pieces'
import { type KeptName, names, renamedSince } from '../stores/names'

/**
 * Puts a name kept in the library into the database, and lets go of it once it is there. Refused, it stays kept and
 * the library says so; it never throws. Renamed since, in another window or on its page, the piece keeps that name;
 * gone for good, it stays gone. Safe to run twice.
 */
export async function storeName(deps: Deps, kept: KeptName): Promise<boolean> {
  try {
    const stored = await storedPiece(deps, kept.piece.id)
    if (stored && !renamedSince(stored, kept)) await rename(deps, stored, kept.title)
    names.stored(kept)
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
