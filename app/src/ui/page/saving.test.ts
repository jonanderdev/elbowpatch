import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryStore } from '../../adapters/memory-store'
import { momentsOf } from '../../domain/lookBack'
import type { Piece, Place } from '../../domain/model'
import {
  newPiece,
  openPiece,
  rejoinChapter,
  removeChapter,
  rename,
  renameSection,
  startChapterAt,
  storedPiece,
  takeMoment,
  withChapter,
  withDay,
  write,
} from '../../domain/pieces'
import type { Store, WriterLock } from '../../domain/ports'
import { printOf } from '../../domain/savePage'
import { bringSectionBack } from '../app/bringBack'
import { settleAside } from '../app/settle'
import { closingAfter, settledWithin } from '../app/settled'
import { names } from '../stores/names'
import { forgetAside, leftByVersionBefore, ownStorage } from '../stores/testAside'
import { toSay } from '../stores/toSay'
import { copyOf, unsaved } from '../stores/unsaved'
import { fillTitleFields, startsFrom } from './fields'
import { createSaving, type Held } from './saving'
import { joinSettled } from './useJoin'
import { rejoinSettled } from './useRejoin'
import { removeSettled } from './useRemoveChapter'

ownStorage()
const lock: WriterLock = {
  hold: async () => ({ release() {}, lost: new Promise(() => {}) }),
  take: async () => ({ release() {}, lost: new Promise(() => {}) }),
}

const WHOLE = 'Salt on the windows. The ferry at seven.'
const BEFORE = 'Salt on the windows.'
const AFTER = ' The ferry at seven.'

/** A stored book of one chapter, open on a page holding WHOLE. */
async function openBook() {
  let n = 0
  const clock = { now: () => 1_000_000 }
  const ids = { next: () => `id${++n}` }
  const store = memoryStore()
  const deps = { store, clock, ids }
  const draft = newPiece(deps, 'book', 'en')
  const sectionId = draft.sections[0]!.sectionId
  await write(deps, draft, sectionId, WHOLE)
  await renameSection(deps, draft, sectionId, 'One')
  await takeMoment(deps, draft.id)
  const piece = (await openPiece(deps, draft.id))!.piece
  const page = {
    held: { markdown: WHOLE, title: 'One', bookTitle: '', subtitle: '' } as Held,
    readOnly: false,
    failed: false,
    place: undefined as Place | undefined,
    heard: undefined as ((failed: boolean) => void) | undefined,
  }
  const saving = createSaving({
    deps,
    piece,
    sectionId,
    stored: { markdown: WHOLE, title: 'One', bookTitle: '', subtitle: '' },
    read: () => page.held,
    readOnly: () => page.readOnly,
    place: () => page.place,
    pages: () => ({ screen: 'phone', count: 9 }),
    onStored: () => {},
    onFailed: (failed) => {
      page.failed = failed
      page.heard?.(failed)
    },
    closing: () => Promise.resolve(),
  })
  const split = (whole: string, after = AFTER): Promise<Piece> =>
    startChapterAt(deps, piece.id, { sectionId, whole, before: BEFORE, after, title: '', newSectionId: 'new' })
  const texts = async () => (await openPiece(deps, piece.id))!.sections.map((c) => c.content)
  return { deps, store, piece, sectionId, page, saving, split, texts }
}

// Time passes as it does, but on timers that end with the test: a page left open would else put its words aside, a
// second or five later, in the middle of another test.
beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }))
afterEach(() => {
  vi.useRealTimers()
  forgetAside()
})

describe('a day of a journal, stored only by its first words', () => {
  /** A journal open on a day with nothing in it, on the page that also carries its title page. */
  function openDay(journal: Piece, deps: ReturnType<typeof journalDeps>, day: string) {
    const { piece, sectionId } = withDay(deps, journal, day)
    const page = { held: { markdown: '', title: null, bookTitle: journal.title, subtitle: '' } as Held }
    const saving = createSaving({
      deps,
      piece,
      sectionId,
      stored: { markdown: '', title: day, bookTitle: journal.title, subtitle: '' },
      read: () => page.held,
      readOnly: () => false,
      place: () => undefined,
      pages: () => ({ screen: 'phone', count: 1 }),
      onStored: () => {},
      onFailed: () => {},
      closing: () => Promise.resolve(),
    })
    return { page, saving, sectionId }
  }
  const journalDeps = () => {
    let n = 0
    return { store: memoryStore(), clock: { now: () => 1_000_000 }, ids: { next: () => `id${++n}` } }
  }
  const named = (o: ReturnType<typeof openDay>, bookTitle: string) => {
    o.page.held = { ...o.page.held, bookTitle }
    o.saving.touch()
    return o.saving.flush()
  }
  const firstWords = (o: ReturnType<typeof openDay>, markdown: string) => {
    o.page.held = { ...o.page.held, markdown }
    o.saving.touch()
    return o.saving.flush()
  }

  it('naming a journal never stored keeps the name, and not the day it was named on', async () => {
    const deps = journalDeps()
    const o = openDay(newPiece(deps, 'journal', 'en'), deps, '2026-10-04')
    await named(o, 'Dream journal')
    const found = (await openPiece(deps, (await deps.store.transaction((tx) => tx.pieces()))[0]!.id))!
    expect(found.piece.title).toBe('Dream journal')
    expect(found.piece.sections).toEqual([])
  })

  it('words written after naming a journal never stored join it on their day', async () => {
    const deps = journalDeps()
    const o = openDay(newPiece(deps, 'journal', 'en'), deps, '2026-10-04')
    await named(o, 'Dream journal')
    await firstWords(o, 'Written late.')
    const id = (await deps.store.transaction((tx) => tx.pieces()))[0]!.id
    const found = (await openPiece(deps, id))!
    expect(found.piece.sections.map((s) => s.title)).toEqual(['2026-10-04'])
    expect(found.sections[0]!.content).toBe('Written late.')
  })

  it('a day before all the others, its journal renamed on its title page, still takes its first words', async () => {
    const deps = journalDeps()
    const journal = newPiece(deps, 'journal', 'en')
    const later = withDay(deps, journal, '2026-10-28')
    await write(deps, later.piece, later.sectionId, 'A later day.')
    const stored = (await openPiece(deps, journal.id))!.piece
    const o = openDay(stored, deps, '2026-10-04')
    await named(o, 'Dream journal')
    expect((await openPiece(deps, journal.id))!.piece.sections.map((s) => s.title)).toEqual(['2026-10-28'])
    await firstWords(o, 'Written late.')
    const found = (await openPiece(deps, journal.id))!
    expect(found.piece.sections.map((s) => s.title)).toEqual(['2026-10-04', '2026-10-28'])
    expect(found.sections.map((s) => s.content)).toEqual(['Written late.', 'A later day.'])
  })

  it('words put aside after such a renaming return on their day', async () => {
    const deps = journalDeps()
    const journal = newPiece(deps, 'journal', 'en')
    const later = withDay(deps, journal, '2026-10-28')
    await write(deps, later.piece, later.sectionId, 'A later day.')
    const o = openDay((await openPiece(deps, journal.id))!.piece, deps, '2026-10-04')
    await named(o, 'Dream journal')
    o.page.held = { ...o.page.held, markdown: 'Held when the page hid.' }
    o.saving.touch()
    o.saving.journal()
    // The window is gone with its page, and the app is launched again.
    void o.saving.close()
    await settleAside({ deps, lock })
    const found = (await openPiece(deps, journal.id))!
    expect(found.piece.sections.map((s) => s.title)).toEqual(['2026-10-04', '2026-10-28'])
    expect(found.sections[0]!.content).toBe('Held when the page hid.')
  })
})

describe('a new chapter, stored only by its first words or title', () => {
  /** A stored book of two chapters, open on a new one between them, saved once with nothing in it. */
  async function savedEmpty() {
    const { deps, piece: book, sectionId: one } = await openBook()
    const last = withChapter(deps, book)
    await write(deps, last.piece, last.sectionId, 'The end.')
    const { piece, sectionId } = withChapter(deps, (await openPiece(deps, book.id))!.piece, one)
    const page = { held: { markdown: '', title: '', bookTitle: null, subtitle: null } as Held }
    const saving = createSaving({
      deps,
      piece,
      sectionId,
      stored: { markdown: '', title: '', bookTitle: '', subtitle: '' },
      read: () => page.held,
      readOnly: () => false,
      place: () => undefined,
      pages: () => ({ screen: 'phone', count: 1 }),
      onStored: () => {},
      onFailed: () => {},
      closing: () => Promise.resolve(),
    })
    const holds = (held: Partial<Held>) => {
      page.held = { ...page.held, ...held }
      saving.touch()
      return saving.flush()
    }
    // A letter typed and taken back: the save finds nothing to store.
    await holds({})
    const chapters = async () => (await openPiece(deps, book.id))!.sections.map((c) => [c.title, c.content])
    expect(await chapters()).toEqual([
      ['One', WHOLE],
      ['', 'The end.'],
    ])
    return { holds, chapters }
  }

  it('saved while empty, it still joins the book where it was started, with its first words', async () => {
    const { holds, chapters } = await savedEmpty()
    await holds({ markdown: 'Written after a pause.' })
    expect(await chapters()).toEqual([
      ['One', WHOLE],
      ['', 'Written after a pause.'],
      ['', 'The end.'],
    ])
  })

  it('saved while empty, it still joins the book where it was started, with its first title', async () => {
    const { holds, chapters } = await savedEmpty()
    await holds({ title: 'Between' })
    expect(await chapters()).toEqual([
      ['One', WHOLE],
      ['Between', ''],
      ['', 'The end.'],
    ])
  })
})

