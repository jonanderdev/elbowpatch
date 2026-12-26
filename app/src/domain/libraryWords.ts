// The writer's own words, as the library shows them on its objects (DESIGN.md, The library). It only reads.

import { type Block, parse } from './markdown'
import type { OutlineSection, Piece } from './model'
import { current, type Deps, inLibrary, library } from './pieces'

/** A section the library shows some of: its opening, up to this many letters, or the whole of it. */
export interface WantedSection {
  sectionId: string
  letters?: number
}

/** The text of the sections asked for, by section. One with no text has no blocks. */
export type SectionWords = ReadonlyMap<string, Block[]>

export interface LibraryRead {
  pieces: Piece[]
  words: SectionWords
}

/** More than an essay's sheets hold at any of their sizes. */
export const OPENING_LETTERS = 800

/** More than one sheet of an open piece holds. What comes after a sheet's last line moves none before it. */
export const SHEET_LETTERS = 4000

/** A closed essay shows its first lines; a closed book or journal shows only its title. */
const closed = (piece: Piece): WantedSection[] =>
  piece.kind === 'essay' ? piece.sections.slice(0, 1).map(({ sectionId }) => ({ sectionId, letters: OPENING_LETTERS })) : []

/** A piece lies open if this device opened it last and it has a place. */
const opens = (piece: Piece, last: string | undefined): boolean => piece.id === last && piece.place !== undefined

/**
 * The piece that lies open in the library (DESIGN.md, The library): a book at the writer's place, a journal at today,
 * an essay at its first page. The others stand under it, closed.
 */
export function lyingOpen(pieces: Piece[], last: string | undefined): Piece | undefined {
  return pieces.find((piece) => opens(piece, last))
}

/** The chapters an open book's sheets show: the one that holds the writer's place, and the one its left sheet may end. */
export interface OpenChapters {
  at: OutlineSection
  /** The chapter before it; none before the first, where the title page is. */
  before?: OutlineSection
  first: boolean
}

/** A place whose chapter has gone from the book lies at the first chapter's start, as opening the book would. */
export function openChapters(book: Piece): OpenChapters {
  const index = Math.max(
    0,
    book.sections.findIndex((s) => s.sectionId === book.place?.sectionId),
  )
  const before = book.sections[index - 1]
  return { at: book.sections[index]!, ...(before && { before }), first: index === 0 }
}

/** The days an open journal's sheets show: today, and the last written day before it. */
export interface OpenDays {
  /** None while today is not begun. */
  today?: OutlineSection
  /** None before the first written day, where the title page is. */
  before?: OutlineSection
}

export function openDays(journal: Piece, today: string): OpenDays {
  const begun = journal.sections.find((s) => s.title === today)
  const [before] = journal.sections.filter((s) => s.title < today && journal.words?.[s.sectionId]).sort((a, b) => b.title.localeCompare(a.title))
  return { ...(begun && { today: begun }), ...(before && { before }) }
}

/**
 * What the library shows of each piece when the one this device opened last lies open. A book's chapters whole,
 * since where a sheet's lines fall depends on every line before them; a journal's days and an essay lie at their start.
 */
export function shown(last: string | undefined, today: string): (piece: Piece) => WantedSection[] {
  return (piece) => {
    if (!opens(piece, last)) return closed(piece)
    if (piece.kind === 'book') {
      const { at, before } = openChapters(piece)
      return [at, ...(before ? [before] : [])].map(({ sectionId }) => ({ sectionId }))
    }
    const starts = piece.kind === 'essay' ? piece.sections.slice(0, 1) : Object.values(openDays(piece, today))
    return starts.map(({ sectionId }) => ({ sectionId, letters: SHEET_LETTERS }))
  }
}

/**
 * Reads the library's pieces and the words it shows of them, in one transaction, so neither comes without the
 * other. It remembers what it read: a text is read again only once its piece has been written in, which a page
 * count is not. A text that cannot be read never holds the pieces back: they come alone, and the next read tries again.
 */
export function libraryReader(deps: Pick<Deps, 'store'>): (wanted?: (piece: Piece) => WantedSection[]) => Promise<LibraryRead> {
  let kept = new Map<string, { updatedAt: number; letters: number | undefined; blocks: Block[] }>()
  return async (wanted = closed) => {
    try {
      const { pieces, read } = await deps.store.transaction(async (tx) => {
        const pieces = inLibrary(await tx.pieces())
        const read: typeof kept = new Map()
        for (const piece of pieces)
          for (const { sectionId, letters } of wanted(piece)) {
            const known = kept.get(sectionId)
            const same = known?.updatedAt === piece.updatedAt && known.letters === letters
            read.set(sectionId, same ? known : { updatedAt: piece.updatedAt, letters, blocks: blocksOf((await current(tx, sectionId)).content, letters) })
          }
        return { pieces, read }
      })
      kept = read
      return { pieces, words: new Map([...read].map(([sectionId, { blocks }]) => [sectionId, blocks])) }
    } catch {
      return { pieces: await library(deps), words: new Map() }
    }
  }
}

/** A text's blocks, cut after this many letters. */
function blocksOf(markdown: string, letters: number | undefined): Block[] {
  if (letters === undefined) return parse(markdown)
  // A long text is not parsed whole for its opening: twice the letters leaves room for the marks, and a blank line ends a block.
  const end = markdown.indexOf('\n\n', letters * 2)
  const opening: Block[] = []
  let left = letters
  for (const block of parse(end < 0 ? markdown : markdown.slice(0, end))) {
    if (left <= 0) break
    if (block.type === 'raw') {
      opening.push({ type: 'raw', text: block.text.slice(0, left) })
      left -= block.text.length
      continue
    }
    const spans = []
    for (const span of block.spans) {
      if (left <= 0) break
      spans.push({ ...span, text: span.text.slice(0, left) })
      left -= span.text.length
    }
    opening.push({ type: block.type, spans })
  }
  return opening
}
