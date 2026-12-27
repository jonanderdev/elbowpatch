import { oneSectionName, pieceAsMarkdown } from '../../domain/export'
import type { Piece } from '../../domain/model'
import type { Deps, OpenSection } from '../../domain/pieces'
import { openPiece, withOpenSection } from '../../domain/pieces'
import { named } from '../stores/names'

/** How long *Save a copy* waits for what is stored, in ms: beside a save that is stuck, reading may be too. */
const COPY_WAIT = 1500

/** The titles as the page's fields hold them. One it has no field for is left out, and is what is stored or in the draft. */
export interface PageTitles {
  /** An essay's, or the chapter's. */
  title?: string | undefined
  /** The book's or the journal's. */
  name?: string | undefined
  subtitle?: string | undefined
}

/**
 * The piece and its sections as the page holds them now: one section as the page has it (it may not be
 * stored yet), where the draft has it. A chapter with nothing in it yet is left out. The titles come
 * from the page too. Markdown and PDF are both made from this (DESIGN.md, Export).
 *
 * What is stored cannot always be read: then it is what the page holds alone. `wait`: how long that is waited for.
 * `alone`: the section, when the piece has others that could not be read.
 */
export async function pieceAsPageHolds(
  deps: Deps,
  piece: Piece,
  sectionId: string,
  content: string,
  page: PageTitles,
  wait?: number,
): Promise<{ piece: Piece; sections: OpenSection[]; alone?: OpenSection }> {
  const reading = openPiece(deps, piece.id).catch(() => undefined)
  const stored = await (wait === undefined ? reading : Promise.race([reading, new Promise<undefined>((r) => setTimeout(() => r(undefined), wait))]))
  // A day's title is its date; an essay's is the piece's.
  const inDraft = piece.sections.find((s) => s.sectionId === sectionId)?.title ?? ''
  const title = piece.kind === 'book' ? (page.title ?? inDraft) : piece.kind === 'journal' ? inDraft : ''
  const here: OpenSection = { sectionId, title, content }
  const sections = stored ? stored.sections.map((s) => (s.sectionId === sectionId ? { ...s, title, content } : s)) : [here]
  if (stored && !sections.some((s) => s.sectionId === sectionId)) {
    const at = withOpenSection(stored.piece, piece, sectionId).sections.findIndex((s) => s.sectionId === sectionId)
    if (content !== '' || title !== '') sections.splice(at, 0, here)
  }
  // Under a new name the database has not taken yet.
  const base = named(stored?.piece ?? piece)
  const held = {
    ...base,
    title: (piece.kind === 'essay' ? page.title : page.name) ?? base.title,
    ...(page.subtitle === undefined ? {} : { subtitle: page.subtitle }),
  }
  return { piece: held, sections, ...(!stored && piece.sections.some((s) => s.sectionId !== sectionId) ? { alone: here } : {}) }
}

/** The whole piece as one Markdown file, from the page as it holds it now. One section alone says so in the file's name. */
export async function markdownFile(
  deps: Deps,
  piece: Piece,
  sectionId: string,
  content: string,
  page: PageTitles,
  wait?: number,
): Promise<{ name: string; text: string }> {
  const held = await pieceAsPageHolds(deps, piece, sectionId, content, page, wait)
  const file = pieceAsMarkdown(held.piece, held.sections)
  return held.alone ? { ...file, name: oneSectionName(held.piece, held.alone.title) } : file
}

/** *Save a copy* beside "Can't save right now": the same file, never waiting long for storage, which may answer nothing. */
export const copyOfPage = (deps: Deps, piece: Piece, sectionId: string, content: string, page: PageTitles): Promise<{ name: string; text: string }> =>
  markdownFile(deps, piece, sectionId, content, page, COPY_WAIT)