describe('a split through the page that holds the text', () => {
  it('runs on the words as the page holds them, stored first', async () => {
    const b = await openBook()
    b.page.held = { ...b.page.held, markdown: `${WHOLE} Just typed.` }
    b.saving.touch()
    const whole: string[] = []
    const done = await b.saving.reshape(async (w) => {
      whole.push(w)
      return b.split(w, `${AFTER} Just typed.`)
    })
    expect(done).toBe(true)
    expect(whole).toEqual([`${WHOLE} Just typed.`])
    expect(await b.texts()).toEqual([BEFORE, `${AFTER} Just typed.`])
  })

  it('stores text the page holds that was never touched, such as an imported chapter written differently', async () => {
    const b = await openBook()
    b.page.held = { ...b.page.held, markdown: `${WHOLE}!` }
    expect(await b.saving.reshape((w) => b.split(w))).toBe(true)
    expect((await b.texts()).join('')).toBe(BEFORE + AFTER)
  })

  it('words another page put aside, settled as the text under this page, do not refuse it: the page’s words stay the text, and the others are kept (F4)', async () => {
    const b = await openBook()
    // A page closed elsewhere typed from the same text this one shows, and its words still wait.
    unsaved.put('elsewhere', {
      piece: b.piece,
      pieceId: b.piece.id,
      sectionId: b.sectionId,
      name: 'x.md',
      markdown: `${WHOLE} Typed elsewhere.`,
      title: null,
      titles: {},
      from: [{ print: printOf(WHOLE) }],
    })
    const settle = () => settleAside({ deps: b.deps, lock, holds: () => true }, [b.sectionId])
    // As § does it (useChapterStart).
    const done = await b.saving.reshape(async (w) => {
      if (unsaved.toSettle(b.sectionId).length > 0) throw new Error('The chapter has words not stored yet.')
      return b.split(w)
    }, settle)
    expect(done).toBe(true)
    expect(b.page.failed).toBe(false)
    expect(await b.texts()).toEqual([BEFORE, AFTER])
    expect((await momentsOf(b.deps, b.piece.id, b.sectionId)).filter((m) => m.kept).map((m) => m.content)).toEqual([`${WHOLE} Typed elsewhere.`])
    expect(unsaved.all()).toEqual([])
  })

  it('words settled as the text under this page in a round before it do not refuse it either, with nothing typed here (F22)', async () => {
    const b = await openBook()
    const [first] = (await storedPiece(b.deps, b.piece.id))!.sections
    await write(b.deps, b.piece, first!.sectionId, `${WHOLE} Typed elsewhere.`)
    expect(
      await b.saving.reshape(
        (w) => b.split(w),
        async () => {},
      ),
    ).toBe(true)
    expect(b.page.failed).toBe(false)
    expect(await b.texts()).toEqual([BEFORE, AFTER])
    expect((await momentsOf(b.deps, b.piece.id, b.sectionId)).filter((m) => m.kept).map((m) => m.content)).toEqual([`${WHOLE} Typed elsewhere.`])
  })

  it('takes the closing moment after it', async () => {
    const b = await openBook()
    await b.saving.reshape((w) => b.split(w))
    const versions = await b.store.transaction((tx) => tx.versionsOf('new'))
    expect(versions.map((v) => v.content)).toEqual([AFTER])
  })

  it('the page closing after it, still holding the whole text, writes nothing back', async () => {
    const b = await openBook()
    await b.saving.reshape((w) => b.split(w))
    b.saving.touch()
    b.saving.journal()
    await b.saving.flush()
    await b.saving.close()
    expect(await b.texts()).toEqual([BEFORE, AFTER])
    expect(unsaved.of(b.sectionId)[0]).toBeUndefined()
  })

  it('keeps no stale page count: the closing page has laid out the whole text', async () => {
    const b = await openBook()
    await b.saving.reshape((w) => b.split(w))
    b.saving.touch()
    await b.saving.close()
    expect((await openPiece(b.deps, b.piece.id))!.piece.pages?.phone?.[b.sectionId]).toBeUndefined()
  })

  it('the page hiding while it runs keeps nothing in the journal to bring the words back', async () => {
    const b = await openBook()
    await b.saving.reshape(async (w) => {
      b.saving.journal()
      const piece = await b.split(w)
      b.saving.journal()
      return piece
    })
    expect(unsaved.of(b.sectionId)[0]).toBeUndefined()
  })

  it('a moment under way as it starts does not take the place back to the chapter left', async () => {
    const b = await openBook()
    const place = { sectionId: b.sectionId, paragraph: 0, offset: 0, snippet: '', page: 1, caret: true, at: 1 }
    b.page.place = place
    const moment = b.saving.flush()
    await b.saving.reshape((w) => b.split(w))
    await moment
    expect((await openPiece(b.deps, b.piece.id))!.piece.place?.sectionId).toBe('new')
  })

  it('a save waiting on a timer as it runs does not fire after it', async () => {
    const b = await openBook()
    vi.useFakeTimers()
    b.saving.touch()
    const done = b.saving.reshape((w) => b.split(w))
    await vi.advanceTimersByTimeAsync(10_000)
    await done
    vi.useRealTimers()
    expect(await b.texts()).toEqual([BEFORE, AFTER])
  })

  it('an entry the version before left for the chapter does not bring the moved words back, even from the same instant', async () => {
    const b = await openBook()
    await b.saving.reshape((w) => b.split(w))
    // Left at the very time the split was stored (the test's clock).
    leftByVersionBefore({ piece: b.piece, sectionId: b.sectionId, markdown: WHOLE }, 1_000_000)
    await settleAside({ deps: b.deps, lock })
    expect(await b.texts()).toEqual([BEFORE, AFTER])
    expect(unsaved.all()).toEqual([])
  })

  it('other words the version before left earlier never go over it: they become a kept moment', async () => {
    const b = await openBook()
    leftByVersionBefore({ piece: b.piece, sectionId: b.sectionId, markdown: 'Overtaken words.' }, 999_000)
    await b.saving.reshape((w) => b.split(w))
    await settleAside({ deps: b.deps, lock })
    expect(await b.texts()).toEqual([BEFORE, AFTER])
    expect((await momentsOf(b.deps, b.piece.id, b.sectionId)).filter((m) => m.kept).map((m) => m.content)).toEqual(['Overtaken words.'])
    expect(unsaved.all()).toEqual([])
  })

  it('if the words cannot be stored, it does not run, and they stay put aside', async () => {
    const b = await openBook()
    b.page.held = { ...b.page.held, markdown: `${WHOLE} Not stored.` }
    b.saving.touch()
    b.store.failNext(new Error('The disk is full.'))
    let ran = false
    const done = await b.saving.reshape(async (w) => {
      ran = true
      return b.split(w)
    })
    expect(done).toBe(false)
    expect(ran).toBe(false)
    expect(await b.texts()).toEqual([WHOLE])
    expect(unsaved.of(b.sectionId)[0]?.markdown).toBe(`${WHOLE} Not stored.`)
    expect(b.page.failed).toBe(true)
  })

  it('if the split itself fails, everything stays, and saving goes on', async () => {
    const b = await openBook()
    const done = await b.saving.reshape(async () => {
      throw new Error('The disk is full.')
    })
    expect(done).toBe(false)
    expect(await b.texts()).toEqual([WHOLE])
    b.page.held = { ...b.page.held, markdown: `${WHOLE} More.` }
    b.saving.touch()
    await b.saving.flush()
    expect(await b.texts()).toEqual([`${WHOLE} More.`])
  })

  it('a second one asked for while the first waits does not run', async () => {
    const b = await openBook()
    b.page.held = { ...b.page.held, markdown: `${WHOLE} Just typed.` }
    let ran = 0
    const once = (w: string): Promise<Piece> => {
      ran++
      return b.split(w, `${AFTER} Just typed.`)
    }
    const both = await Promise.all([b.saving.reshape(once), b.saving.reshape(once)])
    expect(ran).toBe(1)
    expect(both.filter(Boolean)).toHaveLength(1)
  })

  it('never runs in a window that is not writing, or on a page that has closed', async () => {
    const b = await openBook()
    b.page.readOnly = true
    expect(await b.saving.reshape((w) => b.split(w))).toBe(false)
    b.page.readOnly = false
    await b.saving.close()
    expect(await b.saving.reshape((w) => b.split(w))).toBe(false)
    expect(await b.texts()).toEqual([WHOLE])
  })
})

describe('a rejoin through the page of the chapter going back', () => {
  /** A book just split, open on the new chapter's page. */
  async function openSplit() {
    const b = await openBook()
    const piece = await b.split(WHOLE)
    const page = { held: { markdown: AFTER, title: '', bookTitle: null, subtitle: null } as Held, failed: false }
    const saving = createSaving({
      deps: b.deps,
      piece,
      sectionId: 'new',
      stored: { markdown: AFTER, title: '', bookTitle: '', subtitle: '' },
      read: () => page.held,
      readOnly: () => false,
      place: () => undefined,
      pages: () => ({ screen: 'phone', count: 9 }),
      onStored: () => {},
      onFailed: (failed) => {
        page.failed = failed
      },
      closing: () => Promise.resolve(),
    })
    const rejoin = async (whole: string): Promise<Piece> =>
      (
        await rejoinChapter(b.deps, b.piece.id, {
          sectionId: 'new',
          into: b.sectionId,
          whole,
          seam: { front: 'inside', ending: BEFORE, raw: false, escaped: false },
        })
      ).piece
    return { ...b, page, saving, rejoin }
  }
  const replay = (b: Awaited<ReturnType<typeof openSplit>>) => settleAside({ deps: b.deps, lock })

  it('stores words typed just before it, and takes them along', async () => {
    const b = await openSplit()
    b.page.held = { ...b.page.held, markdown: `${AFTER} Typed.` }
    expect(await b.saving.reshape(b.rejoin)).toBe(true)
    expect(await b.texts()).toEqual([`${WHOLE} Typed.`])
  })

  it('the page closing behind it writes nothing, so the words are not doubled and the chapter stays out', async () => {
    const b = await openSplit()
    await b.saving.reshape(b.rejoin)
    await b.saving.close()
    const { piece, sections } = (await openPiece(b.deps, b.piece.id))!
    expect(sections.map((c) => c.content)).toEqual([WHOLE])
    expect(piece.sections.map((c) => c.sectionId)).toEqual([b.sectionId])
    expect(piece.pages?.phone?.new).toBeUndefined()
  })

  it('other words the version before left for the chapter it joins never go over the joined text: they become a kept moment', async () => {
    const b = await openSplit()
    leftByVersionBefore({ piece: b.piece, sectionId: b.sectionId, markdown: 'Overtaken words.' }, 999_000)
    await b.saving.reshape(b.rejoin)
    await replay(b)
    expect(await b.texts()).toEqual([WHOLE])
    expect((await momentsOf(b.deps, b.piece.id, b.sectionId)).filter((m) => m.kept).map((m) => m.content)).toEqual(['Overtaken words.'])
    expect(unsaved.all()).toEqual([])
  })

  it('words the version before left for the chapter that went back bring it back, being new, and once (0020)', async () => {
    const b = await openSplit()
    const draft = { ...b.piece, sections: [...b.piece.sections, { sectionId: 'new', title: '' }] }
    await b.saving.reshape(b.rejoin)
    leftByVersionBefore({ piece: draft, sectionId: 'new', markdown: 'Words nothing stored.' }, 999_000)
    await replay(b)
    expect(unsaved.all()).toEqual([])
    expect(await b.texts()).toEqual([WHOLE, 'Words nothing stored.'])
    // Emptied and removed by the writer, the same words are nothing new.
    await write(b.deps, draft, 'new', '')
    expect(await removeChapter(b.deps, b.piece.id, { sectionId: 'new', held: [] })).toBeDefined()
    leftByVersionBefore({ piece: draft, sectionId: 'new', markdown: 'Words nothing stored.' }, Date.now() + 60_000)
    await replay(b)
    expect(unsaved.all()).toEqual([])
    expect(await b.texts()).toEqual([WHOLE])
  })

  it('words the version before left for it that its history has do not bring it back', async () => {
    const b = await openSplit()
    const draft = { ...b.piece, sections: [...b.piece.sections, { sectionId: 'new', title: '' }] }
    await b.saving.reshape(b.rejoin)
    leftByVersionBefore({ piece: draft, sectionId: 'new', markdown: AFTER }, Date.now() + 60_000)
    await replay(b)
    expect(await b.texts()).toEqual([WHOLE])
    expect(unsaved.all()).toEqual([])
  })

  describe('with another window’s words settled under it in a round before (F27)', () => {
    const THEIRS = `${AFTER} Typed elsewhere.`
    async function openOver() {
      const b = await openSplit()
      await write(b.deps, (await storedPiece(b.deps, b.piece.id))!, 'new', THEIRS)
      const rejoin = { sectionId: 'new', into: b.sectionId, seam: { front: 'inside', ending: BEFORE, raw: false, escaped: false } } as const
      const goesBack = () =>
        b.saving.reshape(
          async (whole) => (await rejoinSettled(b.deps, b.piece.id, { ...rejoin, whole }, (only) => settleAside({ deps: b.deps, lock }, only)))?.piece,
        )
      const kept = async () => (await momentsOf(b.deps, b.piece.id, 'new')).filter((m) => m.kept).map((m) => m.content)
      return { ...b, goesBack, kept }
    }

    it('is refused, and they stay its text: no save failed, and none is said to have (F30, F31)', async () => {
      const b = await openOver()
      expect(await b.goesBack()).toBe(false)
      expect(b.page.failed).toBe(false)
      expect(await b.texts()).toEqual([BEFORE, THEIRS])
    })

    for (const pause of [0, 1500])
      it(`and something typed or undone ${pause ? 'a while' : 'just'} before, they are kept, and it stays, asked twice, until a page has said so`, async () => {
        vi.useFakeTimers()
        const b = await openOver()
        b.saving.touch()
        await vi.advanceTimersByTimeAsync(pause)
        expect(await b.goesBack()).toBe(false)
        expect(await b.goesBack()).toBe(false)
        expect(b.page.failed).toBe(false)
        expect(await b.texts()).toEqual([BEFORE, AFTER])
        expect(await b.kept()).toEqual([THEIRS])
      })
  })

  describe('joined with Backspace (#207)', () => {
    const joins = (b: Awaited<ReturnType<typeof openSplit>>) =>
      b.saving.reshape(
        async (whole) =>
          (await joinSettled(b.deps, b.piece.id, { sectionId: 'new', into: b.sectionId, whole }, (only) => settleAside({ deps: b.deps, lock }, only)))?.piece,
      )

    it('stores words typed just before it, and they follow as paragraphs of their own', async () => {
      const b = await openSplit()
      b.page.held = { ...b.page.held, markdown: `${AFTER} Typed.`, title: 'Two' }
      expect(await joins(b)).toBe(true)
      expect(await b.texts()).toEqual([`${BEFORE}\n\nTwo\n\n${AFTER} Typed.`])
      expect((await storedPiece(b.deps, b.piece.id))!.left).toEqual({ new: { how: 'joined', at: expect.any(Number) } })
    })

    it('with another window’s words stored under it, is refused with nothing said, and they stay its text', async () => {
      const b = await openSplit()
      const theirs = `${AFTER} Typed elsewhere.`
      await write(b.deps, (await storedPiece(b.deps, b.piece.id))!, 'new', theirs)
      expect(await joins(b)).toBe(false)
      expect(b.page.failed).toBe(false)
      expect(await b.texts()).toEqual([BEFORE, theirs])
    })

    it('with those words kept, it stays a chapter, asked twice, until a page has said so', async () => {
      const b = await openSplit()
      const theirs = `${AFTER} Typed elsewhere.`
      await write(b.deps, (await storedPiece(b.deps, b.piece.id))!, 'new', theirs)
      b.saving.touch()
      expect(await joins(b)).toBe(false)
      expect(await joins(b)).toBe(false)
      expect(b.page.failed).toBe(false)
      expect(await b.texts()).toEqual([BEFORE, AFTER])
      expect((await momentsOf(b.deps, b.piece.id, 'new')).filter((m) => m.kept).map((m) => m.content)).toEqual([theirs])
    })
  })

  it('if it fails, everything stays, and the chapter goes on saving', async () => {
    const b = await openSplit()
    const done = await b.saving.reshape(async () => {
      throw new Error('The disk is full.')
    })
    expect(done).toBe(false)
    expect(await b.texts()).toEqual([BEFORE, AFTER])
    b.page.held = { ...b.page.held, markdown: `${AFTER} More.` }
    b.saving.touch()
    await b.saving.flush()
    expect(await b.texts()).toEqual([BEFORE, `${AFTER} More.`])
  })
})

/** A store whose next transaction waits until it is let go, as a stalled disk holds a save. The rest carry on. */
function stalling(store: Store): Store & { stallNext(): () => void } {
  let waiting: Promise<void> | undefined
  return {
    stallNext() {
      let go = (): void => {}
      waiting = new Promise((r) => {
        go = r
      })
      return go
    },
    transaction(fn) {
      const wait = waiting
      waiting = undefined
      return wait ? wait.then(() => store.transaction(fn)) : store.transaction(fn)
    },
  }
}

