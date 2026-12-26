// The two lines under a piece in the library: its size, then its date (DESIGN.md, The library).

import { daysWord } from './days'
import type { Piece, Screen } from './model'
import { bookPages, placePage, totalWords } from './pieces'
import { dayShort, isoDay, number, pageLine, shortDate, words } from './words'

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
  return last === undefined || last === dayBefore(today) ? 'nothing yet today' : dayShort(last, now)
}

/**
 * Where the writer was in the open book: "Page 18 of 48 · today". The page is the one the foot of the page says
 * there. A number that is not known stands aside, and the rest stays (DESIGN.md, Control).
 */
export function openPlace(book: Piece, screen: Screen, today: string, now: number): string {
  const day = isoDay(new Date(book.updatedAt)) === today ? 'today' : shortDate(book.updatedAt, now)
  return [pageLine(placePage(book, screen), bookPages(book, screen)), day].filter(Boolean).join(' · ')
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
