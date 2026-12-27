// Saving a page (docs/decisions/0020): a save replaces only the words it was written from. This is the one place
// that decides which words win when a section turns out to have two sets of them, and where the others go.

import { countWords } from './markdown'
import type { Outline, OutlineSection, Piece, Screen, Working } from './model'
import { current, type Deps, firstStored, joined, latest, momentIn, outlineAt } from './pieces'
import type { Tx } from './ports'

/** What a page holds of its section: its words, and the titles it has a field for. */
export interface PageWords {
  words: string
  /** A chapter's title. Left out where the page has none to give: a day's is its date, an essay's is the piece's name. */
  title?: string
  /** The piece's subtitle, on the page that carries its title page. */
  subtitle?: string
}

export interface PageSave {
  /** The piece as the page knows it: a piece or a section never stored is written from this. */
  draft: Piece
  sectionId: string
  /** What the page holds now. */
  holds: PageWords
  /**
   * What that was written from: what the page read as it opened or last stored, and each earlier try of its own
   * that may have landed, for a save reported as refused can have been stored all the same.
   */
  from: PageWords[]
  /**
   * The piece's name, when it changed on this page. A name keeps the way it has (0010): it is stored as given
   * with the page's words, never compared, and no reason by itself to keep both.
   */
  name?: string
  /** The section's page count as the page lays it out, stored with its words. */
  pages?: { screen: Screen; count: number }
  /** Whether this is the open page of the window that holds the piece. Asked inside the transaction. */
  open(): boolean
  /** Whether the same page has stored newer words since this try began. Asked inside the transaction. */
  replaced?(): boolean
}

