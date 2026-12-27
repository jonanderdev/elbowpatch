// Chapters and days whose words were stored and never joined their piece (docs/decisions/0010, Startup; #174). A page
// could lose its new section from its draft, and every save after that stored the words where no piece lists them.
// This runs unasked over every library, so it acts only on what can be nothing else, and otherwise does nothing.

import { countWords } from './markdown'
import type { Piece } from './model'
import { type Deps, momentIn, withoutCounts } from './pieces'
import type { Tx } from './ports'
import { workingOf } from './savePage'
import { isoDay } from './words'

/** A section never joined: its words, and when they were first stored, as near as anything stored says. */
interface NeverJoined {
  sectionId: string
  content: string
  firstStored: number
}

const blank = (text: string): boolean => text.trim() === ''

/**
 * What never joined a piece, the first stored first. Told by three things together:
 * - the piece does not list it;
 * - no outline ever has: one listed was in the piece, and the writer took it out;
 * - the piece counts its words, as every save that stored them did. Removing or rejoining a chapter drops its count, so
 *   this holds even for one whose last outline is gone: for some hours on 6 November 2026 thinning could remove it.
 *
 * One whose stored text is blank is left as it is.
 */
async function neverJoinedIn(tx: Tx, piece: Piece): Promise<NeverJoined[]> {
  if (piece.kind === 'essay') return []
  const listed = new Set(piece.sections.map((s) => s.sectionId))
  const counted = Object.keys(piece.words ?? {}).filter((id) => !listed.has(id))
  if (counted.length === 0) return []
  for (const outline of await tx.outlinesOf(piece.id)) for (const s of outline.sections) listed.add(s.sectionId)

  const found: NeverJoined[] = []
  for (const sectionId of counted.filter((id) => !listed.has(id))) {
    const working = await tx.working(sectionId)
    if (working?.pieceId !== piece.id || blank(working.content)) continue
    // Its first moment came at or after its first save, and so did its last save: the earlier of the two is nearer.
    const moments = (await tx.versionsOf(sectionId)).map((v) => v.createdAt)
    found.push({ sectionId, content: working.content, firstStored: Math.min(working.updatedAt, ...moments) })
  }
  return found.sort((a, b) => a.firstStored - b.firstStored)
}

/** The pieces with something to join, put-away ones too. Writes nothing. */
export function withNeverJoined(deps: Pick<Deps, 'store'>): Promise<string[]> {
  return deps.store.transaction(async (tx) => {
    const ids: string[] = []
    for (const piece of await tx.pieces()) if ((await neverJoinedIn(tx, piece)).length > 0) ids.push(piece.id)
    return ids
  })
}

/**
 * Joins a piece's lost sections to it, in one transaction: a moment of the piece as it stood, then what never joined,
 * then a moment that lists it. From then on an outline does, so nothing is found again, even once the writer removes it.
 * - A chapter goes to the end of the book, untitled: its title and its place were never stored.
 * - A day goes under the date it was first stored. If the journal has that day, the words go to the end of its text,
 *   and the lost day's own text is emptied, for no outline will ever list it. Its versions stay.
 *
 * The piece keeps its date and the writer's place. `sure` is asked inside the transaction, and nothing is written
 * without it. Safe to run twice.
 */
export function joinNeverJoined(deps: Deps, pieceId: string, sure: () => boolean): Promise<void> {
  return deps.store.transaction(async (tx) => {
    const found = await tx.piece(pieceId)
    const lost = found ? await neverJoinedIn(tx, found) : []
    if (lost.length === 0 || !sure()) return
    await momentIn(tx, deps, pieceId)
    let piece = (await tx.piece(pieceId))!
    for (const section of lost) piece = piece.kind === 'journal' ? await withLostDay(tx, deps, piece, section) : withLostChapter(piece, section)
    await tx.putPiece(piece)
    await momentIn(tx, deps, pieceId)
  })
}

function withLostChapter(piece: Piece, { sectionId, content }: NeverJoined): Piece {
  return { ...piece, sections: [...piece.sections, { sectionId, title: '' }], words: { ...piece.words, [sectionId]: countWords(content) } }
}

async function withLostDay(tx: Tx, deps: Pick<Deps, 'clock'>, piece: Piece, { sectionId, content, firstStored }: NeverJoined): Promise<Piece> {
  const title = isoDay(new Date(firstStored))
  const day = piece.sections.find((s) => s.title === title)
  if (!day) {
    const sections = [...piece.sections, { sectionId, title }].sort((a, b) => a.title.localeCompare(b.title))
    // Now the first, it takes the title page from the day that was, whose page counts are forgotten, as when a chapter comes back.
    const was = sections[0]!.sectionId === sectionId ? piece.sections[0] : undefined
    return { ...piece, sections, words: { ...piece.words, [sectionId]: countWords(content) }, pages: withoutCounts(piece.pages, was ? [was.sectionId] : []) }
  }
  const now = deps.clock.now()
  const there = await workingOf(tx, piece.id, day.sectionId)
  const both = blank(there.content) ? content : `${there.content}\n\n${content}`
  await tx.putWorking({ ...there, content: both, updatedAt: now })
  await tx.putWorking({ ...(await workingOf(tx, piece.id, sectionId)), content: '', updatedAt: now })
  const { [sectionId]: _, ...words } = piece.words ?? {}
  return { ...piece, words: { ...words, [day.sectionId]: countWords(both) }, pages: withoutCounts(piece.pages, [day.sectionId]) }
}
