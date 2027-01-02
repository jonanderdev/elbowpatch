// Saving a page (docs/decisions/0020): a save replaces only the words it was written from. This is the one place
// that decides which words win when a section turns out to have two sets of them, and where the others go.

import { countWords } from './markdown'
import type { Outline, OutlineSection, Piece, Screen, Working } from './model'
import { current, type Deps, firstStored, howLeft, joined, latest, momentIn, outlineAt, sectionIn, withoutCounts, withoutLeft } from './pieces'
import type { Tx } from './ports'

/** What a page holds of its section: its words, and the titles it has a field for. */
export interface PageWords {
  words: string
  /** A chapter's title. Left out where the page has none to give: a day's is its date, an essay's is the piece's name. */
  title?: string
  /** The piece's subtitle, on the page that carries its title page. */
  subtitle?: string
}

/**
 * What a save was written from: the words themselves, or their fingerprint, which is all that words put aside carry
 * (a long text is not kept twice outside the database).
 */
export type WrittenFrom = Omit<PageWords, 'words'> & ({ words: string } | { print: string })

let printed: { words: string; print: string } | undefined

/** A short fingerprint of a text: its length and two hashes of it. Two texts with one fingerprint are taken to be the same. */
export function printOf(words: string): string {
  if (printed?.words === words) return printed.print
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < words.length; i++) {
    const c = words.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  const print = `${words.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`
  printed = { words, print }
  return print
}

const wordsAre = (from: WrittenFrom, words: string): boolean => ('print' in from ? from.print === printOf(words) : from.words === words)

/** The piece's name as a page holds it, and every name that was written from. */
export interface PageName {
  holds: string
  /**
   * First what the page read or last took to be stored; then each name of its own that may have been stored since.
   * Left out by words an earlier version put aside, whose name was stored with them: it still is, over any, unless
   * something was stored for the piece since (`leftAt`).
   */
  from?: string[]
}

/** The name a piece goes by once this one is saved over it: this one, if it was written from the one stored. */
export const nameOver = (stored: string, name: PageName | undefined): string => (name && (!name.from || name.from.includes(stored)) ? name.holds : stored)

export interface PageSave {
  /** The piece as the page knows it: a piece or a section never stored is written from this. */
  draft: Piece
  sectionId: string
  /** What the page holds now. */
  holds: PageWords
  /**
   * What that was written from. First what the page read as it opened or last stored; then each earlier try of its
   * own that may have landed, for a save reported as refused can have been stored all the same.
   */
  from: WrittenFrom[]
  /**
   * The piece's name, from a page with a field for it. It goes by the rule on its own, whatever becomes of the words:
   * it replaces only a name it was written from, whoever saves it. Any other stays, and is no reason to keep both.
   * Asked inside the transaction: nothing when the page no longer stands by it, a newer one having been given since.
   */
  name?(): PageName | undefined
  /** The section's page count as the page lays it out, stored with its words. */
  pages?: { screen: Screen; count: number }
  /** Whether this is the open page of the window that holds the piece. Asked inside the transaction. */
  open(): boolean
  /** Whether what is to be stored waits no more: settled, or put aside anew, since it was read. Asked inside the transaction. */
  replaced?(): boolean
  /**
   * When the version before left it. It does not say what it was written from: it goes by this date instead
   * (`byItsDate`), and is stored with it.
   */
  leftAt?: number
}

/**
 * A save that says what it stores only once the store gets to it, inside the transaction: however long it waited, it
 * is then what the page holds. Nothing, when nothing of the page waits to be stored by then. Asked again if run twice.
 */
export interface SaveOnceReached {
  pieceId: string
  reached(): PageSave | undefined
}

export interface PageSaved {
  /** The piece as it now stands. Its name is the page's only if the page's was written from the one stored. */
  piece: Piece | undefined
  /**
   * Whether nothing of what the page holds waits any more: it is the section's text and titles now, or, for a chapter
   * that has left the book and stays out, there was nothing new in it to write. False: the text is not this page's.
   * Either both are kept, or nothing waited to be stored any more and nothing was written.
   */
  stored: boolean
  /**
   * Both were kept, one as a kept moment of the section. `words`: it holds other words, for the writer to read there.
   * `titles`: only its titles differ, or it has no words.
   */
  kept?: 'words' | 'titles'
  /** The kept moment was there before this save, which wrote none: another save, or the writer, had kept the same words under the same titles. */
  already?: true
  /** The journal's day this was a save for, when it lists the date under another id than the save's. */
  day?: string
  /**
   * The chapter had left the book, and this save brought it back. `removed`: the writer had removed it, words or not.
   * `rejoined`: it had been rejoined to the one before, or it left before the book kept how, so it cannot be known:
   * what the page says then is true of both.
   */
  back?: 'removed' | 'rejoined'
}