export interface PageSaved {
  /** The piece as it now stands. */
  piece: Piece | undefined
  /** Whether what the page holds is the section's text and titles now, in the book or, for a chapter that left, out of it. False: nothing on the page changed. */
  stored: boolean
  /** Other words were stored, or the same under other titles: both are kept, one as a kept moment of the section. */
  kept?: 'words' | 'titles'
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
 * titles of its page. The same words are never kept twice. A try the same page has replaced since writes nothing.
 *
 * A page is compared only on the titles it has a field for. A chapter that has left the book is never put back, and
 * keeps the title it left with. Its words go by the rule as its text out of the book, and the book's name and
 * subtitle as from any page. Its own title, which nothing lists any more, is kept once with a late save's words;
 * the open page's is not followed. Safe to run twice.
 */
export function savePage(deps: Deps, save: PageSave): Promise<PageSaved> {
  return deps.store.transaction(async (tx) => {
    const { draft, sectionId, holds } = save
    const pieceId = draft.id
    const now = async (stored: boolean, kept?: 'words' | 'titles'): Promise<PageSaved> => ({
      piece: await tx.piece(pieceId),
      stored,
      ...(kept ? { kept } : {}),
    })
    const found = await tx.piece(pieceId)
    if (save.replaced?.()) return now(false)

    const listed = found?.sections.find((s) => s.sectionId === sectionId)
    const known = listed || (await tx.working(sectionId)) || (await tx.versionsOf(sectionId)).length > 0
    // A piece or a section never stored has no other words.
    if (!found || !known) {
      await store(tx, deps, save)
      return now(true)
    }
    const words = (await current(tx, sectionId)).content
    const subtitle = found.subtitle ?? ''
    const knows = (there: PageWords): boolean => same(there, holds, holds) || save.from.some((from) => same(there, from, holds))
    const late: Kept = { ...holds, ...(save.name === undefined ? {} : { name: save.name }) }

    if (!listed) {
      // A chapter that has left the book stays out of it, with the title it left with: nothing lists it, so its page's
      // title has nowhere to be stored. Its words go by the rule, as its text out of the book, and with them the
      // book's name and subtitle, which are the book's from any page.
      const left = lastListing(await tx.outlinesOf(pieceId), sectionId)
      // Only a title other than the one it left with is the page's own to keep.
      const { title: _, ...untitled } = late
      const lateTitle = left !== undefined && holds.title !== undefined && holds.title !== left.title ? { title: holds.title } : {}
      const there: PageWords = { words, subtitle }
      if (knows(there)) {
        await storeOutOfBook(tx, deps, save)
        // A late save's title is not lost for that: it is kept once, with its words. The open page's is not followed.
        const titled = 'title' in lateTitle && !save.open()
        if (titled) await keepBeside(tx, deps, pieceId, sectionId, { words: holds.words, ...lateTitle }, left)
        return titled ? now(true, 'titles') : now(true)
      }
      const kept = words === holds.words ? 'titles' : 'words'
      if (save.open()) {
        await keepStored(tx, deps, pieceId, sectionId, { ...there, name: found.title })
        await storeOutOfBook(tx, deps, save)
        return now(true, kept)
      }
      await keepBeside(tx, deps, pieceId, sectionId, { ...untitled, ...lateTitle }, left)
      return now(false, kept)
    }

    const there: PageWords = { words, title: listed.title, subtitle }
    if (knows(there)) {
      await store(tx, deps, save)
      return now(true)
    }

    const kept = there.words === holds.words ? 'titles' : 'words'
    if (save.open()) {
      await keepStored(tx, deps, pieceId, sectionId, { ...there, name: found.title })
      await store(tx, deps, save)
      return now(true, kept)
    }
    await keepBeside(tx, deps, pieceId, sectionId, late)
    return now(false, kept)
  })
}

/** A chapter as the book last listed it: its title, and the chapters it stood among. */
interface Left {
  title: string
  among: OutlineSection[]
}

function lastListing(outlines: Outline[], sectionId: string): Left | undefined {
  const last = [...outlines].sort((a, b) => b.seq - a.seq).find((o) => o.sections.some((s) => s.sectionId === sectionId))
  return last && { title: last.sections.find((s) => s.sectionId === sectionId)!.title, among: last.sections }
}

/** The book's chapters with one that left back where it last stood: after the nearest chapter before it that is still there. */
function withChapterAgain(sections: OutlineSection[], left: Left, chapter: OutlineSection): OutlineSection[] {
  const before = left.among
    .slice(
      0,
      left.among.findIndex((s) => s.sectionId === chapter.sectionId),
    )
    .reverse()
  const at = before.map((b) => sections.findIndex((s) => s.sectionId === b.sectionId)).find((i) => i >= 0) ?? -1
  return [...sections.slice(0, at + 1), chapter, ...sections.slice(at + 1)]
}

/**
 * Whether what is stored is what a page held: its words, and each title the saving page has a field for. A page is
 * never asked about a title it cannot show, whatever it is told it was written from.
 */
function same(there: PageWords, page: PageWords, has: PageWords): boolean {
  if (there.words !== page.words) return false
  if (has.title !== undefined && page.title !== undefined && there.title !== undefined && page.title !== there.title) return false
  return has.subtitle === undefined || page.subtitle === undefined || page.subtitle === there.subtitle
}

/**
 * The page's words, titles, name and page count become the section's, with one write of the piece. A section new in
 * the draft joins the piece with its first words or its first title, so one left empty was never here; a journal
 * never stored is stored by its name alone, and its day waits for its first words. Only what differs is written.
 */
async function store(tx: Tx, deps: Pick<Deps, 'clock'>, save: PageSave): Promise<void> {
  const { draft, sectionId, holds, name, pages } = save
  const stamp = deps.clock.now()
  const stored = await tx.piece(draft.id)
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
  if (name !== undefined && piece?.title !== name) {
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

/**
 * The page's words become the text of a chapter that has left the book, which stays out of it. The book's name and
 * subtitle are stored as from any page. The chapter's own title is not: nothing lists it.
 */
async function storeOutOfBook(tx: Tx, deps: Pick<Deps, 'clock'>, save: PageSave): Promise<void> {
  const { draft, sectionId, holds, name } = save
  const stamp = deps.clock.now()
  const working = await workingOf(tx, draft.id, sectionId)
  if (working.content !== holds.words) await tx.putWorking({ ...working, content: holds.words, updatedAt: stamp })
  const piece = (await tx.piece(draft.id))!
  const title = name ?? piece.title
  const subtitle = holds.subtitle ?? piece.subtitle ?? ''
  if (title !== piece.title || subtitle !== (piece.subtitle ?? '')) await tx.putPiece({ ...piece, title, subtitle, updatedAt: stamp })
}

/** Words to keep, with the titles they stood under. */
interface Kept extends PageWords {
  name?: string
}

/** The section's working copy, or the one its latest version stands for. */
async function workingOf(tx: Tx, pieceId: string, sectionId: string): Promise<Working> {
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
 * with the section's version written whatever it holds, and marked `kept` for it alone.
 */
async function keepStored(tx: Tx, deps: Pick<Deps, 'clock' | 'ids'>, pieceId: string, sectionId: string, stored: Kept): Promise<void> {
  if (await alreadyKept(tx, pieceId, sectionId, stored)) return
  await tx.putWorking(await workingOf(tx, pieceId, sectionId))
  await momentIn(tx, deps, pieceId, { keepSection: sectionId })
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
 * each moment, never taken from before it.
 *
 * A chapter that has `left` the book, kept under another title than it left with, is listed for the kept moment
 * where it last stood, so that title has an outline to be in. One moment more lists it under the title it left with,
 * so a late title is never the last one it had, and then it is out of the book again.
 */
async function keepBeside(tx: Tx, deps: Pick<Deps, 'clock' | 'ids'>, pieceId: string, sectionId: string, other: Kept, left?: Left): Promise<void> {
  if (await alreadyKept(tx, pieceId, sectionId, other)) return
  await tx.putWorking(await workingOf(tx, pieceId, sectionId))
  await momentIn(tx, deps, pieceId)

  const piece = (await tx.piece(pieceId))!
  const working = (await tx.working(sectionId))!
  const back = left !== undefined && other.title !== undefined && other.title !== left.title
  const titled = (title: string | undefined): OutlineSection[] =>
    back
      ? withChapterAgain(piece.sections, left, { sectionId, title: title! })
      : piece.sections.map((s) => (s.sectionId === sectionId && title !== undefined ? { ...s, title } : s))
  /** The working copy and the piece as they were, resting on what the moment before wrote. */
  const asStored = async (sections: OutlineSection[]): Promise<void> => {
    await tx.putWorking({ ...working, baseVersionId: (await tx.working(sectionId))!.baseVersionId })
    await tx.putPiece({ ...piece, sections, outlineId: (await tx.piece(pieceId))!.outlineId })
  }

  await tx.putWorking({ ...working, content: other.words })
  await tx.putPiece({
    ...piece,
    ...(other.name === undefined ? {} : { title: other.name }),
    ...(other.subtitle === undefined ? {} : { subtitle: other.subtitle }),
    sections: titled(other.title),
  })
  await momentIn(tx, deps, pieceId, { keepSection: sectionId })
  if (back) {
    await asStored(titled(left.title))
    await momentIn(tx, deps, pieceId)
  }
  await asStored(piece.sections)
  await momentIn(tx, deps, pieceId)
}
