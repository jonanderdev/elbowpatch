import { countWords, joinApart, joinHalves, parse, type Seam, wordsIn } from './markdown'
import type { Kind, Leaving, Left, Outline, OutlineSection, Piece, Place, Screen, Version, Working } from './model'
import type { Clock, Ids, Store, Tx } from './ports'

export interface Deps {
  store: Store
  clock: Clock
  ids: Ids
}

export interface OpenSection {
  sectionId: string
  title: string
  content: string
  /** When this section's text was last stored (its working copy, else its latest version). */
  updatedAt?: number
}

/**
 * A new piece, not yet stored. It is stored by its first write, so a new piece
 * left empty is never kept (DESIGN.md, The library).
 */
export function newPiece(deps: Pick<Deps, 'clock' | 'ids'>, kind: Kind, lang: string): Piece {
  const now = deps.clock.now()
  return {
    id: deps.ids.next(),
    kind,
    lang,
    createdAt: now,
    updatedAt: now,
    title: kind === 'journal' ? 'Journal' : '',
    // A journal's days join as they are written (withDay); an essay is one section, a book starts with one chapter.
    sections: kind === 'journal' ? [] : [{ sectionId: deps.ids.next(), title: '' }],
    outlineId: null,
  }
}

/** Saves a section's text as its working copy. Safe to run twice. */
export function write(deps: Pick<Deps, 'store' | 'clock'>, draft: Piece, sectionId: string, content: string): Promise<void> {
  return deps.store.transaction(async (tx) => {
    const now = deps.clock.now()
    const stored = await tx.piece(draft.id)
    const working = await tx.working(sectionId)
    if (stored && working?.content === content) return
    // A section new in the draft, with nothing in it yet, is not stored: left empty, it was never here.
    // A journal's day, even in a journal not stored yet; a book or an essay is stored with its first section.
    if (content === '' && (stored ? !stored.sections.some((s) => s.sectionId === sectionId) : draft.kind === 'journal')) return
    const piece = stored ?? draft
    // A section new in the draft (today, in a journal, a new chapter) joins the piece with its first words.
    const sections = joined(piece, draft, sectionId)
    const words = { ...piece.words, [sectionId]: countWords(content) }
    await tx.putPiece({ ...piece, sections, words, updatedAt: now })
    await tx.putWorking({
      sectionId,
      pieceId: draft.id,
      content,
      baseVersionId: working?.baseVersionId ?? null,
      updatedAt: now,
    })
  })
}

/** A piece stored by its name alone: a journal's open day still waits for its first words. */
export const firstStored = (draft: Piece): Piece => (draft.kind === 'journal' ? { ...draft, sections: [] } : draft)

/** Saves the piece's title like a working copy; the next moment keeps it in an outline version. */
export function rename(deps: Pick<Deps, 'store' | 'clock'>, draft: Piece, title: string): Promise<void> {
  return deps.store.transaction(async (tx) => {
    const stored = await tx.piece(draft.id)
    if (stored?.title === title) return
    await tx.putPiece({ ...(stored ?? firstStored(draft)), title, updatedAt: deps.clock.now() })
  })
}

/**
 * Gives a stored piece the title `newest` answers inside the transaction, so nothing can come between asking and
 * storing. No answer, or a piece gone for good, and nothing is written.
 */
export function renameStored(deps: Pick<Deps, 'store' | 'clock'>, pieceId: string, newest: () => string | undefined): Promise<void> {
  return deps.store.transaction(async (tx) => {
    const stored = await tx.piece(pieceId)
    if (!stored) return
    const title = newest()
    if (title === undefined || title === stored.title) return
    await tx.putPiece({ ...stored, title, updatedAt: deps.clock.now() })
  })
}

/** A book's subtitle, on its title page; kept in the outline like the title. */
export function setSubtitle(deps: Pick<Deps, 'store' | 'clock'>, draft: Piece, subtitle: string): Promise<void> {
  return deps.store.transaction(async (tx) => {
    const stored = await tx.piece(draft.id)
    if ((stored?.subtitle ?? '') === subtitle) return
    await tx.putPiece({ ...(stored ?? firstStored(draft)), subtitle, updatedAt: deps.clock.now() })
  })
}

/** A chapter's title: a field, kept in the outline (0005). */
export function renameSection(deps: Pick<Deps, 'store' | 'clock'>, draft: Piece, sectionId: string, title: string): Promise<void> {
  return deps.store.transaction(async (tx) => {
    const piece = (await tx.piece(draft.id)) ?? draft
    const sections = joined(piece, draft, sectionId).map((s) => (s.sectionId === sectionId ? { ...s, title } : s))
    await tx.putPiece({ ...piece, sections, updatedAt: deps.clock.now() })
  })
}

/**
 * Opening a journal lands on today: a new day joins the draft, and is stored by its first words. `as`: the section
 * a new day is, when words already wait for that day under it.
 */
