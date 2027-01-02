// Looking back (DESIGN.md, The Time Machine; docs/decisions/0005, 0008): the history as the writer walks
// it. It knows the Store and the product's words, and nothing of the page.

import { countWords } from './markdown'
import type { Kind, Outline, OutlineSection, Piece } from './model'
import { chaptersGone, current, type Deps, type Gone, history, latest, momentIn, openingWords, outlineAt, withoutCounts, withoutLeft } from './pieces'
import type { Tx } from './ports'
import { dayTitle } from './words'

/**
 * One tick on the tape: a point where the section differs from the tick before it, in its text or its title; or, on the
 * section that carries the title page, a kept moment under another name or subtitle, and what follows it (0020); or, in
 * a book, the book as it stood just before a chapter left it that is not in it now (0008).
 */
export interface Moment {
  /** When the section first stood like this. */
  at: number
  content: string
  /** The section's title as shown then: an essay's own, a chapter's, a journal day's date. */
  title: string
  /** The writer chose to keep it, here or in a repeat folded into it. */
  kept: boolean
  /** The chapters that left the book right after this and are not in it now: it differs from now, whatever its words. */
  before?: string[]
}

/** The section's title in a piece or an outline, or undefined if a book or journal does not list it there. */
function titleIn(kind: Kind, listing: { title: string; sections: OutlineSection[] }, sectionId: string): string | undefined {
  if (kind === 'essay') return listing.title
  const title = listing.sections.find((s) => s.sectionId === sectionId)?.title
  if (title === undefined) return undefined
  return kind === 'journal' ? dayTitle(title) : title
}

/**
 * A section's moments, oldest first; the last is now. Versions come in `seq` order, and time only picks a
 * point on that chain, which never goes backwards (0005). Only side-by-side repeats fold: text that
 * comes back later is a moment of its own. Works for any section by id, a removed chapter's too.
 *
 * Now is the working copy. Opening the Time Machine takes a moment first, so it is normally the last
 * version; in a window that does not write there may be words and a title no moment holds, and they
 * stand as a last moment, without anything being written.
 */
export function momentsOf(deps: Pick<Deps, 'store'>, pieceId: string, sectionId: string): Promise<Moment[]> {
  return deps.store.transaction(async (tx) => {
    const piece = await tx.piece(pieceId)
    if (!piece) return []
    const versions = history(await tx.versionsOf(sectionId))
    const outlines = [...(await tx.outlinesOf(pieceId))].sort((a, b) => a.seq - b.seq)
    const working = await tx.working(sectionId)
    const walked = walk(piece.kind, versions, outlines, sectionId)
    if (!working && walked.length === 0) return []
    // A chapter's own leaving is no tick of its own tape: its last moment is what it left with.
    const moments = beforeEachWent(
      walked,
      chaptersGone(piece, outlines).filter((g) => g.sectionId !== sectionId),
    )

    const last = moments.at(-1)
    const content = working?.content ?? last?.content ?? ''
    const title = titleIn(piece.kind, piece, sectionId) ?? last?.title ?? ''
    if (last?.content === content && last.title === title && !last.before) return moments
    const at = Math.max((last?.at ?? 0) + 1, working?.updatedAt ?? 0, piece.updatedAt)
    return [...moments, { at, content, title, kept: false }]
  })
}

/**
 * The moments on the chains as stored: each time the versions or an outline listing the section changed, folded.
 * A kept moment is not folded into one whose title page read differently: on the section that carries the title page,
 * a moment kept under another name or subtitle stands by itself, and so does what follows it (0020).
 */
function walk(kind: Kind, versions: { createdAt: number; content: string; kept?: boolean }[], outlines: Outline[], sectionId: string): Moment[] {
  const listing = outlines.filter((o) => titleIn(kind, o, sectionId) !== undefined)
  const times = [...new Set([...versions.map((v) => v.createdAt), ...listing.map((o) => o.createdAt)])].sort((a, b) => a - b)
  const moments: Moment[] = []
  let next = 0
  let content = ''
  // Thinning can take the outline a section first stood in: until one lists it, the first that does gives its title.
  let title = listing[0] ? (titleIn(kind, listing[0], sectionId) ?? '') : ''
  /** What the title page read at the last moment told apart, where this section carries it. */
  let pageThen = ''
  for (const at of times) {
    let kept = false
    for (; next < versions.length && versions[next]!.createdAt <= at; next++) {
      content = versions[next]!.content
      kept ||= !!versions[next]!.kept
    }
    const outline = outlineAt(outlines, at)
    title = (outline && titleIn(kind, outline, sectionId)) ?? title
    // Where another section carries the title page for a moment, this one's is taken as it was: nothing of it changed.
    const page = kind !== 'essay' && outline?.sections[0]?.sectionId === sectionId ? JSON.stringify([outline.title, outline.subtitle ?? '']) : pageThen
    const last = moments.at(-1)
    const sameTitlePage = page === pageThen || (!kept && !last?.kept)
    if (last?.content === content && last.title === title && sameTitlePage) last.kept ||= kept
    else {
      moments.push({ at, content, title, kept })
      pageThen = page
    }
  }
  return moments
}