/**
 * Stores a page's words, titles and page count, in one transaction, by the rule of 0020:
 *
 * | What is stored                       | What happens                 |
 * |--------------------------------------|------------------------------|
 * | what the save was written from       | its words become the text    |
 * | the save's own words already         | nothing                      |
 * | anything else                        | both are kept                |
 *
 * When both are kept, the open page of the window that holds the piece stays the text, and what was stored becomes
 * a kept moment. Any other save leaves the text as it is, and its own words become the kept moment, under the
 * titles of its page. The same words are never kept twice. What waits no more by the time the store is reached is not written.
 * The piece's name goes by the first two rows alone: over any other name it is not written, and nothing is kept for it.
 *
 * A page is compared only on the titles it has a field for. A chapter that has left the book, by being removed or
 * rejoined, comes back when the save holds something new for it, with a kept moment of what it left with and one of
 * what brought it back; otherwise nothing of it is written. Safe to run twice.
 *
 * A day is its date: a save for a journal's day not listed, whose date is listed under another id, is a save for the
 * day listed, by the same rule. A day left empty was never here, and is not.
 */
export function savePage(deps: Deps, asked: PageSave | SaveOnceReached): Promise<PageSaved> {
  return deps.store.transaction(async (tx) => {
    const pieceId = 'reached' in asked ? asked.pieceId : asked.draft.id
    const found = await tx.piece(pieceId)
    const mine = 'reached' in asked ? asked.reached() : asked
    if (!mine) return { piece: found, stored: false }
    const { draft } = mine
    // One left empty was never here (`store`): it is no save for the day listed either.
    const neverWritten = mine.holds.words === '' && mine.from.every((from) => wordsAre(from, ''))
    // Looked for by each save as it lands: another of the same page, or another window, may have stored the day since it was asked.
    const sectionId = found && !neverWritten ? sectionIn(found, draft, mine.sectionId) : mine.sectionId
    const save = byItsDate(found, await tx.working(sectionId), { ...mine, sectionId })
    const { holds } = save
    const now = async (stored: boolean, both: Pick<PageSaved, 'kept' | 'already'> = {}): Promise<PageSaved> => ({
      piece: await tx.piece(pieceId),
      stored,
      ...both,
      ...(sectionId === mine.sectionId ? {} : { day: sectionId }),
    })
    if (save.replaced?.()) return now(false)

    const listed = found?.sections.find((s) => s.sectionId === sectionId)
    const outlines = found && !listed ? await tx.outlinesOf(pieceId) : []
    const left = lastListing(outlines, sectionId)
    // A piece or a section never stored has no other words; nor has one stored that no outline lists: it joins from the draft.
    if (!found || (!listed && !left)) {
      await store(tx, deps, save)
      return now(true)
    }
    const words = (await current(tx, sectionId)).content
    const knows = (there: PageWords): boolean => same(there, holds, holds) || save.from.some((from) => same(there, from, holds))

    const subtitle = found.subtitle ?? ''
    if (left) {
      // A chapter that has left the book comes back for something new, and otherwise nothing of it is written (0020).
      // Never new: blank, what its history has, or what the page read or last stored, which is the first of `from`.
      const read = save.from[0]
      const newWords =
        !blank(holds.words) &&
        !(read && wordsAre(read, holds.words)) &&
        ![words, ...(await tx.versionsOf(sectionId)).map((v) => v.content)].includes(holds.words)
      const had = [read?.title, ...outlines.flatMap((o) => o.sections.filter((s) => s.sectionId === sectionId).map((s) => s.title))]
      const newTitle = holds.title !== undefined && !blank(holds.title) && !had.includes(holds.title)
      // The name and subtitle are the book's from any page, each only over the one it was written from.
      const { subtitle: typed, ...mine } = holds
      const forBook = typed !== undefined && save.from.some((from) => from.subtitle === subtitle) ? { subtitle: typed } : {}
      if (!newWords && !newTitle) {
        await store(tx, deps, { ...save, holds: { words, ...forBook } })
        return now(true)
      }
      // First a moment of what is stored, so nothing waiting elsewhere is stamped under a book that lists the chapter
      // before it was back. Then it stands where it last stood. If it left with anything not kept already, a moment
      // of it as it left, kept: its outline gives it the title it left with. Then this page's words and title, and a
      // moment of those, kept for good, so the same never brings it back twice.
      const keepLeft = (!blank(words) || !blank(left.title)) && !(await alreadyKept(tx, pieceId, sectionId, { words, title: left.title }))
      await tx.putWorking(await workingOf(tx, pieceId, sectionId))
      await momentIn(tx, deps, pieceId)
      const piece = (await tx.piece(pieceId))!
      const sections = withChapterAgain(piece.sections, left.among, { sectionId, title: left.title })
      // Back at the start, it takes the title page from the chapter that was first, whose page counts are forgotten, as after a bring back.
      const pages = withoutCounts(piece.pages, sections[0]!.sectionId === sectionId ? [piece.sections[0]!.sectionId] : [])
      await tx.putPiece({
        ...withoutLeft(piece, sectionId),
        sections,
        words: { ...piece.words, [sectionId]: countWords(holds.words) },
        ...(pages ? { pages } : {}),
      })
      if (keepLeft) await momentIn(tx, deps, pieceId, { keepSection: sectionId })
      await store(tx, deps, { ...save, holds: { ...mine, ...forBook } })
      await momentIn(tx, deps, pieceId, { keepSection: sectionId })
      // How it left is what the piece says of it, words or not; a chapter that left before that was kept says nothing.
      return { ...(await now(true)), back: howLeft(found, sectionId, left)?.how === 'removed' ? 'removed' : 'rejoined' }
    }

    const there: PageWords = { words, title: listed?.title ?? '', subtitle }
    if (knows(there)) {
      await store(tx, deps, save)
      return now(true)
    }

    const both = (other: string, written: boolean): Pick<PageSaved, 'kept' | 'already'> => ({
      kept: there.words === holds.words || blank(other) ? 'titles' : 'words',
      ...(written ? {} : { already: true }),
    })
    if (save.open()) {
      const written = await keepStored(tx, deps, pieceId, sectionId, { ...there, name: found.title })
      await store(tx, deps, save)
      return now(true, both(there.words, written))
    }
    // The kept moment stands under its page's name, if that was typed there. The piece takes the name by itself.
    const name = save.name?.()
    const written = await keepBeside(tx, deps, pieceId, sectionId, { ...holds, ...(name && name.holds !== name.from?.[0] ? { name: name.holds } : {}) })
    const piece = (await tx.piece(pieceId))!
    const title = nameOver(piece.title, save.name?.())
    if (title !== piece.title) await tx.putPiece({ ...piece, title, updatedAt: deps.clock.now() })
    return now(false, both(holds.words, written))
  })
}

