import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryStore } from '../../adapters/memory-store'
import { exportAll, importArchive } from '../../domain/archive'
import { bringBack, momentsOf } from '../../domain/lookBack'
import type { Piece } from '../../domain/model'
import { withNeverJoined } from '../../domain/neverJoined'
import {
  contents,
  type Deps,
  newPiece,
  openPiece,
  putAway,
  recover,
  rejoinChapter,
  removeChapter,
  renameSection,
  savePlace,
  startChapterAt,
  storedPiece,
  takeMoment,
  totalWords,
  withChapter,
  withDay,
  write,
} from '../../domain/pieces'
import type { Store, WriterLock } from '../../domain/ports'
import { printOf } from '../../domain/savePage'
import { thin } from '../../domain/thinning'
import { createSaving, type Held } from '../page/saving'
import { forgetAside, ownStorage } from '../stores/testAside'
import { unsaved } from '../stores/unsaved'
import { settleLastSession } from './settleLastSession'

// Words stored for a chapter or a day that never joined its piece, lost here the way the app lost them: through a
// page's own saving, with the line that keeps the open section in the page's draft taken out. What is checked is what a
// launch leaves stored, and what the Time Machine lists.

const fault = vi.hoisted(() => ({ on: false }))
vi.mock('../../domain/pieces', async (original) => {
  const real = await original<typeof import('../../domain/pieces')>()
  // Before #173 for a chapter, and between #92 and #108 for a day, the page's draft became the piece as stored.
  return { ...real, withOpenSection: (...args: Parameters<typeof real.withOpenSection>) => (fault.on ? args[0] : real.withOpenSection(...args)) }
})

ownStorage()
beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  fault.on = false
  forgetAside()
  vi.useRealTimers()
})

const free: WriterLock = {
  hold: async () => ({ release() {}, lost: new Promise(() => {}) }),
  take: async () => ({ release() {}, lost: new Promise(() => {}) }),
}
const START = 'Salt on the windows.'
const on = (day: string, time = '10:00'): void => void vi.setSystemTime(new Date(`${day}T${time}:00`))

async function library() {
  on('2026-11-06')
  let n = 0
  let refuse = false
  let refusedStep: string | undefined
  let writes = 0
  const memory = memoryStore()
  const store: Store = {
    transaction: (fn) =>
      refuse
        ? Promise.reject(new DOMException('The disk is full.', 'QuotaExceededError'))
        : memory.transaction((tx) =>
            fn(
              new Proxy(tx, {
                get(target, key, receiver) {
                  if (key === refusedStep) return () => Promise.reject(new DOMException('The disk is full.', 'QuotaExceededError'))
                  if (String(key).startsWith('put') || String(key).startsWith('delete')) writes++
                  return Reflect.get(target, key, receiver)
                },
              }),
            ),
          ),
  }
  const deps: Deps = { store, clock: { now: () => Date.now() }, ids: { next: () => `id${++n}` } }

  /** A page open on a section, saved once while still empty, then written in: `texts`, with a moment after each. */
  async function writeLost(draft: Piece, sectionId: string, texts: string[]): Promise<void> {
    fault.on = true
    const held: Held = { markdown: '', title: draft.kind === 'book' ? '' : null, bookTitle: null, subtitle: null }
    const saving = createSaving({
      deps,
      piece: draft,
      sectionId,
      stored: { markdown: '', title: '', bookTitle: draft.title, subtitle: '' },
      read: () => ({ ...held }),
      readOnly: () => false,
      place: () => undefined,
      pages: () => ({ screen: 'phone', count: 1 }),
      onStored: () => {},
      onFailed: () => {},
      closing: () => Promise.resolve(),
    })
    // A letter typed and taken back, and a second's pause.
    saving.touch()
    await vi.advanceTimersByTimeAsync(1000)
    for (const text of texts) {
      held.markdown = text
      saving.touch()
      await vi.advanceTimersByTimeAsync(6 * 60_000)
    }
    await saving.close()
    fault.on = false
  }

  return {
    deps,
    refuse(now: boolean): void {
      refuse = now
    },
    refuseAt(step: 'putPiece' | 'putWorking' | 'putVersion' | 'putOutline' | undefined): void {
      refusedStep = step
    },
    dump: (id: string) =>
      memory.transaction(async (tx) => {
        const working = await tx.workingOf(id)
        const versions = []
        for (const w of working) versions.push(await tx.versionsOf(w.sectionId))
        return JSON.stringify([await tx.piece(id), working, versions, await tx.outlinesOf(id)])
      }),
    launch: () => settleLastSession(deps, free),
    /** How many writes a launch asks of the store. */
    async launchWrites(): Promise<number> {
      const before = writes
      await settleLastSession(deps, free)
      return writes - before
    },
    async book() {
      const draft = newPiece(deps, 'book', 'en')
      const first = draft.sections[0]!.sectionId
      await write(deps, draft, first, START)
      await renameSection(deps, draft, first, 'One')
      await takeMoment(deps, draft.id)
      return { id: draft.id, first }
    },
    async journal(day = '2026-11-05', text = START) {
      const { piece, sectionId } = withDay(deps, newPiece(deps, 'journal', 'en'), day)
      await write(deps, piece, sectionId, text)
      await takeMoment(deps, piece.id)
      return { id: piece.id, first: sectionId }
    },
    async loseChapter(id: string, ...texts: string[]): Promise<string> {
      const { piece, sectionId } = withChapter(deps, (await storedPiece(deps, id))!)
      await writeLost(piece, sectionId, texts)
      return sectionId
    },
    async loseDay(id: string, ...texts: string[]): Promise<string> {
      const now = new Date()
      const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
      const { piece, sectionId } = withDay(deps, (await storedPiece(deps, id))!, iso)
      await writeLost(piece, sectionId, texts)
      return sectionId
    },
    async lose(draft: Piece, sectionId: string, ...texts: string[]): Promise<string> {
      await writeLost(draft, sectionId, texts)
      return sectionId
    },
    /** Each section as the piece lists it: its title and its text. */
    stands: async (id: string) => (await openPiece(deps, id))!.sections.map((s) => [s.title, s.content]),
    piece: async (id: string) => (await storedPiece(deps, id))!,
    moments: async (id: string, sectionId: string) => (await momentsOf(deps, id, sectionId)).map((m) => m.content),
  }
}