/**
 * The time to stand at to see the book as it was just before a chapter left: the instant before the first outline
 * without it. Until a moment has been taken since, the last outline to list it is the newest, and its own time is the
 * only one at which the book still lists the chapter.
 */
function justBefore(gone: Gone): number {
  return gone.next ? Math.max(gone.last.createdAt, gone.next.createdAt - 1) : gone.last.createdAt
}

/**
 * The tape with a tick from just before each chapter went (0008). The section reads there as it did at the moment before,
 * and was not yet in the book if it has none: only Contents need differ. Where the section has a moment of that very
 * state, stamped with the book's last moment before the chapter left, that moment is the tick: one, not two.
 */
function beforeEachWent(walked: Moment[], gone: Gone[]): Moment[] {
  const moments = [...walked]
  for (const g of [...gone].sort((a, b) => justBefore(a) - justBefore(b))) {
    const at = justBefore(g)
    const i = moments.findLastIndex((m) => m.at <= at)
    const stood = moments[i]
    if (stood && (stood.at === at || stood.at === g.left?.at)) stood.before = [...(stood.before ?? []), g.sectionId]
    else moments.splice(i + 1, 0, { at, content: stood?.content ?? '', title: stood?.title ?? walked[0]?.title ?? '', kept: false, before: [g.sectionId] })
  }
  return moments
}

/** What is needed to tell the sections a piece listed at any time: the piece as stored, and its outlines. */
export interface Listing {
  piece: Piece
  outlines: Outline[]
}

/** The piece's listings, read once: they are small, and the sections themselves are read only as they are reached. */
export function listingOf(deps: Pick<Deps, 'store'>, pieceId: string): Promise<Listing | undefined> {
  return deps.store.transaction(async (tx) => {
    const piece = await tx.piece(pieceId)
    if (!piece) return undefined
    return { piece, outlines: [...(await tx.outlinesOf(pieceId))].sort((a, b) => a.seq - b.seq) }
  })
}

/** A section as a piece listed it at a time. */
export interface Listed extends OutlineSection {
  /** It is not in the piece now: removed since. */
  removed: boolean
}

/** The piece's outline as it stood at a time: what a title page and Contents show of it. */
export interface Shape {
  title: string
  /** A book's subtitle. */
  subtitle?: string
  /** In reading order. A journal's days run oldest first, whatever order they were stored in. */
  sections: Listed[]
}

/**
 * The piece's outline in force at a time (0005): its title, subtitle and sections then, so a chapter added
 * since is absent and one removed since is there, marked. Before its first outline, the oldest; after its
 * last, the piece as it stands, which a window that does not write may know better.
 */
export function shapeAt(listing: Listing, at: number): Shape {
  const { piece, outlines } = listing
  const newest = outlines.at(-1)
  const from = !newest || at > newest.createdAt ? piece : (outlineAt(outlines, at) ?? outlines[0]!)
  const now = new Set(piece.sections.map((s) => s.sectionId))
  const sections = from.sections.map((s): Listed => ({ ...s, removed: !now.has(s.sectionId) }))
  return {
    title: from.title,
    ...(from.subtitle !== undefined && { subtitle: from.subtitle }),
    sections: piece.kind === 'journal' ? sections.sort((a, b) => a.title.localeCompare(b.title)) : sections,
  }
}

/** The sections the piece listed at a time, in reading order. */
export function sectionsAt(listing: Listing, at: number): Listed[] {
  return shapeAt(listing, at).sections
}

/**
 * The time the writer stands at on choosing a moment of the tape. A moment holds until the next one of
 * its section, so it stands at its own time; the last holds until now, so choosing it is choosing now,
 * when a chapter added after it is there. Infinity is now: later than any time the history holds.
 */
export function timeOf(moments: Moment[], index: number): number | undefined {
  if (index < 0 || index >= moments.length) return undefined
  return index === moments.length - 1 ? Number.POSITIVE_INFINITY : moments[index]!.at
}

