// The two lines under a piece in the library: its size, then its date (DESIGN.md, The library).

import { daysWord } from './days'
import type { Piece, Screen } from './model'
import { bookPages, placePage, totalWords } from './pieces'
import { dayShort, isoDay, number, pageLine, shortDate, words } from './words'

/** Of a journal not written in today, and how a short phone shows it: the start of the same words. */
export const NOTHING_YET = 'nothing yet'
export const NOTHING_YET_TODAY: string = `${NOTHING_YET} today`

/** "3 chapters", "214 days", "1.240 words". A day left empty is not counted, as in the journal's own rail. */
export function pieceSize(piece: Piece): string {
  if (piece.kind === 'essay') return words(totalWords(piece))
  if (piece.kind === 'journal') return daysWord(writtenDays(piece).length)
  const n = piece.sections.length
  return `${number(n)} ${n === 1 ? 'chapter' : 'chapters'}`
}

/**
 * The day it was last written in. A journal's is its last written day: "today" once today is begun, and
 * "nothing yet today" while the last one is yesterday, or there is none.
 */
export function pieceDate(piece: Piece, today: string, now: number): string {
  if (piece.kind !== 'journal') return shortDate(piece.updatedAt, now)
  const last = writtenDays(piece)[0]
  if (last === today) return 'today'
  return last === undefined || last === dayBefore(today) ? NOTHING_YET_TODAY : dayShort(last, now)
}

/**
 * Where the writer was in the open piece. A book: "Page 18 of 48 · today", the page the one the foot of the page
 * says there; a number that is not known stands aside, and the rest stays (DESIGN.md, Control). A journal, which
 * lies open at today: "214 days · nothing yet today", or today's words. An essay: "1.240 words · today".
 */
export function openPlace(piece: Piece, screen: Screen, today: string, now: number): string {
  if (piece.kind === 'journal') {
    const begun = piece.sections.find((s) => s.title === today)
    const n = (begun && piece.words?.[begun.sectionId]) ?? 0
    return `${pieceSize(piece)} · ${n ? `${words(n)} today` : NOTHING_YET_TODAY}`
  }
  const day = isoDay(new Date(piece.updatedAt)) === today ? 'today' : shortDate(piece.updatedAt, now)
  const size = piece.kind === 'essay' ? pieceSize(piece) : pageLine(placePage(piece, screen), bookPages(piece, screen))
  return [size, day].filter(Boolean).join(' · ')
}

/** The journal's written days, latest first. */
const writtenDays = (piece: Piece): string[] =>
  piece.sections
    .filter((s) => piece.words?.[s.sectionId])
    .map((s) => s.title)
    .sort()
    .reverse()

function dayBefore(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  return isoDay(new Date(y, m - 1, d - 1))
}