describe('reshaping behind a page still closing', () => {
  const held = (markdown: string, title: string): Held => ({ markdown, title, bookTitle: '', subtitle: '' })

  /** A book split in two, with a page open on each. `closing` is what the page on the new chapter waits for. */
  async function twoPages() {
    let n = 0
    const raw = memoryStore()
    const store = stalling(raw)
    // A second behind the journal's clock: what is stored here was stored before anything is kept.
    const deps = { store, clock: { now: () => Date.now() - 1000 }, ids: { next: () => `id${++n}` } }
    const draft = newPiece(deps, 'book', 'en')
    const first = draft.sections[0]!.sectionId
    await write(deps, draft, first, WHOLE)
    await takeMoment(deps, draft.id)
    await startChapterAt(deps, draft.id, { sectionId: first, whole: WHOLE, before: BEFORE, after: AFTER, title: '', newSectionId: 'new' })
    const piece = (await openPiece(deps, draft.id))!.piece
    const pageOn = (sectionId: string, markdown: string, closing: () => Promise<void>) => {
      const page = { held: held(markdown, ''), failed: false }
      const saving = createSaving({
        deps,
        piece,
        sectionId,
        stored: { markdown, title: '', bookTitle: '', subtitle: '' },
        read: () => page.held,
        readOnly: () => false,
        place: () => undefined,
        pages: () => null,
        onStored: () => {},
        onFailed: (failed) => {
          page.failed = failed
        },
        closing,
      })
      return { page, saving }
    }
    // As the page's undo does it (useRejoin): what is put aside for the chapter it joins is settled first, and stops it while it cannot be.
    const rejoin = (whole: string) => async (): Promise<Piece> => {
      await settleAside({ deps, lock, holds: () => true }, [first, 'new'])
      if (unsaved.of(first).length > 0) throw new Error('The chapter it joins has words not stored yet.')
      return rejoined(whole)
    }
    const rejoined = async (whole: string): Promise<Piece> =>
      (
        await rejoinChapter(deps, piece.id, {
          sectionId: 'new',
          into: first,
          whole,
          seam: { front: 'inside', ending: BEFORE, raw: false, escaped: false },
        })
      ).piece
    // As Backspace at the start of the chapter's text does it (useJoin).
    const join = (whole: string): Promise<Piece | undefined> =>
      joinSettled(deps, piece.id, { sectionId: 'new', into: first, whole }, (only) => settleAside({ deps, lock, holds: () => true }, only)).then(
        (j) => j?.piece,
      )
    const texts = async () => (await openPiece(deps, piece.id))!.sections.map((c) => c.content)
    return { deps, raw, store, piece, first, pageOn, rejoin, join, texts }
  }

  it('a rejoin is refused while the closing save of the chapter it joins may still land, and no word leaves the book', async () => {
    vi.useFakeTimers()
    const b = await twoPages()
    const left = b.pageOn(b.first, BEFORE, () => Promise.resolve())
    left.page.held = held(`${BEFORE} Typed.`, '')
    left.saving.touch()
    const go = b.store.stallNext()
    const closing = left.saving.close()
    const here = b.pageOn('new', AFTER, () => closing)

    const done = here.saving.reshape(b.rejoin(AFTER))
    await vi.advanceTimersByTimeAsync(2000)
    expect(await done).toBe(false)

    go()
    await vi.runAllTimersAsync()
    await closing
    expect(await b.texts()).toEqual([`${BEFORE} Typed.`, AFTER])
  })

  it('a rejoin waits for a closing save that ends in time, and takes its words along', async () => {
    const b = await twoPages()
    const left = b.pageOn(b.first, BEFORE, () => Promise.resolve())
    left.page.held = held(`${BEFORE} Typed.`, '')
    left.saving.touch()
    const go = b.store.stallNext()
    const closing = left.saving.close()
    const here = b.pageOn('new', AFTER, () => closing)

    const done = here.saving.reshape(b.rejoin(AFTER))
    setTimeout(go, 10)
    expect(await done).toBe(true)
    expect(await b.texts()).toEqual([`${BEFORE} Typed.\n\n${AFTER}`])
  })

  it('a split is refused while an earlier page of its own chapter may still write the whole text back', async () => {
    vi.useFakeTimers()
    const b = await twoPages()
    const left = b.pageOn(b.first, BEFORE, () => Promise.resolve())
    left.page.held = held(`${BEFORE} Typed.`, '')
    left.saving.touch()
    const go = b.store.stallNext()
    const closing = left.saving.close()
    const back = b.pageOn(b.first, `${BEFORE} Typed.`, () => closing)

    const done = back.saving.reshape(async (whole) =>
      startChapterAt(b.deps, b.piece.id, { sectionId: b.first, whole, before: BEFORE, after: ' Typed.', title: '', newSectionId: 'later' }),
    )
    await vi.advanceTimersByTimeAsync(2000)
    expect(await done).toBe(false)

    go()
    await vi.runAllTimersAsync()
    await closing
    expect(await b.texts()).toEqual([`${BEFORE} Typed.`, AFTER])
  })

  it('words a failed closing save put aside are settled before a rejoin, and go along with it', async () => {
    const b = await twoPages()
    const left = b.pageOn(b.first, BEFORE, () => Promise.resolve())
    left.page.held = held(`${BEFORE} Typed.`, '')
    left.saving.touch()
    b.raw.failNext(new Error('The disk is full.'))
    const closing = left.saving.close()
    const here = b.pageOn('new', AFTER, () => closing)

    expect(await here.saving.reshape(b.rejoin(AFTER))).toBe(true)
    const texts = await b.texts()
    expect(texts).toHaveLength(1)
    expect(texts[0]).toMatch(/^Salt on the windows\. Typed\.\s+The ferry at seven\.$/)
    expect(unsaved.all()).toEqual([])
  })

  it('while they cannot be settled, the rejoin is refused, and they start the chapter’s page', async () => {
    const b = await twoPages()
    const left = b.pageOn(b.first, BEFORE, () => Promise.resolve())
    left.page.held = held(`${BEFORE} Typed.`, '')
    left.saving.touch()
    b.raw.failNext(new Error('The disk is full.'))
    const closing = left.saving.close()
    const here = b.pageOn('new', AFTER, () => closing)
    await closing.catch(() => {})
    // Storage still refuses as they are settled.
    b.raw.failNext(new Error('The disk is full.'))

    expect(await here.saving.reshape(b.rejoin(AFTER))).toBe(false)
    expect(await b.texts()).toEqual([BEFORE, AFTER])

    const { piece, sections } = (await openPiece(b.deps, b.piece.id))!
    expect(startsFrom({ piece, sectionId: b.first, content: sections[0]!.content, updatedAt: sections[0]!.updatedAt }, new Set())?.markdown).toBe(
      `${BEFORE} Typed.`,
    )
  })

  it('words put aside for the chapter a Backspace join goes onto are settled first, and the chapter follows them', async () => {
    const b = await twoPages()
    const left = b.pageOn(b.first, BEFORE, () => Promise.resolve())
    left.page.held = held(`${BEFORE} Typed.`, '')
    left.saving.touch()
    b.raw.failNext(new Error('The disk is full.'))
    const closing = left.saving.close()
    const here = b.pageOn('new', AFTER, () => closing)

    expect(await here.saving.reshape(b.join)).toBe(true)
    expect(await b.texts()).toEqual([`${BEFORE} Typed.\n\n${AFTER}`])
    expect(unsaved.all()).toEqual([])
  })

  for (const [whose, id] of [
    ['the chapter before', 'first'],
    ['the chapter itself', 'new'],
  ] as const)
    it(`while words for ${whose} wait and cannot be settled, a Backspace join is refused with nothing said`, async () => {
      const b = await twoPages()
      const sectionId = id === 'first' ? b.first : 'new'
      const was = id === 'first' ? BEFORE : AFTER
      const left = b.pageOn(sectionId, was, () => Promise.resolve())
      left.page.held = held(`${was} Typed.`, '')
      left.saving.touch()
      b.raw.failNext(new Error('The disk is full.'))
      const closing = left.saving.close()
      await closing.catch(() => {})
      const here = b.pageOn('new', AFTER, () => closing)
      // Storage still refuses as they are settled.
      b.raw.failNext(new Error('The disk is full.'))

      expect(await here.saving.reshape(b.join)).toBe(false)
      expect(here.page.failed).toBe(false)
      expect(await b.texts()).toEqual([BEFORE, AFTER])
      expect(unsaved.all().map((u) => u.markdown)).toEqual([`${was} Typed.`])
    })

  it('every closing page counts, not only the last', async () => {
    let finish = (): void => {}
    const stuck = new Promise<void>((r) => {
      finish = r
    })
    const both = closingAfter(stuck, Promise.resolve())
    expect(await settledWithin(both, 20)).toBe(false)
    finish()
    expect(await settledWithin(both, 20)).toBe(true)
  })

  it('a closing page that failed has finished: nothing of it can land later', async () => {
    expect(await settledWithin(closingAfter(Promise.reject(new Error('The disk is full.')), Promise.resolve()), 20)).toBe(true)
  })
})

/** A stored book of two chapters, open on the second, which was written and has been emptied. */
async function openOnEmptied() {
  let n = 0
  const clock = { now: () => 1_000_000 }
  const ids = { next: () => `id${++n}` }
  const store = memoryStore()
  const deps = { store, clock, ids }
  const first = newPiece(deps, 'book', 'en')
  await write(deps, first, first.sections[0]!.sectionId, WHOLE)
  const { piece: draft, sectionId } = withChapter(deps, first)
  await write(deps, draft, sectionId, 'Soon gone.')
  await renameSection(deps, draft, sectionId, 'Two')
  await takeMoment(deps, draft.id)
  await write(deps, draft, sectionId, '')
  await renameSection(deps, draft, sectionId, '')
  const page = { held: { markdown: '', title: '', bookTitle: null, subtitle: null } as Held, failed: false }
  const saving = createSaving({
    deps,
    // The draft still lists the chapter: it is what a late write would put back.
    piece: draft,
    sectionId,
    stored: { markdown: '', title: '', bookTitle: '', subtitle: '' },
    read: () => page.held,
    readOnly: () => false,
    place: () => undefined,
    pages: () => ({ screen: 'phone', count: 2 }),
    onStored: () => {},
    onFailed: (failed) => {
      page.failed = failed
    },
    closing: () => Promise.resolve(),
  })
  const remove = (whole: string) => async () => (await removeChapter(deps, draft.id, { sectionId, held: [whole] }))?.piece
  const chapters = async () => (await storedPiece(deps, draft.id))!.sections.map((s) => s.sectionId)
  return { deps, draft, sectionId, page, saving, remove, chapters }
}

describe('removing the chapter on the page', () => {
  it('the page closing afterwards writes nothing back, whatever it holds', async () => {
    const b = await openOnEmptied()
    expect(await b.saving.reshape(b.remove(''))).toBe(true)
    expect(await b.chapters()).not.toContain(b.sectionId)
    b.page.held = { ...b.page.held, markdown: 'Typed behind it.', title: 'And named.' }
    b.saving.touch()
    b.saving.journal()
    await b.saving.close()
    expect(await b.chapters()).not.toContain(b.sectionId)
    expect(unsaved.of(b.sectionId)[0]).toBeUndefined()
  })

  it('refused, it says nothing has failed, and the page goes on saving', async () => {
    const b = await openOnEmptied()
    b.page.held = { ...b.page.held, markdown: 'Just typed.' }
    expect(await b.saving.reshape(b.remove('Just typed.'))).toBe(false)
    expect(b.page.failed).toBe(false)
    expect(b.saving.sealed()).toBe(false)
    expect(await b.chapters()).toContain(b.sectionId)
    expect((await openPiece(b.deps, b.draft.id))!.sections.at(-1)!.content).toBe('Just typed.')
    b.page.held = { ...b.page.held, markdown: 'Just typed, and more.' }
    b.saving.touch()
    await b.saving.close()
    expect((await openPiece(b.deps, b.draft.id))!.sections.at(-1)!.content).toBe('Just typed, and more.')
  })

  describe('with another window’s words settled in it in a round before (F27)', () => {
    async function openOver() {
      const b = await openOnEmptied()
      await write(b.deps, b.draft, b.sectionId, 'Typed elsewhere.')
      const settle = (only?: string[]) => settleAside({ deps: b.deps, lock }, only)
      const goes = () => b.saving.reshape(async (whole) => (await removeSettled(b.deps, b.draft.id, b.sectionId, settle, [whole], true))?.piece)
      return { ...b, goes }
    }

    it('is refused, and they stay its text', async () => {
      const b = await openOver()
      expect(await b.goes()).toBe(false)
      expect(b.page.failed).toBe(false)
      expect(await b.chapters()).toContain(b.sectionId)
      expect((await openPiece(b.deps, b.draft.id))!.sections.at(-1)!.content).toBe('Typed elsewhere.')
    })

    for (const pause of [0, 1500])
      it(`and something typed and deleted ${pause ? 'a while' : 'just'} before, they are kept, and it stays, asked twice, until a page has said so`, async () => {
        vi.useFakeTimers()
        const b = await openOver()
        b.saving.touch()
        await vi.advanceTimersByTimeAsync(pause)
        expect(await b.goes()).toBe(false)
        expect(await b.goes()).toBe(false)
        expect(b.page.failed).toBe(false)
        expect(await b.chapters()).toContain(b.sectionId)
        expect((await momentsOf(b.deps, b.draft.id, b.sectionId)).filter((m) => m.kept).map((m) => m.content)).toEqual(['Typed elsewhere.'])
      })
  })

  it('a save that fails first leaves the chapter in the book and the words kept', async () => {
    const b = await openOnEmptied()
    b.page.held = { ...b.page.held, markdown: 'Not stored.' }
    b.saving.touch()
    const { store } = b.deps
    const { transaction } = store
    store.transaction = () => Promise.reject(new Error('The disk is full.'))
    expect(await b.saving.reshape(b.remove('Not stored.'))).toBe(false)
    store.transaction = transaction
    expect(await b.chapters()).toContain(b.sectionId)
    expect(unsaved.of(b.sectionId)[0]?.markdown).toBe('Not stored.')
    await b.saving.close()
  })
})