describe('a chapter whose words were stored and never joined their book', () => {
  it('is the book’s last chapter after a launch: untitled, with its words, in Contents and in Everything, with its earlier moments', async () => {
    const l = await library()
    const { id } = await l.book()
    const lost = await l.loseChapter(id, 'The ferry.', 'The ferry at seven.')
    expect(await l.stands(id)).toEqual([['One', START]])

    await l.launch()

    expect(await l.stands(id)).toEqual([
      ['One', START],
      ['', 'The ferry at seven.'],
    ])
    expect(contents(await l.piece(id), 'phone').chapters.map((c) => c.sectionId)).toContain(lost)
    expect(totalWords(await l.piece(id))).toBe(8)
    expect(await l.moments(id, lost)).toEqual(['The ferry.', 'The ferry at seven.'])
    expect((await exportAll(l.deps)).some((f) => f.path.endsWith('.md') && !f.path.includes('/history/') && f.text.includes('The ferry at seven.'))).toBe(true)
  })

  it('joins with the others of its book in the order they were first stored, whatever was written last', async () => {
    const l = await library()
    const { id } = await l.book()
    const first = await l.loseChapter(id, 'First lost.')
    await l.loseChapter(id, 'Second lost.')
    // The first is written in again, after the second.
    await write(l.deps, await l.piece(id), first, 'First lost, and more.')
    await l.launch()
    expect(await l.stands(id)).toEqual([
      ['One', START],
      ['', 'First lost, and more.'],
      ['', 'Second lost.'],
    ])
  })

  it('is added once: a second launch writes nothing, and two launches at once add it once', async () => {
    const l = await library()
    const { id } = await l.book()
    await l.loseChapter(id, 'The ferry.')
    await Promise.all([l.launch(), l.launch()])
    const once = [
      ['One', START],
      ['', 'The ferry.'],
    ]
    expect(await l.stands(id)).toEqual(once)
    expect(await l.launchWrites()).toBe(0)
    expect(await l.stands(id)).toEqual(once)
  })

  it('removed by the writer once it is back, stays removed at every later launch, a year on and thinned too', async () => {
    const l = await library()
    const { id } = await l.book()
    const lost = await l.loseChapter(id, 'The ferry.')
    await l.launch()
    await write(l.deps, await l.piece(id), lost, '')
    await removeChapter(l.deps, id, { sectionId: lost, held: [] })
    for (const day of ['2026-11-07', '2027-12-01', '2029-01-01']) {
      on(day)
      await l.launch()
      await thin(l.deps)
      expect(await l.stands(id)).toEqual([['One', START]])
    }
  })

  it('with a blank text is left as it is, and a lone dash is not blank', async () => {
    const l = await library()
    const { id } = await l.book()
    await l.loseChapter(id, 'The ferry.', ' \n\n ')
    await l.loseChapter(id, '—')
    await l.launch()
    expect(await l.stands(id)).toEqual([
      ['One', START],
      ['', '—'],
    ])
    expect(await l.launchWrites()).toBe(0)
  })

  it('comes back to a book put away, which stays put away, and leaves its date and the writer’s place', async () => {
    const l = await library()
    const { id, first } = await l.book()
    await l.loseChapter(id, 'The ferry.')
    await savePlace(l.deps, id, { sectionId: first, paragraph: 0, offset: 4, snippet: 'Salt', page: 2, screen: 'phone', caret: true, at: 5 })
    await putAway(l.deps, id)
    const before = await l.piece(id)
    on('2026-11-07')
    await l.launch()
    const after = await l.piece(id)
    expect(after.sections).toHaveLength(2)
    expect([after.putAwayAt, after.updatedAt, after.place]).toEqual([before.putAwayAt, before.updatedAt, before.place])
  })

  it('stays as it is when storage refuses, and joins at the next launch', async () => {
    const l = await library()
    const { id } = await l.book()
    await l.loseChapter(id, 'The ferry.')
    const before = await l.dump(id)
    // Every step but the reading is refused, however far the transaction got.
    for (const step of ['putPiece', 'putOutline'] as const) {
      l.refuseAt(step)
      await l.launch()
      l.refuseAt(undefined)
      expect(await l.dump(id)).toBe(before)
    }
    l.refuse(true)
    await l.launch()
    l.refuse(false)
    expect(await l.dump(id)).toBe(before)
    await l.launch()
    expect(await l.stands(id)).toHaveLength(2)
  })

  it('waits while another window holds the book, or while words put aside still wait for it', async () => {
    const l = await library()
    const { id } = await l.book()
    const lost = await l.loseChapter(id, 'The ferry.')
    const before = await l.dump(id)
    await settleLastSession(l.deps, { ...free, hold: async () => null })
    expect(await l.dump(id)).toBe(before)

    // The chapter's own page is still open: its draft has the title and the place that storage never had.
    const { piece } = withChapter({ ids: { next: () => lost } }, await l.piece(id))
    const page = unsaved.opened('open')
    unsaved.put(page, {
      piece,
      pieceId: id,
      sectionId: lost,
      name: 'x.md',
      markdown: 'The ferry. More.',
      title: 'Two',
      titles: { title: 'Two' },
      from: [{ print: printOf('The ferry.') }],
    })
    await l.launch()
    expect(await l.dump(id)).toBe(before)

    unsaved.closed(page)
    await l.launch()
    expect(await l.stands(id)).toEqual([
      ['One', START],
      ['Two', 'The ferry. More.'],
    ])
    // The next launch takes a moment of the words just settled, and there is nothing more.
    await l.launch()
    expect(await l.launchWrites()).toBe(0)
    expect(await l.stands(id)).toHaveLength(2)
  })
})

