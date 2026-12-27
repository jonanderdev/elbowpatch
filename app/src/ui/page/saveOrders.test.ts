import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryStore } from '../../adapters/memory-store'
import { momentsOf } from '../../domain/lookBack'
import { type Deps, newPiece, openPiece, renameSection, storedPiece, takeMoment, write } from '../../domain/pieces'
import type { Store } from '../../domain/ports'
import { thin } from '../../domain/thinning'
import { unsaved } from '../stores/unsaved'
import { createSaving, type Held, type Saving } from './saving'

// A save replaces only the words it was written from (docs/decisions/0020), as the page's own saving goes by it:
// several pages over one store, each reaching it through a gate of its own, where a save can be held and land late,
// land and be reported as refused, or run twice. Putting words aside, and what a launch does with them, is not played.

const START = 'Salt on the windows.'
const DAY = 86_400_000

/** What a page's save did to the text, seen from inside its transaction. */
interface Landed {
  page: DeskPage
  /** What the page held as the save began. */
  words: string
  before: string
  after: string
  /** It was the open page of the window that holds the piece as the save landed. */
  open: boolean
  /** The page knew the text it found: it had opened on it, or handed it to storage itself. */
  knew: boolean
}

interface DeskPage {
  name: string
  held: Held
  readOnly: boolean
  closed: boolean
  saving: Saving
  /** Its transactions wait from now on, until `land`. */
  hold(): void
  holds(): boolean
  land(): void
  /** Its next transaction lands, and the page is told storage refused it. */
  refuseOnceLanded(): void
  /** Its next transaction is run twice, as after a dropped connection. */
  twice(): void
  transactions: number
  /** The text it opened on, and every text of its own that storage took since. */
  knows: Set<string>
}

