import { useCallback, useEffect, useState } from 'react'
import type { Piece } from '../../domain/model'
import { type Deps, sectionIn, storedChapters, storedPiece, withOpenSection } from '../../domain/pieces'

export interface LiveOutline {
  /** The piece as last stored (its chapters, their titles and their page counts), with the open chapter if it is not stored yet. */
  outline: Piece
  /** The section the page is on in it: its own, but for a day the journal has got under another id since the page opened (0020). */
  sectionId: string
  /** Each chapter stored, and whether its text is blank. */
  chapters: ReadonlyMap<string, boolean>
  /** A save reported the piece. */
  stored(piece: Piece): void
  /** Reads it again: page counts are kept without a report, and another window may be writing the book. */
  reread(): void
}

/**
 * The open piece's outline as it stands now, for Contents and the book's numbers: the piece the page opened
 * with is only a snapshot. `counted` changes when a chapter's count was measured or forgotten.
 */
export function useOutline(deps: Deps, piece: Piece, sectionId: string, counted: number): LiveOutline {
  const [last, stored] = useState(piece)
  const reread = useCallback(() => {
    void storedPiece(deps, piece.id)
      .then((found) => {
        if (found) stored(found)
      })
      .catch(() => {})
  }, [deps, piece.id])
  // Counts kept or forgotten from outside the page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `counted` is the trigger.
  useEffect(reread, [reread, counted])
  // Read after each report: what Contents offers to remove goes by the text, which the piece does not hold.
  const [chapters, setChapters] = useState<ReadonlyMap<string, boolean>>(() => new Map())
  // biome-ignore lint/correctness/useExhaustiveDependencies: `last` is the trigger.
  useEffect(() => {
    if (piece.kind !== 'book') return
    let alive = true
    void storedChapters(deps, piece.id)
      .then((found) => {
        if (alive) setChapters(found)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [deps, piece.id, piece.kind, last])
  const here = sectionIn(last, piece, sectionId)
  return { outline: withOpenSection(last, piece, here), sectionId: here, chapters, stored, reread }
}