describe('a launch never brings back', () => {
  /** What a launch does to a library that lost nothing: nothing, today, or after thinning, or years on. */
  async function changesNothing(l: Awaited<ReturnType<typeof library>>, id: string): Promise<void> {
    const stands = await l.stands(id)
    const today = await l.launchWrites()
    expect(today).toBe(0)
    for (const day of ['2026-12-20', '2027-12-20', '2029-01-01']) {
      on(day)
      await thin(l.deps)
      expect(await withNeverJoined(l.deps)).toEqual([])
      expect(await l.launchWrites()).toBe(0)
      expect(await l.stands(id)).toEqual(stands)
    }
  }

  /** A book with a second chapter, written and then emptied, with moments of it. */
  async function twoChapters(l: Awaited<ReturnType<typeof library>>, text: string) {
    const { id, first } = await l.book()
    const { piece, sectionId } = withChapter(l.deps, await l.piece(id))
    await write(l.deps, piece, sectionId, 'The ferry.')
    await takeMoment(l.deps, id)
    await write(l.deps, piece, sectionId, text)
    return { id, first, second: sectionId }
  }

  it('a chapter removed, emptied', async () => {
    const l = await library()
    const { id, second } = await twoChapters(l, '')
    await removeChapter(l.deps, id, { sectionId: second, held: [] })
    await changesNothing(l, id)
  })

  it('a chapter removed whose stored text has words, from a save that landed late', async () => {
    const l = await library()
    const { id, second } = await twoChapters(l, '')
    await removeChapter(l.deps, id, { sectionId: second, held: [] })
    // As the version before stored it: the words and their count, and the chapter still out of the book.
    await write(l.deps, await l.piece(id), second, 'Landed late.')
    await recover(l.deps)
    await changesNothing(l, id)
  })

  it('a chapter rejoined to the one before it, even one whose last outline thinning took', async () => {
    const l = await library()
    const { id, first, second } = await twoChapters(l, 'The ferry.')
    const seam = { front: 'apart' as const, ending: START, raw: false, escaped: false }
    await rejoinChapter(l.deps, id, { sectionId: second, into: first, whole: 'The ferry.', seam })
    await takeMoment(l.deps, id)
    await changesNothing(l, id)
    // As thinning did for some hours on 6 November 2026.
    await l.deps.store.transaction(async (tx) => {
      for (const o of await tx.outlinesOf(id)) if (o.sections.some((s) => s.sectionId === second)) await tx.deleteOutline(o.id)
    })
    expect(await withNeverJoined(l.deps)).toEqual([])
    expect(await l.launchWrites()).toBe(0)
  })

  it('a chapter split from another, or one brought back in the Time Machine', async () => {
    const l = await library()
    const { id, first, second } = await twoChapters(l, '')
    await startChapterAt(l.deps, id, { sectionId: first, whole: START, before: 'Salt', after: 'on the windows.', title: '', newSectionId: 'split' })
    await removeChapter(l.deps, id, { sectionId: second, held: [] })
    const seen = (await momentsOf(l.deps, id, second)).find((m) => m.content === 'The ferry.')!
    await bringBack(l.deps, id, { sectionId: second, at: seen.at, content: seen.content, writes: () => true })
    await changesNothing(l, id)
  })

  it('a chapter with words put aside for it at the same launch that are already in its history', async () => {
    const l = await library()
    const { id, second } = await twoChapters(l, '')
    const piece = await l.piece(id)
    await removeChapter(l.deps, id, { sectionId: second, held: [] })
    const aside = { piece, pieceId: id, sectionId: second, name: 'x.md', title: null, titles: { title: '' } }
    unsaved.put('gone', { ...aside, markdown: 'The ferry.', from: [{ print: printOf('Something else.') }] })
    await l.launch()
    expect(unsaved.all()).toEqual([])
    expect(await l.stands(id)).toEqual([['One', START]])
    await changesNothing(l, id)
  })

  it('a second time a chapter that new words put aside brought back at the same launch', async () => {
    const l = await library()
    const { id, second } = await twoChapters(l, '')
    const piece = await l.piece(id)
    await removeChapter(l.deps, id, { sectionId: second, held: [] })
    unsaved.put('gone', {
      piece,
      pieceId: id,
      sectionId: second,
      name: 'x.md',
      markdown: 'New words.',
      title: null,
      titles: { title: '' },
      from: [{ print: printOf('') }],
    })
    await l.launch()
    expect(await l.stands(id)).toEqual([
      ['One', START],
      ['', 'New words.'],
    ])
    await changesNothing(l, id)
  })

  it('anything in an export brought in, as it is or beside a piece that differs', async () => {
    const l = await library()
    const { id, first, second } = await twoChapters(l, 'The ferry.')
    const seam = { front: 'apart' as const, ending: START, raw: false, escaped: false }
    await rejoinChapter(l.deps, id, { sectionId: second, into: first, whole: 'The ferry.', seam })
    await takeMoment(l.deps, id)
    const files = await exportAll(l.deps)
    const elsewhere = await library()
    await importArchive(elsewhere.deps, files)
    await changesNothing(elsewhere, id)

    on('2026-11-06')
    await write(l.deps, await l.piece(id), first, 'Changed since.')
    await takeMoment(l.deps, id)
    await importArchive({ ...l.deps, ids: { next: () => crypto.randomUUID() } }, files)
    expect(await l.deps.store.transaction((tx) => tx.pieces())).toHaveLength(2)
    await changesNothing(l, id)
  })

  it('anything into an essay', async () => {
    const l = await library()
    const essay = newPiece(l.deps, 'essay', 'en')
    await write(l.deps, essay, essay.sections[0]!.sectionId, START)
    await write(l.deps, essay, 'stray', 'Not its own.')
    await takeMoment(l.deps, essay.id)
    await changesNothing(l, essay.id)
  })
})