export function withDay(deps: Pick<Deps, 'ids'>, piece: Piece, isoDay: string, as?: string): { piece: Piece; sectionId: string } {
  const day = piece.sections.find((s) => s.title === isoDay)
  if (day) return { piece, sectionId: day.sectionId }
  const sectionId = as ?? deps.ids.next()
  const sections = [...piece.sections, { sectionId, title: isoDay }].sort((a, b) => a.title.localeCompare(b.title))
  return { piece: { ...piece, sections }, sectionId }
}

/**
 * A new chapter joins the draft, at the end of the book or right after the chapter given. It is
 * stored by its first words or its first title, so one left empty is gone (as a journal's day is).
 */
export function withChapter(deps: Pick<Deps, 'ids'>, piece: Piece, after?: string): { piece: Piece; sectionId: string } {
  const sectionId = deps.ids.next()
  const found = piece.sections.findIndex((s) => s.sectionId === after)
  const at = found < 0 ? piece.sections.length : found + 1
  return { piece: { ...piece, sections: [...piece.sections.slice(0, at), { sectionId, title: '' }, ...piece.sections.slice(at)] }, sectionId }
}

/** A book with nothing stored yet: its first chapter is all it has, and a chapter left empty in the draft goes. */
export function neverStored(draft: Piece): Piece {
  return { ...draft, sections: draft.sections.slice(0, 1) }
}

/**
 * The section a page's or a draft's section is in the piece as stored: itself, but for a journal's day not listed
 * whose date is listed under another id. A day is its date (0020), so it is the day listed: with two of one date, as an
 * imported journal can have, the one `withDay` opens.
 */
export function sectionIn(stored: Piece, draft: Piece, sectionId: string): string {
  if (stored.kind !== 'journal' || stored.sections.some((s) => s.sectionId === sectionId)) return sectionId
  const date = draft.sections.find((s) => s.sectionId === sectionId)?.title
  return stored.sections.find((s) => s.title === date)?.sectionId ?? sectionId
}

/** The piece as stored, with the page's open section where it will join: what Contents lists. */
export function withOpenSection(stored: Piece, draft: Piece, sectionId: string): Piece {
  return { ...stored, sections: joined(stored, draft, sectionId) }
}

export function totalWords(piece: Piece): number {
  return Object.values(piece.words ?? {}).reduce((a, b) => a + b, 0)
}

/**
 * A book's pages on a screen's page: the sum of its chapters', or undefined while a chapter has not been
 * laid out there yet, rather than a count that is short.
 */
export function bookPages(piece: Piece, screen: Screen): number | undefined {
  const counts = piece.pages?.[screen]
  let total = 0
  for (const s of piece.sections) {
    const n = counts?.[s.sectionId]
    if (n === undefined) return undefined
    total += n
  }
  return total
}

/** A line of Contents. Its start page is unknown while a chapter before it has not been laid out on this screen's page. */
export interface ContentsChapter extends OutlineSection {
  startPage?: number
  /** Contents as it was: the chapter is not in the book now. */
  removed?: boolean
}

/** The open chapter as it stands on the page, newer than what is stored. */
export interface OpenChapter {
  sectionId: string
  title: string
  pages: number
}

/**
 * Contents: each chapter and the page it starts on, and the book's pages, on a screen's page. The title
 * page is part of chapter 1, so chapter 1 starts on page 1. Nothing is guessed: a number that would rest
 * on an unknown count stays unknown.
 */
export function contents(piece: Piece, screen: Screen, open?: OpenChapter): { chapters: ContentsChapter[]; pages?: number } {
  let start: number | undefined = 1
  const chapters = piece.sections.map((s): ContentsChapter => {
    const here = s.sectionId === open?.sectionId
    const chapter: ContentsChapter = { ...s, title: here ? open.title : s.title, ...(start === undefined ? {} : { startPage: start }) }
    const pages = here ? open.pages : piece.pages?.[screen]?.[s.sectionId]
    start = start === undefined || pages === undefined ? undefined : start + pages
    return chapter
  })
  return { chapters, ...(start === undefined ? {} : { pages: start - 1 }) }
}

/** The book's numbers at a page of the open chapter. Each stands aside while it would rest on an unknown count. */
export interface BookCount {
  page?: number
  pages?: number
  words: number
}

/**
 * The folio's and the tools' numbers: `page` is the page in the open chapter, from 0, so the book's first
 * page is the title page, as in Contents. The chapter's start page is known once every chapter before it is
 * laid out, the total once all of them are.
 */
export function bookCount(piece: Piece, screen: Screen, open: OpenChapter & { words: number }, page: number): BookCount {
  const { chapters, pages } = contents(piece, screen, open)
  const start = chapters.find((c) => c.sectionId === open.sectionId)?.startPage
  const words = piece.sections.reduce((sum, s) => sum + (s.sectionId === open.sectionId ? open.words : (piece.words?.[s.sectionId] ?? 0)), 0)
  return { ...(start === undefined ? {} : { page: start + page }), ...(pages === undefined ? {} : { pages }), words }
}