/**
 * A save the version before left goes by its dates, as that version did.
 * - **Its words:** the newer of the two stays the text, by the date of the stored text, and the other is kept as a moment.
 * - **Its name, its chapter's title and its subtitle:** only when nothing was stored for the piece after it. Otherwise
 *   a later save overtook them, as when a save was refused and the writer typed the title on: they are left out, and
 *   what is stored stays. A chapter the piece does not list has no other title, and keeps its own.
 * - **Words kept as a moment** stand under the title and subtitle they were left with, which are not stored for it.
 */
function byItsDate(found: Piece | undefined, working: Working | undefined, save: PageSave): PageSave {
  const at = save.leftAt
  if (at === undefined) return save
  const newer = !working || working.updatedAt < at
  const overtaken = found !== undefined && found.updatedAt > at
  const listed = found?.sections.some((s) => s.sectionId === save.sectionId)
  const { words, title } = save.holds
  const holds = newer && overtaken ? { words, ...(listed || title === undefined ? {} : { title }) } : save.holds
  return { ...save, holds, ...(newer && !overtaken ? {} : { name: () => undefined }), from: [], open: () => newer }
}

/** A chapter as the book last listed it: its title, and the chapters it stood among. */
interface Left {
  title: string
  among: OutlineSection[]
  /** When that outline was written. */
  createdAt: number
}

