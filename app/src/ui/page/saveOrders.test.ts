import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryStore } from '../../adapters/memory-store'
import { momentsOf } from '../../domain/lookBack'
import type { Outline, Piece } from '../../domain/model'
import { withNeverJoined } from '../../domain/neverJoined'
import {
  type Deps,
  newPiece,
  openPiece,
  outlineAt,
  rejoinChapter,
  removeChapter,
  renameSection,
  storedPiece,
  takeMoment,
  withChapter,
  withDay,
  write,
} from '../../domain/pieces'
import type { Store, Tx, WriterLock } from '../../domain/ports'
import { printOf, type WrittenFrom } from '../../domain/savePage'
import { thin } from '../../domain/thinning'
import { settleAside } from '../app/settle'
import { STUCK } from '../app/settled'
import { settleLastSession } from '../app/settleLastSession'
import { storeName } from '../app/storeNames'
import { type KeptName, names, named as underName } from '../stores/names'
import { forgetAside, ownStorage, windowGone } from '../stores/testAside'
import { toSay } from '../stores/toSay'
import { type PutAside, unsaved } from '../stores/unsaved'
import { createSaving, type Held, type Saving } from './saving'

/** What the check is told of a page's saves: that one is asked, and what it takes once the store gets to it. */
const asks = vi.hoisted(() => ({ asking: false, takes: undefined as ((words: string | undefined, named: boolean) => void) | undefined }))
vi.mock('../../domain/savePage', async (original) => {
  const real = await original<typeof import('../../domain/savePage')>()
  const savePage: typeof real.savePage = (deps, asked) => {
    if (!('reached' in asked)) return real.savePage(deps, asked)
    asks.asking = true
    return real.savePage(deps, {
      ...asked,
      reached() {
        const takes = asked.reached()
        asks.takes?.(takes?.holds.words, takes?.name !== undefined)
        return takes
      },
    })
  }
  return { ...real, savePage }
})

// A save replaces only the words it was written from (docs/decisions/0020), as the page's own saving goes by it:
// several pages over one store, each reaching it through a gate of its own, where a save can be held and land late,
// land and be reported as refused, or run twice. A save that hangs counts as refused after 5 seconds and the page tries
// again beside it, so several of one page's are under way, land in any order, and are heard of in another. Each stores what
// its page holds as the store gets to it. Words are put aside as the pages do it, and settled as the app does:
// while it runs, and at a launch after every window has gone unheard.

const START = 'Salt on the windows.'
const DAY = 86_400_000

/** What is stored of a section, as a page of it would compare. */
interface There {
  words: string
  /** The chapter's title: as the book lists it, or as it last did. */
  title: string
  subtitle: string
  /** The book lists the chapter. */
  listed: boolean
  /** The book's chapters, in order. */
  chapters: string
  /** How many of the section's moments are kept for good. */
  kept: number
  /** The words of each of its versions, and each title an outline gives it. */
  history: string[]
  titles: string[]
}

/** When the pages heard of a name: how many names had been stored and given by then, which pages had closed before they could, and which of those had finished. */
interface Heard {
  not: DeskPage[]
  gone: DeskPage[]
  stored: number
  given: number
}

/** What a page compares: its words, its chapter title, and the subtitle where it has a field for it. */
interface Compared {
  words: string
  title: string | null
  subtitle: string | null
}

/** What a page's save did, seen from inside its transaction. */
interface Landed {
  page: DeskPage
  /** What the page held as the store got to the save. */
  held: Held
  before: There
  after: There
  /** It was the open page of a window that holds the piece as the save landed. */
  open: boolean
  /** What the save was written from: first what the page read or last stored, then each try it was told was refused. */
  from: Compared[]
  /** The page knew what it found: it is one of those. */
  knew: boolean
  /** It had counted as refused, being stuck, before it landed. */
  late: boolean
  /** What the save answered. */
  answer: { stored: boolean; kept?: string; back?: string }
  /** Its page never heard this answer: it was run again after, as when the connection drops, was reported refused, or its window went first. */
  unheard: boolean
  /** The name it found, or left, stored. */
  named: string
  /** Its page heard, still writing, that another name than the one typed on it is stored: that one is owed. */
  owes?: boolean
}

interface DeskPage {
  name: string
  sectionId: string
  /** In a journal, the day it was opened on. */
  date?: string | undefined
  openedAt: number
  /** One of its transactions has waited, or was refused: what it holds can be stored late. */
  late: boolean
  held: Held
  readOnly: boolean
  /** The names it has put words aside under: a new one each time it let go of some. */
  asides: string[]
  /** What it let go of as it last lost the piece: anyone's to settle, its own late saves too. */
  letGo: { held: Held; name: string } | null
  closed: boolean
  /** It has closed and finished, so it hears of no name given from then on. */
  gone: boolean
  /** Its window is gone, unheard: it stores nothing more, and puts nothing more aside. */
  dead: boolean
  /** It was open when its window went: a save already on its way lands as an open page's. */
  openToTheEnd: boolean
  saving: Saving
  /** Its transactions wait from now on, until `land`. */
  hold(): void
  holds(): boolean
  land(): void
  /** How many of its transactions wait, and one of them landing, whichever, while the others wait on. */
  waiting(): number
  landOne(which: number): void
  /** What it asks for from now on goes through, and what waits waits on. */
  letNewThrough(): void
  /** Its next transaction lands, and the page is told storage refused it. */
  refuseOnceLanded(): void
  /** Its next transaction is refused, and writes nothing. */
  refuseNext(): void
  /** Its next transaction is run twice, as after a dropped connection. */
  twice(): void
  transactions: number
  /** What it opened on, or was last told is stored. */
  read: Compared
  /** A subtitle it typed that the book did not take: not its to store, as if it had no field, until another is typed. */
  notTaken: string | null
  /** The answers of its transactions wait from now on, until they are let go, in any order. */
  holdAnswers(): void
  answers(): number
  answerOne(which: number): void
  letAnswers(): void
  /** Each of its transactions takes this long to start. */
  slow: number
  /** What the store was given since: it may be what is stored. `refused`: the page was told so, or counts it so. */
  tried: { turn: number; holds: Compared; refused: boolean }[]
  /** How many of its saves the store has got to, and the newest it knows to have landed. */
  turns: number
  landed: number
  /** Its saves under way, and how often it was asked to save at once. */
  under: number
  hurried: number
  /** What it held as it was kept as a moment beside the text: it waits no more. */
  kept: Held | null
  /** When it last came to hold other words. */
  heldAt: number
  /** It says that it can't save. */
  says: boolean
  /** What it held as it was last typed on, until that is stored: typing back what is stored is a change like any other. */
  typedNow: Held | null
  /** How many names given elsewhere it has heard of. */
  given: number
  /** The name it holds was typed on it, and waits: it has not heard that it is stored, or waiting in the library, nor of one given since. */
  itsName: boolean
}

/** What a page holds with a name given elsewhere in place of its own is still what was last typed on it. */
const typedAs = new WeakMap<Held, Held>()
const typedOf = (held: Held): Held => typedAs.get(held) ?? held
const isHeld = (page: DeskPage, held: Held | null): boolean => held !== null && typedOf(page.held) === typedOf(held)

/** What a page compares: its words and chapter title, and the subtitle where it has a field for it. */
const seenBy = (page: { held: Held }, t: Compared): string => JSON.stringify([t.words, t.title, page.held.subtitle === null ? null : t.subtitle])
const compared = (held: Held): Compared => ({ words: held.markdown, title: held.title, subtitle: held.subtitle })
const heldBy = (page: { held: Held }, held: Held): string => seenBy(page, compared(held))
const asCompared = (f: WrittenFrom): Compared => ({
  words: 'print' in f ? (texts.get(f.print) ?? f.print) : f.words,
  title: f.title ?? null,
  subtitle: f.subtitle ?? null,
})
const blank = (text: string): boolean => text.trim() === ''

/** What a page put aside last under a name, from the calls to `unsaved.put`. */
const lastPut = new Map<string, PutAside>()
/** Every text a page has held or the store has had, by its fingerprint: what is put aside says no more of what it was written from. */
const texts = new Map<string, string>()
const seenText = (words: string): string => {
  texts.set(printOf(words), words)
  return words
}

/** The desk before no longer hears of names given. */
let stopHearing: () => void = () => {}

/**
 * A stored book with a moment behind it, and no page open: "One" holding START, with the title page; "Two"; and two
 * chapters with no words and no title, which can be removed. Or a stored journal, with two days.
 */