/**
 * The page of the writer's place, as the folio shows it there: in a book the book's page, unknown while a chapter
 * before it has not been laid out, or if the place was kept on the other screen's page or no longer says.
 */
export function placePage(piece: Piece, screen: Screen): number | undefined {
  const { place } = piece
  if (piece.kind !== 'book' || !place || place.page === undefined) return place?.page
  if (place.screen ? place.screen !== screen : place.page !== 1) return undefined
  const start = contents(piece, screen).chapters.find((c) => c.sectionId === place.sectionId)?.startPage
  return start === undefined ? undefined : start + place.page - 1
}

/** Keeps a section's page count on a screen's page. Not a change to the piece: its date stays. Safe to run twice. */
export function savePages(deps: Pick<Deps, 'store'>, pieceId: string, screen: Screen, sectionId: string, count: number): Promise<void> {
  return deps.store.transaction(async (tx) => {
    const piece = await tx.piece(pieceId)
    // A section not stored yet: left empty, its count would stay behind.
    if (!piece?.sections.some((s) => s.sectionId === sectionId) || piece.pages?.[screen]?.[sectionId] === count) return
    await tx.putPiece({ ...piece, pages: { ...piece.pages, [screen]: { ...piece.pages?.[screen], [sectionId]: count } } })
  })
}

/** What a chapter's pages depend on, besides the screen and the text settings. */
export interface ChapterToLayOut {
  title: string
  content: string
  lang: string
  /** Chapter 1 carries the book's title page before its text. */
  titlePage: boolean
}

/**
 * Measures the next chapter with no count on a screen's page, the open book's first (0003). Run it when the
 * app is idle: `layOut` lays the chapter out off screen, or gives up with undefined. Like `savePages`, it is
 * not a change to the piece. A count whose text or title changed meanwhile is dropped, and that chapter
 * measured again. True while there may be more to measure.
 */
export async function measureNext(
  deps: Pick<Deps, 'store'>,
  screen: Screen,
  layOut: (chapter: ChapterToLayOut) => Promise<number | undefined>,
  first?: string,
): Promise<boolean> {
  const next = await deps.store.transaction(async (tx) => {
    const books = (await tx.pieces()).filter((p) => p.kind === 'book' && p.putAwayAt === undefined)
    for (const piece of books.sort((a, b) => Number(b.id === first) - Number(a.id === first))) {
      const index = piece.sections.findIndex((s) => piece.pages?.[screen]?.[s.sectionId] === undefined)
      const section = piece.sections[index]
      if (section) return { pieceId: piece.id, section, lang: piece.lang, titlePage: index === 0, content: (await current(tx, section.sectionId)).content }
    }
    return undefined
  })
  if (!next) return false
  const { pieceId, section, lang, titlePage, content } = next
  const count = await layOut({ title: section.title, content, lang, titlePage })
  if (count === undefined) return false
  await deps.store.transaction(async (tx) => {
    const piece = await tx.piece(pieceId)
    if (!piece || piece.pages?.[screen]?.[section.sectionId] !== undefined) return
    const title = piece.sections.find((s) => s.sectionId === section.sectionId)?.title
    if (title !== section.title || (await current(tx, section.sectionId)).content !== content) return
    await tx.putPiece({ ...piece, pages: { ...piece.pages, [screen]: { ...piece.pages?.[screen], [section.sectionId]: count } } })
  })
  return true
}

/** The text settings changed: every count on this device is stale, and so is a place's page in a book, so none is known until it is laid out again. */
export function forgetPages(deps: Pick<Deps, 'store'>): Promise<void> {
  return deps.store.transaction(async (tx) => {
    for (const { pages, ...piece } of await tx.pieces()) {
      const place = piece.kind === 'book' && piece.place ? withoutPage(piece.place) : piece.place
      if (pages || place !== piece.place) await tx.putPiece(place ? { ...piece, place } : piece)
    }
  })
}

/** The place itself holds on any page; the number it was on a screen's page does not. A chapter's opening page is page 1 on every one. */
export function withoutPage(place: Place): Place {
  if (place.page === undefined || (!place.screen && place.page === 1)) return place
  const { page: _, screen: __, ...left } = place
  return left
}

export function savePlace(deps: Pick<Deps, 'store'>, pieceId: string, place: Place): Promise<void> {
  return deps.store.transaction(async (tx) => {
    const piece = await tx.piece(pieceId)
    // A section not stored yet: the writer's place stays where it was, in case it is left empty.
    if (piece?.sections.some((s) => s.sectionId === place.sectionId)) await tx.putPiece({ ...piece, place })
  })
}

/**
 * A moment: every section whose text changed since its last version gets a new
 * version, and a changed title or section list a new outline version, all with
 * one timestamp. Nothing changed, nothing written — so running it twice is safe.
 * `kept` ("keep this moment") always writes, and neither it nor the outline in force is thinned.
 */
export function takeMoment(deps: Deps, pieceId: string, opts: { kept?: boolean } = {}): Promise<number> {
  return deps.store.transaction((tx) => momentIn(tx, deps, pieceId, opts))
}

