import { afterEach, describe, expect, it, vi } from 'vitest'
import { memoryStore } from '../../adapters/memory-store'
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
import type { Store } from '../../domain/ports'
import { replayJournal } from '../app/replay'
import { closingAfter, settledWithin } from '../app/settled'
import { names } from '../stores/names'
import { unsaved } from '../stores/unsaved'
import { keptFor } from './fields'
import { createSaving, type Held } from './saving'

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
    },
    closing: () => Promise.resolve(),
  })
  const split = (whole: string, after = AFTER): Promise<Piece> =>
    startChapterAt(deps, piece.id, { sectionId, whole, before: BEFORE, after, title: '', newSectionId: 'new' })
  const texts = async () => (await openPiece(deps, piece.id))!.sections.map((c) => c.content)
  return { deps, store, piece, sectionId, page, saving, split, texts }
}

afterEach(() => {
  for (const u of unsaved.all()) unsaved.saved(u.sectionId)
  vi.useRealTimers()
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

  it('words left in the unsaved journal after such a renaming return on their day', async () => {
    const deps = journalDeps()
    const journal = newPiece(deps, 'journal', 'en')
    const later = withDay(deps, journal, '2026-10-28')
    await write(deps, later.piece, later.sectionId, 'A later day.')
    const o = openDay((await openPiece(deps, journal.id))!.piece, deps, '2026-10-04')
    await named(o, 'Dream journal')
    o.page.held = { ...o.page.held, markdown: 'Held when the page hid.' }
    o.saving.journal()
    await replayJournal(deps, { hold: async () => ({ release() {} }) } as never)
    const found = (await openPiece(deps, journal.id))!
    expect(found.piece.sections.map((s) => s.title)).toEqual(['2026-10-04', '2026-10-28'])
    expect(found.sections[0]!.content).toBe('Held when the page hid.')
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
    expect(unsaved.get(b.sectionId)).toBeUndefined()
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
    expect(unsaved.get(b.sectionId)).toBeUndefined()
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

  it('an older journal entry for the chapter does not bring the moved words back, even from the same instant', async () => {
    const b = await openBook()
    await b.saving.reshape((w) => b.split(w))
    // Kept at the very time the split was stored (the test's clock).
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    unsaved.keep({ piece: b.piece, pieceId: b.piece.id, sectionId: b.sectionId, name: 'x.md', markdown: WHOLE, title: null })
    now.mockRestore()
    await replayJournal(b.deps, {
      hold: async () => ({ release() {}, lost: new Promise(() => {}) }),
      take: async () => ({ release() {}, lost: new Promise(() => {}) }),
    })
    expect(await b.texts()).toEqual([BEFORE, AFTER])
  })

  it('words kept earlier that differ stay for Save a copy, and do not replay over it', async () => {
    const b = await openBook()
    const now = vi.spyOn(Date, 'now').mockReturnValue(999_000)
    unsaved.keep({ piece: b.piece, pieceId: b.piece.id, sectionId: b.sectionId, name: 'x.md', markdown: 'Overtaken words.', title: null })
    now.mockRestore()
    await b.saving.reshape((w) => b.split(w))
    expect(unsaved.get(b.sectionId)?.markdown).toBe('Overtaken words.')
    await replayJournal(b.deps, {
      hold: async () => ({ release() {}, lost: new Promise(() => {}) }),
      take: async () => ({ release() {}, lost: new Promise(() => {}) }),
    })
    expect(await b.texts()).toEqual([BEFORE, AFTER])
    expect(unsaved.get(b.sectionId)?.markdown).toBe('Overtaken words.')
  })

  it('if the words cannot be stored, it does not run, and they go to the journal', async () => {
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
    expect(unsaved.get(b.sectionId)?.markdown).toBe(`${WHOLE} Not stored.`)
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
    const page = { held: { markdown: AFTER, title: '', bookTitle: null, subtitle: null } as Held }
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
      onFailed: () => {},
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
  const replay = (b: Awaited<ReturnType<typeof openSplit>>) =>
    replayJournal(b.deps, {
      hold: async () => ({ release() {}, lost: new Promise(() => {}) }),
      take: async () => ({ release() {}, lost: new Promise(() => {}) }),
    })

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

  it('words kept earlier, for either chapter, do not replay over it or put the chapter back', async () => {
    const b = await openSplit()
    const now = vi.spyOn(Date, 'now').mockReturnValue(999_000)
    unsaved.keep({ piece: b.piece, pieceId: b.piece.id, sectionId: b.sectionId, name: 'x.md', markdown: 'Overtaken words.', title: null })
    const draft = { ...b.piece, sections: [...b.piece.sections, { sectionId: 'new', title: '' }] }
    unsaved.keep({ piece: draft, pieceId: b.piece.id, sectionId: 'new', name: 'x.md', markdown: 'Overtaken too.', title: null })
    now.mockRestore()
    await b.saving.reshape(b.rejoin)
    await replay(b)
    expect(await b.texts()).toEqual([WHOLE])
    expect(unsaved.get(b.sectionId)?.markdown).toBe('Overtaken words.')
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
      const page = { held: held(markdown, '') }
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
        onFailed: () => {},
        closing,
      })
      return { page, saving }
    }
    const rejoin = (whole: string) => async (): Promise<Piece> =>
      (
        await rejoinChapter(deps, piece.id, {
          sectionId: 'new',
          into: first,
          whole,
          keptAt: unsaved.get(first)?.at,
          seam: { front: 'inside', ending: BEFORE, raw: false, escaped: false },
        })
      ).piece
    const texts = async () => (await openPiece(deps, piece.id))!.sections.map((c) => c.content)
    return { deps, raw, store, piece, first, pageOn, rejoin, texts }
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

  it('words a failed closing save left in the journal are not lost to a rejoin: it is refused, and they open with the chapter', async () => {
    const b = await twoPages()
    const left = b.pageOn(b.first, BEFORE, () => Promise.resolve())
    left.page.held = held(`${BEFORE} Typed.`, '')
    left.saving.touch()
    b.raw.failNext(new Error('The disk is full.'))
    const closing = left.saving.close()
    const here = b.pageOn('new', AFTER, () => closing)

    expect(await here.saving.reshape(b.rejoin(AFTER))).toBe(false)
    expect(await b.texts()).toEqual([BEFORE, AFTER])

    const { sections, piece } = (await openPiece(b.deps, b.piece.id))!
    const opened = { piece, sectionId: b.first, content: sections[0]!.content, updatedAt: sections[0]!.updatedAt, readAt: 1 }
    expect(keptFor(opened)?.markdown).toBe(`${BEFORE} Typed.`)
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
    expect(unsaved.get(b.sectionId)).toBeUndefined()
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

  it('a save that fails first leaves the chapter in the book and the words kept', async () => {
    const b = await openOnEmptied()
    b.page.held = { ...b.page.held, markdown: 'Not stored.' }
    const { store } = b.deps
    const { transaction } = store
    store.transaction = () => Promise.reject(new Error('The disk is full.'))
    expect(await b.saving.reshape(b.remove('Not stored.'))).toBe(false)
    store.transaction = transaction
    expect(await b.chapters()).toContain(b.sectionId)
    expect(unsaved.get(b.sectionId)?.markdown).toBe('Not stored.')
    await b.saving.close()
  })
})

describe('a name given elsewhere while the page is open', () => {
  it('is no change of the page, and is stored after a save under way with an older one', async () => {
    vi.useFakeTimers()
    const { deps, piece, page, saving } = await openBook()
    page.held = { ...page.held, bookTitle: 'Typed first' }
    saving.touch()
    const under = saving.flush()
    page.held = { ...page.held, bookTitle: 'Given' }
    saving.named('Given')
    await vi.runAllTimersAsync()
    await under
    await vi.runAllTimersAsync()
    expect((await storedPiece(deps, piece.id))?.title).toBe('Given')
    expect(unsaved.all()).toEqual([])
  })

  it('is stored again when this page had saved an older one over it', async () => {
    vi.useFakeTimers()
    const { deps, piece, page, saving } = await openBook()
    // Stored from the other window, then this page's save lands before it hears of that.
    await rename(deps, piece, 'Given')
    page.held = { ...page.held, bookTitle: 'Typed first' }
    saving.touch()
    await vi.runAllTimersAsync()
    page.held = { ...page.held, bookTitle: 'Given' }
    saving.named('Given')
    await vi.runAllTimersAsync()
    expect((await storedPiece(deps, piece.id))?.title).toBe('Given')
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
    saving.nameInDoubt()
    saving.touch()
    await vi.runAllTimersAsync()
    saving.journal()
    await saving.flush()
    await saving.close()
    expect(unsaved.all()).toEqual([])
    expect(await texts()).toEqual([WHOLE])
  })

  it('writes the name alone, never the text, and takes no moment', async () => {
    vi.useFakeTimers()
    const { deps, piece, page, saving, texts } = await openBook()
    await rename(deps, piece, 'Older')
    const before = await deps.store.transaction((tx) => tx.outlinesOf(piece.id))
    page.held = { ...page.held, markdown: READ, bookTitle: 'Given' }
    saving.named('Given')
    await vi.runAllTimersAsync()
    expect((await storedPiece(deps, piece.id))?.title).toBe('Given')
    expect(await texts()).toEqual([WHOLE])
    expect(await deps.store.transaction((tx) => tx.outlinesOf(piece.id))).toEqual(before)
    expect(unsaved.all()).toEqual([])
  })

  it('is kept when storage refuses it', async () => {
    vi.useFakeTimers()
    const { store, piece, page, saving } = await openBook()
    page.held = { ...page.held, bookTitle: 'Given' }
    store.failNext(new Error('full'))
    saving.named('Given')
    await vi.runAllTimersAsync()
    expect(names.all()).toMatchObject([{ title: 'Given' }])
    expect(names.all()[0]!.piece.id).toBe(piece.id)
    names.stored(names.all()[0]!)
  })
})

describe('words typed just before another window took the piece', () => {
  it('are put aside, dated when they were typed, so they never go over what that window wrote since', async () => {
    vi.useFakeTimers()
    const { page, saving, sectionId } = await openBook()
    const typed = Date.now()
    page.held = { ...page.held, markdown: `${WHOLE} Last words.` }
    saving.touch()
    page.readOnly = true
    // The window was asleep: its save runs long after.
    vi.setSystemTime(typed + 60_000)
    await saving.flush()
    expect(unsaved.get(sectionId)).toMatchObject({ markdown: `${WHOLE} Last words.`, at: typed })
    // Once: a copy saved, they do not come back.
    unsaved.saved(sectionId)
    await saving.close()
    expect(unsaved.all()).toEqual([])
  })
})

describe('a save that hangs while another window takes the piece', () => {
  const lock = { hold: async () => ({ release() {} }) } as never

  /** A page whose next transaction, the save's own, hangs until `settle`. The clock is the real one, as fake timers have it. */
  async function hanging() {
    vi.useFakeTimers()
    const b = await openBook()
    b.deps.clock.now = () => Date.now()
    const { transaction } = b.store
    let settle!: (error?: Error) => void
    const hang = new Promise<void>((done, fail) => {
      settle = (error) => (error ? fail(error) : done())
    })
    b.store.transaction = async (fn) => {
      b.store.transaction = transaction
      await hang
      return transaction(fn)
    }
    const others = async (): Promise<void> => {
      vi.advanceTimersByTime(500)
      b.page.readOnly = true
      await write(b.deps, b.piece, b.sectionId, 'Written since.')
      vi.advanceTimersByTime(500)
    }
    return { ...b, settle, others }
  }

  for (const closed of [false, true])
    it(`and then fails, keeps its words without putting them over that window’s${closed ? ', the page closed' : ''}`, async () => {
      const { deps, page, saving, settle, others, sectionId, texts } = await hanging()
      page.held = { ...page.held, markdown: `${WHOLE} Last words.` }
      saving.touch()
      const under = closed ? saving.close() : saving.flush()
      await others()
      // A closed page never hears that another window has the piece.
      if (closed) page.readOnly = false
      settle(new Error('full'))
      await under
      expect(unsaved.get(sectionId)?.markdown).toBe(`${WHOLE} Last words.`)
      // A crash here, and the next launch.
      await replayJournal(deps, lock)
      expect(await texts()).toEqual(['Written since.'])
      expect(unsaved.get(sectionId)?.markdown).toBe(`${WHOLE} Last words.`)
    })

  it('does not then store a name given meanwhile over a newer one from that window', async () => {
    const { deps, piece, page, saving, settle, others } = await hanging()
    page.held = { ...page.held, markdown: `${WHOLE} Last words.` }
    saving.touch()
    const under = saving.flush()
    page.held = { ...page.held, bookTitle: 'Given' }
    saving.named('Given')
    await others()
    await rename(deps, piece, 'Newer')
    settle()
    await under
    await vi.runAllTimersAsync()
    expect((await storedPiece(deps, piece.id))?.title).toBe('Newer')
    expect(names.all()).toEqual([])
  })
})

it('a title refused right after the words with it were stored returns at the next launch', async () => {
  vi.useFakeTimers()
  const { deps, store, piece, page, saving, sectionId } = await openBook()
  deps.clock.now = () => Date.now()
  page.held = { ...page.held, markdown: `${WHOLE} More.`, title: 'Two' }
  const { transaction } = store
  store.transaction = async (fn) => {
    vi.advanceTimersByTime(5)
    const done = await transaction(fn)
    store.failNext(new Error('full'))
    store.transaction = transaction
    return done
  }
  saving.touch()
  await saving.flush()
  expect(unsaved.get(sectionId)).toMatchObject({ title: 'Two' })
  await replayJournal(deps, { hold: async () => ({ release() {} }) } as never)
  const open = (await openPiece(deps, piece.id))!
  expect(open.sections[0]!.title).toBe('Two')
  expect(unsaved.all()).toEqual([])
})

describe('a save that fails at a later step', () => {
  const lock = { hold: async () => ({ release() {} }) } as never

  /** The save's transaction number `step` is done, then `meanwhile` runs before this window goes on; the next one fails. */
  async function failingAfter(step: number, meanwhile: (b: Awaited<ReturnType<typeof openBook>>) => Promise<unknown>) {
    vi.useFakeTimers()
    const b = await openBook()
    b.deps.clock.now = () => Date.now()
    const { transaction } = b.store
    let n = 0
    b.store.transaction = async (fn) => {
      vi.advanceTimersByTime(5)
      const done = await transaction(fn)
      if (++n === step) {
        b.store.transaction = transaction
        vi.advanceTimersByTime(500)
        await meanwhile(b)
        vi.advanceTimersByTime(500)
        b.store.failNext(new Error('full'))
      }
      return done
    }
    return b
  }

  it('does not put its words over those another window wrote while this one slept', async () => {
    const { deps, page, saving, sectionId, texts } = await failingAfter(1, async (b) => {
      b.page.readOnly = true
      await write(b.deps, b.piece, b.sectionId, 'Written since.')
    })
    page.held = { ...page.held, markdown: `${WHOLE} More.`, title: 'Two' }
    saving.touch()
    await saving.flush()
    await replayJournal(deps, lock)
    expect(await texts()).toEqual(['Written since.'])
    expect(unsaved.get(sectionId)?.markdown).toBe(`${WHOLE} More.`)
  })

  for (const [when, step] of [
    ['right after its words', 1],
    ['after its chapter title', 2],
  ] as const)
    it(`keeps a title and a subtitle, the book renamed ${when}`, async () => {
      const { deps, piece, page, saving } = await failingAfter(step, (b) => rename(b.deps, b.piece, 'Renamed'))
      page.held = { ...page.held, markdown: `${WHOLE} More.`, title: 'Two', subtitle: 'A novel' }
      saving.touch()
      await saving.flush()
      await replayJournal(deps, lock)
      const open = (await openPiece(deps, piece.id))!
      expect([open.piece.title, open.piece.subtitle, open.sections[0]!.title]).toEqual(['Renamed', 'A novel', 'Two'])
      expect(unsaved.all()).toEqual([])
    })

  it('keeps a title and a subtitle, the book renamed before its first step failed', async () => {
    vi.useFakeTimers()
    const { deps, store, piece, page, saving } = await openBook()
    deps.clock.now = () => Date.now()
    const { transaction } = store
    store.transaction = async () => {
      store.transaction = transaction
      vi.advanceTimersByTime(500)
      await rename(deps, piece, 'Renamed')
      vi.advanceTimersByTime(500)
      throw new Error('full')
    }
    page.held = { ...page.held, markdown: `${WHOLE} More.`, title: 'Two', subtitle: 'A novel' }
    saving.touch()
    await saving.flush()
    await replayJournal(deps, lock)
    const open = (await openPiece(deps, piece.id))!
    expect([open.piece.title, open.piece.subtitle, open.sections[0]!.title]).toEqual(['Renamed', 'A novel', 'Two'])
    expect(open.sections[0]!.content).toBe(`${WHOLE} More.`)
  })
})