function lastListing(outlines: Outline[], sectionId: string): Left | undefined {
  const last = [...outlines].sort((a, b) => b.seq - a.seq).find((o) => o.sections.some((s) => s.sectionId === sectionId))
  return last && { title: last.sections.find((s) => s.sectionId === sectionId)!.title, among: last.sections, createdAt: last.createdAt }
}

/** The book's chapters with one that left back where it last stood: after the nearest chapter before it that is still there. */
function withChapterAgain(sections: OutlineSection[], among: OutlineSection[], chapter: OutlineSection): OutlineSection[] {
  const before = among
    .slice(
      0,
      Math.max(
        0,
        among.findIndex((s) => s.sectionId === chapter.sectionId),
      ),
    )
    .reverse()
  const at = before.map((b) => sections.findIndex((s) => s.sectionId === b.sectionId)).find((i) => i >= 0) ?? -1
  return [...sections.slice(0, at + 1), chapter, ...sections.slice(at + 1)]
}

const blank = (text: string): boolean => text.trim() === ''

/**
 * Whether what is stored is what a page held: its words, and each title the saving page has a field for. A page is
 * never asked about a title it cannot show, whatever it is told it was written from.
 */
function same(there: PageWords, page: WrittenFrom, has: PageWords): boolean {
  if (!wordsAre(page, there.words)) return false
  if (has.title !== undefined && page.title !== undefined && there.title !== undefined && page.title !== there.title) return false
  return has.subtitle === undefined || page.subtitle === undefined || page.subtitle === there.subtitle
}

/**
 * The page's words, titles, name and page count become the section's, with one write of the piece. A section new in
 * the draft joins the piece with its first words or its first title, so one left empty was never here; a journal
 * never stored is stored by its name alone, and its day waits for its first words. Only what differs is written.
 */
async function store(tx: Tx, deps: Pick<Deps, 'clock'>, save: PageSave): Promise<void> {
  const { draft, sectionId, holds, pages } = save
  const stored = await tx.piece(draft.id)
  // What the version before left is stored with its own date, which never moves the piece's back: its piece is
  // then no newer than its words, and the next one it left does not look overtaken.
  const stamp = save.leftAt === undefined ? deps.clock.now() : Math.max(save.leftAt, (stored?.updatedAt ?? 0) + 1)
  const working = await tx.working(sectionId)
  const lists = (piece: Piece | undefined): boolean => !!piece?.sections.some((s) => s.sectionId === sectionId)
  let piece = stored
  let changed = false

  const noWordsYet = holds.words === '' && (stored ? !lists(stored) : draft.kind === 'journal')
  if (!noWordsYet && !(stored && working?.content === holds.words)) {
    const base = stored ?? draft
    piece = { ...base, sections: joined(base, draft, sectionId), words: { ...base.words, [sectionId]: countWords(holds.words) } }
    await tx.putWorking({ sectionId, pieceId: draft.id, content: holds.words, baseVersionId: working?.baseVersionId ?? null, updatedAt: stamp })
    changed = true
  }
  if (holds.title !== undefined && piece) {
    const { title } = holds
    const sections = joined(piece, draft, sectionId)
    const had = sections.find((s) => s.sectionId === sectionId)
    if (had && had.title !== title) {
      piece = { ...piece, sections: sections.map((s) => (s.sectionId === sectionId ? { ...s, title } : s)) }
      changed = true
    }
  }
  const name = stored ? nameOver(stored.title, save.name?.()) : (save.name?.()?.holds ?? draft.title)
  if ((piece ?? draft).title !== name) {
    piece = { ...(piece ?? firstStored(draft)), title: name }
    changed = true
  }
  if (holds.subtitle !== undefined && (piece?.subtitle ?? '') !== holds.subtitle) {
    piece = { ...(piece ?? firstStored(draft)), subtitle: holds.subtitle }
    changed = true
  }
  if (!piece) return
  if (changed) piece = { ...piece, updatedAt: stamp }
  // A page count is not a change to the piece: its date stays. A section not stored yet keeps none: left empty, it would stay behind.
  if (pages && lists(piece) && piece.pages?.[pages.screen]?.[sectionId] !== pages.count) {
    piece = { ...piece, pages: { ...piece.pages, [pages.screen]: { ...piece.pages?.[pages.screen], [sectionId]: pages.count } } }
    changed = true
  }
  if (changed) await tx.putPiece(piece)
}