async function desk(kind: 'book' | 'journal' = 'book') {
  let n = 0
  const inner = memoryStore()
  /** Each version written under a book the Time Machine shows otherwise than it stood. */
  const misstamped: string[] = []
  type Row = [sectionId: string, title: string, words: string]
  /** The book as it stands: each chapter, its title and its words. */
  const bookNow = async (tx: Tx): Promise<Row[]> => {
    const piece = await tx.piece(draft.id)
    const rows: Row[] = []
    for (const c of piece?.sections ?? []) rows.push([c.sectionId, c.title, (await tx.working(c.sectionId))?.content ?? ''])
    return rows
  }
  /** The book as the Time Machine shows it at a time: the outline in force then, and each chapter's newest version up to then. */
  const bookAt = async (tx: Tx, at: number): Promise<Row[]> => {
    const rows: Row[] = []
    for (const c of outlineAt(await tx.outlinesOf(draft.id), at)?.sections ?? []) {
      const versions = (await tx.versionsOf(c.sectionId)).filter((v) => v.createdAt <= at).sort((a, b) => b.seq - a.seq)
      rows.push([c.sectionId, c.title, versions[0]?.content ?? ''])
    }
    return rows
  }
  /** A book, with some chapters only as far as their place in it: not their titles, nor their words. */
  const without = (rows: Row[], but: Set<string>): string => JSON.stringify(rows.map((row) => (but.has(row[0]) ? [row[0]] : row)))
  /**
   * Every transaction, whoever runs it: at each tick it writes, a version of any chapter or an outline of the book,
   * the Time Machine shows the chapters, titles and words the book had as the transaction began, or as it ended. A
   * version kept for good may stand under a title of its own (0020), which an outline of that tick gives it. At its
   * tick its chapter shows the kept words, which are not the book's: so every other chapter is compared whole, and
   * its own by whether the book lists it, and where.
   */
  const store: Store = {
    transaction: (fn) =>
      inner.transaction(async (tx) => {
        const before = await bookNow(tx)
        const ticks: { at: number; of: string; kept?: string; words?: string }[] = []
        const answer = await fn(
          new Proxy(tx, {
            get(target, key, receiver) {
              if (key === 'putVersion')
                return (v: Parameters<Tx['putVersion']>[0]) => {
                  ticks.push({ at: v.createdAt, of: `a tick of ${v.sectionId}`, ...(v.kept ? { kept: v.sectionId, words: v.content } : {}) })
                  return target.putVersion(v)
                }
              if (key === 'putOutline')
                return (o: Parameters<Tx['putOutline']>[0]) => {
                  if (o.pieceId === draft.id) ticks.push({ at: o.createdAt, of: 'a tick of the outline' })
                  return target.putOutline(o)
                }
              return Reflect.get(target, key, receiver)
            },
          }),
        )
        const after = await bookNow(tx)
        for (const tick of ticks) {
          const but = new Set(ticks.flatMap((t) => (t.kept && t.at === tick.at ? [t.kept] : [])))
          const at = await bookAt(tx, tick.at)
          // Where it is listed at its own tick, a kept chapter shows the words kept.
          const own = at.find(([id]) => id === tick.kept)
          if (own && own[2] !== tick.words) misstamped.push(`${tick.of}, kept, shows "${own[2]}", not the words kept, "${tick.words}"`)
          const shown = without(at, but)
          if (shown !== without(before, but) && shown !== without(after, but))
            misstamped.push(
              `${tick.of}${but.size ? `, but for ${[...but]} kept then,` : ''} shows ${shown}; the book was ${without(before, but)}, then ${without(after, but)}`,
            )
        }
        return answer
      }),
  }
  const deps: Deps = { store, clock: { now: () => Date.now() }, ids: { next: () => `id${++n}` } }
  let draft = newPiece(deps, kind, 'en')
  if (kind === 'journal') draft = withDay(deps, draft, '2026-10-04').piece
  const sectionId = draft.sections[0]!.sectionId
  await write(deps, draft, sectionId, START)
  if (kind === 'book') await renameSection(deps, draft, sectionId, 'One')
  const sectionIds = [sectionId]
  // Every name words are put aside under, by the page that has it, and what was put there last.
  const namesPages: { now: string[] } = { now: [] }
  lastPut.clear()
  texts.clear()
  // The desk before may have left its own.
  vi.mocked(unsaved.opened).mockRestore?.()
  vi.mocked(unsaved.put).mockRestore?.()
  const { opened, put } = unsaved
  vi.spyOn(unsaved, 'opened').mockImplementation((as) => {
    const name = opened(as)
    namesPages.now.push(name)
    return name
  })
  vi.spyOn(unsaved, 'put').mockImplementation((page, u, at) => {
    lastPut.set(page, u)
    seenText(u.markdown)
    put(page, u, at)
  })
  if (kind === 'journal') {
    const second = withDay(deps, (await storedPiece(deps, draft.id))!, '2026-10-05')
    draft = second.piece
    await write(deps, draft, second.sectionId, 'The ferry at seven.')
    sectionIds.push(second.sectionId)
  }
  const chapters = [
    ['The ferry at seven.', 'Two'],
    ['', ''],
    ['', ''],
  ] as const
  for (const [words, title] of kind === 'book' ? chapters : []) {
    const added = withChapter(deps, (await storedPiece(deps, draft.id))!)
    draft = added.piece
    // An empty chapter is stored by a title, which then goes.
    await renameSection(deps, draft, added.sectionId, title || 'x')
    await write(deps, draft, added.sectionId, words)
    await renameSection(deps, draft, added.sectionId, title)
    sectionIds.push(added.sectionId)
  }
  await takeMoment(deps, draft.id)
  await vi.advanceTimersByTimeAsync(60_000)
  const landed: Landed[] = []
  const pages: DeskPage[] = []

  const text = async (id = sectionId): Promise<string> => (await store.transaction((tx) => tx.working(id)))?.content ?? ''
  const versions = (id = sectionId) => store.transaction((tx) => tx.versionsOf(id))
  const kept = async (id = sectionId): Promise<string[]> => (await momentsOf(deps, draft.id, id)).filter((m) => m.kept).map((m) => m.content)

  /** The chapter's title in the newest outline that lists it, no later than a time. */
  const titleIn = (outlines: Outline[], id: string, at = Number.POSITIVE_INFINITY): string | undefined =>
    [...outlines]
      .sort((a, c) => c.seq - a.seq)
      .find((o) => o.createdAt <= at && o.sections.some((c) => c.sectionId === id))
      ?.sections.find((c) => c.sectionId === id)?.title

  /** `date`: of a journal's page. Its day is the one listed under that date, whatever its id (0020). */
  async function there(tx: Tx, asked: string, date?: string): Promise<There> {
    const piece = (await tx.piece(draft.id))!
    const listed = piece.sections.find((c) => c.sectionId === asked) ?? piece.sections.find((c) => date !== undefined && c.title === date)
    const id = listed?.sectionId ?? asked
    const outlines = await tx.outlinesOf(draft.id)
    return {
      history: (await tx.versionsOf(id)).map((v) => v.content),
      titles: outlines.flatMap((o) => o.sections.filter((c) => c.sectionId === id).map((c) => c.title)),
      words: seenText((await tx.working(id))?.content ?? ''),
      title: listed?.title ?? titleIn(outlines, id) ?? '',
      subtitle: piece.subtitle ?? '',
      listed: !!listed,
      chapters: piece.sections.map((c) => c.sectionId).join(' '),
      kept: (await tx.versionsOf(id)).filter((v) => v.kept).length,
    }
  }

  /** Whether the section has these words, under this title and subtitle (`anyOfBook`: or any the book has had), as its text or as a moment kept for good. */
  async function has(id: string, wanted: { words: string; title: string | null; subtitle: string | null; anyOfBook?: boolean }): Promise<boolean> {
    return store.transaction(async (tx) => {
      const same = (t: { words: string; title: string | undefined; subtitle: string }): boolean =>
        t.words === wanted.words &&
        (wanted.title === null || t.title === wanted.title) &&
        (wanted.anyOfBook ? everSubtitle.has(t.subtitle) : wanted.subtitle === null || t.subtitle === wanted.subtitle)
      if (same(await there(tx, id))) return true
      const outlines = await tx.outlinesOf(draft.id)
      return (await tx.versionsOf(id)).some(
        (v) => v.kept && same({ words: v.content, title: titleIn(outlines, id, v.createdAt), subtitle: outlineAt(outlines, v.createdAt)?.subtitle ?? '' }),
      )
    })
  }

  /** Each of the section's moments kept for good: its words, and the chapter title, name and subtitle it stands under. */
  async function keptAs(id: string): Promise<string[]> {
    return store.transaction(async (tx) => {
      const outlines = await tx.outlinesOf(draft.id)
      return (await tx.versionsOf(id))
        .filter((v) => v.kept)
        .map((v) => {
          const o = outlineAt(outlines, v.createdAt)
          return JSON.stringify([v.content, titleIn(outlines, id, v.createdAt), o?.title, o?.subtitle ?? ''])
        })
    })
  }

  /** The store as one page reaches it. */
  function gate(
    page: () => DeskPage,
  ): Pick<
    DeskPage,
    | 'hold'
    | 'holds'
    | 'land'
    | 'waiting'
    | 'landOne'
    | 'letNewThrough'
    | 'holdAnswers'
    | 'answers'
    | 'answerOne'
    | 'letAnswers'
    | 'refuseOnceLanded'
    | 'refuseNext'
    | 'twice'
  > & { store: Store } {
    let held = false
    let lie = false
    let refuse = false
    let again = false
    let waiting: (() => void)[] = []
    let holding = false
    let replies: (() => void)[] = []
    return {
      store: {
        async transaction(fn) {
          const me = page()
          me.transactions++
          const saves = asks.asking
          asks.asking = false
          const began = Date.now()
          if (saves) me.under++
          if (saves && me.slow > 0 && !held && waiting.length + replies.length === 0 && me.under > 4 + me.hurried)
            misstamped.push(`${me.name} has ${me.under} saves under way, each only slow`)
          if (me.slow > 0 || held) me.late = true
          if (me.slow > 0) await new Promise((go) => setTimeout(go, me.slow))
          if (held) await new Promise<void>((go) => waiting.push(go))
          if (me.dead) return new Promise(() => {})
          const full = new DOMException('The disk is full.', 'QuotaExceededError')
          // Refused by the store, once it has seen what the save asks: nothing of it is written.
          const refuses = refuse
          refuse = false
          if (refuses) me.late = true
          const isOpen = (): boolean => (!me.closed || me.openToTheEnd) && !me.readOnly
          const runs = again ? 2 : 1
          again = false
          let result!: Awaited<ReturnType<typeof fn>>
          let seen: Omit<Landed, 'page' | 'held' | 'unheard'> | undefined
          /** What the page held as the store got to it, as it compares. */
          interface Took {
            /** It had the page's name too, if one waited. */
            named: boolean
            raw: Held
            holds: Held
            from: Compared[]
            turn: number
            /** How many names it had heard given. */
            given: number
            /** It settles what its page let go of. */
            settles?: true
          }
          let took: Took | undefined
          const mine: DeskPage['tried'] = []
          const refused = (): void => {
            for (const t of mine) t.refused = true
          }
          /** The page is told. One stuck until now it counted as refused long ago: for what this took since, it hears of its own next save. */
          const refusedNow = (): void => {
            if (Date.now() - began < STUCK) refused()
            else setTimeout(refused, Math.max(0, me.heldAt + 1000 + STUCK - Date.now()))
          }
          for (let run = 0; run < runs; run++) {
            result = await store.transaction(async (tx) => {
              const openThen = isOpen()
              const before = await there(tx, me.sectionId, me.date)
              took = undefined as Took | undefined
              asks.takes = (words, itsNameToo) => {
                if (me.held.subtitle !== me.notTaken) me.notTaken = null
                const holds = me.notTaken === null ? me.held : { ...me.held, subtitle: null }
                const turn = ++me.turns
                const isStored = seenBy({ held: holds }, me.read) === heldBy({ held: holds }, holds)
                const gone = me.readOnly ? me.letGo : null
                if (gone) {
                  // It settles what it let go of, if that still waits, by what that says it was written from.
                  if (words === undefined) {
                    if (unsaved.of(me.sectionId).some((u) => u.page === gone.name))
                      misstamped.push(`${me.name} left "${gone.held.markdown}" waiting, and could store it`)
                    return
                  }
                  if (words !== gone.held.markdown) misstamped.push(`${me.name} stored "${words}", and had let go of "${gone.held.markdown}"`)
                  took = {
                    named: itsNameToo,
                    raw: gone.held,
                    holds: gone.held,
                    from: lastPut.get(gone.name)!.from!.map(asCompared),
                    turn,
                    given: me.given,
                    settles: true,
                  }
                  return
                }
                if (words === undefined) {
                  // Typed back to what is stored in a window that has lost the piece since: nothing waits there.
                  if (!isHeld(me, me.kept) && ((me.typedNow && !me.readOnly) || !isStored))
                    misstamped.push(`${me.name} had "${me.held.markdown}" to store, and stored nothing`)
                  me.landed = Math.max(me.landed, turn)
                  return
                }
                if (words !== me.held.markdown) misstamped.push(`${me.name} stored "${words}" while it held "${me.held.markdown}"`)
                if (isHeld(me, me.kept)) misstamped.push(`${me.name} stored again what was kept already`)
                took = { named: itsNameToo, raw: me.held, holds, from: [me.read, ...me.tried.map((t) => t.holds)], turn, given: me.given }
                const given = { turn, holds: compared(holds), refused: false }
                mine.push(given)
                me.tried.push(given)
              }
              const answer = await fn(tx)
              asks.takes = undefined
              if (refuses) {
                refusedNow()
                throw full
              }
              const after = await there(tx, me.sectionId, me.date)
              if (saves && !took && JSON.stringify(after) !== JSON.stringify(before)) misstamped.push(`${me.name} wrote with nothing to store`)
              if (took) {
                const as = { held: took.holds }
                seen = {
                  late: Date.now() - began >= STUCK,
                  before,
                  after,
                  // Closed while this ran, it may have asked before or after: then its answer says which.
                  open: openThen === isOpen() ? openThen : (answer as Landed['answer']).stored,
                  from: took.from,
                  knew: took.from.some((f) => seenBy(as, f) === seenBy(as, before)),
                  answer: answer as Landed['answer'],
                  named: (await tx.piece(draft.id))!.title,
                }
              }
              return answer
            })
            if (seen && took) landed.push({ page: me, held: took.holds, unheard: true, ...seen })
          }
          let ended = false
          // Not heard of in time, it counts as refused: 5 seconds after it was asked, or after what it took began to wait, a second after typing.
          setTimeout(
            () => {
              if (!ended) refused()
            },
            Math.max(0, Math.max(began, me.heldAt + 1000) + STUCK - Date.now()),
          )
          if (holding) await new Promise<void>((go) => replies.push(go))
          ended = true
          if (saves) me.under--
          if (lie) {
            lie = false
            refusedNow()
            throw full
          }
          // Its window went before it heard.
          if (me.dead) return new Promise(() => {})
          const last = landed.findLast((l) => l.page === me && l.held === took?.holds && l.answer === seen?.answer)
          if (last) last.unheard = false
          // One before the newest it knows to have landed tells it nothing.
          if (!seen || !took || took.settles || took.turn < me.landed) return result
          me.landed = took.turn
          const { turn, holds } = took
          // Told its words are stored, the page goes on from them alone: an older text found again later is other words.
          if (seen.answer.stored) {
            me.read = { ...compared(holds), subtitle: seen.after.subtitle }
            if (holds.subtitle !== null && holds.subtitle !== seen.after.subtitle) me.notTaken = holds.subtitle
            me.tried = me.tried.filter((t) => t.turn > turn)
          }
          if (seen.answer.stored || seen.answer.kept) {
            // Another name was there, which the page had not heard of: the one typed on it waits, for a next save.
            const nameWaits = isOpen() && !me.closed && me.itsName && took.given === me.given && took.raw.bookTitle !== seen.named
            if (last && nameWaits) last.owes = true
            // One asked before the page found that name leaves its own alone: it waits, though the page has closed since.
            const nameLeft = !took.named && me.itsName && took.raw.bookTitle !== null
            me.kept = seen.answer.stored || nameWaits || nameLeft ? null : took.raw
            // Told that its name is stored, it has none that waits.
            if (me.held.bookTitle === seen.named) me.itsName = false
            if (!nameWaits && me.typedNow && typedOf(me.typedNow) === typedOf(took.raw)) me.typedNow = null
          }
          return result
        },
      },
      hold() {
        held = true
      },
      holds: () => held,
      land() {
        held = false
        const those = waiting
        waiting = []
        for (const go of those) go()
      },
      waiting: () => waiting.length,
      landOne(which) {
        waiting.splice(which, 1)[0]?.()
      },
      letNewThrough() {
        held = false
      },
      holdAnswers() {
        holding = true
      },
      answers: () => replies.length,
      answerOne(which) {
        replies.splice(which, 1)[0]?.()
      },
      letAnswers() {
        holding = false
        const those = replies
        replies = []
        for (const go of those) go()
      },
      refuseOnceLanded() {
        page().late = true
        lie = true
      },
      refuseNext() {
        refuse = true
      },
      twice() {
        again = true
      },
    }
  }

  /** Opens a page on what is stored of a chapter, the first unless one is named. `starts`: on other words, as when words put aside start the page. */
  async function open(starts?: string, id = sectionId, closing: () => Promise<void> = () => Promise.resolve(), added?: Piece): Promise<DeskPage> {
    const read = (await openPiece(deps, draft.id))!
    // Under a name the database has not taken yet, as the app opens it (openAt).
    const found = { ...read, piece: underName(read.piece) }
    // A chapter new in the draft has nothing stored: no words, no title.
    const markdown = found.sections.find((c) => c.sectionId === id)?.content ?? ''
    const title = found.piece.sections.find((c) => c.sectionId === id)?.title ?? ''
    // Only the first chapter's page carries the title page, with the book's name and subtitle.
    const titlePage = found.piece.sections[0]!.sectionId === id
    const bookTitle = titlePage ? found.piece.title : null
    const subtitle = titlePage ? (found.piece.subtitle ?? '') : null
    const g = gate(() => page)
    namesPages.now = []
    const page: DeskPage = {
      name: `page ${pages.length + 1}`,
      sectionId: id,
      date: kind === 'journal' ? (added ?? found.piece).sections.find((c) => c.sectionId === id)?.title : undefined,
      openedAt: Date.now(),
      late: false,
      // A day's title is its date, which its page has no field for.
      held: { markdown: starts ?? markdown, title: kind === 'journal' ? null : title, bookTitle, subtitle },
      readOnly: false,
      asides: [],
      letGo: null,
      closed: false,
      gone: false,
      dead: false,
      openToTheEnd: false,
      transactions: 0,
      read: { words: markdown, title: kind === 'journal' ? null : title, subtitle: found.piece.subtitle ?? '' },
      tried: [],
      slow: 0,
      turns: 0,
      landed: 0,
      under: 0,
      hurried: 0,
      kept: null,
      heldAt: 0,
      says: false,
      typedNow: null,
      given: 0,
      itsName: false,
      notTaken: null,
      ...g,
      saving: createSaving({
        deps: { ...deps, store: g.store },
        piece: added ?? found.piece,
        sectionId: id,
        stored: { markdown, title, bookTitle: found.piece.title, subtitle: found.piece.subtitle ?? '' },
        read: () => {
          if (page.dead) throw new Error('Its window is gone.')
          return page.held
        },
        readOnly: () => page.readOnly,
        place: () => undefined,
        pages: () => ({ screen: 'phone', count: 1 }),
        onStored: () => {},
        onFailed(failed) {
          page.says = failed
        },
        closing,
      }),
    }
    page.asides = namesPages.now
    pages.push(page)
    // As the page takes a name given elsewhere (Page, takeName). Closed, its saving hears of it by itself.
    names.onGiven((k) => {
      if (k.piece.id !== draft.id || page.closed || page.dead) return
      page.given++
      page.itsName = false
      if (page.held.bookTitle !== null) {
        const was = page.held
        page.held = { ...was, bookTitle: k.title }
        typedAs.set(page.held, typedAs.get(was) ?? was)
      }
      page.saving.named(k.title)
    })
    if (starts !== undefined) {
      page.typedNow = page.held
      page.saving.touch()
    }
    return page
  }

  const type = (page: DeskPage, what: Partial<Held>): void => {
    page.held = { ...page.held, ...what }
    page.heldAt = Date.now()
    page.typedNow = page.held
    page.saving.touch()
  }
  /** Another window has taken the piece, and the page hears of it: it stays open, and lets go of what it put aside. */
  const lose = (page: DeskPage): void => {
    if (page.readOnly || page.closed) return
    page.readOnly = true
    const name = page.asides.at(-1)!
    namesPages.now = page.asides
    page.saving.lost()
    // Whatever was typed last is put aside by now, or is what is stored.
    page.typedNow = null
    if (page.asides.at(-1) === name) return
    page.letGo = { held: page.held, name }
    // Whoever settles it may make it the text, and nothing of it waits for the page any more.
    page.tried = [...page.tried, { turn: ++page.turns, holds: compared(page.held), refused: false }].map((t) => ({ ...t, refused: false }))
    page.kept = page.held
    page.itsName = false
  }
  /** It writes the piece again, in place. */
  const regain = (page: DeskPage): void => {
    page.readOnly = false
  }
  /** The page is closed, as when the writer leaves it: its last save is started, and not waited for. */
  const close = (page: DeskPage): Promise<void> => {
    page.hurried++
    const last = page.saving
      .close()
      .catch(() => {})
      .then(() => {
        page.gone = true
      })
    page.closed = true
    return last
  }
  /** The writer names the piece on its page, which tells the names that wait (Page, nameTyped). */
  const typeName = (page: DeskPage, name: string): void => {
    page.held = { ...page.held, bookTitle: name }
    // In its own window, so it is heard of at once.
    const { on } = deaf
    deaf.on = false
    const announced = names.get(draft.id) !== undefined
    const before = page.given
    names.typed(draft.id, name)
    given.push({ name, page, under: page.asides.at(-1)!, announced, stored: everNamed.length, heard: heard() })
    deaf.on = on
    page.heldAt = Date.now()
    page.typedNow = page.held
    page.itsName = page.given === before
    page.saving.nameTyped(name)
    page.saving.touch()
  }
  /** A new name given in a library: kept at once, and stored when the library gets to it (useNames). */
  const giveName = (name: string): void => {
    given.push({ name, announced: true, stored: everNamed.length, heard: heard() })
    names.keep(draft, name)
    void unsaved.renamed(draft)
  }
  const storeNames = async (): Promise<void> => {
    for (const kept of names.all()) await storeName(deps, kept)
  }
  const later = async (ms: number): Promise<void> => void (await vi.advanceTimersByTimeAsync(ms))

  /** A page opens on a chapter added at the end of the book, which nothing stores until it has words or a title. */
  async function add(): Promise<DeskPage> {
    const added = withChapter(deps, (await storedPiece(deps, draft.id))!)
    sectionIds.push(added.sectionId)
    return open(undefined, added.sectionId, undefined, added.piece)
  }

  /** Every text each section has had as its stored text, and every title the book has given it, whoever stored it. */
  const everText = new Map<string, Set<string>>()
  const everTitle = new Map<string, Set<string>>()
  /** Every subtitle the book has had as it was stored. */
  const everSubtitle = new Set<string>()
  /** Every name the piece has had as it was stored, in order, whoever stored it: when, and how many the writer had given as that began and ended. */
  const everNamed: { name: string; at: number; givenBefore: number; givenBy: number }[] = []
  /**
   * Every name the writer gave, in order, the same one more than once: on which page, if not in the library; whether
   * the pages closed since hear of it, as they do of any from the library; and how many had been stored by then,
   * and when the pages heard of it.
   */
  const given: { name: string; page?: DeskPage; under?: string; announced: boolean; stored: number; heard: Heard }[] = []
  const heard = (): Heard =>
    deaf.on
      ? { stored: Number.POSITIVE_INFINITY, given: Number.POSITIVE_INFINITY, not: [], gone: [] }
      : { stored: everNamed.length, given: given.length, not: [], gone: pages.filter((p) => p.gone) }
  /** While on, no page hears of a name given in a library, as in another window: they hear of all of them as it goes off. */
  const deaf = { on: false, waiting: [] as KeptName[] }
  const listening = new Set<(kept: KeptName) => void>()
  stopHearing()
  vi.mocked(names.onGiven).mockRestore?.()
  stopHearing = names.onGiven((kept) => {
    if (deaf.on) deaf.waiting.push(kept)
    else for (const page of listening) page(kept)
  })
  vi.spyOn(names, 'onGiven').mockImplementation((page) => {
    listening.add(page)
    return () => listening.delete(page)
  })
  function hearLater(): void {
    deaf.on = true
  }
  function hearNow(): void {
    deaf.on = false
    // Whoever listens by now: a page closed meanwhile still does while its last save is under way.
    for (const kept of deaf.waiting.splice(0)) for (const page of listening) page(kept)
    for (const g of given) if (g.heard.given === Number.POSITIVE_INFINITY) g.heard = { ...heard(), not: pages.filter((p) => p.closed || p.dead) }
  }
  /** Each time every window died: how many names had been given, and stored, by then. */
  const diedAt: { given: number; named: number }[] = []
  /** How many entries of words put aside went by being settled. */
  const went = { settled: 0 }
  /** What settling words put aside did, seen from inside each of its transactions: the sections whose text it changed. */
  const settledOver: { sectionId: string; from: string; to: string; listed: boolean; waited: boolean }[] = []
  /** What settling wrote from an entry that no longer waited as it wrote. */
  const stale: string[] = []
  const textsNow = async (tx: Tx): Promise<Map<string, string>> => {
    const now = new Map<string, string>()
    for (const id of sectionIds) now.set(id, (await tx.working(id))?.content ?? '')
    return now
  }
  const { transaction } = store
  store.transaction = (fn) =>
    transaction(async (tx) => {
      const givenBefore = given.length
      const answer = await fn(tx)
      const name = (await tx.piece(draft.id))?.title
      if (name !== undefined && name !== everNamed.at(-1)?.name) everNamed.push({ name, at: Date.now(), givenBefore, givenBy: given.length })
      for (const [id, words] of await textsNow(tx)) everText.set(id, (everText.get(id) ?? new Set()).add(words))
      everSubtitle.add((await tx.piece(draft.id))?.subtitle ?? '')
      for (const c of (await tx.piece(draft.id))?.sections ?? []) everTitle.set(c.sectionId, (everTitle.get(c.sectionId) ?? new Set()).add(c.title))
      return answer
    })
  /** A settling that waits before each of its transactions, while pages go on saving, until it is let go. */
  const slow = { held: false, waiting: [] as (() => void)[] }
  /** The store as settling reaches it. */
  const settling: Store = {
    transaction: async (fn) => {
      if (slow.held) await new Promise<void>((go) => slow.waiting.push(go))
      return store.transaction(async (tx) => {
        const before = await textsNow(tx)
        const listed = new Set((await tx.piece(draft.id))?.sections.map((c) => c.sectionId))
        const keptBefore = new Map<string, number>()
        for (const id of sectionIds) keptBefore.set(id, (await tx.versionsOf(id)).filter((v) => v.kept).length)
        // What waits as the transaction begins: all it may write.
        const waits = (id: string, words: string): boolean => unsaved.of(id).some((u) => u.markdown === words)
        const aside = new Map(sectionIds.map((id) => [id, unsaved.of(id).map((u) => u.markdown)]))
        const answer = await fn(tx)
        for (const [id, to] of await textsNow(tx)) {
          if (before.get(id) !== to)
            settledOver.push({ sectionId: id, from: before.get(id) ?? '', to, listed: listed.has(id), waited: aside.get(id)?.includes(to) ?? waits(id, to) })
          if (!listed.has(id)) continue
          for (const v of (await tx.versionsOf(id)).filter((v) => v.kept).slice(keptBefore.get(id) ?? 0))
            if (!aside.get(id)?.includes(v.content) && v.content !== before.get(id))
              stale.push(`settling kept "${v.content}" for ${id}, which no longer waited`)
        }
        return answer
      })
    },
  }
  /** Settling starts, and waits. */
  function settleSlowly(): Promise<void> {
    slow.held = true
    return settle()
  }
  function settleGoesOn(): void {
    slow.held = false
    for (const go of slow.waiting.splice(0)) go()
  }
  const free: WriterLock = {
    hold: async () => ({ release() {}, lost: new Promise(() => {}) }),
    take: async () => ({ release() {}, lost: new Promise(() => {}) }),
  }
  /** What is put aside is settled, as the app does while it runs: all but what the pages open here will settle themselves. */
  async function settle(): Promise<void> {
    const waiting = unsaved.all().length
    await settleAside({ deps: { ...deps, store: settling }, lock: free, holds: () => true })
    went.settled += waiting - unsaved.all().length
  }
  /** Every window is gone, unheard, whatever it was doing: nothing of theirs lands or is put aside after this. Then the app is launched again. */
  async function relaunch(): Promise<void> {
    diedAt.push({ given: given.length, named: everNamed.length })
    for (const page of pages) {
      page.dead = true
      page.openToTheEnd ||= !page.closed
      page.closed = true
    }
    for (const u of unsaved.all()) if (u.page) unsaved.closed(u.page)
    settleGoesOn()
    windowGone()
    const waiting = unsaved.all().length
    await settleLastSession({ ...deps, store: settling }, free)
    went.settled += waiting - unsaved.all().length
  }

  return {
    deps,
    pieceId: draft.id,
    sectionId,
    sectionIds,
    pages,
    landed,
    misstamped,
    open,
    add,
    type,
    lose,
    regain,
    close,
    later,
    text,
    versions,
    kept,
    has,
    keptAs,
    everText,
    everTitle,
    everNamed,
    given,
    diedAt,
    typeName,
    giveName,
    hearLater,
    hearNow,
    deaf,
    storeNames,
    settledOver,
    went,
    stale,
    settle,
    settleSlowly,
    settleGoesOn,
    relaunch,
  }
}