/** The section a turn reaches from this one, on (1) or back (-1), or none past the ends or from one not listed. */
export function sectionBeyond(sections: readonly OutlineSection[], sectionId: string, dir: 1 | -1): string | undefined {
  const here = sections.findIndex((s) => s.sectionId === sectionId)
  return here < 0 ? undefined : sections[here + dir]?.sectionId
}

/** What a section reads as at a time. */
export interface Reading {
  /** The moment under the hairline, or -1 where the section has none. */
  index: number
  content: string
  title: string
}

/**
 * A section at a time: the latest of its moments at or before it. A section the piece listed then with
 * no moment yet reads as empty, under the title it was listed with; the tape stands on its first moment,
 * the nearest it has. With no time to stand at, there is nothing to read.
 */
export function readingAt(moments: Moment[], at: number | undefined, listedTitle: string): Reading {
  if (at === undefined) return { index: -1, content: '', title: listedTitle }
  const found = moments.findLastIndex((m) => m.at <= at)
  const moment = moments[found]
  if (moment) return { index: found, content: moment.content, title: moment.title }
  return { index: moments.length > 0 ? 0 : -1, content: '', title: listedTitle }
}

/**
 * A section's text at a time, read alone: Contents lays each chapter out to count its pages, and a chapter
 * is not worth its whole tape for that. As `momentsOf` reads it: a time past every version, now, is the
 * working copy; a time before the first version is empty.
 */
export function textAt(deps: Pick<Deps, 'store'>, sectionId: string, at: number): Promise<string> {
  return deps.store.transaction((tx) => textIn(tx, sectionId, at))
}

/** One section's text at a time, inside a transaction. */
async function textIn(tx: Tx, sectionId: string, at: number): Promise<string> {
  const versions = history(await tx.versionsOf(sectionId))
  if (at === Number.POSITIVE_INFINITY) {
    const working = await tx.working(sectionId)
    return working?.content ?? versions.at(-1)?.content ?? ''
  }
  return versions.findLast((v) => v.createdAt <= at)?.content ?? ''
}

/**
 * Several sections' words at a time, as `textAt` reads their text: a journal's Days as it was lists each day with the
 * words it held then. A section with no version yet has none. The reader remembers what it has read: a section is
 * indexed once, and a text counted once, so moving to another time reads only the days whose words are new there.
 * What a section held is fixed while the Time Machine is open (nothing is written), so the memory is for that long.
 */
export function wordsReader(deps: Pick<Deps, 'store'>): (sectionIds: readonly string[], at: number) => Promise<Record<string, number>> {
  const indexes = new Map<string, Promise<TextIndex>>()
  /** Words by the name of the text they were counted from. */
  const counted = new Map<string, number>()
  return async (sectionIds, at) => {
    const words: Record<string, number> = {}
    await Promise.all(
      sectionIds.map(async (id) => {
        let found = indexes.get(id)
        if (!found) {
          found = textIndexOf(deps, id)
          indexes.set(id, found)
        }
        const index = await found
        const key = index.keyAt(at)
        let n = counted.get(key)
        if (n === undefined) {
          n = countWords(await index.read(key))
          counted.set(key, n)
        }
        words[id] = n
      }),
    )
    return words
  }
}

/** What a section's text rests on over time, read once: which text it held at a time, named, and the words each name stands for. */
export interface TextIndex {
  /** Names the text held at this time. The same words are the same name, so a count made of them can be kept; a time before the first version names the empty text. */
  keyAt(at: number): string
  /** The words a name stands for. */
  read(key: string): Promise<string>
}

/** The working copy, when it has words no version holds. */
const WORKING = 'working'

/**
 * A section's text named by what it rests on, so the tape can move through a history without every step
 * reading and laying out each chapter again: a chapter that did not change between two times has the same name
 * at both, and the numbers made of it stay. Names are light and the words are read only when a name is new.
 * As `textAt` reads it. What a section held is fixed while the Time Machine is open (nothing is written).
 */