/**
 * One moment inside a transaction already running (`takeMoment` is this alone). `beforeBringBack` names the section
 * about to be replaced: its version is written even if nothing changed, and marked, like `kept` but for it alone.
 * `keepSection` names one whose words are kept beside others (0020): written and marked `kept`, for it alone.
 */
export async function momentIn(
  tx: Tx,
  deps: Pick<Deps, 'clock' | 'ids'>,
  pieceId: string,
  opts: { kept?: boolean; beforeBringBack?: string; keepSection?: string } = {},
): Promise<number> {
  const piece = await tx.piece(pieceId)
  if (!piece) return 0

  const changes: { working: Working; parent: Version | undefined }[] = []
  // One timestamp for the moment, later than anything in the piece before it, whatever the clock says:
  // so the outline in force at a moment can be told from the one after it (outlineAt).
  let at = deps.clock.now()
  for (const working of await tx.workingOf(pieceId)) {
    const parent = working.baseVersionId ? await tx.version(working.baseVersionId) : undefined
    if (parent) at = Math.max(at, parent.createdAt + 1)
    const unchanged = parent ? parent.content === working.content : working.content === ''
    const asked = opts.keepSection === working.sectionId || ((opts.kept || opts.beforeBringBack === working.sectionId) && parent)
    if (!unchanged || asked) changes.push({ working, parent })
  }
  const outline = piece.outlineId ? await tx.outline(piece.outlineId) : undefined
  const outlineChanged =
    !outline || outline.title !== piece.title || (outline.subtitle ?? '') !== (piece.subtitle ?? '') || !sameSections(outline.sections, piece.sections)
  if (changes.length === 0 && !outlineChanged) return 0

  if (outline) at = Math.max(at, outline.createdAt + 1)

  for (const { working, parent } of changes) {
    const version: Version = {
      id: deps.ids.next(),
      pieceId,
      sectionId: working.sectionId,
      parentId: parent?.id ?? null,
      seq: (parent?.seq ?? 0) + 1,
      createdAt: at,
      content: working.content,
      ...(opts.kept || opts.keepSection === working.sectionId ? { kept: true } : {}),
      ...(opts.beforeBringBack === working.sectionId ? { beforeBringBack: true } : {}),
    }
    await tx.putVersion(version)
    await tx.putWorking({ ...working, baseVersionId: version.id })
  }

  let outlineId = piece.outlineId
  if (outlineChanged) {
    const next: Outline = {
      id: deps.ids.next(),
      pieceId,
      parentId: outline?.id ?? null,
      seq: (outline?.seq ?? 0) + 1,
      createdAt: at,
      title: piece.title,
      ...(piece.subtitle ? { subtitle: piece.subtitle } : {}),
      sections: piece.sections.map((s) => ({ ...s })),
    }
    await tx.putOutline(next)
    outlineId = next.id
  }
  await tx.putPiece({ ...piece, outlineId })
  return changes.length + (outlineChanged ? 1 : 0)
}

/** Where a chapter starts in the text, and what the page held when it did. */
export interface ChapterStart {
  sectionId: string
  /** The section's text as the page holds it: the split runs only if this is what is stored. */
  whole: string
  /** The two halves: what stays, and what moves. */
  before: string
  after: string
  /** Empty, or the rest of a `# ` line. */
  title: string
  /** Chosen by the caller, which is what makes running it twice safe. */
  newSectionId: string
}

/**
 * Starts a chapter at a point, in one transaction: a moment first, so the undivided chapter stays in
 * history, then the current section shortened and the new one written after it. The working copies
 * carry the text until the next moment, so a crash before it is recovered as usual. Safe to run twice.
 * Refused, with nothing changed, unless `whole` is what is stored. Returns the piece as it now stands.
 */
export function startChapterAt(deps: Deps, pieceId: string, start: ChapterStart): Promise<Piece> {
  return deps.store.transaction(async (tx) => {
    const { sectionId, whole, before, after, title, newSectionId } = start
    const found = await tx.piece(pieceId)
    if (found?.kind !== 'book') throw new Error('Only a book has chapters.')
    if (found.sections.some((s) => s.sectionId === newSectionId)) return found
    const at = found.sections.findIndex((s) => s.sectionId === sectionId)
    if (at < 0 || (await current(tx, sectionId)).content !== whole) throw new Error('The words are not stored yet.')

    await momentIn(tx, deps, pieceId)
    const piece = (await tx.piece(pieceId))!
    const now = deps.clock.now()
    await tx.putWorking({ sectionId, pieceId, content: before, baseVersionId: await baseOf(tx, sectionId), updatedAt: now })
    await tx.putWorking({ sectionId: newSectionId, pieceId, content: after, baseVersionId: null, updatedAt: now })
    const next: Piece = {
      ...piece,
      sections: [...piece.sections.slice(0, at + 1), { sectionId: newSectionId, title }, ...piece.sections.slice(at + 1)],
      words: { ...piece.words, [sectionId]: countWords(before), [newSectionId]: countWords(after) },
      pages: withoutCounts(piece.pages, [sectionId]),
      // Its opening page, which is page 1 of the chapter on any screen's page.
      place: { sectionId: newSectionId, paragraph: 0, offset: 0, snippet: openingWords(after), page: 1, caret: true, at: now },
      updatedAt: now,
    }
    await tx.putPiece(next)
    return next
  })
}