ownStorage()
beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.restoreAllMocks()
  forgetAside()
  for (const kept of names.all()) names.stored(kept)
  vi.useRealTimers()
})

describe('a page’s save', () => {
  it('is one transaction, for its words, its titles and its page count together', async () => {
    const d = await desk()
    const page = await d.open()
    d.type(page, { markdown: `${START} Typed.`, title: 'One, renamed', bookTitle: 'The harbour', subtitle: 'A year by the sea' })
    await d.later(1000)
    expect(page.transactions).toBe(1)
    expect(await d.text()).toBe(`${START} Typed.`)
    const piece = (await storedPiece(d.deps, d.pieceId))!
    expect(piece).toMatchObject({ title: 'The harbour', subtitle: 'A year by the sea', pages: { phone: { [d.sectionId]: 1 } } })
    expect(piece.sections[0]!.title).toBe('One, renamed')
  })

  it('makes no more moments in ordinary writing than before: one for each pause, and none of them kept', async () => {
    const d = await desk()
    const page = await d.open()
    const before = (await d.versions()).length
    for (let i = 1; i <= 4; i++) {
      d.type(page, { markdown: `${START} ${i}` })
      await d.later(500)
      d.type(page, { markdown: `${START} ${i}.` })
      // A save a second after typing stops, a moment after three, and one moment at most every five minutes.
      await d.later(6 * 60_000)
    }
    d.close(page)
    await d.later(1000)
    const versions = await d.versions()
    expect(versions.length - before).toBe(4)
    expect(versions.filter((v) => v.kept)).toEqual([])
  })

  it('refused but landed, then tried again, leaves no extra moment', async () => {
    const d = await desk()
    const page = await d.open()
    const before = (await d.versions()).length
    page.refuseOnceLanded()
    d.type(page, { markdown: `${START} Typed.` })
    await d.later(1000)
    expect(await d.text()).toBe(`${START} Typed.`)
    d.type(page, { markdown: `${START} Typed. And on.` })
    await d.later(10_000)
    expect(await d.text()).toBe(`${START} Typed. And on.`)
    expect(await d.kept()).toEqual([])
    expect((await d.versions()).length - before).toBe(1)
  })

  it('run twice, leaves no extra moment', async () => {
    const d = await desk()
    const page = await d.open()
    const other = await d.open()
    page.readOnly = true
    d.type(other, { markdown: `${START} From the other.` })
    await d.later(1000)
    // A late save, which keeps both: the second run finds the first one's work.
    page.readOnly = false
    page.hold()
    d.type(page, { markdown: `${START} Late.` })
    await d.later(1000)
    page.readOnly = true
    page.twice()
    page.land()
    await d.later(10_000)
    expect(await d.text()).toBe(`${START} From the other.`)
    expect(await d.kept()).toEqual([`${START} Late.`])
    expect((await d.versions()).filter((v) => v.content === `${START} Late.`)).toHaveLength(1)
  })

  it('from a page closed since goes over nothing a later page wrote, and its words put aside go once they are a kept moment', async () => {
    const d = await desk()
    const page = await d.open()
    page.hold()
    d.type(page, { markdown: `${START} Before leaving.` })
    await d.later(1000)
    d.close(page)
    expect(unsaved.of(d.sectionId)[0]?.markdown).toBe(`${START} Before leaving.`)
    const again = await d.open(`${START} Before leaving.`)
    d.type(again, { markdown: `${START} Before leaving. Written since.` })
    await d.later(1000)
    page.land()
    await d.later(10_000)
    expect(await d.text()).toBe(`${START} Before leaving. Written since.`)
    expect(await d.kept()).toEqual([`${START} Before leaving.`])
    expect(unsaved.all()).toEqual([])
  })

  it('from the open page that holds the piece stays the text, and what it found stored is a kept moment', async () => {
    const d = await desk()
    const closed = await d.open()
    closed.hold()
    d.type(closed, { markdown: `${START} From the page before.` })
    d.close(closed)
    const page = await d.open()
    closed.land()
    await d.later(100)
    expect(await d.text()).toBe(`${START} From the page before.`)
    d.type(page, { markdown: `${START} Typed here.` })
    await d.later(1000)
    expect(await d.text()).toBe(`${START} Typed here.`)
    expect(await d.kept()).toEqual([`${START} From the page before.`])
    // It goes on from its own words: the next save finds them, and keeps nothing more.
    d.type(page, { markdown: `${START} Typed here. And on.` })
    await d.later(1000)
    expect(await d.text()).toBe(`${START} Typed here. And on.`)
    expect(await d.kept()).toEqual([`${START} From the page before.`])
  })

  it('with a chapter title typed on a page closed since keeps that title with its words, and leaves the newer one', async () => {
    const d = await desk()
    const page = await d.open()
    page.hold()
    d.type(page, { markdown: `${START} Late.`, title: 'One, typed late' })
    await d.later(1000)
    d.close(page)
    const again = await d.open()
    d.type(again, { title: 'One, renamed since' })
    await d.later(1000)
    page.land()
    await d.later(10_000)
    expect((await storedPiece(d.deps, d.pieceId))!.sections[0]!.title).toBe('One, renamed since')
    const moments = await momentsOf(d.deps, d.pieceId, d.sectionId)
    expect(moments.filter((m) => m.kept).map((m) => [m.content, m.title])).toEqual([[`${START} Late.`, 'One, typed late']])
    expect(moments.at(-1)).toMatchObject({ content: START, title: 'One, renamed since' })
  })
})