describe('a name given elsewhere while the page is open', () => {
  it('is no change of the page, and a save under way with an older one does not go over it', async () => {
    vi.useFakeTimers()
    const { deps, piece, page, saving } = await openBook()
    page.held = { ...page.held, bookTitle: 'Typed first' }
    saving.touch()
    const under = saving.flush()
    page.held = { ...page.held, bookTitle: 'Given' }
    saving.named('Given')
    // The library stores it.
    await rename(deps, piece, 'Given')
    await vi.runAllTimersAsync()
    await under
    await vi.runAllTimersAsync()
    expect((await storedPiece(deps, piece.id))?.title).toBe('Given')
    expect(unsaved.all()).toEqual([])
  })

  it('leaves nothing waiting on a page another window writes', async () => {
    vi.useFakeTimers()
    const { page, saving } = await openBook()
    page.readOnly = true
    page.held = { ...page.held, bookTitle: 'Given' }
    saving.named('Given')
    await vi.runAllTimersAsync()
    expect(unsaved.all()).toEqual([])
  })

  // Read from a file with more blank lines than the page keeps: the text looks changed, though nobody typed.
  const READ = WHOLE.replace('. ', '.\n\n')

  it('puts no words aside on a page another window writes, whatever asks for a save', async () => {
    vi.useFakeTimers()
    const { page, saving, texts } = await openBook()
    page.readOnly = true
    page.held = { ...page.held, markdown: READ, bookTitle: 'Given' }
    saving.named('Given')
    await vi.runAllTimersAsync()
    expect(unsaved.all()).toEqual([])
    saving.nameTyped('Given')
    saving.touch()
    await vi.runAllTimersAsync()
    saving.journal()
    await saving.flush()
    await saving.close()
    expect(unsaved.all()).toEqual([])
    expect(await texts()).toEqual([WHOLE])
  })

  it('is stored by the library alone: the page writes nothing for it, not the name, the text or a moment', async () => {
    vi.useFakeTimers()
    const { deps, store, page, saving, piece } = await openBook()
    page.held = { ...page.held, bookTitle: 'Older' }
    saving.touch()
    await vi.runAllTimersAsync()
    expect((await storedPiece(deps, piece.id))?.title).toBe('Older')
    const asked = vi.spyOn(store, 'transaction')
    page.held = { ...page.held, markdown: READ, bookTitle: 'Given' }
    saving.named('Given')
    await vi.runAllTimersAsync()
    expect(asked).not.toHaveBeenCalled()
    expect(unsaved.all()).toEqual([])
  })

  /** This page went over a name given elsewhere before it heard of it. Storage refuses whatever it asks as it hears. */
  async function goneOver() {
    vi.useFakeTimers()
    const b = await openBook()
    const { transaction } = b.store
    await rename(b.deps, b.piece, 'Given')
    const types = (bookTitle: string): void => {
      b.page.held = { ...b.page.held, bookTitle }
      b.saving.touch()
    }
    types('Typed here')
    await vi.advanceTimersByTimeAsync(10_000)
    const title = async () => (await storedPiece(b.deps, b.piece.id))?.title
    expect(await title()).toBe('Typed here')
    b.store.transaction = () => Promise.reject(new Error('full'))
    b.page.held = { ...b.page.held, bookTitle: 'Given' }
    b.saving.named('Given')
    await vi.advanceTimersByTimeAsync(100)
    b.store.transaction = transaction
    return { ...b, title, types }
  }

  for (const between of ['at once', 'after more words are saved'])
    it(`heard of once gone over, and a newer one typed here, ${between}, as the page is left: that one is stored`, async () => {
      const { page, saving, title, types } = await goneOver()
      if (between !== 'at once') {
        page.held = { ...page.held, markdown: `${WHOLE} More.` }
        saving.touch()
        await vi.advanceTimersByTimeAsync(2000)
      }
      types('Newest')
      void saving.close()
      await vi.advanceTimersByTimeAsync(20_000)
      expect(await title()).toBe('Newest')
      expect(unsaved.all()).toEqual([])
    })

  it('heard of, and the older one typed again here: that one is stored, and stays', async () => {
    const { deps, piece, title, types } = await goneOver()
    await rename(deps, piece, 'Given')
    types('Typed here')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await title()).toBe('Typed here')
  })

  it('heard of, and the older one typed again here before the library has stored it: that one is stored, and stays', async () => {
    const { title, types } = await goneOver()
    types('Typed here')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await title()).toBe('Typed here')
  })

  for (const other of ['Other', 'Typed here'])
    it(`heard of, and typed again here after "${other}", before a save: it is stored`, async () => {
      const { saving, title, types } = await goneOver()
      for (const name of [other, 'Given']) {
        saving.nameTyped(name)
        types(name)
      }
      await vi.advanceTimersByTimeAsync(20_000)
      expect(await title()).toBe('Given')
    })

  it('while the last save of a page closed since is under way: that save still clears what was put aside', async () => {
    const { store, piece, page, saving } = await openBook()
    const { transaction } = store
    let land = (): void => {}
    const hang = new Promise<void>((done) => (land = done))
    store.transaction = async (fn) => {
      await hang
      return transaction(fn)
    }
    page.held = { ...page.held, markdown: `${WHOLE} Typed.`, bookTitle: 'Older' }
    saving.touch()
    const closed = saving.close()
    names.keep(piece, 'Given')
    land()
    await closed
    expect(unsaved.all()).toEqual([])
  })

  it('and not heard of yet, is not gone over at once by the one typed here: the next save goes over it', async () => {
    vi.useFakeTimers()
    const { deps, piece, sectionId, page, saving } = await openBook()
    await rename(deps, piece, 'Given')
    page.held = { ...page.held, bookTitle: 'Typed after it' }
    saving.touch()
    await vi.advanceTimersByTimeAsync(1100)
    expect((await storedPiece(deps, piece.id))?.title).toBe('Given')
    // Until then it waits, and a window that dies does not lose it.
    expect(unsaved.of(sectionId)).toMatchObject([{ bookTitle: 'Typed after it', nameFrom: ['Given'] }])
    await vi.advanceTimersByTimeAsync(1000)
    expect((await storedPiece(deps, piece.id))?.title).toBe('Typed after it')
    expect(unsaved.all()).toEqual([])
  })

  it('and not heard of, is never gone over by a page where nobody typed a name', async () => {
    vi.useFakeTimers()
    const { deps, piece, page, saving, texts } = await openBook()
    await rename(deps, piece, 'Given')
    for (const more of [' More.', ' More. And on.']) {
      page.held = { ...page.held, markdown: `${WHOLE}${more}` }
      saving.touch()
      await vi.advanceTimersByTimeAsync(5000)
    }
    await saving.close()
    expect(await texts()).toEqual([`${WHOLE} More. And on.`])
    expect((await storedPiece(deps, piece.id))?.title).toBe('Given')
  })

  it('typed here, refused though it had landed, and typed back: the one typed last is stored', async () => {
    vi.useFakeTimers()
    const { deps, store, piece, page, saving } = await openBook()
    page.held = { ...page.held, bookTitle: 'Tried' }
    const { transaction } = store
    store.transaction = async (fn) => {
      store.transaction = transaction
      await transaction(fn)
      throw new Error('full')
    }
    saving.touch()
    await vi.advanceTimersByTimeAsync(1100)
    page.held = { ...page.held, bookTitle: '' }
    saving.touch()
    await vi.advanceTimersByTimeAsync(1100)
    expect((await storedPiece(deps, piece.id))?.title).toBe('')
  })

  it('takes the place of the one put aside here at once: should the window die, the older one does not wait', async () => {
    vi.useFakeTimers()
    const { store, sectionId, page, saving } = await openBook()
    page.held = { ...page.held, markdown: `${WHOLE} Typed.`, bookTitle: 'Older' }
    // Storage refuses this page from now on.
    store.transaction = () => Promise.reject(new Error('full'))
    saving.touch()
    await vi.advanceTimersByTimeAsync(1100)
    expect(unsaved.of(sectionId)).toMatchObject([{ bookTitle: 'Older' }])
    page.held = { ...page.held, bookTitle: 'Given' }
    saving.named('Given')
    await vi.advanceTimersByTimeAsync(1100)
    expect(unsaved.of(sectionId)).toMatchObject([{ markdown: `${WHOLE} Typed.`, bookTitle: null }])
  })

  it('given while a save here is under way, which is then refused: the older one is not put aside again', async () => {
    const { deps, store, piece, page, saving } = await openBook()
    const { transaction } = store
    let refuse = (): void => {}
    store.transaction = () => new Promise((_, reject) => (refuse = () => reject(new Error('full'))))
    page.held = { ...page.held, markdown: `${WHOLE} Typed.`, bookTitle: 'Older' }
    saving.touch()
    const under = saving.flush().catch(() => {})
    await new Promise((r) => setTimeout(r))
    store.transaction = transaction
    page.held = { ...page.held, bookTitle: 'Given' }
    saving.named('Given')
    await rename(deps, piece, 'Given')
    store.transaction = () => new Promise(() => {})
    refuse()
    await Promise.race([under, new Promise((r) => setTimeout(r, 20))])
    // The window dies there, and the next launch settles what it left.
    store.transaction = transaction
    for (const u of unsaved.all()) unsaved.closed(u.page!)
    await settleAside({ deps, lock })
    expect((await openPiece(deps, piece.id))?.sections[0]?.content).toBe(`${WHOLE} Typed.`)
    expect((await storedPiece(deps, piece.id))?.title).toBe('Given')
  })

  it('and then the one before it given back, on a page that lost the piece with a refused name: that one never returns', async () => {
    const { deps, store, piece, page, saving } = await openBook()
    const { transaction } = store
    store.transaction = () => Promise.reject(new Error('full'))
    page.held = { ...page.held, bookTitle: 'Refused' }
    saving.touch()
    await saving.flush().catch(() => {})
    store.transaction = transaction
    page.readOnly = true
    // It finds that it lost the piece, and leaves its entry to wait.
    await saving.flush()
    expect(unsaved.all()).toMatchObject([{ bookTitle: 'Refused' }])
    for (const title of ['Given', '']) {
      page.held = { ...page.held, bookTitle: title }
      saving.named(title)
      await rename(deps, piece, title)
    }
    await saving.close()
    await settleAside({ deps, lock })
    expect((await storedPiece(deps, piece.id))?.title).toBe('')
    expect(unsaved.all()).toEqual([])
  })

  it('waiting still as the writer types here: what is stored of that typing is no other name to this page', async () => {
    const { deps, piece, page, saving } = await openBook()
    names.keep(piece, 'Given')
    // A step of the typing takes its place, and the library stores that.
    names.typed(piece.id, 'Typed')
    expect(names.get(piece.id)?.title).toBe('Typed')
    page.held = { ...page.held, bookTitle: 'Typed' }
    saving.nameTyped('Typed')
    saving.touch()
    await rename(deps, piece, 'Typed')
    names.stored(names.get(piece.id)!)
    // The rest of it, and the page is closed at once.
    page.held = { ...page.held, bookTitle: 'Typed to the end' }
    saving.touch()
    await saving.close()
    expect((await storedPiece(deps, piece.id))?.title).toBe('Typed to the end')
  })

  it('typed over one whose save hung and landed, the window gone before the next: the last one is stored at the next launch', async () => {
    vi.useFakeTimers()
    const { deps, store, piece, page, saving } = await openBook()
    const { transaction } = store
    // The save lands, and the page never hears of it.
    store.transaction = async (fn) => {
      await transaction(fn)
      return new Promise(() => {})
    }
    page.held = { ...page.held, bookTitle: 'First try' }
    saving.touch()
    await vi.advanceTimersByTimeAsync(1100)
    page.held = { ...page.held, bookTitle: 'Typed since' }
    saving.touch()
    await vi.advanceTimersByTimeAsync(1100)
    store.transaction = transaction
    expect((await storedPiece(deps, piece.id))?.title).toBe('First try')
    for (const u of unsaved.all()) unsaved.closed(u.page!)
    void settleAside({ deps, lock })
    await vi.advanceTimersByTimeAsync(100)
    expect((await storedPiece(deps, piece.id))?.title).toBe('Typed since')
  })

  it('is what a page shows when it starts from words put aside with an older one', async () => {
    const { deps, piece, sectionId } = await openBook()
    unsaved.put('gone', {
      piece,
      pieceId: piece.id,
      sectionId,
      name: 'x.md',
      markdown: `${WHOLE} Waiting.`,
      title: null,
      bookTitle: 'Older',
      nameFrom: [''],
      from: [{ print: printOf(WHOLE) }],
    })
    const shows = async (): Promise<string | null> => {
      const field = { textContent: '', childNodes: [{ nodeName: 'BR' }], firstChild: { nodeName: 'BR' }, toggleAttribute() {} } as unknown as HTMLElement
      const found = (await storedPiece(deps, piece.id))!
      const opened = { piece: found, sectionId, content: WHOLE, readAt: 0 }
      const aside = startsFrom(opened, new Set())!
      expect(aside.markdown).toBe(`${WHOLE} Waiting.`)
      fillTitleFields({ ...opened, aside }, { title: null, bookTitle: field, subtitle: null })
      return field.textContent
    }
    expect(await shows()).toBe('Older')
    await rename(deps, piece, 'Newer')
    expect(await shows()).toBe('Newer')
    // One that does not say what it was written from is shown as it would be stored: over any.
    const { key: _, raw: __, page: ___, nameFrom: ____, ...before } = unsaved.of(sectionId)[0]!
    unsaved.put('gone', before)
    expect(await shows()).toBe('Older')
  })

  // From #150: the hang, and another window that takes the piece meanwhile.
  it('during a hang, does not go over a newer one from another window that took the piece', async () => {
    vi.useFakeTimers()
    const { deps, store, piece, sectionId, page, saving } = await openBook()
    const { transaction } = store
    let land!: () => void
    const hang = new Promise<void>((done) => {
      land = done
    })
    store.transaction = async (fn) => {
      store.transaction = transaction
      await hang
      return transaction(fn)
    }
    page.held = { ...page.held, markdown: `${WHOLE} Last words.` }
    saving.touch()
    const under = saving.flush()
    page.held = { ...page.held, bookTitle: 'Given' }
    saving.named('Given')
    await vi.advanceTimersByTimeAsync(500)
    page.readOnly = true
    await write(deps, piece, sectionId, 'Written since.')
    await rename(deps, piece, 'Newer')
    land()
    await under
    await vi.runAllTimersAsync()
    expect((await storedPiece(deps, piece.id))?.title).toBe('Newer')
    expect(names.all()).toEqual([])
  })
})

