import { useEffect, useRef, useState } from 'react'
import type { Kind, Piece } from '../../domain/model'
import { type Deps, storedPiece } from '../../domain/pieces'
import { type ToSay, toSay, useToSay } from '../stores/toSay'
import type { LiveOutline } from './useOutline'

/** How long a calm line stands at the page's foot, in ms. */
export const LINE_STAYS = 4000

const SECTION: Record<Kind, string> = { essay: 'essay', book: 'chapter', journal: 'day' }

interface Options {
  deps: Deps
  piece: Pick<Piece, 'id' | 'kind'>
  sectionId: string
  live: Pick<LiveOutline, 'outline' | 'stored'>
  /** This window writes the piece: the line is said there alone. */
  writes: boolean
  /** The foot can be seen, and no other line stands there or comes before this one. */
  free: boolean
}

/**
 * The calm line a page says after a save kept both (0020, DESIGN.md): that other words from its section are in the Time
 * Machine, or, on any page of the book, that a chapter that had left it is back, which comes first. Null when there is
 * none to say, or while something stands before it: it then waits, and one cut short is said again in full.
 *
 * A chapter is said to be back only once Contents lists it, so the outline is read again as the news comes, in every
 * window with the book open. One that has left again since is not said.
 */
export function useToSayLine({ deps, piece, sectionId, live, writes, free }: Options): string | null {
  const waiting = useToSay().filter((t) => t.pieceId === piece.id)
  const shows = useOnScreen()
  const kept = waiting.filter((t) => t.what === 'kept' && t.sectionId === sectionId)
  const back = waiting.filter((t) => t.what !== 'kept')
  const listed = back.filter((t) => live.outline.sections.some((s) => s.sectionId === t.sectionId))

  const unlisted = back.filter((t) => !listed.includes(t))
  const now = useRef({ live, writes, unlisted })
  now.current = { live, writes, unlisted }
  const missing = unlisted.map((t) => t.key).join()
  useEffect(() => {
    if (!missing) return
    let alive = true
    void storedPiece(deps, piece.id)
      .then((found) => {
        if (!alive || !found) return
        now.current.live.stored(found)
        const gone = now.current.unlisted.filter((t) => !found.sections.some((s) => s.sectionId === t.sectionId))
        if (now.current.writes && gone.length > 0) toSay.done(gone)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [deps, piece.id, missing])

  // One already on screen has its time before the other's turn.
  const saying = useRef<'back' | 'kept' | null>(null)
  const next = listed.length > 0 ? 'back' : kept.length > 0 ? 'kept' : null
  const turn = !writes || !free || !shows ? null : saying.current === 'kept' && kept.length > 0 ? 'kept' : next
  saying.current = turn

  const said = useRef<ToSay[]>([])
  said.current = turn === 'back' ? listed : turn === 'kept' ? kept : []
  useEffect(() => {
    if (!turn) return
    const t = setTimeout(() => toSay.done(said.current), LINE_STAYS)
    return () => clearTimeout(t)
  }, [turn])

  if (turn === 'kept') return `Other words from this ${SECTION[piece.kind]} are kept in the Time Machine.`
  if (turn === null) return null
  // With several back, the words that are true of each.
  const removed = listed.every((t) => t.what === 'removed')
  return `${removed ? 'A chapter you removed' : 'A chapter that had left the book'} is back. It had words that weren't saved yet.`
}

/** Whether the writer can see this window: a line said in a tab behind another would be gone before they came to it. */
function useOnScreen(): boolean {
  const [shows, setShows] = useState(() => document.visibilityState !== 'hidden')
  useEffect(() => {
    const onChange = (): void => setShows(document.visibilityState !== 'hidden')
    onChange()
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])
  return shows
}
