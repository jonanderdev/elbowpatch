import type { Piece } from '../../domain/model'
import { type Deps, neverStored, openPiece, withDay } from '../../domain/pieces'
import { isoDay } from '../../domain/words'
import { type Opened, startsFrom } from '../page/fields'
import { named, names } from '../stores/names'
import { unsaved } from '../stores/unsaved'

/** A journal's day not stored yet is asked for by its date. */
const DATE = /^\d{4}-\d{2}-\d{2}$/

let readings = 0
/** Counts the sections read from storage, so each reading opens a new page. */
export function nextReading(): number {
  return ++readings
}

/** Reads a piece to open: at the section asked for, else the writer's place, else the first chapter. A journal opens on the day asked for, else today. */
export async function openAt(deps: Deps, pieceId: string, wanted?: string): Promise<Opened | null> {
  // Asked for before the read too: stored meanwhile, a new name is gone from there, and may not be in what was read.
  const given = names.get(pieceId)
  const found = await openPiece(deps, pieceId)
  // A put-away piece waits in Settings; a URL or the Back button does not open it.
  if (!found || found.piece.putAwayAt !== undefined) return null
  // Under a new name the database has not taken yet.
  let piece = named(found.piece, names.get(pieceId) ?? given)
  let sectionId: string
  if (piece.kind === 'journal') {
    const day = piece.sections.find((s) => s.sectionId === wanted)?.title ?? (wanted && DATE.test(wanted) ? wanted : isoDay(new Date()))
    // A day not stored yet that words wait for, put aside by a page that had it in its draft, is that day again:
    // under an id of its own it would open empty, and be a second day of that date once both are stored.
    ;({ piece, sectionId } = withDay(deps, piece, day, dayWaiting(pieceId, day)))
  } else {
    const sections = piece.sections
    const there = (id: string | undefined): boolean => sections.some((s) => s.sectionId === id)
    sectionId = [wanted, piece.place?.sectionId].find(there) ?? sections[0]!.sectionId
  }
  const section = found.sections.find((s) => s.sectionId === sectionId)
  return { piece, sectionId, content: section?.content ?? '', updatedAt: section?.updatedAt, readAt: nextReading() }
}

/** The section words wait for as a journal's day of this date, put aside by a page that had it in its draft. */
const dayWaiting = (pieceId: string, day: string): string | undefined =>
  unsaved.all().find((u) => !u.odd && u.pieceId === pieceId && u.piece.sections.some((s) => s.sectionId === u.sectionId && s.title === day))?.sectionId

/** The same page, on a day the journal has got under another id since it opened (0020): that day, in its draft's place. */
export function onDayListed(opened: Opened, day: string): Opened {
  const { piece, sectionId } = opened
  return { ...opened, sectionId: day, piece: { ...piece, sections: piece.sections.map((s) => (s.sectionId === sectionId ? { ...s, sectionId: day } : s)) } }
}

/**
 * A piece nothing stores yet, opened on a section: a journal's day joins an empty draft, by its date; a book keeps
 * its first chapter. A day words already wait for is that day again. Whatever the kind, the page starts from words
 * that wait for the section, as one of a stored piece does: this is the one way in for a section nothing stores.
 */
export async function openUnstored(deps: Deps, draft: Piece, wanted: string): Promise<Opened> {
  const journal = draft.kind === 'journal'
  const unstored = journal ? withDay(deps, { ...draft, sections: [] }, wanted, dayWaiting(draft.id, wanted)) : { piece: neverStored(draft), sectionId: wanted }
  const aside = startsFrom({ ...unstored, content: '' }, await unsaved.openElsewhere())
  return { ...unstored, content: '', readAt: nextReading(), ...(aside ? { aside } : {}) }
}