/** What undo puts back together. Only the session that split a chapter knows this. */
export interface ChapterRejoin {
  /** The chapter going back. */
  sectionId: string
  /** The chapter it was split from. */
  into: string
  /** Its text as the page holds it: the rejoin runs only if this is what is stored. */
  whole: string
  seam: Seam
}

/** The chapter the text went back to, as it now stands. */
export interface Rejoined {
  piece: Piece
  sectionId: string
  content: string
}

/**
 * The reverse of a split, in one transaction: a moment first, so the chapter stays in history as it
 * stood, then its text back onto the end of the chapter before it, and the section out of the current
 * outline. Its versions stay, and earlier outlines still list it. Safe to run twice. Refused, with
 * nothing changed, unless `whole` is what is stored and `into` stands right before it. Words put aside for `into`
 * are settled before this is asked, and stop it while they cannot be (page/useRejoin.ts).
 */
export function rejoinChapter(deps: Deps, pieceId: string, rejoin: ChapterRejoin): Promise<Rejoined> {
  return deps.store.transaction(async (tx) => (await putBack(tx, deps, pieceId, rejoin, 'unsplit')).rejoined)
}

/** A chapter the writer joins to the one before it, with Backspace at the very start of its text. */
export type ChapterJoin = Omit<ChapterRejoin, 'seam'>

/** The chapter before, as it now stands. `joined`: false when the chapter was never in the book, so nothing was. */
export interface Joined extends Rejoined {
  joined: boolean
}

/**
 * A rejoin the writer asks for with Backspace, in any session (0003). As `rejoinChapter`, but the chapter's text
 * follows as paragraphs of its own, its title first as a plain one, and the book keeps that it was joined: every
 * chapter's tape has a tick from just before (0008). A chapter that is not in the book, as one never stored, joins
 * nothing, and nothing is written.
 */
export function joinChapter(deps: Deps, pieceId: string, join: ChapterJoin): Promise<Joined> {
  return deps.store.transaction(async (tx) => {
    const { rejoined, left } = await putBack(tx, deps, pieceId, join, 'joined')
    return { ...rejoined, joined: left }
  })
}

/** A chapter back onto the end of the one before it. `left`: it was in the book, and has left it now. */
async function putBack(
  tx: Tx,
  deps: Deps,
  pieceId: string,
  rejoin: ChapterJoin & { seam?: Seam },
  how: 'unsplit' | 'joined',
): Promise<{ rejoined: Rejoined; left: boolean }> {
  const { sectionId, into, whole, seam } = rejoin
  const found = await tx.piece(pieceId)
  if (found?.kind !== 'book') throw new Error('Only a book has chapters.')
  const at = found.sections.findIndex((s) => s.sectionId === sectionId)
  if (at < 0) {
    if (!found.sections.some((s) => s.sectionId === into)) throw new Error('The chapter it came from has left the book.')
    // Asked again once it is stored, as when storage dropped with the answer on its way: the same join, at the place it left.
    const already = how === 'joined' && found.left?.[sectionId]?.how === 'joined' && found.place?.sectionId === into
    return { rejoined: { piece: found, sectionId: into, content: (await current(tx, into)).content }, left: already }
  }
  if (found.sections[at - 1]?.sectionId !== into) throw new Error('The chapter it came from is not before it.')
  if ((await current(tx, sectionId)).content !== whole) throw new Error('The words are not stored yet.')

  await momentIn(tx, deps, pieceId)
  const piece = (await tx.piece(pieceId))!
  const now = deps.clock.now()
  const before = (await current(tx, into)).content
  const title = piece.sections[at]!.title
  const content = seam ? joinHalves(before, whole, seam, title) : joinApart(before, title, whole)
  const left = await leaving(tx, piece, sectionId, how)
  await tx.putWorking({ sectionId: into, pieceId, content, baseVersionId: await baseOf(tx, into), updatedAt: now })
  // The chapter's copy stays, stamped now: words the version before put aside for it are older, and no page starts from them.
  const copy = await tx.working(sectionId)
  if (copy) await tx.putWorking({ ...copy, updatedAt: now })
  const { [sectionId]: _, ...words } = piece.words ?? {}
  const next: Piece = {
    ...piece,
    sections: piece.sections.filter((s) => s.sectionId !== sectionId),
    words: { ...words, [into]: countWords(content) },
    pages: withoutCounts(piece.pages, [sectionId, into]),
    // Which page the join fell on is not known here: the page says, once it has opened there.
    place: { sectionId: into, ...joinIn(before, content), caret: true, at: now },
    left,
    updatedAt: now,
  }
  await tx.putPiece(next)
  return { rejoined: { piece: next, sectionId: into, content }, left: true }
}