describe('a page with no field for the subtitle', () => {
  it('writes on as before when the subtitle changes elsewhere, and keeps no moment', async () => {
    const d = await desk()
    const second = d.sectionIds[1]!
    const page = await d.open(undefined, second)
    const titlePage = await d.open()
    d.type(titlePage, { subtitle: 'A year by the sea' })
    await d.later(1000)
    for (const words of ['The ferry at seven. And on.', 'The ferry at seven. And on, and on.']) {
      d.type(page, { markdown: words })
      await d.later(1000)
      expect(await d.text(second)).toBe(words)
    }
    expect(await d.kept(second)).toEqual([])
    expect((await storedPiece(d.deps, d.pieceId))!.subtitle).toBe('A year by the sea')
  })

  it('closed since, still stores words written from what is stored', async () => {
    const d = await desk()
    const second = d.sectionIds[1]!
    const page = await d.open(undefined, second)
    page.hold()
    d.type(page, { markdown: 'The ferry at seven. Before leaving.' })
    await d.later(1000)
    d.close(page)
    const titlePage = await d.open()
    d.type(titlePage, { subtitle: 'A year by the sea' })
    await d.later(1000)
    page.land()
    await d.later(10_000)
    expect(await d.text(second)).toBe('The ferry at seven. Before leaving.')
    expect(await d.kept(second)).toEqual([])
    expect(unsaved.all()).toEqual([])
  })
})

describe('a chapter removed on its own page', () => {
  const removeHere = (d: Awaited<ReturnType<typeof desk>>, page: DeskPage) =>
    page.saving.reshape(async (whole) => (await removeChapter(d.deps, d.pieceId, { sectionId: page.sectionId, held: [whole] }))?.piece)
  const chapters = async (d: Awaited<ReturnType<typeof desk>>) => (await storedPiece(d.deps, d.pieceId))!.sections.map((c) => c.sectionId)

  it('is not brought back by that page’s closing save, with typing up to the last instant', async () => {
    const d = await desk()
    const third = d.sectionIds[2]!
    const page = await d.open(undefined, third)
    d.type(page, { markdown: 'Typed.', title: 'Three' })
    await d.later(1000)
    d.type(page, { markdown: 'Typed. And on.' })
    d.type(page, { markdown: '', title: '' })
    const removing = removeHere(d, page)
    await d.later(2000)
    expect(await removing).toBe(true)
    expect(await chapters(d)).not.toContain(third)
    // Sealed: whatever the page holds as it closes is never written.
    page.held = { ...page.held, markdown: 'Typed as it closed.' }
    page.heldAt = Date.now()
    void d.close(page)
    await d.later(30_000)
    expect(await chapters(d)).not.toContain(third)
    expect(d.landed.filter((l) => l.answer.back)).toEqual([])
  })

  it('is not removed while a page closed before it can still write, so that page’s words never bring it back', async () => {
    const d = await desk()
    const third = d.sectionIds[2]!
    const before = await d.open(undefined, third)
    before.hold()
    d.type(before, { markdown: 'Typed before leaving.' })
    const closing = d.close(before)
    const page = await d.open(undefined, third, () => closing)
    const removing = removeHere(d, page)
    await d.later(2000)
    expect(await removing).toBe(false)
    before.land()
    await d.later(10_000)
    expect(await chapters(d)).toContain(third)
    expect(await d.text(third)).toBe('Typed before leaving.')
    expect(d.landed.filter((l) => l.answer.back)).toEqual([])
  })
})

describe('a page whose draft still lists a chapter that left the book', () => {
  it('never brings it back by that: only something new does', async () => {
    const d = await desk()
    const third = d.sectionIds[2]!
    const page = await d.open(undefined, third)
    await removeChapter(d.deps, d.pieceId, { sectionId: third, held: [] })
    // Each save answers that nothing waits, and the draft keeps the open chapter after it.
    for (const markdown of [' ', '', '\n']) {
      d.type(page, { markdown })
      await d.later(10_000)
      expect((await storedPiece(d.deps, d.pieceId))!.sections.map((c) => c.sectionId)).not.toContain(third)
    }
    d.type(page, { markdown: 'Something new.' })
    await d.later(10_000)
    expect((await storedPiece(d.deps, d.pieceId))!.sections.map((c) => c.sectionId)).toEqual(d.sectionIds)
    expect(d.landed.map((l) => l.answer.back)).toEqual([undefined, undefined, undefined, 'removed'])
  })
})

describe('a subtitle typed on the page of a first chapter that left the book, over an older one than the book has now', () => {
  it('is not stored, and stays so when the chapter is back and the page writes on', async () => {
    const d = await desk()
    // No window locks: both pages write. This one read the subtitle as it was, and types one.
    const page = await d.open()
    const other = await d.open()
    d.type(other, { markdown: '', title: '' })
    await d.later(1000)
    await removeChapter(d.deps, d.pieceId, { sectionId: d.sectionId, held: [] })
    await d.later(1000)
    const first = await d.open(undefined, d.sectionIds[1]!)
    d.type(first, { subtitle: 'The newer one' })
    await d.later(1000)
    d.type(page, { markdown: 'New words.', subtitle: 'The older one' })
    await d.later(1000)
    expect((await storedPiece(d.deps, d.pieceId))!.sections[0]!.sectionId).toBe(d.sectionId)
    expect((await storedPiece(d.deps, d.pieceId))!.subtitle).toBe('The newer one')
    d.type(page, { markdown: 'New words. And on.' })
    await d.later(1000)
    expect(await d.text()).toBe('New words. And on.')
    expect((await storedPiece(d.deps, d.pieceId))!.subtitle).toBe('The newer one')
    expect(await d.kept()).toEqual(['New words.'])
    // A subtitle typed from then on is written from the book's, and stored.
    d.type(page, { subtitle: 'Typed since' })
    await d.later(1000)
    expect((await storedPiece(d.deps, d.pieceId))!.subtitle).toBe('Typed since')
    expect(await d.kept()).toEqual(['New words.'])
  })
})

/** A small seeded generator: the same seed plays the same order of events. */
function seeded(seed: number): (below: number) => number {
  let a = seed >>> 0
  return (below) => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below)
  }
}