describe('a journal’s day whose words were stored and never joined it', () => {
  it('is back under the date it was first stored, in date order, with its words and its moments', async () => {
    const l = await library()
    const { id } = await l.journal('2026-11-05')
    // First written just before midnight, and on after it.
    on('2026-11-06', '23:58')
    const lost = await l.loseDay(id, 'The ferry.', 'The ferry at seven.')
    on('2026-11-08')
    const later = withDay(l.deps, await l.piece(id), '2026-11-08')
    await write(l.deps, later.piece, later.sectionId, 'Later.')
    on('2026-11-09')

    await l.launch()

    expect(await l.stands(id)).toEqual([
      ['2026-11-05', START],
      ['2026-11-06', 'The ferry at seven.'],
      ['2026-11-08', 'Later.'],
    ])
    expect(await l.moments(id, lost)).toEqual(['The ferry.', 'The ferry at seven.'])
    expect(totalWords(await l.piece(id))).toBe(9)
  })

  it('goes to the end of the day already there, as paragraphs of its own, once, and the day as it stood is a moment', async () => {
    const l = await library()
    const { id, first } = await l.journal('2026-11-06', START)
    const { piece, sectionId } = withDay(l.deps, { ...(await l.piece(id)), sections: [] }, '2026-11-06')
    const lost = await l.lose(piece, sectionId, 'The ferry.', 'The ferry.\n\nAt seven.')
    for (let i = 0; i < 3; i++) {
      await l.launch()
      expect(await l.stands(id)).toEqual([['2026-11-06', `${START}\n\nThe ferry.\n\nAt seven.`]])
    }
    expect(await l.moments(id, first)).toEqual([START, `${START}\n\nThe ferry.\n\nAt seven.`])
    expect(totalWords(await l.piece(id))).toBe(8)
    // Its own text is emptied, and its versions stay.
    const own = await l.deps.store.transaction(async (tx) => ({ text: (await tx.working(lost))?.content, versions: await tx.versionsOf(lost) }))
    expect(own.text).toBe('')
    expect(own.versions.map((v) => v.content)).toEqual(expect.arrayContaining(['The ferry.', 'The ferry.\n\nAt seven.']))
  })

  it('takes the place of nothing in a day already there and left empty', async () => {
    const l = await library()
    const { id, first } = await l.journal('2026-11-06', START)
    await write(l.deps, await l.piece(id), first, '')
    const { piece, sectionId } = withDay(l.deps, { ...(await l.piece(id)), sections: [] }, '2026-11-06')
    await l.lose(piece, sectionId, 'The ferry.')
    await l.launch()
    expect(await l.stands(id)).toEqual([['2026-11-06', 'The ferry.']])
  })

  it('goes there whole or not at all when storage refuses, and tries again at the next launch', async () => {
    const l = await library()
    const { id } = await l.journal('2026-11-06', START)
    const { piece, sectionId } = withDay(l.deps, { ...(await l.piece(id)), sections: [] }, '2026-11-06')
    await l.lose(piece, sectionId, 'The ferry.')
    const before = await l.dump(id)
    for (const step of ['putWorking', 'putPiece', 'putVersion'] as const) {
      l.refuseAt(step)
      await l.launch()
      l.refuseAt(undefined)
      expect(await l.dump(id)).toBe(before)
    }
    await l.launch()
    expect(await l.stands(id)).toEqual([['2026-11-06', `${START}\n\nThe ferry.`]])
  })

  it('leaves the journal’s date and the writer’s place as they were, whether it is a day of its own or joins one', async () => {
    const l = await library()
    const { id, first } = await l.journal('2026-11-06', START)
    const { piece, sectionId } = withDay(l.deps, { ...(await l.piece(id)), sections: [] }, '2026-11-06')
    await l.lose(piece, sectionId, 'The ferry.')
    on('2026-11-07')
    await l.loseDay(id, 'The day after.')
    await savePlace(l.deps, id, { sectionId: first, paragraph: 0, offset: 4, snippet: 'Salt', caret: true, at: 5 })
    const before = await l.piece(id)
    on('2026-11-08')
    await l.launch()
    const after = await l.piece(id)
    expect(after.sections.map((s) => s.title)).toEqual(['2026-11-06', '2026-11-07'])
    expect([after.updatedAt, after.place]).toEqual([before.updatedAt, before.place])
  })

  it('lost twice on one date, is one day, with the words first stored first', async () => {
    const l = await library()
    const { id } = await l.journal('2026-11-05')
    await l.loseDay(id, 'In the morning.')
    await l.loseDay(id, 'In the evening.')
    on('2026-11-07')
    await l.loseDay(id, 'The day after.')
    await l.launch()
    expect(await l.stands(id)).toEqual([
      ['2026-11-05', START],
      ['2026-11-06', 'In the morning.\n\nIn the evening.'],
      ['2026-11-07', 'The day after.'],
    ])
  })
})