/** What the page holds of a chapter, or what is put aside for it, beyond what is stored. */
export interface ChapterRemoval {
  sectionId: string
  /** Its text, its title, anything not stored yet: any of them not blank refuses. */
  held: string[]
}

/** The book without the chapter, and the chapter to open if the page was on it. */
export interface Removed {
  piece: Piece
  sectionId: string
  content: string
  /** When that chapter's text was last stored, for words kept for it and newer. */
  updatedAt: number
}

const blank = (text: string): boolean => text.trim() === ''

/**
 * Takes an empty chapter out of the book, in one transaction: a moment first, so the outline before it stays
 * in history, then the section out of the current outline, and a moment after. Its versions stay, and
 * earlier outlines still list it. Its working copy stays too, stamped now: words the version before put aside for
 * it are older, and no page starts from them. Words put aside bring it back only by 0020. Safe to run twice. Refused, with nothing changed and undefined back,
 * unless its stored text and title and all that is held for it are blank, and another chapter stays.
 */
export function removeChapter(deps: Deps, pieceId: string, removal: ChapterRemoval): Promise<Removed | undefined> {
  return deps.store.transaction(async (tx) => {
    const { sectionId, held } = removal
    const found = await tx.piece(pieceId)
    if (found?.kind !== 'book' || !held.every(blank)) return undefined
    const at = found.sections.findIndex((s) => s.sectionId === sectionId)
    if (at < 0) {
      const there = found.sections.find((s) => s.sectionId === found.place?.sectionId) ?? found.sections[0]!
      return { piece: found, sectionId: there.sectionId, ...(await current(tx, there.sectionId)) }
    }
    if (found.sections.length < 2 || !blank(found.sections[at]!.title) || !blank((await current(tx, sectionId)).content)) return undefined

    await momentIn(tx, deps, pieceId)
    const piece = (await tx.piece(pieceId))!
    const now = deps.clock.now()
    const copy = await tx.working(sectionId)
    await tx.putWorking({ sectionId, pieceId, content: copy?.content ?? '', baseVersionId: await baseOf(tx, sectionId), updatedAt: now })
    const left = await leaving(tx, piece, sectionId, 'removed')

    const sections = piece.sections.filter((s) => s.sectionId !== sectionId)
    const opens = (piece.sections[at - 1] ?? piece.sections[at + 1])!.sectionId
    const stands = await current(tx, opens)
    // The next chapter becomes chapter 1, and the title page is part of it now: its pages are laid out anew.
    const nowFirst = at === 0 ? sections[0]!.sectionId : undefined
    const { [sectionId]: _, ...words } = piece.words ?? {}
    const place = placeAfter(piece.place, sectionId, nowFirst, {
      sectionId: opens,
      paragraph: 0,
      offset: 0,
      snippet: openingWords(stands.content),
      // Chapter 1's opening page comes after the title page: the page says which it is, once it has opened there.
      ...(sections[0]!.sectionId === opens ? {} : { page: 1 }),
      caret: true,
      at: now,
    })
    await tx.putPiece({
      ...piece,
      sections,
      words,
      pages: withoutCounts(piece.pages, nowFirst ? [sectionId, nowFirst] : [sectionId]),
      ...(place ? { place } : {}),
      left,
      updatedAt: now,
    })
    await momentIn(tx, deps, pieceId)
    return { piece: (await tx.piece(pieceId))!, sectionId: opens, ...stands }
  })
}

/**
 * How the book's chapters left, with one more: this chapter, leaving now. Asked right after the moment that comes before
 * it leaves, so the stamp kept is that of the book as it last stood with the chapter in it.
 */
async function leaving(tx: Tx, piece: Piece, sectionId: string, how: Leaving): Promise<Record<string, Left>> {
  let at = piece.outlineId ? ((await tx.outline(piece.outlineId))?.createdAt ?? 0) : 0
  for (const working of await tx.workingOf(piece.id)) {
    const base = working.baseVersionId ? await tx.version(working.baseVersionId) : undefined
    if (base) at = Math.max(at, base.createdAt)
  }
  return { ...piece.left, [sectionId]: { how, at } }
}

/** A piece whose chapter is back in the book: how it had left is kept no more. */
export function withoutLeft<P extends Pick<Piece, 'left'>>(piece: P, sectionId: string): P {
  if (!piece.left || !(sectionId in piece.left)) return piece
  const { [sectionId]: _, ...others } = piece.left
  const { left: __, ...rest } = piece
  return (Object.keys(others).length > 0 ? { ...rest, left: others } : rest) as P
}

/** A chapter that is not in the book now, as history and the piece have it. */
export interface Gone {
  sectionId: string
  /** The last outline to list it, which thinning never takes (0005). */
  last: Outline
  /** The outline that followed: the first without it. None while no moment has been taken since it left. */
  next: Outline | undefined
  /** How it left, where that is known. */
  left: Left | undefined
}

