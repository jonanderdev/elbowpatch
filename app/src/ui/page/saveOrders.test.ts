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
  write,
} from '../../domain/pieces'
import type { Store, Tx, WriterLock } from '../../domain/ports'
import { printOf } from '../../domain/savePage'
import { thin } from '../../domain/thinning'
import { settleAside } from '../app/settle'
import { STUCK } from '../app/settled'
import { settleLastSession } from '../app/settleLastSession'
import { forgetAside, ownStorage, windowGone } from '../stores/testAside'
import { unsaved } from '../stores/unsaved'
import { createSaving, type Held, type Saving } from './saving'

/** What the check hears of a page's saves: that one is asked, and what it takes once the store gets to it. */
const heard = vi.hoisted(() => ({ asking: false, takes: undefined as ((words: string | undefined) => void) | undefined }))
vi.mock('../../domain/savePage', async (original) => {
  const real = await original<typeof import('../../domain/savePage')>()
  const savePage: typeof real.savePage = (deps, asked) => {
    if (!('reached' in asked)) return real.savePage(deps, asked)
    heard.asking = true
    return real.savePage(deps, {
      ...asked,
      reached() {
        const takes = asked.reached()
        heard.takes?.(takes?.holds.words)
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
}

interface DeskPage {
  name: string
  sectionId: string
  held: Held
  readOnly: boolean
  closed: boolean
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
}

/** What a page compares: its words and chapter title, and the subtitle where it has a field for it. */
const seenBy = (page: { held: Held }, t: Compared): string => JSON.stringify([t.words, t.title, page.held.subtitle === null ? null : t.subtitle])
const compared = (held: Held): Compared => ({ words: held.markdown, title: held.title, subtitle: held.subtitle })
const heldBy = (page: { held: Held }, held: Held): string => seenBy(page, compared(held))
const blank = (text: string): boolean => text.trim() === ''

/**
 * A stored book with a moment behind it, and no page open: "One" holding START, with the title page; "Two"; and two
 * chapters with no words and no title, which can be removed.
 */
async function desk() {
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
  let draft = newPiece(deps, 'book', 'en')
  const sectionId = draft.sections[0]!.sectionId
  await write(deps, draft, sectionId, START)
  await renameSection(deps, draft, sectionId, 'One')
  const sectionIds = [sectionId]
  for (const [words, title] of [
    ['The ferry at seven.', 'Two'],
    ['', ''],
    ['', ''],
  ] as const) {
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

  async function there(tx: Tx, id: string): Promise<There> {
    const piece = (await tx.piece(draft.id))!
    const listed = piece.sections.find((c) => c.sectionId === id)
    const outlines = await tx.outlinesOf(draft.id)
    return {
      history: (await tx.versionsOf(id)).map((v) => v.content),
      titles: outlines.flatMap((o) => o.sections.filter((c) => c.sectionId === id).map((c) => c.title)),
      words: (await tx.working(id))?.content ?? '',
      title: listed?.title ?? titleIn(outlines, id) ?? '',
      subtitle: piece.subtitle ?? '',
      listed: !!listed,
      chapters: piece.sections.map((c) => c.sectionId).join(' '),
      kept: (await tx.versionsOf(id)).filter((v) => v.kept).length,
    }
  }

  /** Whether the section has these words, under this title and subtitle, as its text or as a moment kept for good. */
  async function has(id: string, wanted: { words: string; title: string | null; subtitle: string | null }): Promise<boolean> {
    return store.transaction(async (tx) => {
      const same = (t: { words: string; title: string | undefined; subtitle: string }): boolean =>
        t.words === wanted.words && (wanted.title === null || t.title === wanted.title) && (wanted.subtitle === null || t.subtitle === wanted.subtitle)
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
    'hold' | 'holds' | 'land' | 'waiting' | 'landOne' | 'letNewThrough' | 'holdAnswers' | 'answers' | 'answerOne' | 'letAnswers' | 'refuseOnceLanded' | 'twice'
  > & { store: Store } {
    let held = false
    let lie = false
    let again = false
    let waiting: (() => void)[] = []
    let holding = false
    let replies: (() => void)[] = []
    return {
      store: {
        async transaction(fn) {
          const me = page()
          me.transactions++
          const saves = heard.asking
          heard.asking = false
          const began = Date.now()
          if (saves) me.under++
          if (saves && me.slow > 0 && !held && waiting.length + replies.length === 0 && me.under > 4 + me.hurried)
            misstamped.push(`${me.name} has ${me.under} saves under way, each only slow`)
          if (me.slow > 0) await new Promise((go) => setTimeout(go, me.slow))
          if (held) await new Promise<void>((go) => waiting.push(go))
          if (me.dead) return new Promise(() => {})
          const runs = again ? 2 : 1
          again = false
          let result!: Awaited<ReturnType<typeof fn>>
          let seen: Omit<Landed, 'page' | 'held'> | undefined
          /** What the page held as the store got to it, as it compares. */
          interface Took {
            raw: Held
            holds: Held
            from: Compared[]
            turn: number
          }
          let took: Took | undefined
          const mine: DeskPage['tried'] = []
          for (let run = 0; run < runs; run++) {
            result = await store.transaction(async (tx) => {
              const before = await there(tx, me.sectionId)
              took = undefined as Took | undefined
              heard.takes = (words) => {
                if (me.held.subtitle !== me.notTaken) me.notTaken = null
                const holds = me.notTaken === null ? me.held : { ...me.held, subtitle: null }
                const turn = ++me.turns
                const isStored = seenBy({ held: holds }, me.read) === heldBy({ held: holds }, holds)
                if (words === undefined) {
                  // Typed back to what is stored in a window that has lost the piece since: nothing waits there.
                  if (me.kept !== me.held && ((me.typedNow && !me.readOnly) || !isStored))
                    misstamped.push(`${me.name} had "${me.held.markdown}" to store, and stored nothing`)
                  me.landed = Math.max(me.landed, turn)
                  return
                }
                if (words !== me.held.markdown) misstamped.push(`${me.name} stored "${words}" while it held "${me.held.markdown}"`)
                if (me.kept === me.held) misstamped.push(`${me.name} stored again what was kept already`)
                took = { raw: me.held, holds, from: [me.read, ...me.tried.map((t) => t.holds)], turn }
                const given = { turn, holds: compared(holds), refused: false }
                mine.push(given)
                me.tried.push(given)
              }
              const answer = await fn(tx)
              heard.takes = undefined
              const after = await there(tx, me.sectionId)
              if (saves && !took && JSON.stringify(after) !== JSON.stringify(before)) misstamped.push(`${me.name} wrote with nothing to store`)
              if (took) {
                const as = { held: took.holds }
                seen = {
                  late: Date.now() - began >= STUCK,
                  before,
                  after,
                  open: (!me.closed || me.openToTheEnd) && !me.readOnly,
                  from: took.from,
                  knew: took.from.some((f) => seenBy(as, f) === seenBy(as, before)),
                  answer: answer as Landed['answer'],
                }
              }
              return answer
            })
            if (seen && took) landed.push({ page: me, held: took.holds, ...seen })
          }
          let ended = false
          // Not heard of in time, it counts as refused: 5 seconds after it was asked, or after what it took began to wait, a second after typing.
          setTimeout(
            () => {
              if (!ended) for (const t of mine) t.refused = true
            },
            Math.max(0, Math.max(began, me.heldAt + 1000) + STUCK - Date.now()),
          )
          if (holding) await new Promise<void>((go) => replies.push(go))
          ended = true
          if (saves) me.under--
          if (lie) {
            lie = false
            for (const t of mine) t.refused = true
            throw new DOMException('The disk is full.', 'QuotaExceededError')
          }
          // One before the newest it knows to have landed tells it nothing.
          if (!seen || !took || took.turn < me.landed) return result
          me.landed = took.turn
          const { turn, holds } = took
          // Told its words are stored, the page goes on from them alone: an older text found again later is other words.
          if (seen.answer.stored) {
            me.read = { ...compared(holds), subtitle: seen.after.subtitle }
            if (holds.subtitle !== null && holds.subtitle !== seen.after.subtitle) me.notTaken = holds.subtitle
            me.tried = me.tried.filter((t) => t.turn > turn)
          }
          if (seen.answer.stored || seen.answer.kept) {
            me.kept = seen.answer.stored ? null : took.raw
            if (me.typedNow === took.raw) me.typedNow = null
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
        lie = true
      },
      twice() {
        again = true
      },
    }
  }

  /** Opens a page on what is stored of a chapter, the first unless one is named. `starts`: on other words, as when words put aside start the page. */
  async function open(starts?: string, id = sectionId, closing: () => Promise<void> = () => Promise.resolve(), added?: Piece): Promise<DeskPage> {
    const found = (await openPiece(deps, draft.id))!
    // A chapter new in the draft has nothing stored: no words, no title.
    const markdown = found.sections.find((c) => c.sectionId === id)?.content ?? ''
    const title = found.piece.sections.find((c) => c.sectionId === id)?.title ?? ''
    // Only the first chapter's page carries the title page, with the book's name and subtitle.
    const titlePage = found.piece.sections[0]!.sectionId === id
    const bookTitle = titlePage ? found.piece.title : null
    const subtitle = titlePage ? (found.piece.subtitle ?? '') : null
    const g = gate(() => page)
    const page: DeskPage = {
      name: `page ${pages.length + 1}`,
      sectionId: id,
      held: { markdown: starts ?? markdown, title, bookTitle, subtitle },
      readOnly: false,
      closed: false,
      dead: false,
      openToTheEnd: false,
      transactions: 0,
      read: { words: markdown, title, subtitle: found.piece.subtitle ?? '' },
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
    pages.push(page)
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
  /** The page is closed, as when the writer leaves it: its last save is started, and not waited for. */
  const close = (page: DeskPage): Promise<void> => {
    page.hurried++
    const last = page.saving.close().catch(() => {})
    page.closed = true
    return last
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
  /** How many entries of words put aside went by being settled. */
  const went = { settled: 0 }
  /** What settling words put aside did, seen from inside each of its transactions: the sections whose text it changed. */
  const settledOver: { sectionId: string; from: string; to: string; listed: boolean; waited: boolean }[] = []
  /** What settling wrote from an entry that no longer waited as it wrote. */
  const stale: string[] = []
  const texts = async (tx: Tx): Promise<Map<string, string>> => {
    const now = new Map<string, string>()
    for (const id of sectionIds) now.set(id, (await tx.working(id))?.content ?? '')
    return now
  }
  const { transaction } = store
  store.transaction = (fn) =>
    transaction(async (tx) => {
      const answer = await fn(tx)
      for (const [id, words] of await texts(tx)) everText.set(id, (everText.get(id) ?? new Set()).add(words))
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
        const before = await texts(tx)
        const listed = new Set((await tx.piece(draft.id))?.sections.map((c) => c.sectionId))
        const keptBefore = new Map<string, number>()
        for (const id of sectionIds) keptBefore.set(id, (await tx.versionsOf(id)).filter((v) => v.kept).length)
        // What waits as the transaction begins: all it may write.
        const waits = (id: string, words: string): boolean => unsaved.of(id).some((u) => u.markdown === words)
        const aside = new Map(sectionIds.map((id) => [id, unsaved.of(id).map((u) => u.markdown)]))
        const answer = await fn(tx)
        for (const [id, to] of await texts(tx)) {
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
    close,
    later,
    text,
    versions,
    kept,
    has,
    keptAs,
    everText,
    everTitle,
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
  forgetAside()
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

describe('whatever the order of typing, emptying, saving, hanging, trying again beside a stuck save, landing late in any order, taking over, hiding, closing, relaunching, settling slowly, a full localStorage, and adding or removing a chapter', () => {
  /**
   * Plays one order of events over a book of four chapters, in windows that hold the piece in turn, or, every third
   * time, in a browser without window locks, where each of them writes. A page's name is not typed: it keeps its own way.
   */
  async function play(seed: number, steps: number) {
    const d = await desk()
    const pick = seeded(seed)
    // The pages' names for what they put aside come from the seed too, so the same seed settles in the same order.
    const random = vi.spyOn(Math, 'random').mockImplementation(() => pick(1_000_000) / 1_000_000)
    /** Everything any page put aside, in order: each page's last is what it had not replaced. */
    const puts = vi.spyOn(unsaved, 'put')
    let relaunched = 0
    let settledAside = 0
    let refusedAside = 0
    let settledSlowly = 0
    /** The small storage takes no more: what is in it stays, and can be removed. */
    let full = false
    /** What the small storage refused: a window that dies takes it along, and nothing can help that (0020, Consequences). */
    const neverTaken = new Set<string>()
    const { setItem } = localStorage
    localStorage.setItem = (key, value) => {
      if (full) {
        refusedAside++
        const { page, markdown } = JSON.parse(value) as { page: string; markdown: string }
        neverTaken.add(`${page} ${markdown}`)
        throw new DOMException('Full.', 'QuotaExceededError')
      }
      setItem.call(localStorage, key, value)
    }
    /** A settling that waits, started and not yet through. */
    let slowly: Promise<void> | undefined
    const locks = seed % 3 !== 0
    const told: string[] = [locks ? 'one window at a time holds the piece' : 'no window locks: every window writes']
    let typed = 0
    let firstRemoved = 0
    let rejoined = 0
    let backRejoined = 0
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

    for (let step = 0; step < steps; step++) {
      readsNewest()
      saysSo()
      if (d.pages.some((p) => !p.dead && p.under > 1)) several++
      const event = pick(36)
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
          writer.readOnly = true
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
        told.push(`another window rejoins ${chapter(id)} to ${chapter(into)}`)
        if (locks) {
          for (const page of was) page.readOnly = true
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
        told.push(`another window removes ${chapter(id)}`)
        if (locks) {
          for (const page of was) page.readOnly = true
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
    // Longer than the longest a page waits between two tries.
    await d.later(90_000)
    readsNewest()
    saysSo()
    for (const page of writers()) if (page.says) wrong.push(`${page.name} still says it can't save`)
    // Every save has landed, and storage has worked for half a minute: nothing waits for a page still open that writes, full or not.
    for (const page of writers()) {
      for (const u of unsaved.of(page.sectionId)) {
        if (!unsaved.ofOpenPage(u) || d.pages.filter((p) => !p.closed && p.sectionId === u.sectionId).length !== 1) continue
        wrong.push(`"${u.markdown}" still waits for ${page.name}, open and saved`)
      }
    }
    for (const page of writers()) d.close(page)
    await d.later(30_000)
    full = false

    const owed: (Compared & { sectionId: string; why: string })[] = []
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
      if (answer.back !== (blank(before.words) && blank(before.title) ? 'removed' : 'rejoined')) say(`answered ${JSON.stringify(answer)}`)
      if (!blank(before.words) || !blank(before.title)) {
        owed.push(asSeen(before, 'what it left with'))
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
    // The last launch: every window is gone, storage works, and all that was put aside is settled. None is left waiting.
    await nothingNeverJoined('before the last launch')
    await d.relaunch()
    await nothingNeverJoined('after the last launch')
    for (const u of unsaved.all()) wrong.push(`still put aside after the last launch, for ${chapter(u.sectionId)}: "${u.markdown}"`)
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
      aside: asides.length,
      settled: d.went.settled,
    }
  }

  it(`every text and title storage took, and every one put aside, is in the book or a moment kept for good, unless a page that knew it wrote over it; nothing else is kept; and a chapter that left comes back only for something new, once`, async () => {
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
    let several = 0
    let late = 0
    let disordered = 0
    for (let seed = 1; seed <= 1000; seed++) {
      const run = await play(seed, 60)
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
  }, 240_000)
})