// How many orders, how long, and from which one on: VITE_MANY=30000 VITE_LONG=140 VITE_FROM=1.
const many = (what: 'MANY' | 'LONG' | 'FROM', usual: number): number => Number((import.meta.env as Record<string, string | undefined>)[`VITE_${what}`] ?? usual)

describe('whatever the order of typing, emptying, saving, hanging, trying again beside a stuck save, landing late in any order, taking over, writing again in place, hiding, closing, relaunching, settling slowly, a full localStorage, and adding or removing a chapter', () => {
  /**
   * Plays one order of events over a book of four chapters, in windows that hold the piece in turn, or, every third
   * time, in a browser without window locks, where each of them writes. The piece is named on its title page and in the library.
   */
  async function play(seed: number, steps: number) {
    const d = await desk()
    const pick = seeded(seed)
    // The pages' names for what they put aside come from the seed too, so the same seed settles in the same order.
    const random = vi.spyOn(Math, 'random').mockImplementation(() => pick(1_000_000) / 1_000_000)
    /** Everything any page put aside, in order: each page's last is what it had not replaced. */
    const puts = vi.spyOn(unsaved, 'put')
    /** How many times anything had been put aside as each name was given. */
    const putsThen: number[] = [0]
    let relaunched = 0
    let settledAside = 0
    let refusedAside = 0
    let settledSlowly = 0
    /** The small storage takes no more: what is in it stays, and can be removed. */
    let full = false
    /** What the small storage refused: a window that dies takes it along, and nothing can help that (0020, Consequences). */
    const neverTaken = new Set<string>()
    /** Whose entries it would not replace, and how many names had been given by then: the older one stays there for a window that dies. */
    const notReplaced: { page: string; givenBy: number }[] = []
    const { setItem } = localStorage
    localStorage.setItem = (key, value) => {
      if (full) {
        refusedAside++
        const { page, markdown } = JSON.parse(value) as { page: string; markdown: string }
        neverTaken.add(`${page} ${markdown}`)
        notReplaced.push({ page, givenBy: d.given.length })
        throw new DOMException('Full.', 'QuotaExceededError')
      }
      setItem.call(localStorage, key, value)
    }
    /** A settling that waits, started and not yet through. */
    let slowly: Promise<void> | undefined
    const locks = seed % 3 !== 0
    const told: string[] = [locks ? 'one window at a time holds the piece' : 'no window locks: every window writes']
    let typed = 0
    const { given } = d
    /** A new name, or, one time in three, one of the last few given back. */
    const aName = (): string => (pick(3) ? `Name ${++typed}` : anyOf(given.slice(-4)).name)
    let firstRemoved = 0
    let rejoined = 0
    let backRejoined = 0
    /** Each time a chapter left the book, how, and how many saves had landed by then: what a save that brings it back is told. */
    const leavings: { sectionId: string; how: 'removed' | 'rejoined'; landed: number }[] = []
    let added = 0
    let joined = 0
    const anyOf = <T>(all: T[]): T => all[pick(all.length)]!
    const inBook = async (): Promise<string[]> => (await storedPiece(d.deps, d.pieceId))!.sections.map((c) => c.sectionId)
    const chapter = (id: string): string => `chapter ${d.sectionIds.indexOf(id) + 1}`
    const opens = async (starts?: string, id?: string): Promise<DeskPage> => {
      const page = await d.open(starts, id ?? anyOf(await inBook()))
      told.push(`${page.name} opens on ${chapter(page.sectionId)}`)
      return page
    }
    const writers = (): DeskPage[] => d.pages.filter((p) => !p.closed && !p.readOnly)
    d.giveName('First name')
    await d.storeNames()
    await opens()
    const wrong: string[] = []
    /** No order here loses a chapter, so there is none for a launch to join, whatever was removed, rejoined or brought back (#174). */
    const nothingNeverJoined = async (when: string): Promise<void> => {
      if ((await withNeverJoined(d.deps)).length > 0) wrong.push(`${when}, a chapter is taken for one that never joined the book`)
    }
    /** What is read for a page is what it last put aside, never older words of its own. */
    const readsNewest = (): void => {
      const last = new Map(puts.mock.calls.map(([page, u]) => [page, u.markdown]))
      for (const u of unsaved.all()) {
        // Every entry the app writes has a draft that could be stored.
        if (u.odd && !wrong.includes(`an odd entry for ${u.sectionId}`)) wrong.push(`an odd entry for ${u.sectionId}`)
        if (!u.page || !last.has(u.page) || last.get(u.page) === u.markdown) continue
        const says = `what waits for ${u.page} reads "${u.markdown}", and it last put aside "${last.get(u.page)}"`
        if (!wrong.includes(says)) wrong.push(says)
      }
    }

    const namesIt = (page: DeskPage): void => {
      const name = aName()
      // The name it already shows is not typed: the field says nothing changed.
      if (page.held.bookTitle === null || page.held.bookTitle === name) return
      d.typeName(page, name)
      putsThen.push(puts.mock.calls.length)
      told.push(`${page.name} types the name "${name}"`)
    }
    const library = async (): Promise<void> => {
      const name = aName()
      d.giveName(name)
      putsThen.push(puts.mock.calls.length)
      told.push(`the library gives the name "${name}"`)
      if (pick(2)) await d.storeNames()
    }
    const hearing = (later: boolean): void => {
      if (later) d.hearLater()
      else d.hearNow()
      told.push(later ? 'names given are not heard of yet' : 'names given are heard of')
    }
    const refuses = (page: DeskPage): void => {
      page.refuseNext()
      told.push(`${page.name}'s next save is refused`)
    }

    /** A page says it can't save while a try of what it holds counts as refused, and never once what it holds is stored and no other try of its may still land. */
    const saysSo = (): void => {
      for (const page of writers()) {
        if (page.notTaken !== null) continue
        const holds = heldBy(page, page.held)
        const refused = page.tried.some((t) => t.refused && seenBy(page, t.holds) === holds)
        const isStored = holds === seenBy(page, page.read)
        if (page.says && isStored && !page.typedNow && page.tried.length === 0) wrong.push(`${page.name} says it can't save, and what it holds is stored`)
        if (!page.says && refused && !isStored) wrong.push(`${page.name} says nothing, and what it holds was refused`)
      }
    }
    let several = 0
    let disordered = 0
    let regained = 0

    for (let step = 0; step < steps; step++) {
      readsNewest()
      saysSo()
      if (d.pages.some((p) => !p.dead && p.under > 1)) several++
      const event = pick(47)
      const writer = anyOf(writers())
      if (event === 27 || event === 28) {
        const page = anyOf(d.pages.filter((p) => p.waiting() > 0))
        if (!page) continue
        const which = pick(page.waiting())
        page.landOne(which)
        await d.later(0)
        told.push(`the ${which + 1}. of what waits of ${page.name} lands, and the rest waits on`)
      } else if (event === 29) {
        const page = anyOf(d.pages.filter((p) => p.holds()))
        if (!page) continue
        page.letNewThrough()
        told.push(`${page.name}'s new saves go through, and what waits waits on`)
      } else if (event === 31) {
        const page = anyOf(d.pages)
        page.holdAnswers()
        told.push(`${page.name}'s saves go on, and what they answer waits`)
      } else if (event === 32 || event === 33) {
        const page = anyOf(d.pages.filter((p) => p.answers() > 0))
        if (!page) continue
        const which = pick(page.answers())
        if (which > 0) disordered++
        page.answerOne(which)
        await d.later(0)
        told.push(`the ${which + 1}. answer that waits for ${page.name} comes`)
      } else if (event === 34) {
        const page = anyOf(d.pages)
        page.letAnswers()
        await d.later(0)
        told.push(`every answer that waits for ${page.name} comes`)
      } else if (event === 35) {
        writer.slow = writer.slow ? 0 : 7000
        told.push(`each of ${writer.name}'s saves takes ${writer.slow} ms`)
      } else if (event === 30) {
        await d.later(12_000)
        told.push('12000 ms pass')
      } else if (event === 23 || event === 24) {
        full = !full
        told.push(full ? 'the small storage is full' : 'the small storage has room again')
      } else if (event === 36 || event === 37) {
        const page = anyOf([writer, ...writers().filter((p) => p.held.bookTitle !== null)])
        namesIt(page)
      } else if (event === 38) {
        await library()
      } else if (event === 39) {
        hearing(!d.deaf.on)
      } else if (event === 40) {
        // Names from both sides, close together, and heard of late: any of it may be left out.
        const page = anyOf([writer, ...writers().filter((p) => p.held.bookTitle !== null)])
        if (pick(4)) hearing(true)
        if (pick(4)) await library()
        if (pick(4)) namesIt(page)
        if (pick(4)) await d.later(anyOf([1500, 3000, 6000]))
        if (pick(4)) refuses(page)
        if (pick(4)) hearing(false)
        if (pick(2)) await d.later(anyOf([0, 300]))
        if (pick(4)) namesIt(page)
        if (pick(2)) {
          d.close(page)
          told.push(`${page.name} is closed`)
          await opens()
        }
      } else if (event === 41 || event === 42) {
        refuses(anyOf(d.pages))
      } else if (event === 43) {
        await d.storeNames()
        told.push('the names that wait are stored')
      } else if (event === 44 || event === 45) {
        // A window that lost the piece takes it again, and its page goes on in place, without opening anew.
        const page = anyOf(d.pages.filter((p) => p.readOnly && !p.closed))
        if (!page) continue
        for (const other of writers()) d.lose(other)
        d.regain(page)
        regained++
        told.push(`${page.name} writes again, in place`)
        if (pick(4)) {
          d.type(page, { markdown: `${page.held.markdown} ${page.name}.${++typed}`.trim() })
          told.push(`${page.name} types`)
        }
      } else if (event === 46) {
        const page = anyOf(d.pages.filter((p) => p.readOnly && !p.closed))
        if (!page) continue
        d.close(page)
        told.push(`${page.name}, which only reads, is closed`)
      } else if (event === 25) {
        if (slowly) continue
        // Without window locks, it is another window's: the pages open here are not its own to leave alone.
        const elsewhere = locks ? undefined : vi.spyOn(unsaved, 'ofOpenPage').mockReturnValue(false)
        slowly = d.settleSlowly().finally(() => elsewhere?.mockRestore())
        settledSlowly++
        told.push('what is put aside begins to be settled, and waits')
      } else if (event === 26) {
        if (!slowly) continue
        d.settleGoesOn()
        await d.later(0)
        await slowly
        slowly = undefined
        told.push('the settling that waited goes on')
      } else if (event === 19) {
        // The tab goes to the background: what was typed is put aside at once, and a save is asked for.
        writer.hurried++
        writer.saving.journal()
        void writer.saving.flush().catch(() => {})
        told.push(`${writer.name}'s tab is hidden`)
      } else if (event === 20 || event === 21) {
        // What is put aside is settled while the app runs: every few seconds while any waits, and before a section opens.
        if (slowly) continue
        await d.settle()
        settledAside++
        told.push('what is put aside is settled')
      } else if (event === 22) {
        if (pick(2)) continue
        await nothingNeverJoined(`at step ${step}`)
        await d.relaunch()
        await slowly
        slowly = undefined
        relaunched++
        told.push('every window is gone, unheard, and the app is launched again')
        await opens()
      } else if (event < 4) {
        // No two texts are ever the same, so each can be followed.
        d.type(writer, { markdown: `${writer.held.markdown} ${writer.name}.${++typed}`.trim() })
        told.push(`${writer.name} types`)
      } else if (event === 4) {
        d.type(writer, { title: `Title ${++typed}` })
        told.push(`${writer.name} types a title`)
      } else if (event === 5) {
        const page = anyOf([writer, ...writers().filter((p) => p.held.subtitle !== null)])
        if (page.held.subtitle === null) continue
        d.type(page, { subtitle: `Subtitle ${++typed}` })
        told.push(`${page.name} types a subtitle`)
      } else if (event < 8) {
        const ms = anyOf([0, 300, 1000, 3000, 6000, 400_000])
        await d.later(ms)
        told.push(`${ms} ms pass`)
      } else if (event === 8) {
        const page = anyOf(d.pages)
        page.hold()
        told.push(`${page.name}'s saves hang`)
      } else if (event === 9) {
        const page = anyOf(d.pages)
        page.land()
        await d.later(0)
        told.push(`${page.name}'s saves land`)
      } else if (event === 10) {
        const page = anyOf(d.pages)
        page.refuseOnceLanded()
        told.push(`${page.name}'s next save lands, and is reported refused`)
      } else if (event === 11) {
        const page = anyOf(d.pages)
        page.twice()
        told.push(`${page.name}'s next save runs twice`)
      } else if (event === 12) {
        // Another window opens the piece. With locks it takes it: this one may be asked to save first, and may not answer in time.
        if (locks) {
          if (pick(2)) void writer.saving.flush().catch(() => {})
          if (pick(2)) await d.later(0)
          d.lose(writer)
        }
        told.push('another window opens the piece')
        await opens()
      } else if (event === 17) {
        // The writer starts a chapter: the page closes, and one opens on a chapter only its draft has.
        d.close(writer)
        const page = await d.add()
        added++
        told.push(`${writer.name} is closed, and ${page.name} opens on ${chapter(page.sectionId)}, new in its draft`)
      } else if (event === 18) {
        // Another window rejoins a chapter to the one before it, with whatever words and title storage has for it. With locks, it took the piece first.
        const was = writers()
        const book = await inBook()
        const at = 1 + pick(book.length - 1)
        const id = book[at]
        const into = book[at - 1]
        if (!id || !into) continue
        const seam = { front: 'apart' as const, ending: await d.text(into), raw: false, escaped: false }
        await rejoinChapter(d.deps, d.pieceId, { sectionId: id, into, whole: await d.text(id), seam })
        rejoined++
        leavings.push({ sectionId: id, how: 'rejoined', landed: d.landed.length })
        told.push(`another window rejoins ${chapter(id)} to ${chapter(into)}`)
        if (locks) {
          for (const page of was) d.lose(page)
          await opens()
        }
      } else if (event === 16) {
        d.type(writer, { markdown: '', title: '' })
        told.push(`${writer.name} empties its page`)
      } else if (event === 13) {
        // Another window removes a chapter with no words and no title, as far as storage knows: the one with the title page too. With locks, it took the piece first.
        const was = writers()
        const first = (await inBook())[0]
        let id: string | undefined
        for (const tried of (await inBook()).sort(() => pick(3) - 1)) {
          if (!(await removeChapter(d.deps, d.pieceId, { sectionId: tried, held: [] }))) continue
          if ((await inBook()).includes(tried)) continue
          id = tried
          break
        }
        if (!id) continue
        if (id === first) firstRemoved++
        leavings.push({ sectionId: id, how: 'removed', landed: d.landed.length })
        told.push(`another window removes ${chapter(id)}`)
        if (locks) {
          for (const page of was) d.lose(page)
          await opens()
        }
      } else {
        // The writer leaves the page, and opens a chapter: the same one on what is stored or on the words just put aside, or another.
        const left = writer
        d.close(left)
        told.push(`${left.name} is closed`)
        if (pick(2)) await d.later(anyOf([0, 1500]))
        const again = pick(2) && (await inBook()).includes(left.sectionId)
        await opens(again && pick(2) ? left.held.markdown : undefined, again ? left.sectionId : undefined)
      }
    }
    d.settleGoesOn()
    await d.later(0)
    await slowly
    for (const page of d.pages) {
      page.slow = 0
      page.land()
      page.letAnswers()
    }
    d.hearNow()
    // Longer than the longest a page waits between two tries.
    await d.later(90_000)
    readsNewest()
    saysSo()
    for (const page of writers()) if (page.says) wrong.push(`${page.name} still says it can't save`)
    // Every save has landed, and storage has worked for 90 seconds: nothing waits for a page still open that writes, full or not.
    for (const page of writers()) {
      for (const u of unsaved.of(page.sectionId)) {
        if (!unsaved.ofOpenPage(u) || d.pages.filter((p) => !p.closed && p.sectionId === u.sectionId).length !== 1) continue
        wrong.push(`"${u.markdown}" still waits for ${page.name}, open and saved`)
      }
    }
    // Nor for one that lost the piece and is open still: the window that writes settles it, in one round.
    await d.settle()
    const open = d.pages.filter((p) => p.readOnly && !p.closed)
    for (const u of unsaved.all())
      for (const page of open) if (page.asides.includes(u.page!)) wrong.push(`"${u.markdown}" still waits for ${page.name}, open, which lost the piece`)
    const stillOpen = d.pages.filter((p) => p.letGo && p.readOnly && !p.closed).length
    const stillWriting = writers()
    for (const page of writers()) d.close(page)
    await d.later(30_000)
    full = false

    const owed: (Compared & { sectionId: string; why: string; anyOfBook?: boolean })[] = []
    wrong.push(...d.misstamped.map((m) => `misstamped: ${m}`), ...d.stale)
    /** What brought a chapter back: the words or the title, once each. */
    const broughtBack = new Set<string>()
    const back: { sectionId: string; words: string }[] = []
    for (const [i, save] of d.landed.entries()) {
      const { page, held, before, after, open, knew, answer } = save
      const id = page.sectionId
      const say = (what: string): void => void wrong.push(`save ${i}, of ${page.name} on ${chapter(id)}: ${what}`)
      const as = { held }
      const mine = heldBy(as, held)
      const found = seenBy(as, before)
      const left = seenBy(as, after)
      const asSeen = (t: Compared, why: string) => ({
        sectionId: id,
        ...t,
        subtitle: held.subtitle === null ? null : t.subtitle,
        why: `save ${i}, of ${page.name}: ${why}`,
      })
      if (held.subtitle === null && after.subtitle !== before.subtitle) say('changed a subtitle its page has no field for')
      if (before.listed) {
        if (after.chapters !== before.chapters) say('changed which chapters are in the book')
        if (after.kept > before.kept + 1) say('kept more than one moment')
        // Which words and titles are the section's: the open page's, or any written from what was stored; otherwise what was there.
        const stands = open || knew ? mine : found
        if (left !== stands) say(`left ${left}, not ${stands}`)
        // A moment is kept for good only when two sets of words or titles met: never in ordinary writing.
        if (after.kept > before.kept && (mine === found || knew)) say(`kept a moment with nothing to keep apart: found ${found}, held ${mine}`)
        if (left !== found && !knew) owed.push(asSeen(before, 'what it found'))
        if (left !== mine) owed.push(asSeen(compared(held), 'what it held'))
        continue
      }
      if (before.titles.length === 0) {
        // A chapter no outline has listed has not left the book: it joins from its page's draft with its first words or title, and until then nothing stores it.
        const joins = held.markdown !== '' || (held.title ?? '') !== ''
        if (after.listed !== joins) say(joins ? 'did not join the book' : 'joined the book empty')
        if (joins && left !== mine) say(`joined the book as ${left}, not ${mine}`)
        if (
          after.chapters
            .split(' ')
            .filter((c) => c !== id)
            .join(' ') !== before.chapters
        )
          say('changed the other chapters in the book')
        if (after.kept > 0 || answer.back) say('kept a moment of a chapter new to the book')
        if (joins) joined++
        continue
      }
      // A chapter that has left the book comes back for something new, open page or not, and otherwise nothing of it is written.
      const read = save.from[0]!
      const newWords = !blank(held.markdown) && ![before.words, read.words, ...before.history].includes(held.markdown)
      const newTitle = held.title !== null && !blank(held.title) && ![read.title, ...before.titles].includes(held.title)
      // The subtitle is the book's: stored only over the one it was written from.
      const subtitle = held.subtitle !== null && save.from.some((f) => f.subtitle === before.subtitle) ? held.subtitle : before.subtitle
      if (after.subtitle !== subtitle) say(`left the subtitle "${after.subtitle}", not "${subtitle}"`)
      if (!newWords && !newTitle) {
        if (JSON.stringify({ ...after, subtitle }) !== JSON.stringify({ ...before, subtitle }))
          say('wrote of a chapter that left the book, with nothing new for it')
        if (!answer.stored || answer.kept || answer.back) say(`answered ${JSON.stringify(answer)} with nothing new for a chapter that left`)
        continue
      }
      const why = [...(newWords ? [`${id} words ${held.markdown}`] : []), ...(newTitle ? [`${id} title ${held.title}`] : [])]
      if (why.every((w) => broughtBack.has(w))) say(`brought a chapter back a second time for ${why}`)
      for (const w of why) broughtBack.add(w)
      back.push({ sectionId: id, words: held.markdown })
      if (!after.listed || after.words !== held.markdown || after.title !== held.title)
        say(`did not bring the chapter back with its page's words and title: ${left}, not ${mine}`)
      if (
        after.chapters
          .split(' ')
          .filter((c) => c !== id)
          .join(' ') !== before.chapters
      )
        say('changed the other chapters in the book')
      // It is said to be back as it left, words or not.
      const how = leavings.findLast((l) => l.sectionId === id && l.landed <= i)?.how
      if (answer.back !== how) say(`answered ${JSON.stringify(answer)} for a chapter that was ${how}`)
      if (!blank(before.words) || !blank(before.title)) {
        // The subtitle is the book's, and can have changed since the chapter left: any the book has had will do.
        owed.push({ ...asSeen(before, 'what it left with'), anyOfBook: true })
        backRejoined++
      }
    }
    // What brought a chapter back is kept for good, so the same never brings it back twice.
    for (const b of back) {
      if (!(await d.versions(b.sectionId)).some((v) => v.kept && v.content === b.words))
        wrong.push(`${chapter(b.sectionId)} came back for "${b.words}", which is not kept`)
    }
    // The order of a piece's outlines, and of a section's versions, never has two in one place (0005).
    const outlines = await d.deps.store.transaction((tx) => tx.outlinesOf(d.pieceId))
    if (new Set(outlines.map((o) => o.seq)).size !== outlines.length) wrong.push('two outlines share a place in their order')
    for (const id of d.sectionIds) {
      const versions = await d.versions(id)
      if (new Set(versions.map((v) => v.seq)).size !== versions.length) wrong.push(`two versions of ${chapter(id)} share a place in their order`)
    }
    // The same words under the same titles are never kept twice, by a save run twice or tried again.
    for (const id of d.sectionIds) {
      const kept = await d.keptAs(id)
      if (new Set(kept).size !== kept.length) wrong.push(`${chapter(id)} has the same words kept twice: ${kept.filter((k, i) => kept.indexOf(k) !== i)}`)
    }
    /** Pages that wrote to the end, and had all the time they needed to find what is stored. */
    const wrote = new Set(stillWriting)
    /** Pages whose window died with what they had not put aside. The others had all the time they needed. */
    const died = new Set(d.pages.filter((p) => p.dead))
    // The last launch: every window is gone, storage works, and all that was put aside is settled. None is left waiting.
    await nothingNeverJoined('before the last launch')
    await d.relaunch()
    await nothingNeverJoined('after the last launch')
    // The book says how a chapter left only while it is out, and as it last left; and its tape has a tick from just before
    // each chapter removed, none for one rejoined by undo.
    const atEnd = (await storedPiece(d.deps, d.pieceId))!
    const stays = new Set(atEnd.sections.map((c) => c.sectionId))
    const ticked = new Set((await momentsOf(d.deps, d.pieceId, atEnd.sections[0]!.sectionId)).flatMap((m) => m.before ?? []))
    for (const id of d.sectionIds) {
      const says = atEnd.left?.[id]?.how
      const how = leavings.findLast((l) => l.sectionId === id)?.how
      if (stays.has(id)) {
        if (says) wrong.push(`${chapter(id)} is in the book, which still says it was ${says}`)
        if (ticked.has(id)) wrong.push(`${chapter(id)} is in the book, and has a tick from before it went`)
        continue
      }
      if (!how) continue
      if (says !== (how === 'removed' ? 'removed' : 'unsplit')) wrong.push(`${chapter(id)} was ${how}, and the book says ${says}`)
      if (ticked.has(id) !== (how === 'removed')) wrong.push(`${chapter(id)} was ${how}, and ${ticked.has(id) ? 'has a' : 'has no'} tick from before it went`)
    }
    for (const u of unsaved.all()) wrong.push(`still put aside after the last launch, for ${chapter(u.sectionId)}: "${u.markdown}"`)
    // A name never goes over a newer one. Without window locks, two pages can each be typed a name neither hears of, and
    // the one still open stays: there it is asked of the names given in the library alone, which every page hears.
    /** The last time a name had been given, among so many. */
    const age = (name: string, among = given.length): number => given.slice(0, among).findLastIndex((g) => g.name === name)
    /**
     * The one name that may come back over a newer one (0020, Consequences): the newer is typed back to exactly what
     * the older was written from, on another page than the older's, which is late: its save waited or was refused, or
     * it let go of that very name as it lost the piece, or its window died. And nothing was given between that it could hear of.
     */
    const typedBack = (older: number, newer: number): boolean => {
      const { name, page } = given[newer]!
      const { page: its, under } = given[older]!
      const late = !!its && its !== page && (its.late || its.readOnly || under !== its.asides.at(-1) || died.has(its))
      return !!page && late && age(name, older) >= 0 && given.slice(older + 1, newer + 1).every((g) => !g.announced)
    }
    /**
     * Or put aside, written from the name that the piece has back, where the small storage, being full, would not take
     * a later one in its place, and the window then died: all before it was stored, as the `stored`th name.
     */
    const stuckAside = (older: number, newer: number, stored: number): boolean => {
      const had = new Set(
        puts.mock.calls.flatMap(([page, u]) => (u.bookTitle === given[older]!.name && u.nameFrom?.includes(given[newer]!.name) ? [page] : [])),
      )
      return notReplaced.some((n) => n.givenBy > older + 1 && had.has(n.page) && d.diedAt.some((then) => then.given >= n.givenBy && then.named <= stored))
    }
    /**
     * Or left aside by a page that had closed before it could hear of the newer, or of any other given between: the last
     * it put there, written from exactly the newer name, which was typed back on another page since (0020, Consequences).
     */
    const closedBefore = (older: number, newer: number): boolean => {
      const [its, page] = [given[older]!.page, given[newer]!.page]
      if (!its || !page || its === page) return false
      const left = puts.mock.calls.findLast(([by]) => its.asides.includes(by))?.[1]
      return (
        given.slice(older + 1, newer + 1).every((g) => !g.announced || g.heard.gone.includes(its)) &&
        !!left?.nameFrom?.includes(given[newer]!.name) &&
        left.bookTitle === given[older]!.name
      )
    }
    /**
     * Or the two were given at the same instant, as far as their pages knew: the newer had not been heard of on the
     * older's page as that was stored over it, or one from the library before it on the newer's as that was typed, which
     * then took its place there.
     */
    const atOnce = (older: number, newer: number, stored: number): boolean => {
      const [o, n] = [given[older]!, given[newer]!]
      const itsPageKnew = !o.page || !n.announced || (n.heard.stored <= stored && !n.heard.not.includes(o.page))
      return !itsPageKnew || (!!n.page && given.slice(0, newer).some((g) => !g.page && g.heard.given > newer))
    }
    /** Whichever time it was given before the newer. */
    const mayReturn = (name: string, newer: number, stored: number): boolean =>
      given.some(
        (g, i) => i < newer && g.name === name && (typedBack(i, newer) || closedBefore(i, newer) || stuckAside(i, newer, stored) || atOnce(i, newer, stored)),
      )
    for (const [i, { name, givenBefore, givenBy }] of d.everNamed.entries()) {
      const over = d.everNamed[i - 1]?.name
      if (over === undefined) continue
      const [mine, its] = [age(name, givenBy), age(over, givenBefore)]
      // Typed back on the same page, an earlier save of it may still land first: its next one follows, as the end shows.
      if (mine >= its || mayReturn(name, its, i) || (given[mine]?.page && given[mine].page === given[its]?.page)) continue
      if (locks || !given[its]?.page) wrong.push(`the name "${name}" was stored over "${over}", a newer one`)
    }
    // And the newest is the one stored, unless the window it was typed in died with it: before it was put aside, or
    // because the small storage did not take it. One the same page replaced before that waits nowhere either.
    /** What its page has put aside with this name since it was typed: whether the small storage took it. */
    const putAside = (g: (typeof given)[number]): boolean[] =>
      puts.mock.calls
        .slice(putsThen[given.indexOf(g)])
        .flatMap(([page, u]) => (g.page!.asides.includes(page) && u.bookTitle === g.name ? [!neverTaken.has(`${page} ${u.markdown}`)] : []))
    const newest = given.findLastIndex(
      (g) =>
        !g.page ||
        putAside(g).includes(true) ||
        d.everNamed.slice(g.stored).some((e) => e.name === g.name) ||
        (!died.has(g.page) && !putAside(g).includes(false) && given.findLast((o) => o.page === g.page) === g),
    )
    // One case can end on an older name (0020, Consequences): both typed on pages, the older stored once the newer's page
    // had read the piece, and that page closed or without the piece before a save of its own found it. Once one did,
    // while it still wrote, the newer goes over it, whatever becomes of the page. Unless its window died, and the small
    // storage, being full, had not taken that the newer is written from the one found.
    const ended = d.everNamed.at(-1)!
    const last = age(ended.name)
    const its = given[newest]?.page
    const tookFound = (): boolean =>
      puts.mock.calls.some(
        ([page, u]) =>
          its!.asides.includes(page) && u.bookTitle === given[newest]!.name && !!u.nameFrom?.includes(ended.name) && !neverTaken.has(`${page} ${u.markdown}`),
      )
    const found =
      d.landed.some((l) => l.owes && l.page === its && l.named === ended.name && l.held.bookTitle === given[newest]?.name) && (!died.has(its!) || tookFound())
    /** Its page let go of that name with the piece, and has not put it aside again since: writing again, it is not its own. */
    const itsPuts = puts.mock.calls.filter(([page, u]) => !!its?.asides.includes(page) && u.bookTitle === given[newest]?.name)
    const letGoOf = itsPuts.length > 0 && !itsPuts.some(([page]) => page === its?.asides.at(-1))
    const unheard = !!given[last]?.page && !!its && (!wrote.has(its) || letGoOf) && !found && ended.at >= its.openedAt
    if (locks && !unheard && last < newest && !mayReturn(ended.name, newest, d.everNamed.length - 1))
      wrong.push(`the name is "${ended.name}", not "${given[newest]!.name}"`)
    // Settling replaces only the words an entry was written from, as a page's save does: anything else is kept beside.
    const asides = puts.mock.calls.map(([page, u]) => ({ page, ...u }))
    for (const over of d.settledOver) {
      // A chapter back in the book, or new to it, has its own check above and in the domain.
      if (!over.listed) continue
      const from = printOf(over.from)
      if (!asides.some((a) => a.sectionId === over.sectionId && a.markdown === over.to && a.from?.some((f) => 'print' in f && f.print === from)))
        wrong.push(`settling went over "${over.from}" of ${chapter(over.sectionId)} with "${over.to}", which was not written from it`)
      if (!over.waited) wrong.push(`settling made "${over.to}" the text of ${chapter(over.sectionId)}, which no longer waited`)
    }
    // What each page last put aside, which it never replaced: its title is one the book has given the chapter, or a kept moment stands under it.
    const lastAside = new Map(asides.map((a) => [a.page, a]))
    const outlinesNow = await d.deps.store.transaction((tx) => tx.outlinesOf(d.pieceId))
    for (const a of lastAside.values()) {
      if (a.title === null || blank(a.title) || d.everTitle.get(a.sectionId)?.has(a.title) || neverTaken.has(`${a.page} ${a.markdown}`)) continue
      if (outlinesNow.some((o) => o.sections.some((c) => c.sectionId === a.sectionId && c.title === a.title))) continue
      wrong.push(`the title "${a.title}" was put aside for ${chapter(a.sectionId)}, and the book never had it`)
    }
    random.mockRestore()
    puts.mockRestore()
    localStorage.setItem = setItem
    // Years on, thinned: only what is kept for good is still there.
    vi.setSystemTime(Date.now() + 800 * DAY)
    await takeMoment(d.deps, d.pieceId)
    await thin(d.deps)
    await nothingNeverJoined('years on, thinned')
    const lost: string[] = []
    const book = await inBook()
    for (const o of owed) {
      const says = `${JSON.stringify([o.words, o.title, o.subtitle])}, ${o.why}`
      if (!(await d.has(o.sectionId, o))) lost.push(says)
      // In the book, the Time Machine reaches it: the text, or a tick of the chapter. Out of it, it is what the chapter had when it left.
      else if (book.includes(o.sectionId) && o.words !== (await d.text(o.sectionId)) && !(await d.kept(o.sectionId)).includes(o.words))
        lost.push(`no tick for ${says}`)
    }
    // And its words were the chapter's text at some time, where the checks above follow them, or are a moment kept for good.
    for (const a of lastAside.values()) {
      if (blank(a.markdown) || d.everText.get(a.sectionId)?.has(a.markdown) || neverTaken.has(`${a.page} ${a.markdown}`)) continue
      if (!(await d.versions(a.sectionId)).some((v) => v.kept && v.content === a.markdown))
        lost.push(`put aside for ${chapter(a.sectionId)}, and nowhere now: "${a.markdown}"`)
    }
    return {
      told,
      wrong,
      lost,
      saves: d.landed.length,
      several,
      disordered,
      late: d.landed.filter((l) => l.late).length,
      regained,
      stillOpen,
      kept: owed.length,
      back: back.length,
      firstRemoved,
      rejoined,
      backRejoined,
      added,
      joined,
      relaunched,
      settledAside,
      refusedAside,
      settledSlowly,
      named: d.everNamed.length - 1,
      aside: asides.length,
      settled: d.went.settled,
    }
  }

  it(
    `every text and title storage took, and every one put aside, is in the book or a moment kept for good, unless a page that knew it wrote over it; nothing else is kept; and a chapter that left comes back only for something new, once`,
    async () => {
      let saves = 0
      let kept = 0
      let back = 0
      let firstRemoved = 0
      let rejoined = 0
      let backRejoined = 0
      let added = 0
      let joined = 0
      let relaunched = 0
      let aside = 0
      let settled = 0
      let refusedAside = 0
      let settledSlowly = 0
      let named = 0
      let several = 0
      let late = 0
      let disordered = 0
      let regained = 0
      let stillOpen = 0
      for (let seed = many('FROM', 1); seed < many('FROM', 1) + many('MANY', 1000); seed++) {
        const run = await play(seed, many('LONG', 70))
        const failed = run.wrong.length + run.lost.length > 0
        expect({ seed, wrong: run.wrong, lost: run.lost, ...(failed ? { told: run.told } : {}) }).toEqual({ seed, wrong: [], lost: [] })
        saves += run.saves
        kept += run.kept
        back += run.back
        firstRemoved += run.firstRemoved
        rejoined += run.rejoined
        backRejoined += run.backRejoined
        added += run.added
        joined += run.joined
        relaunched += run.relaunched
        aside += run.aside
        settled += run.settled
        refusedAside += run.refusedAside
        settledSlowly += run.settledSlowly
        several += run.several
        late += run.late
        disordered += run.disordered
        regained += run.regained
        stillOpen += run.stillOpen
        named += run.named
      }

      // The orders played do reach the rule: saves land, and some find other words.
      expect(saves).toBeGreaterThan(2000)
      expect(kept).toBeGreaterThan(200)
      // And chapters do leave, the one with the title page too, and come back.
      expect(back).toBeGreaterThan(50)
      expect(firstRemoved).toBeGreaterThan(20)
      // Chapters holding words are rejoined, and come back too.
      expect(rejoined).toBeGreaterThan(500)
      expect(backRejoined).toBeGreaterThan(50)
      // And chapters are started, new in a draft, and join it.
      expect(added).toBeGreaterThan(500)
      expect(joined).toBeGreaterThan(200)
      // And words are put aside, windows go unheard, the app is launched again, and what was put aside is settled.
      expect(aside).toBeGreaterThan(3000)
      expect(relaunched).toBeGreaterThan(200)
      expect(settled).toBeGreaterThan(300)
      // And the small storage fills, with older words in it, and settling waits while pages save.
      expect(refusedAside).toBeGreaterThan(2000)
      expect(settledSlowly).toBeGreaterThan(500)
      // And a page has several saves under way at once; stuck ones land after all, and answers come in another order.
      expect(several).toBeGreaterThan(1000)
      expect(late).toBeGreaterThan(300)
      expect(disordered).toBeGreaterThan(20)
      // And pages that lost the piece stay open, with their words settled, and some write again in place.
      expect(stillOpen).toBeGreaterThan(300)
      expect(regained).toBeGreaterThan(500)
      // And the piece is named, on its pages and in the library.
      expect(named).toBeGreaterThan(1000)
    },
    many('MANY', 1000) * 240,
  )
})