/** Words to keep, with the titles they stood under. */
interface Kept extends PageWords {
  name?: string
}

/** The section's working copy, or the one its latest version stands for. */
export async function workingOf(tx: Tx, pieceId: string, sectionId: string): Promise<Working> {
  const working = await tx.working(sectionId)
  if (working) return working
  const head = latest(await tx.versionsOf(sectionId))
  return { sectionId, pieceId, content: head?.content ?? '', baseVersionId: head?.id ?? null, updatedAt: head?.createdAt ?? 0 }
}

/** Whether the section already has these words as a kept moment, under these titles: the same words are never kept twice. */
async function alreadyKept(tx: Tx, pieceId: string, sectionId: string, kept: Kept): Promise<boolean> {
  const versions = (await tx.versionsOf(sectionId)).filter((v) => v.kept && v.content === kept.words)
  if (versions.length === 0) return false
  const outlines = await tx.outlinesOf(pieceId)
  const under = (o: Outline | undefined): boolean =>
    (kept.title === undefined || o?.sections.find((s) => s.sectionId === sectionId)?.title === kept.title) &&
    (kept.subtitle === undefined || (!!o && (o.subtitle ?? '') === kept.subtitle)) &&
    (kept.name === undefined || o?.title === kept.name)
  return versions.some((v) => under(outlineAt(outlines, v.createdAt)))
}

/**
 * What is stored becomes a kept moment, before the open page's words go over it: a moment like any other (0005),
 * with the section's version written whatever it holds, and marked `kept` for it alone. False if it was there already.
 */
async function keepStored(tx: Tx, deps: Pick<Deps, 'clock' | 'ids'>, pieceId: string, sectionId: string, stored: Kept): Promise<boolean> {
  if (await alreadyKept(tx, pieceId, sectionId, stored)) return false
  await tx.putWorking(await workingOf(tx, pieceId, sectionId))
  await momentIn(tx, deps, pieceId, { keepSection: sectionId })
  return true
}

/**
 * Words that are not to be the text become a kept moment beside it, in moments stamped by the rule of every moment
 * (0005), each later than the one before whatever the clock says:
 * - first an ordinary one, of all that is stored and not yet in a moment, so nothing else is ever stamped under the
 *   other page's titles;
 * - then the kept one, where the other words stand as the section's, under their own titles, marked `kept` for that
 *   section alone;
 * - last, the text and the titles as stored stand again: so they are still the newest, and the outline in force at
 *   the kept moment is the other page's.
 * The working copy and the piece end as they were, but for the versions they rest on. Everything is read here, after
 * the first moment, never taken from before it. False if the kept one was there already: then nothing is written.
 */
async function keepBeside(tx: Tx, deps: Pick<Deps, 'clock' | 'ids'>, pieceId: string, sectionId: string, other: Kept): Promise<boolean> {
  if (await alreadyKept(tx, pieceId, sectionId, other)) return false
  await tx.putWorking(await workingOf(tx, pieceId, sectionId))
  await momentIn(tx, deps, pieceId)

  const piece = (await tx.piece(pieceId))!
  const working = (await tx.working(sectionId))!
  await tx.putWorking({ ...working, content: other.words })
  await tx.putPiece({
    ...piece,
    ...(other.name === undefined ? {} : { title: other.name }),
    ...(other.subtitle === undefined ? {} : { subtitle: other.subtitle }),
    sections: piece.sections.map((s) => (s.sectionId === sectionId && other.title !== undefined ? { ...s, title: other.title } : s)),
  })
  await momentIn(tx, deps, pieceId, { keepSection: sectionId })

  await tx.putWorking({ ...working, baseVersionId: (await tx.working(sectionId))!.baseVersionId })
  await tx.putPiece({ ...piece, outlineId: (await tx.piece(pieceId))!.outlineId })
  await momentIn(tx, deps, pieceId)
  return true
}