/** A stored book of one chapter, "One", holding START with a moment behind it, and no page open. */
async function desk() {
  let n = 0
  const store = memoryStore()
  const deps: Deps = { store, clock: { now: () => Date.now() }, ids: { next: () => `id${++n}` } }
  const draft = newPiece(deps, 'book', 'en')
  const sectionId = draft.sections[0]!.sectionId
  await write(deps, draft, sectionId, START)
  await renameSection(deps, draft, sectionId, 'One')
  await takeMoment(deps, draft.id)
  await vi.advanceTimersByTimeAsync(60_000)
  const landed: Landed[] = []
  const pages: DeskPage[] = []

  const text = async (): Promise<string> => (await openPiece(deps, draft.id))!.sections[0]!.content
  const versions = () => store.transaction((tx) => tx.versionsOf(sectionId))
  const kept = async (): Promise<string[]> => (await momentsOf(deps, draft.id, sectionId)).filter((m) => m.kept).map((m) => m.content)

  /** The store as one page reaches it. */
  function gate(page: () => DeskPage): Pick<DeskPage, 'hold' | 'holds' | 'land' | 'refuseOnceLanded' | 'twice'> & { store: Store } {
    let held = false
    let lie = false
    let again = false
    let waiting: (() => void)[] = []
    return {
      store: {
        async transaction(fn) {
          const me = page()
          me.transactions++
          const words = me.held.markdown
          if (held) await new Promise<void>((go) => waiting.push(go))
          const runs = again ? 2 : 1
          again = false
          let result!: Awaited<ReturnType<typeof fn>>
          let seen: Omit<Landed, 'page' | 'words'> | undefined
          for (let run = 0; run < runs; run++) {
            result = await store.transaction(async (tx) => {
              const before = (await tx.working(sectionId))?.content ?? ''
              const answer = await fn(tx)
              // A page's save answers whether its words are stored: nothing else the page asks does.
              const saves = typeof answer === 'object' && answer !== null && 'stored' in answer
              seen = saves
                ? { before, after: (await tx.working(sectionId))?.content ?? '', open: !me.closed && !me.readOnly, knew: me.knows.has(before) }
                : undefined
              return answer
            })
            if (seen) {
              me.knows.add(words)
              landed.push({ page: me, words, ...seen })
            }
          }
          if (lie) {
            lie = false
            throw new DOMException('The disk is full.', 'QuotaExceededError')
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
      refuseOnceLanded() {
        lie = true
      },
      twice() {
        again = true
      },
    }
  }

  /** Opens a page on what is stored. `starts`: on other words, as when words put aside start the page. */
  async function open(starts?: string): Promise<DeskPage> {
    const found = (await openPiece(deps, draft.id))!
    const markdown = found.sections[0]!.content
    const title = found.piece.sections[0]!.title
    const g = gate(() => page)
    const page: DeskPage = {
      name: `page ${pages.length + 1}`,
      held: { markdown: starts ?? markdown, title, bookTitle: found.piece.title, subtitle: found.piece.subtitle ?? '' },
      readOnly: false,
      closed: false,
      transactions: 0,
      knows: new Set([markdown]),
      ...g,
      saving: createSaving({
        deps: { ...deps, store: g.store },
        piece: found.piece,
        sectionId,
        stored: { markdown, title, bookTitle: found.piece.title, subtitle: found.piece.subtitle ?? '' },
        read: () => page.held,
        readOnly: () => page.readOnly,
        place: () => undefined,
        pages: () => ({ screen: 'phone', count: 1 }),
        onStored: () => {},
        onFailed: () => {},
        closing: () => Promise.resolve(),
      }),
    }
    pages.push(page)
    if (starts !== undefined) page.saving.touch()
    return page
  }

  const type = (page: DeskPage, what: Partial<Held>): void => {
    page.held = { ...page.held, ...what }
    page.saving.touch()
  }
  /** The page is closed, as when the writer leaves it: its last save is started, and not waited for. */
  const close = (page: DeskPage): void => {
    void page.saving.close().catch(() => {})
    page.closed = true
  }
  const later = async (ms: number): Promise<void> => void (await vi.advanceTimersByTimeAsync(ms))

  return { deps, pieceId: draft.id, sectionId, pages, landed, open, type, close, later, text, versions, kept }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  for (const u of unsaved.all()) unsaved.saved(u.sectionId)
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
    expect(await storedPiece(d.deps, d.pieceId)).toMatchObject({
      title: 'The harbour',
      subtitle: 'A year by the sea',
      sections: [{ title: 'One, renamed' }],
      pages: { phone: { [d.sectionId]: 1 } },
    })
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
    expect(unsaved.get(d.sectionId)?.markdown).toBe(`${START} Before leaving.`)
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

describe('whatever the order of typing, saving, hanging, landing late, taking over and closing', () => {
  /**
   * Plays one order of events, and returns the words that must not be lost, with what happened. A text may go only
   * when a page that knew it wrote over it: one that opened on it, or had handed it to storage itself.
   */
  async function play(seed: number, steps: number) {
    const d = await desk()
    const pick = seeded(seed)
    const told: string[] = []
    let typed = 0
    let writer = await d.open()
    const anyOf = <T>(all: T[]): T => all[pick(all.length)]!

    for (let step = 0; step < steps; step++) {
      const event = pick(12)
      if (event < 4) {
        // No two texts are ever the same, so each can be followed.
        d.type(writer, { markdown: `${writer.held.markdown} ${writer.name}.${++typed}` })
        told.push(`${writer.name} types`)
      } else if (event < 6) {
        const ms = anyOf([0, 300, 1000, 3000, 6000, 400_000])
        await d.later(ms)
        told.push(`${ms} ms pass`)
      } else if (event === 6) {
        const page = anyOf(d.pages)
        page.hold()
        told.push(`${page.name}'s saves hang`)
      } else if (event === 7) {
        const page = anyOf(d.pages)
        page.land()
        await d.later(0)
        told.push(`${page.name}'s saves land`)
      } else if (event === 8) {
        const page = anyOf(d.pages)
        page.refuseOnceLanded()
        told.push(`${page.name}'s next save lands, and is reported refused`)
      } else if (event === 9) {
        const page = anyOf(d.pages)
        page.twice()
        told.push(`${page.name}'s next save runs twice`)
      } else if (event === 10) {
        // Another window takes the piece: this one may be asked to save first, and may not answer in time.
        if (pick(2)) void writer.saving.flush().catch(() => {})
        if (pick(2)) await d.later(0)
        writer.readOnly = true
        writer = await d.open()
        told.push(`another window takes the piece, as ${writer.name}`)
      } else {
        // The writer leaves the page, and opens the section again: on what is stored, or on the words just put aside.
        const left = writer
        d.close(left)
        if (pick(2)) await d.later(anyOf([0, 1500]))
        writer = await d.open(pick(2) ? left.held.markdown : undefined)
        told.push(`${left.name} is closed, and ${writer.name} opens`)
      }
    }
    for (const page of d.pages) page.land()
    await d.later(30_000)
    d.close(writer)
    await d.later(30_000)

    const owed = new Set<string>()
    const wrong: string[] = []
    for (const [i, save] of d.landed.entries()) {
      const { page, words, before, after, open, knew } = save
      // Which words are the text: the open page's, or any words written from what was stored; otherwise what was there.
      const text = open || knew ? words : before
      if (after !== text) wrong.push(`save ${i} of ${page.name} left "${after}" as the text, not "${text}"`)
      if (after !== before && !knew) owed.add(before)
      if (after !== words) owed.add(words)
    }
    // Years on, thinned: only what is kept for good is still there.
    vi.setSystemTime(Date.now() + 800 * DAY)
    await takeMoment(d.deps, d.pieceId)
    await thin(d.deps)
    const has = new Set([await d.text(), ...(await d.versions()).map((v) => v.content)])
    const lost = [...owed].filter((words) => !has.has(words))
    const twice = (await d.versions()).filter((v, i, all) => v.kept && all.findIndex((w) => w.kept && w.content === v.content) !== i)
    return { told, wrong, lost, twice, saves: d.landed.length, kept: owed.size }
  }

  it('every text storage took is the text or a moment kept for good, unless a page that knew it wrote over it', async () => {
    let saves = 0
    let kept = 0
    for (let seed = 1; seed <= 300; seed++) {
      const run = await play(seed, 40)
      expect({
        seed,
        wrong: run.wrong,
        lost: run.lost,
        twice: run.twice,
        ...(run.wrong.length + run.lost.length + run.twice.length ? { told: run.told } : {}),
      }).toEqual({
        seed,
        wrong: [],
        lost: [],
        twice: [],
      })
      saves += run.saves
      kept += run.kept
    }
    // The orders played do reach the rule: saves land, and some find other words.
    expect(saves).toBeGreaterThan(1000)
    expect(kept).toBeGreaterThan(100)
  }, 120_000)
})