export async function textIndexOf(deps: Pick<Deps, 'store'>, sectionId: string): Promise<TextIndex> {
  // What the transaction returns is copied, so it holds data only.
  const { runs, newest } = await deps.store.transaction(async (tx) => {
    const versions = history(await tx.versionsOf(sectionId))
    const working = await tx.working(sectionId)
    // One stretch for each run of the same words: it is named by the first version that held them.
    const runs: { createdAt: number; id: string }[] = []
    let words: string | undefined
    for (const v of versions) {
      if (v.content === words) continue
      words = v.content
      runs.push({ createdAt: v.createdAt, id: v.id })
    }
    const newest = working && working.content !== (words ?? '') ? { key: `${WORKING}:${working.updatedAt}`, content: working.content } : undefined
    return { runs, newest }
  })
  return {
    keyAt(at) {
      if (at === Number.POSITIVE_INFINITY) return newest?.key ?? runs.at(-1)?.id ?? ''
      return runs.findLast((r) => r.createdAt <= at)?.id ?? ''
    },
    read(key) {
      if (key === '') return Promise.resolve('')
      if (key === newest?.key) return Promise.resolve(newest.content)
      return deps.store.transaction(async (tx) => (await tx.version(key))?.content ?? '')
    },
  }
}

/**
 * The moment the Time Machine opens on: the most recent that differs from now, or none, which is
 * *Nothing earlier*. Each moment differs from the one after it, so that is the one before now.
 */
export function momentToOpen(moments: Moment[]): Moment | undefined {
  return moments.at(-2)
}

// ——— Bring back ———

/** What a bring back asks for: a moment as the writer saw it, of one section. */
export interface BringBack {
  sectionId: string
  /** The moment on screen: when it stands, and the words the writer saw there. */
  at: number
  content: string
  /**
   * The time the writer's Contents stood at, when the section is a chapter removed since: where it returns is where it stood in the
   * book then. Left out, or where the book then did not list it, the time of the moment decides.
   */
  listedAt?: number
  /** Whether this window still writes the piece. Asked inside the transaction, before anything is written. */
  writes(): boolean
}

/** The section as it stands once brought back, at hand for the page to open on. */
export interface BroughtBack {
  piece: Piece
  sectionId: string
  content: string
  /** When the section's text was stored: kept words older than this never start the page. */
  updatedAt: number
  /** False when the section already held that text, and nothing was written. */
  changed: boolean
}

export type Refusal = 'not-writing' | 'left' | 'gone'

/** A bring back that did not run, with nothing written. */
export class BringBackRefused extends Error {
  constructor(readonly reason: Refusal) {
    super(`Not brought back: ${reason}`)
  }
}

/** A chapter removed since, as the book listed it: its title, and the chapter that stood before it. */
interface OldPlace {
  title: string
  /** The chapter before it then, or none when it was the first. */
  before: string | undefined
}

/**
 * Where a chapter that is not in the book now stood: in the outline in force at `listedAt`, or else at the moment; if that
 * outline did not list it (a time before it, or the moment's own was thinned), the newest that did. Undefined where none did.
 * Its title is the one the writer saw at the moment, the outline's at that time.
 */
function oldPlaceOf(outlines: Outline[], sectionId: string, at: number, listedAt: number): OldPlace | undefined {
  const sorted = [...outlines].sort((a, b) => a.seq - b.seq)
  const lists = (o: Outline | undefined): o is Outline => !!o?.sections.some((s) => s.sectionId === sectionId)
  const newest = sorted.findLast(lists)
  const stood = outlineAt(sorted, listedAt)
  const where = lists(stood) ? stood : newest
  if (!where) return undefined
  const seen = outlineAt(sorted, at)
  const title = (lists(seen) ? seen : where).sections.find((s) => s.sectionId === sectionId)!.title
  const index = where.sections.findIndex((s) => s.sectionId === sectionId)
  return { title, before: where.sections[index - 1]?.sectionId }
}

/** The chapter back in the book: after the one that stood before it, at the start if it was the first, at the end if that one is gone too. */
function withChapterBack(sections: OutlineSection[], back: OutlineSection, before: string | undefined): OutlineSection[] {
  if (before === undefined) return [back, ...sections]
  const at = sections.findIndex((s) => s.sectionId === before)
  return at < 0 ? [...sections, back] : [...sections.slice(0, at + 1), back, ...sections.slice(at + 1)]
}

/**
 * Makes a section's text at a moment its current text (0005, 0008), in one transaction, or not at all:
 * - the text it replaces is written first as a version marked `beforeBringBack`, even if it matches the last
 *   one, with the stamp of any moment (`momentIn`), so it and the outline in force then are never thinned;
 * - then the old text as a new version, stamped later, and the working copy points at it;
 * - the section's word count follows, its page counts are dropped, and a place in it goes to its opening.
 * Only that section's text changes: its title and the rest of the piece stay. Running it again writes
 * nothing, for the section then already holds that text.
 *
 * A chapter removed since comes back too: with the title it had then, after the chapter that stood before it
 * then, at the start if it was the first, and at the end if that chapter is gone too. The book's outline changes
 * in the second moment, stamped later than the marked version and than every outline before it, as removing a
 * chapter does (0005), so the outline in force at any earlier moment is still the one that was.
 *
 * Refused, with nothing written: when this window no longer writes the piece, when the section is not in the
 * piece (and is no chapter of a book removed since), and when the moment has gone (thinning in another window took
 * it, so what the writer saw is not what is stored). Words put aside for the section are settled before this is
 * asked, and stop it while they cannot be (app/bringBack.ts).
 */