describe('a journal in several windows, whatever the order of typing, saving, hanging, landing late, taking over, closing, settling and relaunching', () => {
  const TWIN = '2026-10-06'
  const DATES = ['2026-10-04', '2026-10-05', TWIN, '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10']

  /**
   * Plays one order of events. A window can open on a day the journal does not have yet, under an id of its own, while
   * others do the same. `imported`: the journal came with two days of one date, which stay as they are.
   */
  async function play(seed: number, steps: number) {
    const d = await desk('journal')
    const pick = seeded(seed)
    const random = vi.spyOn(Math, 'random').mockImplementation(() => pick(1_000_000) / 1_000_000)
    const puts = vi.spyOn(unsaved, 'put')
    const anyOf = <T>(all: T[]): T => all[pick(all.length)]!
    const locks = seed % 3 !== 0
    const imported = seed % 4 === 0
    const told: string[] = [locks ? 'one window at a time holds the piece' : 'no window locks: every window writes']
    const wrong: string[] = []
    const wrongly = (what: string): void => void (wrong.includes(what) || wrong.push(what))
    const journal = async (): Promise<Piece> => (await storedPiece(d.deps, d.pieceId))!
    if (imported) {
      const piece = await journal()
      await d.deps.store.transaction(async (tx) => {
        for (const id of ['twin-1', 'twin-2'])
          await tx.putWorking({ sectionId: id, pieceId: piece.id, content: `${id}, as it came.`, baseVersionId: null, updatedAt: Date.now() })
        await tx.putPiece({ ...piece, sections: [...piece.sections, ...['twin-1', 'twin-2'].map((sectionId) => ({ sectionId, title: TWIN }))] })
      })
      d.sectionIds.push('twin-1', 'twin-2')
      await takeMoment(d.deps, d.pieceId)
      told.push(`the journal came with ${TWIN} twice`)
    }

    /** Every text each date has had. */
    const ever = new Map<string, Set<string>>()
    const { transaction } = d.deps.store
    d.deps.store.transaction = (fn) =>
      transaction(async (tx) => {
        const answer = await fn(tx)
        const { sections } = (await tx.piece(d.pieceId))!
        const dates = sections.map((c) => c.title)
        for (const date of new Set(dates))
          if (dates.filter((other) => other === date).length > (imported && date === TWIN ? 2 : 1)) wrongly(`the journal has ${date} more than once`)
        if (dates.join() !== [...dates].sort().join()) wrongly('its days are out of order')
        if (imported) {
          // The app opens the first of the two, so nothing ever writes to the other.
          if (
            !sections
              .map((c) => c.sectionId)
              .join()
              .includes('twin-1,twin-2')
          )
            wrongly('the two days that came with one date moved')
          if ((await tx.working('twin-2'))?.content !== 'twin-2, as it came.' || (await tx.versionsOf('twin-2')).length !== 1)
            wrongly('the second of the two days that came with one date was written')
        }
        for (const id of d.sectionIds)
          if (!sections.some((c) => c.sectionId === id) && (await tx.working(id))) wrongly(`words were stored under ${id}, which the journal does not list`)
        for (const c of sections) ever.set(c.title, (ever.get(c.title) ?? new Set()).add((await tx.working(c.sectionId))?.content ?? ''))
        return answer
      })

    let typed = 0
    let newDays = 0
    let several = 0
    let regained = 0
    /** A window opens on a day, as openAt does; not always knowing of words that wait for it, as when the small storage did not take them. */
    const opens = async (): Promise<DeskPage> => {
      // Often the day another page is on, so two windows have it.
      const date = d.pages.length > 0 && pick(2) ? anyOf(d.pages.slice(-3)).date! : anyOf(DATES)
      const waiting = pick(2) ? unsaved.all().find((u) => u.piece.sections.some((c) => c.sectionId === u.sectionId && c.title === date))?.sectionId : undefined
      const stored = await journal()
      const { piece, sectionId } = withDay(d.deps, stored, date, waiting)
      if (!d.sectionIds.includes(sectionId)) d.sectionIds.push(sectionId)
      const isNew = !stored.sections.some((c) => c.sectionId === sectionId)
      if (isNew) newDays++
      const page = await d.open(undefined, sectionId, undefined, piece)
      told.push(`${page.name} opens on ${date}, ${sectionId}${isNew ? ', new in its draft' : ''}`)
      return page
    }
    const writers = (): DeskPage[] => d.pages.filter((p) => !p.closed && !p.readOnly)
    await opens()
    for (let step = 0; step < steps; step++) {
      if (d.pages.some((p) => !p.dead && p.under > 1)) several++
      const event = pick(28)
      const writer = anyOf(writers())
      const any = anyOf(d.pages)
      if (event < 5) {
        d.type(writer, { markdown: `${writer.held.markdown} ${writer.name}.${++typed}`.trim() })
        told.push(`${writer.name} types ${typed}`)
      } else if (event === 5) {
        d.type(writer, { markdown: '' })
        told.push(`${writer.name} empties its page`)
      } else if (event === 6) {
        if (writer.held.bookTitle === null) continue
        d.typeName(writer, `Name ${++typed}`)
        told.push(`${writer.name} names the journal`)
      } else if (event < 10) {
        const ms = anyOf([0, 300, 1000, 3000, 6000, 400_000])
        await d.later(ms)
        told.push(`${ms} ms pass`)
      } else if (event === 10) {
        any.hold()
        told.push(`${any.name}'s saves hang`)
      } else if (event === 11) {
        any.land()
        await d.later(0)
        told.push(`${any.name}'s saves land`)
      } else if (event === 12) {
        const how = anyOf(['refuseOnceLanded', 'refuseNext', 'twice'] as const)
        any[how]()
        told.push(`${any.name}: ${how}`)
      } else if (event < 16) {
        // Another window opens the journal, and with locks takes it.
        if (locks) {
          if (pick(2)) void writer.saving.flush().catch(() => {})
          if (pick(2)) await d.later(0)
          d.lose(writer)
        }
        await opens()
      } else if (event === 16) {
        d.close(writer)
        told.push(`${writer.name} is closed`)
        if (pick(2)) await d.later(anyOf([0, 1500]))
        await opens()
      } else if (event < 19) {
        await d.settle()
        told.push('what is put aside is settled')
      } else if (event === 20 || event === 21) {
        // Several of one page's saves wait: one of them lands, whichever.
        const page = anyOf(d.pages.filter((p) => p.waiting() > 0))
        if (!page) continue
        page.landOne(pick(page.waiting()))
        await d.later(0)
        told.push(`one of what waits of ${page.name} lands`)
      } else if (event === 22) {
        any.letNewThrough()
        told.push(`${any.name}'s new saves go through, and what waits waits on`)
      } else if (event === 23) {
        any.holdAnswers()
        told.push(`${any.name}'s saves go on, and what they answer waits`)
      } else if (event === 24) {
        const page = anyOf(d.pages.filter((p) => p.answers() > 0))
        if (!page) continue
        page.answerOne(pick(page.answers()))
        await d.later(0)
        told.push(`one answer that waits for ${page.name} comes`)
      } else if (event === 26 || event === 27) {
        // A window that lost the journal takes it again, and its page goes on in place.
        const page = anyOf(d.pages.filter((p) => p.readOnly && !p.closed))
        if (!page) continue
        for (const other of writers()) d.lose(other)
        d.regain(page)
        regained++
        d.type(page, { markdown: `${page.held.markdown} ${page.name}.${++typed}`.trim() })
        told.push(`${page.name} writes again, in place, and types ${typed}`)
      } else if (event === 25) {
        writer.slow = writer.slow ? 0 : 7000
        told.push(`each of ${writer.name}'s saves takes ${writer.slow} ms`)
      } else if (pick(2)) {
        await d.relaunch()
        told.push('every window is gone, unheard, and the app is launched again')
        await opens()
      }
    }
    for (const page of d.pages) {
      page.slow = 0
      page.land()
      page.letAnswers()
    }
    // Longer than the longest a page waits between two tries.
    await d.later(90_000)
    wrong.push(...d.misstamped.map((m) => `misstamped: ${m}`))
    for (const page of writers()) d.close(page)
    await d.later(30_000)
    await d.relaunch()
    for (const u of unsaved.all()) wrong.push(`still put aside after the last launch: "${u.markdown}"`)

    // What each save should have done to its day, by the table in 0020: the day is the one of its page's date.
    const owed: { date: string; words: string; why: string }[] = []
    let met = 0
    /** Days where a save kept words and its page never heard the answer: it then finds its own words, and may say nothing. */
    const unheard = new Set<string>()
    for (const [i, { page, held, before, after, open, from, answer, unheard: never }] of d.landed.entries()) {
      const say = (what: string): void => void wrong.push(`save ${i}, of ${page.name} on ${page.date}: ${what}`)
      const mine = held.markdown
      const knew = from.some((f) => f.words === before.words) || mine === before.words
      // Left empty, a day the journal has under another id was never here: that one is not its page's to change.
      const neverHere = !before.chapters.split(' ').includes(page.sectionId) && mine === '' && from.every((f) => f.words === '')
      const both = before.listed && !knew && !neverHere
      const text = !before.listed || (knew && !neverHere) || (both && open) ? mine : before.words
      if (after.listed !== (before.listed || mine !== '')) say(after.listed ? 'made a day with no words' : 'did not join its day')
      if (after.words !== text) say(`left "${after.words}", not "${text}"`)
      if (!both && (after.kept !== before.kept || answer.kept)) say(`kept a moment with nothing to keep apart: found "${before.words}", held "${mine}"`)
      if (both && after.kept > before.kept + 1) say('kept more than one moment')
      if (both) {
        met++
        if (never) unheard.add(page.date!)
        owed.push({ date: page.date!, words: open ? before.words : mine, why: `save ${i}, of ${page.name}` })
      }
    }
    // Settling goes over a day's text only with words written from it.
    const asides = puts.mock.calls.map(([page, u]) => ({ page, ...u, date: u.piece.sections.find((c) => c.sectionId === u.sectionId)!.title }))
    for (const { from, to, listed } of d.settledOver)
      if (listed && !asides.some((a) => a.markdown === to && a.from?.some((f) => 'print' in f && f.print === printOf(from))))
        wrong.push(`settling went over "${from}" with "${to}", which was not written from it`)

    /** Which days hold words kept beside others: each has a line to say, and no other day does. */
    const { sections } = await journal()
    const said = new Set(toSay.all().map((t) => t.sectionId))
    for (const { sectionId, title } of sections) {
      const kept = (await d.versions(sectionId)).filter((v) => v.kept && !blank(v.content))
      const says = said.delete(sectionId)
      if (kept.length === 0 && says) wrong.push(`a line says ${title} has other words kept, and it has none`)
      if (kept.length > 0 && !says && !unheard.has(title)) wrong.push(`${title} has ${kept.length} kept moments, and nothing says so`)
    }
    for (const id of said) wrong.push(`a line waits for ${id}, which the journal does not list`)

    // What each page last put aside was its day's text at some time, or is a moment kept for good.
    for (const a of new Map(asides.map((a) => [a.page, a])).values())
      if (!blank(a.markdown) && !ever.get(a.date)?.has(a.markdown)) owed.push({ date: a.date, words: a.markdown, why: `put aside by ${a.page}` })
    random.mockRestore()
    puts.mockRestore()
    vi.setSystemTime(Date.now() + 800 * DAY)
    await takeMoment(d.deps, d.pieceId)
    await thin(d.deps)
    const lost: string[] = []
    for (const o of owed) {
      const day = withDay(d.deps, await journal(), o.date).sectionId
      if (o.words !== (await d.text(day)) && !(await d.kept(day)).includes(o.words)) lost.push(`"${o.words}" of ${o.date}, ${o.why}`)
    }
    return {
      told,
      wrong,
      lost,
      met,
      newDays,
      several,
      regained,
      saves: d.landed.length,
      elsewhere: d.landed.filter((l) => l.before.listed && !l.before.chapters.split(' ').includes(l.page.sectionId)).length,
    }
  }

  it(
    'it never has a date twice, and no day’s words are lost, or said to be kept where they are not',
    async () => {
      const total = { saves: 0, met: 0, newDays: 0, elsewhere: 0, several: 0, regained: 0 }
      for (let seed = many('FROM', 1); seed < many('FROM', 1) + many('MANY', 600); seed++) {
        const run = await play(seed, many('LONG', 60))
        const failed = run.wrong.length + run.lost.length > 0
        expect({ seed, wrong: run.wrong, lost: run.lost, ...(failed ? { told: run.told } : {}) }).toEqual({ seed, wrong: [], lost: [] })
        for (const what of ['saves', 'met', 'newDays', 'elsewhere', 'several', 'regained'] as const) total[what] += run[what]
        forgetAside()
        for (const kept of names.all()) names.stored(kept)
      }
      // The orders played do reach the rule: two windows have a new day of one date, and what they wrote meets there.
      expect(total.saves).toBeGreaterThan(2000)
      expect(total.newDays).toBeGreaterThan(400)
      expect(total.elsewhere).toBeGreaterThan(100)
      expect(total.met).toBeGreaterThan(100)
      // And a page has several saves under way at once.
      expect(total.several).toBeGreaterThan(500)
      // And pages that lost the journal write again in place.
      expect(total.regained).toBeGreaterThan(300)
    },
    many('MANY', 600) * 240,
  )
})