/**
 * The chapters a book listed once and does not now, but those that left by an undone split: the ones the writer removed
 * or joined to the chapter before, and the ones of which it is not known. Each has a tick on every tape (0008).
 */
export function chaptersGone(piece: Piece, outlines: Outline[]): Gone[] {
  if (piece.kind !== 'book') return []
  const sorted = [...outlines].sort((a, b) => a.seq - b.seq)
  const here = new Set(piece.sections.map((s) => s.sectionId))
  const last = new Map<string, number>()
  for (const [i, o] of sorted.entries()) for (const s of o.sections) if (!here.has(s.sectionId)) last.set(s.sectionId, i)
  const gone: Gone[] = []
  for (const [sectionId, i] of last) {
    const left = howLeft(piece, sectionId, sorted[i]!)
    if (left?.how !== 'unsplit') gone.push({ sectionId, last: sorted[i]!, next: sorted[i + 1], left })
  }
  return gone
}

/**
 * What the book says of how a chapter left, while it is true of the last time it did: kept no earlier than the last
 * outline to list the chapter. A window from before this was kept copies the piece whole, so it can bring a chapter back
 * and take it out again with what was said of an earlier leaving still there: then it is not known.
 */
export function howLeft(piece: Pick<Piece, 'left'>, sectionId: string, last: Pick<Outline, 'createdAt'>): Left | undefined {
  const left = piece.left?.[sectionId]
  return left && left.at >= last.createdAt ? left : undefined
}

/** Each chapter stored, and whether its text is blank: a count of no words is not enough, for a lone dash is the writer's. */
export function storedChapters(deps: Pick<Deps, 'store'>, pieceId: string): Promise<ReadonlyMap<string, boolean>> {
  return deps.store.transaction(async (tx) => {
    const chapters = new Map<string, boolean>()
    for (const { sectionId } of (await tx.piece(pieceId))?.sections ?? []) chapters.set(sectionId, blank((await current(tx, sectionId)).content))
    return chapters
  })
}

/**
 * The chapters Contents offers to remove, by the rule `removeChapter` holds to, so an offer is not refused:
 * stored, with no title, no text, nothing `held` among the words put aside, and another stored chapter to stay.
 * The open chapter goes by what its page holds. One not stored yet is not offered: leaving it already removes it.
 */
export function removableChapters(
  chapters: ContentsChapter[],
  stored: ReadonlyMap<string, boolean>,
  open: { sectionId: string; blank: boolean },
  held: ReadonlySet<string>,
): ReadonlySet<string> {
  const empty = (id: string): boolean => (id === open.sectionId ? stored.has(id) && open.blank : stored.get(id) === true)
  // What is stored is read after the outline, so it can still hold a chapter that has just gone.
  const otherStays = (id: string): boolean => chapters.some((c) => c.sectionId !== id && stored.has(c.sectionId))
  return new Set(chapters.filter((c) => blank(c.title) && empty(c.sectionId) && !held.has(c.sectionId) && otherStays(c.sectionId)).map((c) => c.sectionId))
}

/** Where the writer's place stands once a chapter has gone: `moved`, if it was there. */
function placeAfter(place: Place | undefined, gone: string, nowFirst: string | undefined, moved: Place): Place | undefined {
  if (place?.sectionId === gone) return moved
  if (place?.sectionId !== nowFirst || !place) return place
  const { page: _, screen: __, ...left } = place
  return left
}

/** The version a section's working copy grew from: its own, else the section's latest. */
async function baseOf(tx: Tx, sectionId: string): Promise<string | null> {
  return (await tx.working(sectionId))?.baseVersionId ?? latest(await tx.versionsOf(sectionId))?.id ?? null
}

/** Where the two texts join: the end of what was there before. */
function joinIn(before: string, content: string): Pick<Place, 'paragraph' | 'offset' | 'snippet'> {
  const blocks = parse(before)
  const paragraph = Math.max(blocks.length - 1, 0)
  const last = blocks.at(-1)
  const there = parse(content)[paragraph]
  return { paragraph, offset: last ? wordsIn(last).length : 0, snippet: there ? wordsIn(there).replaceAll('\n', '').slice(0, 160) : '' }
}

/** A changed section's count no longer holds on any screen: it is unknown until it is laid out again. */
export function withoutCounts(pages: Piece['pages'], sectionIds: string[]): Piece['pages'] {
  if (!pages) return pages
  const left = (counts: Record<string, number> | undefined): Record<string, number> =>
    Object.fromEntries(Object.entries(counts ?? {}).filter(([id]) => !sectionIds.includes(id)))
  return { ...pages, phone: left(pages.phone), desktop: left(pages.desktop) }
}

/** A place's snippet: the first paragraph's words, as the page shows them. */
export function openingWords(markdown: string): string {
  const first = parse(markdown)[0]
  return first ? wordsIn(first).slice(0, 160) : ''
}