export function bringBack(deps: Deps, pieceId: string, request: BringBack): Promise<BroughtBack> {
  return deps.store.transaction(async (tx) => {
    const { sectionId, at, content } = request
    if (!request.writes()) throw new BringBackRefused('not-writing')
    const found = await tx.piece(pieceId)
    if (!found) throw new BringBackRefused('left')
    const inBook = found.sections.some((s) => s.sectionId === sectionId)
    // A chapter removed since is brought back into the book as well, so it is never "already" as it was.
    const old = inBook || found.kind !== 'book' ? undefined : oldPlaceOf(await tx.outlinesOf(pieceId), sectionId, at, request.listedAt ?? at)
    if (!inBook && !old) throw new BringBackRefused('left')
    const now = await current(tx, sectionId)
    // The versions as stored now, not as the writer saw them: the moment must still stand as it was seen.
    const then = history((await tx.versionsOf(sectionId)).filter((v) => v.createdAt <= at)).at(-1)
    const textChanged = now.content !== content
    // A section that already holds the text has nothing to bring back; so does a chapter removed since, but for its place in the book.
    if (!textChanged && inBook) return { piece: found, sectionId, content, updatedAt: now.updatedAt, changed: false }
    if (textChanged && then?.content !== content) throw new BringBackRefused('gone')

    // A section with versions and no working copy: its text is its latest version, which the moment below needs to hold.
    const head = latest(await tx.versionsOf(sectionId))
    if (!(await tx.working(sectionId))) {
      await tx.putWorking({ sectionId, pieceId, content: head?.content ?? '', baseVersionId: head?.id ?? null, updatedAt: head?.createdAt ?? 0 })
    }
    // The text being replaced, marked. The outline changes only in a later moment, as removing a chapter does (0005).
    await momentIn(tx, deps, pieceId, textChanged ? { beforeBringBack: sectionId } : {})
    const piece = (await tx.piece(pieceId))!
    const working = (await tx.working(sectionId))!
    // Never earlier than what the working copy was stamped: a journal entry overtaken by it must stay overtaken (ruling 8).
    const stamp = Math.max(deps.clock.now(), now.updatedAt + 1)
    if (textChanged) await tx.putWorking({ ...working, content, updatedAt: stamp })
    const sections = old ? withChapterBack(piece.sections, { sectionId, title: old.title }, old.before) : piece.sections
    const place: Piece['place'] =
      old || piece.place?.sectionId === sectionId
        ? {
            sectionId,
            paragraph: 0,
            offset: 0,
            snippet: openingWords(content),
            ...(sections[0]?.sectionId === sectionId ? {} : { page: 1 }),
            caret: false,
            at: stamp,
          }
        : piece.place
    // Chapter 1 has the title page: with a chapter back at the start, the one that had it has it no more, and its pages are laid out anew.
    const lost = old && sections[0]?.sectionId === sectionId ? piece.sections[0]?.sectionId : undefined
    await tx.putPiece({
      ...withoutLeft(piece, sectionId),
      sections,
      words: { ...piece.words, [sectionId]: countWords(content) },
      pages: withoutCounts(piece.pages, lost ? [sectionId, lost] : [sectionId]),
      ...(place ? { place } : {}),
      updatedAt: stamp,
    })
    // The old text as a version of its own, and a chapter back in the outline, stamped later than the marked one by the same rule.
    await momentIn(tx, deps, pieceId)
    // The version was stamped by the moment rule, which can be later than the clock: the working copy is never earlier than it.
    let updatedAt = textChanged ? stamp : now.updatedAt
    if (textChanged) {
      const version = latest(await tx.versionsOf(sectionId))
      updatedAt = Math.max(stamp, version?.createdAt ?? 0)
      if (updatedAt !== stamp) await tx.putWorking({ ...(await tx.working(sectionId))!, updatedAt })
    }
    return { piece: (await tx.piece(pieceId))!, sectionId, content, updatedAt, changed: true }
  })
}
