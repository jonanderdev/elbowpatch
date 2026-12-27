import { pieceAsMarkdown } from '../../domain/export'
import type { Piece } from '../../domain/model'
import type { Deps, OpenSection } from '../../domain/pieces'
import { openPiece, sectionIn, withOpenSection } from '../../domain/pieces'
import { named } from '../stores/names'
import { unsaved } from '../stores/unsaved'

/** How long *Save a copy* waits for what is stored, in ms: beside a save that is stuck, reading may be too. */
const COPY_WAIT = 1500

/** The titles as the page's fields hold them. One it has no field for is left out, and is what is stored or in the draft. */
export interface PageTitles {
  /** An essay's, or the chapter's. */
  title?: string | undefined
  /** The book's or the journal's. */
  name?: string | undefined
  subtitle?: string | undefined
  /** The window only reads the piece: another writes it, and what is stored is newer than these. */
  reads?: boolean
}

/**
 * The piece and its sections as the page holds them now: one section as the page has it (it may not be
 * stored yet), where the draft has it. A chapter with nothing in it yet is left out. The titles come
 * from the page too. A journal's day another window has stored under another id is that day, once: with this page's
 * words, as its save will leave it (0020), unless it has none or its window only reads. Markdown and PDF are both made from this (DESIGN.md, Export).
 *
 * What is stored cannot always be read: then it is what the page holds alone. `wait`: how long that is waited for.
 * `whole`: it is made from what is stored, and no other chapter or day of it waits to be. Else the file's name says
 * what it holds, a book of one chapter's too: whether it has others is not known (`fileName`).
 */
export async function pieceAsPageHolds(
  deps: Deps,
  piece: Piece,
  sectionId: string,
  content: string,
  page: PageTitles,
  wait?: number,
): Promise<{ piece: Piece; sections: OpenSection[]; whole: boolean }> {
  const reading = openPiece(deps, piece.id).catch(() => undefined)
  const stored = await (wait === undefined ? reading : Promise.race([reading, new Promise<undefined>((r) => setTimeout(() => r(undefined), wait))]))
  // A day's title is its date; an essay's is the piece's.
  const inDraft = piece.sections.find((s) => s.sectionId === sectionId)?.title ?? ''
  const title = piece.kind === 'book' ? (page.title ?? inDraft) : piece.kind === 'journal' ? inDraft : ''
  const here: OpenSection = { sectionId, title, content }
  const listed = stored ? sectionIn(stored.piece, piece, sectionId) : sectionId
  const onPage = (s: OpenSection): OpenSection =>
    listed === sectionId
      ? { ...s, title: page.reads || page.title === undefined ? s.title : title, content }
      : content === '' || page.reads
        ? s
        : { ...s, content }
  const sections = stored ? stored.sections.map((s) => (s.sectionId === listed ? onPage(s) : s)) : [here]
  if (stored && !sections.some((s) => s.sectionId === listed)) {
    const at = withOpenSection(stored.piece, piece, sectionId).sections.findIndex((s) => s.sectionId === sectionId)
    if (content !== '' || title !== '') sections.splice(at, 0, here)
  }
  // Under a new name the database has not taken yet.
  const base = named(stored?.piece ?? piece)
  const typed = stored && page.reads ? {} : page
  const held = {
    ...base,
    title: (piece.kind === 'essay' ? typed.title : typed.name) ?? base.title,
    ...(typed.subtitle === undefined ? {} : { subtitle: typed.subtitle }),
  }
  return { piece: held, sections, whole: stored !== undefined && unsaved.allIn({ piece: stored.piece, sections: [...sections, here] }) }
}

/** The whole piece as one Markdown file, from the page as it holds it now. */
export async function markdownFile(
  deps: Deps,
  piece: Piece,
  sectionId: string,
  content: string,
  page: PageTitles,
  wait?: number,
): Promise<{ name: string; text: string }> {
  const held = await pieceAsPageHolds(deps, piece, sectionId, content, page, wait)
  return pieceAsMarkdown(held.piece, held.sections, held.whole)
}

/** *Save a copy* beside "Can't save right now": the same file, never waiting long for storage, which may answer nothing. */
export const copyOfPage = (deps: Deps, piece: Piece, sectionId: string, content: string, page: PageTitles): Promise<{ name: string; text: string }> =>
  markdownFile(deps, piece, sectionId, content, page, COPY_WAIT)