/** On launch: text left in working copies by a crash enters history first (0005, 0010). */
export async function recover(deps: Deps): Promise<number> {
  const pieces = await deps.store.transaction((tx) => tx.pieces())
  let written = 0
  for (const piece of pieces) written += await takeMoment(deps, piece.id)
  return written
}

/** The piece as it is now: each section's working copy, or its latest version. */
export function openPiece(deps: Pick<Deps, 'store'>, pieceId: string): Promise<{ piece: Piece; sections: OpenSection[] } | undefined> {
  return deps.store.transaction(async (tx) => {
    const piece = await tx.piece(pieceId)
    if (!piece) return undefined
    const sections: OpenSection[] = []
    for (const s of piece.sections) sections.push({ ...s, ...(await current(tx, s.sectionId)) })
    return { piece, sections }
  })
}

/** The piece as stored now, for what reads it again without opening it. */
export function storedPiece(deps: Pick<Deps, 'store'>, pieceId: string): Promise<Piece | undefined> {
  return deps.store.transaction((tx) => tx.piece(pieceId))
}

/** What is stored of a section: its piece, its working copy, and whether it has ever been kept in a moment. */
export interface StoredSection {
  piece: Piece | undefined
  working: Working | undefined
  hasVersions: boolean
}

export function storedSection(deps: Pick<Deps, 'store'>, pieceId: string, sectionId: string): Promise<StoredSection> {
  return deps.store.transaction(async (tx) => ({
    piece: await tx.piece(pieceId),
    working: await tx.working(sectionId),
    hasVersions: (await tx.versionsOf(sectionId)).length > 0,
  }))
}

export async function current(tx: Tx, sectionId: string): Promise<{ content: string; updatedAt: number }> {
  const working = await tx.working(sectionId)
  if (working) return { content: working.content, updatedAt: working.updatedAt }
  const version = latest(await tx.versionsOf(sectionId))
  return { content: version?.content ?? '', updatedAt: version?.createdAt ?? 0 }
}

/** Pieces in the library, most recent first. Put-away pieces wait elsewhere (0006). */
export async function library(deps: Pick<Deps, 'store'>): Promise<Piece[]> {
  return inLibrary(await deps.store.transaction((tx) => tx.pieces()))
}

/** Of all the pieces stored, those the library lists, in its order. */
export const inLibrary = (pieces: Piece[]): Piece[] => pieces.filter((p) => p.putAwayAt === undefined).sort((a, b) => b.updatedAt - a.updatedAt)

/** Puts a piece away: out of the library, kept whole, for 30 days (0006). Never asks first; `restore` undoes it. */
export function putAway(deps: Pick<Deps, 'store' | 'clock'>, pieceId: string): Promise<void> {
  return deps.store.transaction(async (tx) => {
    const piece = await tx.piece(pieceId)
    if (piece && piece.putAwayAt === undefined) await tx.putPiece({ ...piece, putAwayAt: deps.clock.now() })
  })
}

/** Brings a put-away piece back to the library as it was, with all its moments. */
export function restore(deps: Pick<Deps, 'store'>, pieceId: string): Promise<void> {
  return deps.store.transaction(async (tx) => {
    const piece = await tx.piece(pieceId)
    if (!piece || piece.putAwayAt === undefined) return
    const { putAwayAt: _, ...back } = piece
    await tx.putPiece(back)
  })
}

/** A section's versions, oldest first, ordered by their parents and never by the clock. */
export function history(versions: Version[]): Version[] {
  return [...versions].sort((a, b) => a.seq - b.seq)
}

export function latest(versions: Version[]): Version | undefined {
  return history(versions).at(-1)
}

/** The outline in force at a moment: the one that moment wrote, else the last before it (0005). */
export function outlineAt(outlines: Outline[], at: number): Outline | undefined {
  return [...outlines].sort((a, b) => b.seq - a.seq).find((o) => o.createdAt <= at)
}

/**
 * The stored sections, with this one added from the draft if it is new: journal days in date order,
 * anything else where the draft has it, before the next section that is stored, else at the end.
 */
export function joined(stored: Piece, draft: Piece, sectionId: string): Piece['sections'] {
  const known = (id: string): boolean => stored.sections.some((s) => s.sectionId === id)
  if (known(sectionId)) return stored.sections
  const at = draft.sections.findIndex((s) => s.sectionId === sectionId)
  if (at < 0) return stored.sections
  const added = draft.sections[at]!
  if (stored.kind === 'journal') return [...stored.sections, added].sort((a, b) => a.title.localeCompare(b.title))
  const next = draft.sections.slice(at + 1).find((s) => known(s.sectionId))
  const before = next ? stored.sections.findIndex((s) => s.sectionId === next.sectionId) : stored.sections.length
  return [...stored.sections.slice(0, before), added, ...stored.sections.slice(before)]
}

function sameSections(a: Piece['sections'], b: Piece['sections']): boolean {
  return a.length === b.length && a.every((s, i) => s.sectionId === b[i]!.sectionId && s.title === b[i]!.title)
}
