import { pieceAsMarkdown } from '../../domain/export'
import type { Piece } from '../../domain/model'
import type { Deps, OpenSection } from '../../domain/pieces'
import { openPiece, withOpenSection } from '../../domain/pieces'
import { named } from '../stores/names'

/** How long *Save a copy* waits for what is stored, in ms: beside a save that is stuck, reading may be too. */
const COPY_WAIT = 1500

/**
 * The piece and its sections as the page holds them now: one section as the page has it (it may not be
 * stored yet), where the draft has it. A chapter with nothing in it yet is left out. An essay's title comes
 * from the page too. Markdown and PDF are both made from this (DESIGN.md, Export).
 *
 * What is stored cannot always be read: then it is what the page holds alone. `wait`: how long that is waited for.
 */
export async function pieceAsPageHolds(
  deps: Deps,
  piece: Piece,
  sectionId: string,
  content: string,
  pageTitle: string,
  wait?: number,
): Promise<{ piece: Piece; sections: OpenSection[] }> {
  const reading = openPiece(deps, piece.id).catch(() => undefined)
  const stored = await (wait === undefined ? reading : Promise.race([reading, new Promise<undefined>((r) => setTimeout(() => r(undefined), wait))]))
  // An essay has no title but its own; a day's is its date.
  const titleHere = piece.kind === 'essay' ? '' : piece.kind === 'book' ? pageTitle : (piece.sections.find((s) => s.sectionId === sectionId)?.title ?? '')
  const sections = stored ? stored.sections.map((s) => (s.sectionId === sectionId ? { ...s, content } : s)) : [{ sectionId, title: titleHere, content }]
  if (stored && !sections.some((s) => s.sectionId === sectionId)) {
    // A journal's day keeps its date; the title of a chapter not stored yet is only on the page.
    const title = piece.sections.find((s) => s.sectionId === sectionId)?.title || pageTitle
    const at = withOpenSection(stored.piece, piece, sectionId).sections.findIndex((s) => s.sectionId === sectionId)
    if (content !== '' || title !== '') sections.splice(at, 0, { sectionId, title, content })
  }
  // Under a new name the database has not taken yet.
  const base = named(stored?.piece ?? piece)
  return { piece: { ...base, title: piece.kind === 'essay' ? pageTitle : base.title }, sections }
}

/** The whole piece as one Markdown file, from the page as it holds it now. */
export async function markdownFile(deps: Deps, piece: Piece, sectionId: string, content: string, pageTitle: string): Promise<{ name: string; text: string }> {
  const held = await pieceAsPageHolds(deps, piece, sectionId, content, pageTitle)
  return pieceAsMarkdown(held.piece, held.sections)
}

/** *Save a copy* beside "Can't save right now": the same file, never waiting long for storage, which may answer nothing. */
export async function copyOfPage(deps: Deps, piece: Piece, sectionId: string, content: string, pageTitle: string): Promise<{ name: string; text: string }> {
  const held = await pieceAsPageHolds(deps, piece, sectionId, content, pageTitle, COPY_WAIT)
  return pieceAsMarkdown(held.piece, held.sections)
}