describe('words typed just before another window took the piece', () => {
  it('are put aside, with what they were written from, for whoever holds the piece to settle', async () => {
    vi.useFakeTimers()
    const { page, saving, sectionId } = await openBook()
    const typed = Date.now()
    page.held = { ...page.held, markdown: `${WHOLE} Last words.` }
    saving.touch()
    page.readOnly = true
    // The window was asleep: its save runs long after.
    vi.setSystemTime(typed + 60_000)
    await saving.flush()
    expect(unsaved.of(sectionId)[0]).toMatchObject({
      markdown: `${WHOLE} Last words.`,
      at: typed,
      from: [{ print: printOf(WHOLE), title: 'One', subtitle: '' }],
    })
    // Once: settled by the other window, they are not put aside again.
    forgetAside()
    await saving.close()
    expect(unsaved.all()).toEqual([])
  })
})

describe('a page that lost the piece to another window, and stays open', () => {
  const FIRST = `${WHOLE} First.`
  const SECOND = `${WHOLE} From the other window.`

  /** The page's transactions wait, each until it is let go, while `hanging`; the other window's go through. */
  async function open() {
    vi.useFakeTimers()
    const b = await openBook()
    const { transaction } = b.store
    const waiting: (() => void)[] = []
    const gate = { hanging: true }
    b.store.transaction = (fn) => (gate.hanging ? new Promise<void>((go) => waiting.push(go)).then(() => transaction(fn)) : transaction(fn))
    const other = { ...b.deps, store: { transaction } as Store }
    const later = async (ms: number): Promise<void> => void (await vi.advanceTimersByTimeAsync(ms))
    return {
      ...b,
      gate,
      waiting,
      other,
      later,
      type(more: Partial<Held>): void {
        b.page.held = { ...b.page.held, ...more }
        if (more.bookTitle != null) b.saving.nameTyped(more.bookTitle)
        b.saving.touch()
      },
      async land(which: number): Promise<void> {
        waiting[which]!()
        await later(0)
      },
      loses(): void {
        b.page.readOnly = true
        b.saving.lost()
      },
      /** The other window's round. */
      async settles(): Promise<void> {
        const settling = settleAside({ deps: other, lock, holds: () => true })
        await later(10)
        await settling
      },
      writes: (words: string) => write(other, b.piece, b.sectionId, words),
      text: async () => (await openPiece(other, b.piece.id))!.sections.find((c) => c.sectionId === b.sectionId)!.content,
      name: async () => (await storedPiece(other, b.piece.id))!.title,
      kept: async () => (await momentsOf(other, b.piece.id, b.sectionId)).filter((m) => m.kept).map((m) => m.content),
      moments: async () => (await momentsOf(other, b.piece.id, b.sectionId)).map((m) => m.content),
      aside: () => unsaved.of(b.sectionId).map((u) => [u.markdown, unsaved.ofOpenPage(u)]),
    }
  }

  it('lets go of its last words once they are put aside, with what was typed since they last were', async () => {
    const b = await open()
    b.type({ markdown: FIRST })
    await b.later(1500)
    b.type({ markdown: `${FIRST} And the last.` })
    expect(b.aside()).toEqual([[FIRST, true]])
    b.loses()
    expect(b.aside()).toEqual([[`${FIRST} And the last.`, false]])
  })

  it('typed back to what is stored, does not leave the words it had replaced', async () => {
    const b = await open()
    b.type({ markdown: FIRST })
    await b.later(1500)
    b.type({ markdown: WHOLE })
    b.loses()
    await b.settles()
    expect(await b.text()).toBe(WHOLE)
    expect(await b.kept()).toEqual([])
    expect(unsaved.all()).toEqual([])
  })

  it('lets go of nothing while it writes, or waits to learn who does', async () => {
    const b = await open()
    b.type({ markdown: FIRST })
    await b.later(1500)
    b.saving.lost()
    expect(b.aside()).toEqual([[FIRST, true]])
    // Read-only, and not told that it lost the piece.
    b.page.readOnly = true
    await b.later(10_000)
    expect(b.aside()).toEqual([[FIRST, true]])
  })

  it('has its words settled once: its stuck saves then write nothing, though the other window wrote on from them (F18)', async () => {
    const b = await open()
    b.type({ markdown: FIRST })
    await b.later(12_000)
    expect(b.waiting.length).toBeGreaterThan(1)
    b.loses()
    await b.settles()
    expect(await b.text()).toBe(FIRST)
    await b.writes(SECOND)
    for (let i = 0; i < b.waiting.length; i++) await b.land(i)
    await b.later(120_000)
    expect(await b.text()).toBe(SECOND)
    expect(await b.kept()).toEqual([])
    expect(toSay.all()).toEqual([])
    expect(unsaved.all()).toEqual([])
  })

  it('with a name still waiting, whichever of its stuck saves lands first settles all of it, and the next keeps nothing (F18)', async () => {
    const b = await open()
    b.type({ markdown: FIRST, bookTitle: 'Typed name' })
    await b.later(12_000)
    b.loses()
    await b.land(0)
    expect(await b.text()).toBe(FIRST)
    expect(await b.name()).toBe('Typed name')
    expect(unsaved.all()).toEqual([])
    await b.writes(SECOND)
    await b.land(1)
    await b.settles()
    expect(await b.text()).toBe(SECOND)
    expect(await b.kept()).toEqual([])
  })

  it('has its words kept once, though a late save was asked too early to know of the name they go under (F19)', async () => {
    const b = await open()
    b.type({ markdown: FIRST, bookTitle: 'Typed name' })
    await b.later(12_000)
    // The second finds a name the page had not heard of: the first is too early to go over it.
    await rename(b.other, b.piece, 'Stored name')
    await b.land(1)
    b.type({ markdown: `${FIRST} And on.` })
    await b.later(100)
    b.loses()
    await b.writes(SECOND)
    await b.land(0)
    await b.settles()
    expect(await b.text()).toBe(SECOND)
    expect(await b.kept()).toEqual([`${FIRST} And on.`])
    expect(unsaved.all()).toEqual([])
  })

  it('leaves no "Can’t save right now" behind in the library once its words and its name are settled (F20)', async () => {
    const b = await open()
    b.type({ markdown: FIRST, bookTitle: 'Typed name' })
    await b.later(12_000)
    expect(unsaved.all().map(unsaved.said)).toEqual([true])
    await rename(b.other, b.piece, 'Stored name')
    await b.land(1)
    b.loses()
    await b.settles()
    await b.later(30_000)
    expect(await b.name()).toBe('Typed name')
    expect(unsaved.all()).toEqual([])
    expect(b.page.failed).toBe(false)
  })

  it('hears of a name given just before only once it has let go: the older one no longer waits, and its words still do', async () => {
    const b = await open()
    b.type({ markdown: FIRST, bookTitle: 'Typed name' })
    await b.later(1500)
    b.loses()
    // Given in the other window's library: back to the very name the one typed here was written from.
    b.saving.named('')
    await b.settles()
    expect(await b.text()).toBe(FIRST)
    expect(await b.name()).toBe('')
    expect(unsaved.all()).toEqual([])
  })

  it('closing instead, hears of that name too: the older one no longer waits, whoever settles its words first (F24)', async () => {
    const b = await open()
    b.type({ markdown: FIRST, bookTitle: 'Typed name' })
    await b.later(1500)
    void b.saving.close()
    names.keep(b.piece, '')
    await b.settles()
    expect(await b.text()).toBe(FIRST)
    expect(await b.name()).toBe('')
    expect(unsaved.all()).toEqual([])
    names.stored(names.get(b.piece.id)!)
  })

  it('with localStorage full, has its last words where no other window sees them: its late save still keeps them', async () => {
    const b = await open()
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Full.', 'QuotaExceededError')
    })
    try {
      b.type({ markdown: FIRST })
      await b.later(1500)
      b.loses()
      await b.writes(SECOND)
      await b.land(0)
      expect(await b.text()).toBe(SECOND)
      expect(await b.kept()).toEqual([FIRST])
      expect(unsaved.all()).toEqual([])
    } finally {
      vi.mocked(localStorage.setItem).mockRestore()
    }
  })

  it('has its words settled by whoever is first though its answer is still to come, and they are kept once', async () => {
    const b = await open()
    b.type({ markdown: FIRST })
    await b.later(1500)
    b.loses()
    await b.writes(SECOND)
    await b.settles()
    await b.land(0)
    expect(await b.text()).toBe(SECOND)
    expect(await b.kept()).toEqual([FIRST])
  })

  it('no longer holds up the window that writes: it can bring the chapter back, and remove it', async () => {
    const b = await open()
    b.type({ markdown: FIRST })
    await b.later(1500)
    const settle = async (only?: string[]): Promise<void> => settleAside({ deps: b.other, lock, holds: () => true }, only)
    const [first] = await momentsOf(b.other, b.piece.id, b.sectionId)
    const moment = { sectionId: b.sectionId, at: first!.at, content: WHOLE }
    const back = async (): Promise<string | undefined> => {
      const done = bringSectionBack(
        {
          deps: b.other,
          pieceId: b.piece.id,
          pageSectionId: 'another',
          reshape: () => async (change) => (await change('')) !== undefined,
          writes: () => true,
          settle,
        },
        moment,
      ).then(
        (r) => r?.content,
        () => 'refused',
      )
      await b.later(100)
      return done
    }
    expect(await back()).toBe('refused')
    b.loses()
    expect(await back()).toBe(WHOLE)
    expect((await b.moments()).includes(FIRST)).toBe(true)

    const next = withChapter(b.other, (await storedPiece(b.other, b.piece.id))!)
    await write(b.other, next.piece, next.sectionId, 'Another chapter.')
    await b.writes('')
    await renameSection(b.other, next.piece, b.sectionId, '')
    const removing = removeSettled(b.other, b.piece.id, b.sectionId, settle)
    await b.later(100)
    expect((await removing)?.piece.sections.map((c) => c.sectionId)).toEqual([next.sectionId])
    // The stuck save lands at last, and does not bring it back.
    await b.land(0)
    await b.later(10_000)
    expect((await storedPiece(b.other, b.piece.id))!.sections.map((c) => c.sectionId)).toEqual([next.sectionId])
  })

  describe('and then writes again in place', () => {
    const AGAIN = `${FIRST} And again.`

    it('puts its words aside under a new name, and leaves the ones it let go of to be settled', async () => {
      const b = await open()
      b.type({ markdown: FIRST })
      await b.later(1500)
      b.loses()
      const [before] = unsaved.all()
      b.page.readOnly = false
      b.type({ markdown: AGAIN })
      b.saving.journal()
      const now = unsaved.all()
      expect(now.map((u) => u.markdown).sort()).toEqual([FIRST, AGAIN])
      expect(now.find((u) => u.markdown === FIRST)).toEqual(before)
      expect(now.find((u) => u.markdown === AGAIN)!.page).not.toBe(before!.page)
      expect(unsaved.ofOpenPage(now.find((u) => u.markdown === FIRST)!)).toBe(false)
    })

    it('over its earlier words, stored meanwhile, it goes on from them: they are no other words, and nothing is kept', async () => {
      const b = await open()
      b.type({ markdown: FIRST })
      await b.later(1500)
      b.loses()
      await b.settles()
      expect(await b.text()).toBe(FIRST)
      b.page.readOnly = false
      b.gate.hanging = false
      b.type({ markdown: AGAIN })
      await b.later(6000)
      for (const go of b.waiting) go()
      await b.later(20_000)
      expect(await b.text()).toBe(AGAIN)
      expect(await b.kept()).toEqual([])
      expect(unsaved.all()).toEqual([])
    })

    it('with nothing typed since, writes nothing over what the other window wrote', async () => {
      const b = await open()
      b.type({ markdown: FIRST })
      await b.later(1500)
      b.loses()
      await b.settles()
      await b.writes(SECOND)
      b.page.readOnly = false
      b.gate.hanging = false
      for (const go of b.waiting) go()
      await b.saving.flush()
      expect(await b.text()).toBe(SECOND)
      expect(await b.kept()).toEqual([])
    })

    it('over words the other window wrote, both are kept', async () => {
      const b = await open()
      b.type({ markdown: FIRST })
      await b.later(1500)
      b.loses()
      await b.settles()
      await b.writes(SECOND)
      b.page.readOnly = false
      b.gate.hanging = false
      b.type({ markdown: AGAIN })
      await b.later(20_000)
      expect(await b.text()).toBe(AGAIN)
      expect(await b.kept()).toEqual([SECOND])
    })

    it('does not put the name it let go of over a newer one, and one typed since does', async () => {
      const b = await open()
      b.type({ markdown: FIRST, bookTitle: 'Typed name' })
      await b.later(1500)
      b.loses()
      await b.settles()
      expect(await b.name()).toBe('Typed name')
      await rename(b.other, b.piece, 'Newer name')
      b.page.readOnly = false
      b.gate.hanging = false
      b.type({ markdown: AGAIN })
      await b.later(20_000)
      expect(await b.text()).toBe(AGAIN)
      expect(await b.name()).toBe('Newer name')
      b.type({ bookTitle: 'Newest name' })
      await b.later(20_000)
      expect(await b.name()).toBe('Newest name')
    })

    it('can be split, with nothing typed since', async () => {
      const b = await open()
      b.type({ markdown: FIRST })
      await b.later(1500)
      b.loses()
      await b.settles()
      b.page.readOnly = false
      b.gate.hanging = false
      await b.land(0)
      const done = b.saving.reshape((w) => b.split(w, `${AFTER} First.`))
      await b.later(2000)
      expect(await done).toBe(true)
      expect(await b.text()).toBe(BEFORE)
    })
  })
})

describe('what a page types', () => {
  /** The page's saves wait from now on, until they are let go. */
  function hang(store: Awaited<ReturnType<typeof openBook>>['store']) {
    const { transaction } = store
    let waiting: (() => void)[] = []
    store.transaction = (fn) => new Promise<void>((go) => waiting.push(go)).then(() => transaction(fn))
    return {
      /** The store, past what hangs. */
      through: { transaction } as Store,
      land(): void {
        store.transaction = transaction
        for (const go of waiting) go()
        waiting = []
      },
    }
  }
  const typed = (b: Awaited<ReturnType<typeof openBook>>, markdown: string, more: Partial<Held> = {}): void => {
    b.page.held = { ...b.page.held, markdown, ...more }
    b.saving.touch()
  }
  it('is put aside before the database is asked, with what it was written from, and goes once it is stored', async () => {
    vi.useFakeTimers()
    const b = await openBook()
    const save = hang(b.store)
    typed(b, `${WHOLE} Typed.`, { title: 'One, renamed' })
    await vi.advanceTimersByTimeAsync(1000)
    expect((await openPiece({ store: save.through }, b.piece.id))!.sections.map((c) => c.content)).toEqual([WHOLE])
    expect(unsaved.all()).toMatchObject([
      {
        sectionId: b.sectionId,
        markdown: `${WHOLE} Typed.`,
        title: 'One, renamed',
        titles: { title: 'One, renamed' },
        from: [{ print: printOf(WHOLE), title: 'One' }],
      },
    ])
    expect(unsaved.all().map(unsaved.said)).toEqual([false])
    save.land()
    await vi.advanceTimersByTimeAsync(100)
    expect(await b.texts()).toEqual([`${WHOLE} Typed.`])
    expect(unsaved.all()).toEqual([])
  })

  it('while a save hangs is put aside too, a second later; the window dies, and the last words are the text', async () => {
    vi.useFakeTimers()
    const b = await openBook()
    const save = hang(b.store)
    typed(b, `${WHOLE} First.`)
    await vi.advanceTimersByTimeAsync(1000)
    typed(b, `${WHOLE} First. And on.`)
    expect(unsaved.all().map((u) => u.markdown)).toEqual([`${WHOLE} First.`])
    await vi.advanceTimersByTimeAsync(1000)
    // The hung save has stored nothing, and would store what the page holds by then: only what was there may be stored.
    expect(unsaved.all()).toMatchObject([{ markdown: `${WHOLE} First. And on.`, from: [{ print: printOf(WHOLE) }] }])
    expect(unsaved.all()[0]!.from).toHaveLength(1)

    const deps = { ...b.deps, store: save.through }
    // The window is gone, and the app is launched again.
    unsaved.closed(unsaved.all()[0]!.page!)
    void settleAside({ deps, lock })
    await vi.advanceTimersByTimeAsync(100)
    expect((await openPiece(deps, b.piece.id))!.sections.map((c) => c.content)).toEqual([`${WHOLE} First. And on.`])
    expect((await momentsOf(deps, b.piece.id, b.sectionId)).filter((m) => m.kept)).toEqual([])
    expect(unsaved.all()).toEqual([])
  })

  it('while a save hangs is stored by that save, when it lands: also on a page closed since', async () => {
    vi.useFakeTimers()
    const b = await openBook()
    const save = hang(b.store)
    typed(b, `${WHOLE} First.`)
    await vi.advanceTimersByTimeAsync(1000)
    typed(b, `${WHOLE} First. And on.`)
    void b.saving.close().catch(() => {})
    expect(unsaved.all().map((u) => u.markdown)).toEqual([`${WHOLE} First. And on.`])
    // The first lands, and whatever the page asks next hangs in its turn, for good.
    save.land()
    const next = hang(b.store)
    await vi.advanceTimersByTimeAsync(5000)
    expect((await openPiece({ ...b.deps, store: next.through }, b.piece.id))!.sections.map((c) => c.content)).toEqual([`${WHOLE} First. And on.`])
    expect(unsaved.all()).toEqual([])
  })

  it('once the store has got to a save stays put aside when that save lands, which stored older words; and says those may be stored', async () => {
    vi.useFakeTimers()
    const b = await openBook()
    const { transaction } = b.store
    let answer = (): void => {}
    b.store.transaction = async (fn) => {
      const saved = await transaction(fn)
      await new Promise<void>((go) => {
        answer = go
      })
      return saved
    }
    typed(b, `${WHOLE} First.`)
    await vi.advanceTimersByTimeAsync(1000)
    typed(b, `${WHOLE} First. And on.`)
    await vi.advanceTimersByTimeAsync(1000)
    const waits = [{ markdown: `${WHOLE} First. And on.`, from: [{ print: printOf(WHOLE) }, { print: printOf(`${WHOLE} First.`) }] }]
    expect(unsaved.all()).toMatchObject(waits)
    b.store.transaction = () => new Promise(() => {})
    answer()
    await vi.advanceTimersByTimeAsync(100)
    expect(unsaved.all().map((u) => u.markdown)).toEqual([`${WHOLE} First. And on.`])
    // The window dies: it was written from what is stored.
    unsaved.closed(unsaved.all()[0]!.page!)
    void settleAside({ deps: { ...b.deps, store: { transaction } }, lock })
    await vi.advanceTimersByTimeAsync(100)
    const deps = { ...b.deps, store: { transaction } }
    expect((await openPiece(deps, b.piece.id))!.sections.map((c) => c.content)).toEqual([`${WHOLE} First. And on.`])
    expect((await momentsOf(deps, b.piece.id, b.sectionId)).filter((m) => m.kept)).toEqual([])
  })

  it('is stored by its last save as the page held it when it closed, though its fields are gone by then', async () => {
    vi.useFakeTimers()
    const b = await openBook()
    const save = hang(b.store)
    typed(b, `${WHOLE} Typed.`, { title: 'One, renamed' })
    const closing = b.saving.close()
    // The page is gone, and its fields with it.
    b.page.held = { markdown: '', title: null, bookTitle: null, subtitle: null }
    expect(unsaved.all()).toMatchObject([{ markdown: `${WHOLE} Typed.`, title: 'One, renamed' }])
    save.land()
    await vi.advanceTimersByTimeAsync(100)
    await closing
    expect(await b.texts()).toEqual([`${WHOLE} Typed.`])
    expect((await openPiece(b.deps, b.piece.id))!.piece.sections[0]!.title).toBe('One, renamed')
    expect(unsaved.all()).toEqual([])
  })

  it('goes in its own page’s place: another page of the section writes over nothing, and removes nothing but its own', async () => {
    vi.useFakeTimers()
    const b = await openBook()
    const other = await openBook()
    // Two pages of one section, as two windows have them: the same section id, each over its own store here.
    expect(other.sectionId).toBe(b.sectionId)
    const save = hang(b.store)
    typed(b, `${WHOLE} From one page.`)
    typed(other, `${WHOLE} From another.`)
    other.store.failNext(new Error('The disk is full.'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(
      unsaved
        .of(b.sectionId)
        .map((u) => u.markdown)
        .sort(),
    ).toEqual([`${WHOLE} From another.`, `${WHOLE} From one page.`])
    // The first page's save lands: its own words go, and the other page's stay, said as refused.
    save.land()
    await vi.advanceTimersByTimeAsync(100)
    expect(unsaved.of(b.sectionId).map((u) => [u.markdown, unsaved.said(u)])).toEqual([[`${WHOLE} From another.`, true]])
    // The other page tries again, and then nothing waits.
    await vi.advanceTimersByTimeAsync(10_000)
    expect(unsaved.all()).toEqual([])
  })

  it('with localStorage refused or full, is saved as ever, and waits in memory when a save fails', async () => {
    vi.useFakeTimers()
    const { setItem } = localStorage
    localStorage.setItem = () => {
      throw new DOMException('Full.', 'QuotaExceededError')
    }
    try {
      const b = await openBook()
      typed(b, `${WHOLE} Typed.`)
      await vi.advanceTimersByTimeAsync(1000)
      expect(await b.texts()).toEqual([`${WHOLE} Typed.`])
      expect(unsaved.all()).toEqual([])

      b.store.failNext(new Error('The disk is full.'))
      typed(b, `${WHOLE} Typed. And on.`)
      await vi.advanceTimersByTimeAsync(1000)
      expect(b.page.failed).toBe(true)
      expect(unsaved.all().map((u) => [u.markdown, unsaved.said(u)])).toEqual([[`${WHOLE} Typed. And on.`, true]])
      expect(copyOf(unsaved.all()[0]!).text).toContain('Typed. And on.')
      await vi.advanceTimersByTimeAsync(10_000)
      expect(b.page.failed).toBe(false)
      expect(await b.texts()).toEqual([`${WHOLE} Typed. And on.`])
      expect(unsaved.all()).toEqual([])
    } finally {
      localStorage.setItem = setItem
    }
  })

  it('with localStorage full once older words are in it, the newer ones are what waits, what Save a copy gives, and all of it goes once they are stored (F1)', async () => {
    vi.useFakeTimers()
    const { setItem } = localStorage
    try {
      const b = await openBook()
      const save = hang(b.store)
      typed(b, `${WHOLE} Older.`)
      await vi.advanceTimersByTimeAsync(1000)
      expect(unsaved.all().map((u) => u.markdown)).toEqual([`${WHOLE} Older.`])
      // No more goes in from here.
      localStorage.setItem = () => {
        throw new DOMException('Full.', 'QuotaExceededError')
      }
      typed(b, `${WHOLE} Older. And newer.`)
      await vi.advanceTimersByTimeAsync(1000)
      expect(unsaved.all().map((u) => u.markdown)).toEqual([`${WHOLE} Older. And newer.`])
      expect(unsaved.of(b.sectionId).map((u) => copyOf(u).text)).toEqual([expect.stringContaining('And newer.')])

      // The saves land: nothing waits, in memory or in localStorage, and the library says nothing.
      save.land()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(await b.texts()).toEqual([`${WHOLE} Older. And newer.`])
      expect(unsaved.all()).toEqual([])
      expect(localStorage.length).toBe(0)
    } finally {
      localStorage.setItem = setItem
    }
  })

  it('on a page whose text only reads differently from how it is stored puts nothing aside as it hides, and stores nothing', async () => {
    const b = await openBook()
    b.page.held = { ...b.page.held, markdown: WHOLE.replace('. ', '.\n\n') }
    b.saving.journal()
    await b.saving.flush()
    expect(unsaved.all()).toEqual([])
    expect(await b.texts()).toEqual([WHOLE])
  })
})

describe('a save that is stuck', () => {
  /** A book whose page's transactions wait, each until it is let go, while `hanging`. `through`: the store past that. */
  async function openStuck() {
    vi.useFakeTimers()
    const b = await openBook()
    const { transaction } = b.store
    const waiting: { go(): void; refuse(): void }[] = []
    const gate = { hanging: true }
    b.store.transaction = (fn) =>
      gate.hanging
        ? new Promise<void>((go, no) => waiting.push({ go, refuse: () => no(new Error('The disk is full.')) })).then(() => transaction(fn))
        : transaction(fn)
    const deps = { ...b.deps, store: { transaction } as Store }
    const later = async (ms: number): Promise<void> => void (await vi.advanceTimersByTimeAsync(ms))
    return {
      ...b,
      gate,
      waiting,
      through: deps,
      later,
      type(more: Partial<Held>): void {
        b.page.held = { ...b.page.held, ...more }
        b.saving.touch()
      },
      async let(which: number, how: 'go' | 'refuse' = 'go'): Promise<void> {
        waiting[which]![how]()
        await later(0)
      },
      text: async () => (await openPiece(deps, b.piece.id))!.sections.find((c) => c.sectionId === b.sectionId)!.content,
      kept: async () => (await momentsOf(deps, b.piece.id, b.sectionId)).filter((m) => m.kept).map((m) => m.content),
      moments: async () => (await momentsOf(deps, b.piece.id, b.sectionId)).map((m) => m.content),
    }
  }
  const FIRST = `${WHOLE} First.`
  const MORE = `${FIRST} And on.`

  it('is said after 5 seconds, not before, and its words are then said in the library too', async () => {
    const b = await openStuck()
    b.type({ markdown: FIRST })
    await b.later(1000 + 4900)
    expect(b.waiting).toHaveLength(1)
    expect(b.page.failed).toBe(false)
    expect(unsaved.all().map(unsaved.said)).toEqual([false])
    await b.later(200)
    expect(b.page.failed).toBe(true)
    expect(unsaved.all().map(unsaved.said)).toEqual([true])
  })

  it('that lands within 5 seconds says nothing', async () => {
    const b = await openStuck()
    b.type({ markdown: FIRST })
    await b.later(1000 + 4900)
    await b.let(0)
    await b.later(60_000)
    expect(b.page.failed).toBe(false)
    expect(await b.text()).toBe(FIRST)
  })

  it('is not waited for: the page tries again, and again, and the line goes when one of them lands', async () => {
    const b = await openStuck()
    b.type({ markdown: FIRST })
    await b.later(60_000)
    expect(b.waiting.length).toBeGreaterThan(3)
    expect(b.page.failed).toBe(true)
    b.gate.hanging = false
    await b.later(60_000)
    expect(b.page.failed).toBe(false)
    expect(await b.text()).toBe(FIRST)
    expect(unsaved.all()).toEqual([])
    // Those stuck land at last, in any order: nothing changes, and no moment is made of them.
    const before = await b.moments()
    for (const which of b.waiting.keys()) await b.let(b.waiting.length - 1 - which)
    await b.later(30_000)
    expect(await b.text()).toBe(FIRST)
    expect(await b.moments()).toEqual(before)
    expect(b.page.failed).toBe(false)
  })

  it('landing after a newer try did writes nothing, and keeps no moment', async () => {
    const b = await openStuck()
    b.type({ markdown: FIRST })
    await b.later(7000)
    b.type({ markdown: MORE })
    b.gate.hanging = false
    await b.later(6000)
    expect(await b.text()).toBe(MORE)
    const before = await b.moments()
    await b.let(0)
    expect(await b.text()).toBe(MORE)
    expect(await b.moments()).toEqual(before)
    expect(await b.kept()).toEqual([])
    expect(b.page.failed).toBe(false)
  })

  it('stuck alone, it holds up nothing: once a newer one has landed, words are stored a second after typing again', async () => {
    const b = await openStuck()
    b.type({ markdown: FIRST })
    await b.later(7000)
    b.gate.hanging = false
    await b.later(6000)
    expect(await b.text()).toBe(FIRST)
    b.type({ markdown: MORE })
    await b.later(1100)
    expect(await b.text()).toBe(MORE)
    await b.let(0)
    expect(await b.text()).toBe(MORE)
    expect(await b.kept()).toEqual([])
  })

  it('landing after a newer try that landed and was reported refused changes nothing, and that is no other text to it', async () => {
    const b = await openStuck()
    const { transaction } = b.through.store
    b.type({ markdown: FIRST })
    await b.later(7000)
    // The next lands, and the page is told it was refused.
    b.store.transaction = async (fn) => {
      await transaction(fn)
      throw new DOMException('The disk is full.', 'QuotaExceededError')
    }
    b.type({ markdown: MORE })
    await b.later(5500)
    expect(await b.text()).toBe(MORE)
    expect(b.page.failed).toBe(true)
    b.store.transaction = transaction
    await b.let(0)
    expect(await b.text()).toBe(MORE)
    expect(b.page.failed).toBe(false)
    await b.later(30_000)
    expect(await b.text()).toBe(MORE)
    expect(await b.kept()).toEqual([])
  })

  it('stores the newest words when it lands, not those it was asked with, and the line goes', async () => {
    const b = await openStuck()
    b.type({ markdown: FIRST })
    await b.later(6500)
    b.type({ markdown: MORE })
    await b.let(0)
    expect(await b.text()).toBe(MORE)
    expect(b.page.failed).toBe(false)
    expect(unsaved.all()).toEqual([])
    await b.later(60_000)
    expect(await b.kept()).toEqual([])
    expect(b.page.failed).toBe(false)
  })

  it('that stored older words when the store got to it leaves the line, which goes with the newest: they are tried at once', async () => {
    const b = await openStuck()
    const { transaction } = b.through.store
    let answer = (): void => {}
    b.store.transaction = async (fn) => {
      const saved = await transaction(fn)
      await new Promise<void>((go) => {
        answer = go
      })
      return saved
    }
    b.type({ markdown: FIRST })
    await b.later(6500)
    expect(b.page.failed).toBe(true)
    b.type({ markdown: MORE })
    b.store.transaction = transaction
    answer()
    await b.later(0)
    expect(await b.text()).toBe(FIRST)
    expect(b.page.failed).toBe(true)
    await b.later(1100)
    expect(await b.text()).toBe(MORE)
    expect(b.page.failed).toBe(false)
    expect(await b.kept()).toEqual([])
  })

  it('landing with the newest words, the line goes, and a try of the same words still stuck brings it back no more', async () => {
    const b = await openStuck()
    b.type({ markdown: FIRST })
    await b.later(14_000)
    expect(b.waiting).toHaveLength(2)
    await b.let(0)
    expect(await b.text()).toBe(FIRST)
    expect(b.page.failed).toBe(false)
    await b.later(60_000)
    expect(b.page.failed).toBe(false)
    expect(unsaved.all()).toEqual([])
    expect(await b.kept()).toEqual([])
  })

  it('and others with it land in any order: the newest words are the text from the first on, and none is a conflict', async () => {
    const b = await openStuck()
    b.type({ markdown: FIRST })
    await b.later(30_000)
    expect(b.waiting).toHaveLength(3)
    b.type({ markdown: MORE })
    await b.let(1)
    expect(await b.text()).toBe(MORE)
    b.type({ markdown: `${MORE} And on.` })
    await b.let(0)
    expect(await b.text()).toBe(`${MORE} And on.`)
    await b.let(2)
    expect(await b.text()).toBe(`${MORE} And on.`)
    expect(await b.kept()).toEqual([])
    expect(b.page.failed).toBe(false)
  })

  it('and others with it, after another window took the piece and wrote: they leave one kept moment, of the last words (F2)', async () => {
    const b = await openStuck()
    for (let i = 1; i <= 24; i++) {
      b.type({ markdown: `${WHOLE} ${i}.` })
      await b.later(5000)
    }
    b.page.readOnly = true
    await write(b.through, b.piece, b.sectionId, 'From the other window.')
    const all = b.waiting.length
    expect(all).toBeGreaterThan(1)
    for (let i = 0; i < all; i++) await b.let(i)
    await b.later(120_000)
    expect(await b.text()).toBe('From the other window.')
    expect(await b.kept()).toEqual([`${WHOLE} 24.`])
    expect(unsaved.all()).toEqual([])
  })

  it.each([
    ['nobody types', false],
    ['the writer types on', true],
  ])('for an hour is tried ever further apart, and holds no copy of the text for each try, while %s (F3)', async (_, typing) => {
    const b = await openStuck()
    for (let s = 0; s < 3600; s += 5) {
      if (typing || s === 0) b.type({ markdown: `${WHOLE} ${s}.` })
      await b.later(5000)
    }
    expect(b.waiting.length).toBeGreaterThan(20)
    expect(b.waiting.length).toBeLessThan(70)
    expect(b.page.failed).toBe(true)
    // What is put aside says what it was written from: not every text typed in that hour.
    expect(unsaved.all()[0]!.from!.length).toBeLessThan(3)
    const last = b.page.held.markdown
    b.gate.hanging = false
    await b.let(0)
    expect(await b.text()).toBe(last)
    for (let i = 1; i < b.waiting.length; i++) await b.let(i)
    await b.later(120_000)
    expect(await b.text()).toBe(last)
    expect(await b.kept()).toEqual([])
    expect(b.page.failed).toBe(false)
  })

  it('whose answer comes after a newer one’s does not have the page believe older words are stored (F4)', async () => {
    const b = await openStuck()
    const { transaction } = b.through.store
    const answers: (() => void)[] = []
    // Each lands at once, and its answer waits.
    b.store.transaction = async (fn) => {
      const answer = await transaction(fn)
      await new Promise<void>((go) => answers.push(go))
      return answer
    }
    b.type({ markdown: FIRST })
    await b.later(6500)
    b.type({ markdown: MORE })
    await b.later(12_000)
    expect(await b.text()).toBe(MORE)
    expect(answers.length).toBeGreaterThan(1)
    answers[1]!()
    await b.later(0)
    answers[0]!()
    await b.later(0)
    b.store.transaction = transaction
    b.type({ markdown: `${MORE} And on.` })
    await b.later(2000)
    expect(await b.text()).toBe(`${MORE} And on.`)
    expect(await b.kept()).toEqual([])
  })

  it('only because the window slept is not said: its answer is there as the window wakes (F5)', async () => {
    const b = await openStuck()
    const said: boolean[] = []
    b.page.heard = (failed) => void said.push(failed)
    b.type({ markdown: FIRST })
    await b.later(2000)
    // Asleep for a minute: the timer that was due fires first, and the answer comes right after.
    vi.setSystemTime(Date.now() + 60_000)
    await b.later(4001)
    await b.let(0)
    await b.later(10_000)
    expect(said).toEqual([])
    expect(await b.text()).toBe(FIRST)
  })

  it.each([
    ['before the store gets to it', 'before'],
    ['once it is written', 'after'],
  ])('no more than others, each save taking 12 seconds %s: they never pile up, and words typed without a pause are stored all along (F6)', async (_, when) => {
    const b = await openStuck()
    const { transaction } = b.through.store
    let under = 0
    let most = 0
    let queue: Promise<unknown> = Promise.resolve()
    b.store.transaction = (fn) => {
      most = Math.max(most, ++under)
      const slow = () => new Promise((r) => setTimeout(r, 12_000))
      const run = queue.then(async () => {
        if (when === 'before') await slow()
        const answer = await transaction(fn)
        if (when === 'after') await slow()
        return answer
      })
      queue = run.catch(() => {})
      return run.finally(() => under--)
    }
    const stored = new Set<string>()
    for (let i = 1; i <= 600; i++) {
      b.type({ markdown: `${WHOLE} ${i}` })
      await b.later(500)
      stored.add(await b.text())
    }
    expect(stored.size).toBeGreaterThan(12)
    expect(most).toBeLessThan(4)
    await b.later(120_000)
    expect(await b.text()).toBe(`${WHOLE} 600`)
    expect(await b.kept()).toEqual([])
    expect(b.page.failed).toBe(false)
  })

  it('and never ends does not hold up a closed page whose words are stored since (S1)', async () => {
    const b = await openStuck()
    b.type({ markdown: FIRST })
    await b.later(7000)
    b.gate.hanging = false
    await b.later(10_000)
    expect(await b.text()).toBe(FIRST)
    let closed = false
    void b.saving.close().then(() => {
      closed = true
    })
    await b.later(1000)
    expect(closed).toBe(true)
    // It lands long after, and writes nothing over what came since.
    await write(b.through, b.piece, b.sectionId, 'Written since.')
    await b.let(0)
    expect(await b.text()).toBe('Written since.')
    expect(await b.kept()).toEqual([])
  })

  it('is said again for words typed once the line has gone, 5 seconds after they began to wait behind one that is still stuck', async () => {
    const b = await openStuck()
    b.type({ markdown: FIRST })
    await b.later(180_000)
    // One lands, with all there is, and the line goes. The rest are still stuck.
    await b.let(0)
    expect(b.page.failed).toBe(false)
    b.type({ markdown: MORE })
    await b.later(5500)
    expect(b.page.failed).toBe(false)
    await b.later(1000)
    expect(b.page.failed).toBe(true)
    expect(unsaved.all().map((u) => [u.markdown, unsaved.said(u)])).toEqual([[MORE, true]])
    await b.let(1)
    expect(b.page.failed).toBe(false)
    expect(await b.text()).toBe(MORE)
  })

  it('with another behind it, that stored older words: the newest are tried again beside both, with nothing typed', async () => {
    const b = await openStuck()
    const { transaction } = b.through.store
    const hangs = b.store.transaction
    let answer = (): void => {}
    b.store.transaction = async (fn) => {
      const saved = await transaction(fn)
      await new Promise<void>((go) => {
        answer = go
      })
      return saved
    }
    b.type({ markdown: FIRST })
    await b.later(6500)
    b.store.transaction = hangs
    b.type({ markdown: MORE })
    await b.later(11_500)
    expect(b.waiting).toHaveLength(1)
    answer()
    await b.later(0)
    expect(b.page.failed).toBe(true)
    b.gate.hanging = false
    await b.later(10_000)
    expect(await b.text()).toBe(MORE)
    expect(b.page.failed).toBe(false)
  })

  it('and has the next try far off does not keep the writer waiting who asks for one: a tab hidden, or a moment kept', async () => {
    for (const ask of ['flush', 'keep'] as const) {
      const b = await openStuck()
      b.type({ markdown: FIRST })
      await b.later(120_000)
      const before = b.waiting.length
      void b.saving[ask]()
      await b.later(0)
      expect(b.waiting.length).toBe(before + 1)
      vi.useRealTimers()
    }
  })

  it('that stored older words leaves the newer ones to be put aside as the tab closes', async () => {
    const b = await openStuck()
    const { transaction } = b.through.store
    let answer = (): void => {}
    b.store.transaction = async (fn) => {
      const saved = await transaction(fn)
      await new Promise<void>((go) => {
        answer = go
      })
      return saved
    }
    b.type({ markdown: FIRST })
    await b.later(6500)
    b.type({ markdown: MORE })
    answer()
    await b.later(0)
    b.saving.journal()
    expect(unsaved.all().map((u) => u.markdown)).toEqual([MORE])
  })

  it('after the page stored its words once more for others settled, takes the line away as it lands, like any', async () => {
    const b = await openStuck()
    unsaved.put('elsewhere', {
      piece: b.piece,
      pieceId: b.piece.id,
      sectionId: b.sectionId,
      name: 'x.md',
      markdown: `${WHOLE} Typed elsewhere.`,
      title: null,
      titles: {},
      from: [{ print: printOf(WHOLE) }],
    })
    const settle = () => settleAside({ deps: b.through, lock, holds: () => true }, [b.sectionId])
    b.gate.hanging = false
    expect(await b.saving.reshape(async () => undefined, settle)).toBe(false)
    b.gate.hanging = true
    b.type({ markdown: MORE })
    await b.later(6500)
    expect(b.page.failed).toBe(true)
    await b.let(0)
    expect(b.page.failed).toBe(false)
  })

  it('of a split refused, with nothing typed, writes nothing as it lands: the text typed since stays, and nothing is kept (F28)', async () => {
    const b = await openStuck()
    const split = b.saving.reshape(
      (w) => b.split(w),
      async () => {},
    )
    await b.later(2000)
    expect(await split).toBe(false)
    void b.saving.close()
    // The chapter opened again, and written on.
    await write(b.through, b.piece, b.sectionId, MORE)
    await b.let(0)
    expect(await b.text()).toBe(MORE)
    expect(await b.kept()).toEqual([])
  })

  it('landing after its page was split writes nothing over the new text, and keeps no moment', async () => {
    const b = await openStuck()
    b.type({ markdown: MORE })
    await b.later(7000)
    b.gate.hanging = false
    await b.later(10_000)
    expect(await b.text()).toBe(MORE)
    expect(await b.saving.reshape((w) => b.split(w))).toBe(true)
    const split = await b.texts()
    // The page shows the first part by now.
    b.page.held = { ...b.page.held, markdown: 'Something else on the page.' }
    await b.let(0)
    expect(await b.texts()).toEqual(split)
    expect(await b.kept()).toEqual([])
  })

  describe('and the line that says both were kept', () => {
    beforeEach(() => toSay.done(toSay.all()))
    const notes = () => toSay.all().map((n) => n.what)

    /** Its saves land at once from here on, and what each answers waits. */
    function answersWait(b: Awaited<ReturnType<typeof openStuck>>) {
      const answers: (() => void)[] = []
      b.store.transaction = async (fn) => {
        const answer = await b.through.store.transaction(fn)
        await new Promise<void>((go) => answers.push(go))
        return answer
      }
      return async (which: number) => {
        answers[which]!()
        await b.later(0)
      }
    }

    it('is never brought up by the page’s own earlier tries, in whatever order they land and answer', async () => {
      const b = await openStuck()
      const answer = answersWait(b)
      b.type({ markdown: FIRST })
      await b.later(6500)
      b.type({ markdown: MORE })
      await b.later(12_000)
      b.type({ markdown: `${MORE} And on.` })
      await b.later(20_000)
      await answer(1)
      await answer(2)
      await answer(0)
      await b.later(60_000)
      expect(await b.text()).toBe(`${MORE} And on.`)
      expect(notes()).toEqual([])
    })

    it('is said when the try that wrote over other words answers after a newer one', async () => {
      const b = await openStuck()
      await write(b.through, b.piece, b.sectionId, 'From elsewhere.')
      const answer = answersWait(b)
      b.type({ markdown: FIRST })
      await b.later(6500)
      b.type({ markdown: MORE })
      await b.later(12_000)
      expect(await b.kept()).toEqual(['From elsewhere.'])
      await answer(1)
      await answer(0)
      expect(notes()).toEqual(['kept'])
    })

    it.each([
      ['as they landed', [0, 1]],
      ['the other way round', [1, 0]],
    ])('is said once for the same words, though several tries land that kept them, and answer %s', async (_, order) => {
      const b = await openStuck()
      const answers: (() => void)[] = []
      const hangs = b.store.transaction
      b.store.transaction = async (fn) => {
        const answer = await hangs(fn)
        await new Promise<void>((go) => answers.push(go))
        return answer
      }
      b.type({ markdown: FIRST })
      await b.later(13_000)
      expect(b.waiting).toHaveLength(2)
      b.page.readOnly = true
      await write(b.through, b.piece, b.sectionId, 'From the other window.')
      await b.let(0)
      await b.let(1)
      expect(answers).toHaveLength(2)
      let said = 0
      for (const which of order) {
        answers[which]!()
        await b.later(0)
        said += notes().length
        // A page says it.
        toSay.done(toSay.all())
      }
      expect(said).toBe(1)
      expect(await b.kept()).toEqual([FIRST])
    })
  })

  it('puts its words aside under the name of the file they would make, for an entry damaged since (F14)', async () => {
    const b = await openStuck()
    b.type({ markdown: FIRST, title: 'The ferry', bookTitle: 'The harbour' })
    await b.later(1000)
    expect(unsaved.all()[0]!.name).toBe('The harbour, The ferry.md')
    expect(copyOf({ ...unsaved.all()[0]!, odd: true }).name).toBe('The harbour, The ferry.md')
  })

  it('refused in the end, after a newer try landed, says nothing', async () => {
    const b = await openStuck()
    b.type({ markdown: FIRST })
    await b.later(7000)
    b.gate.hanging = false
    await b.later(10_000)
    expect(b.page.failed).toBe(false)
    await b.let(0, 'refuse')
    await b.later(10_000)
    expect(b.page.failed).toBe(false)
    expect(await b.text()).toBe(FIRST)
  })

  it('on a page closed meanwhile counts as refused by the same 5 seconds, and the page is not done closing while it may still land', async () => {
    const b = await openStuck()
    b.type({ markdown: FIRST })
    await b.later(1000)
    let closed = false
    void b.saving.close().then(() => {
      closed = true
    })
    await b.later(4900)
    expect(unsaved.all().map(unsaved.said)).toEqual([false])
    b.gate.hanging = false
    await b.later(200)
    expect(unsaved.all().map((u) => [u.markdown, unsaved.said(u)])).toEqual([[FIRST, true]])
    await b.later(60_000)
    expect(closed).toBe(false)
    await b.let(0)
    await b.later(1000)
    expect(closed).toBe(true)
    expect(await b.text()).toBe(FIRST)
    expect(unsaved.all()).toEqual([])
  })

  it('on a page closed meanwhile, whose words were settled since, puts them aside no second time', async () => {
    const b = await openStuck()
    b.type({ markdown: FIRST })
    await b.later(1000)
    void b.saving.close()
    void settleAside({ deps: b.through, lock })
    await b.later(100)
    expect(await b.text()).toBe(FIRST)
    expect(unsaved.all()).toEqual([])
    await b.later(10_000)
    expect(unsaved.all()).toEqual([])
  })

  it('landing after a split of the words stored since writes nothing', async () => {
    const b = await openStuck()
    b.type({ markdown: FIRST })
    await b.later(14_000)
    expect(b.waiting).toHaveLength(2)
    // The older of two lands, with the newest words; the other is still stuck as the chapter is split.
    await b.let(0)
    b.gate.hanging = false
    await b.later(5000)
    const done = b.saving.reshape((whole) =>
      startChapterAt(b.through, b.piece.id, {
        sectionId: b.sectionId,
        whole,
        before: BEFORE,
        after: whole.slice(BEFORE.length),
        title: '',
        newSectionId: 'new',
      }),
    )
    await b.later(2000)
    expect(await done).toBe(true)
    await b.let(1)
    await b.later(30_000)
    expect(await b.text()).toBe(BEFORE)
    expect(await b.kept()).toEqual([])
  })

  it('carrying an older name does not end over one given elsewhere, on the page open or closed since', async () => {
    for (const close of [false, true]) {
      const b = await openStuck()
      b.type({ bookTitle: 'Typed first' })
      await b.later(7000)
      b.page.held = { ...b.page.held, bookTitle: 'Given' }
      b.gate.hanging = false
      await rename(b.through, b.piece, 'Given')
      b.saving.named('Given')
      await b.later(1000)
      if (close) void b.saving.close()
      await b.let(0)
      await b.later(20_000)
      expect((await storedPiece(b.through, b.piece.id))?.title).toBe('Given')
      forgetAside()
    }
  })

  it('stores the name typed last, with the words, whichever of several lands first', async () => {
    for (const first of [0, 1]) {
      const b = await openStuck()
      const names = (title: string, markdown: string): void => {
        b.saving.nameTyped(title)
        b.type({ bookTitle: title, markdown })
      }
      names('Typed first', FIRST)
      await b.later(12_000)
      names('Typed last', MORE)
      expect(b.waiting.length).toBeGreaterThan(1)
      await b.let(first)
      expect(await storedPiece(b.through, b.piece.id)).toMatchObject({ title: 'Typed last' })
      expect(await b.text()).toBe(MORE)
      await b.let(1 - first)
      await b.later(20_000)
      expect((await storedPiece(b.through, b.piece.id))?.title).toBe('Typed last')
      expect(await b.kept()).toEqual([])
      forgetAside()
    }
  })

  it.each(['closes', 'loses the piece'] as const)(
    'landing late, leaves a name waiting that it was asked too early to store, though the page %s first',
    async (how) => {
      const b = await openStuck()
      b.saving.nameTyped('Typed here')
      b.type({ bookTitle: 'Typed here', markdown: FIRST })
      await b.later(12_000)
      expect(b.waiting).toHaveLength(2)
      // From another page, and not heard of here: the second save finds it.
      await rename(b.through, b.piece, 'From another page')
      await b.let(1)
      expect(unsaved.of(b.sectionId)).toMatchObject([{ bookTitle: 'Typed here', nameFrom: ['From another page'] }])
      let closed: Promise<void> | undefined
      if (how === 'closes') closed = b.saving.close()
      else {
        b.page.readOnly = true
        b.saving.lost()
      }
      await b.let(0)
      if (how === 'closes') expect(unsaved.of(b.sectionId)).toMatchObject([{ bookTitle: 'Typed here' }])
      // Its last save, or whoever holds the piece now, stores it.
      b.gate.hanging = false
      for (const w of b.waiting.slice(2)) w.go()
      await b.later(20_000)
      await closed
      if (how === 'loses the piece') {
        await settleAside({
          deps: b.through,
          lock: { hold: async () => ({ release() {}, lost: new Promise(() => {}) }), take: async () => ({ release() {}, lost: new Promise(() => {}) }) },
          holds: () => true,
        })
      }
      expect((await storedPiece(b.through, b.piece.id))?.title).toBe('Typed here')
      expect(unsaved.all()).toEqual([])
      expect(await b.kept()).toEqual([])
    },
  )

  it('that kept other words says so though its answer comes last, after the same words were stored again', async () => {
    const b = await openStuck()
    b.gate.hanging = false
    const { transaction } = b.store
    let answer = (): void => {}
    b.store.transaction = async (fn) => {
      b.store.transaction = transaction
      const answered = await transaction(fn)
      await new Promise<void>((go) => {
        answer = go
      })
      return answered
    }
    await write(b.through, b.piece, b.sectionId, 'From another window.')
    b.type({ markdown: FIRST })
    await b.later(1000)
    expect(await b.kept()).toEqual(['From another window.'])
    for (const markdown of [MORE, FIRST]) {
      b.type({ markdown })
      await b.later(12_000)
      expect(await b.text()).toBe(markdown)
    }
    expect(toSay.all()).toEqual([])
    answer()
    await b.later(0)
    expect(toSay.all()).toMatchObject([{ sectionId: b.sectionId, what: 'kept' }])
  })

  it('goes over no name it had not heard of, however many are under way', async () => {
    const b = await openStuck()
    b.saving.nameTyped('Typed')
    b.type({ bookTitle: 'Typed', markdown: FIRST })
    await b.later(12_000)
    expect(b.waiting.length).toBeGreaterThan(1)
    // Given in another window, and not heard of here yet: each save asked before the page found it leaves it.
    await rename(b.through, b.piece, 'Given')
    await b.let(0)
    expect(await b.text()).toBe(FIRST)
    expect((await storedPiece(b.through, b.piece.id))?.title).toBe('Given')
    await b.let(1)
    expect((await storedPiece(b.through, b.piece.id))?.title).toBe('Given')
    // Heard of now: it stays, whatever else is saved.
    b.page.held = { ...b.page.held, bookTitle: 'Given' }
    b.saving.named('Given')
    b.gate.hanging = false
    b.type({ markdown: MORE })
    await b.later(20_000)
    expect(await b.text()).toBe(MORE)
    expect((await storedPiece(b.through, b.piece.id))?.title).toBe('Given')
  })
})

describe('a page that closes', () => {
  // Read from a file with more blank lines than the page keeps: the text looks changed, though nobody typed.
  const READ = WHOLE.replace('. ', '.\n\n')

  it('puts nothing aside when nobody typed, however its text reads, and leaves older words waiting', async () => {
    const { page, saving, sectionId, texts } = await openBook()
    page.held = { ...page.held, markdown: READ }
    await saving.close()
    expect(unsaved.all()).toEqual([])

    const again = await openBook()
    again.page.held = { ...again.page.held, markdown: READ }
    leftByVersionBefore({ piece: again.piece, sectionId, markdown: 'Older words.' })
    await again.saving.close()
    expect(unsaved.of(sectionId)[0]?.markdown).toBe('Older words.')
    expect(await texts()).toEqual([WHOLE])
  })

  it('puts nothing aside once what was typed is stored', async () => {
    const { page, saving } = await openBook()
    page.held = { ...page.held, markdown: `${WHOLE} Typed.` }
    saving.touch()
    await saving.flush()
    // Read again, it differs from what is stored, as an imported text does.
    page.held = { ...page.held, markdown: `${WHOLE} Typed.\n` }
    await saving.close()
    expect(unsaved.all()).toEqual([])
  })

  it.each(['waiting', 'running', 'refused'])('puts its words aside while the save of them is %s', async (how) => {
    const { store, page, saving, sectionId, texts } = await openBook()
    const typed = `${WHOLE} Typed.`
    page.held = { ...page.held, markdown: typed }
    if (how === 'refused') store.failNext(new Error('full'))
    saving.touch()
    if (how === 'refused') await saving.flush().catch(() => {})
    const under = how === 'running' ? saving.flush() : undefined
    const closed = saving.close()
    expect(unsaved.of(sectionId)[0]?.markdown).toBe(typed)
    // They go once it lands.
    await Promise.all([under, closed])
    expect(await texts()).toEqual([typed])
    expect(unsaved.all()).toEqual([])
  })
})
