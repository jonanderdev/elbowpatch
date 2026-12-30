import { afterEach, describe, expect, it, vi } from 'vitest'
import { memoryStore } from '../../adapters/memory-store'
import { momentsOf } from '../../domain/lookBack'
import { newPiece, openPiece, rename, takeMoment, withDay, write } from '../../domain/pieces'
import type { Store, WriterLock } from '../../domain/ports'
import { thin } from '../../domain/thinning'
import { closeUndo, keepUndo, takeUndo } from '../../page/undoMemory'
import { startsFrom } from '../page/fields'
import { createSaving, type Saving } from '../page/saving'
import { forgetAside, leftByVersionBefore, ownStorage } from '../stores/testAside'
import { unsaved } from '../stores/unsaved'
import { type BringBackSeams, bringSectionBack, NotBroughtBack } from './bringBack'
import { settleAside } from './settle'

ownStorage()
/** A window that holds the piece, as the one that brings a section back does. */
const holding = { hold: async () => ({ release() {}, lost: new Promise<void>(() => {}) }) } as unknown as WriterLock
const settling = (deps: Parameters<typeof settleAside>[0]['deps']) => (sectionIds: string[]) =>
  settleAside({ deps, lock: holding, holds: () => true }, sectionIds)

const MIN = 60_000
const DAY = 86_400_000
const START = Date.UTC(2026, 9, 1)

afterEach(() => {
  forgetAside()
  vi.useRealTimers()
})

/** A store that can hold a transaction until it is let go, or refuse to write a version. */
function unreliable(store: Store) {
  let waiting: Promise<void> | undefined
  const state = { refuseVersions: false }
  const wrapped: Store = {
    transaction(fn) {
      const wait = waiting
      waiting = undefined
      const run = (): ReturnType<Store['transaction']> =>
        store.transaction((tx) =>
          fn({
            ...tx,
            putVersion: (v) => {
              if (state.refuseVersions) throw new Error('disk full')
              return tx.putVersion(v)
            },
          }),
        )
      return wait ? wait.then(run) : run()
    },
  } as Store
  return {
    store: wrapped,
    state,
    /** The next transaction waits for the returned function. */
    stallNext(): () => void {
      let go = (): void => {}
      waiting = new Promise((r) => {
        go = r
      })
      return go
    },
  }
}

/** An essay written as `one` then `two`, a minute apart, with a page open on `two`. Time is the real clock, which the journal stamps by. */
async function setup() {
  vi.useFakeTimers({ now: START, toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  let n = 0
  const raw = unreliable(memoryStore())
  const deps = { store: raw.store, clock: { now: () => Date.now() }, ids: { next: () => `id${++n}` } }
  const piece = newPiece(deps, 'essay', 'en')
  const sectionId = piece.sections[0]!.sectionId
  await rename(deps, piece, 'Salt')
  for (const text of ['one', 'two']) {
    vi.setSystemTime(Date.now() + MIN)
    await write(deps, piece, sectionId, text)
    await takeMoment(deps, piece.id)
  }
  vi.setSystemTime(Date.now() + MIN)
  const lock = { writes: true }

  /** A page opened on the section as it is stored now: what App does, and so a page that is closed and opened anew. */
  async function pageOpen() {
    const found = (await openPiece(deps, piece.id))!
    const content = found.sections[0]!.content
    const page = { markdown: content, failed: false }
    const saving: Saving = createSaving({
      deps,
      piece: found.piece,
      sectionId,
      stored: { markdown: content, title: 'Salt', bookTitle: '', subtitle: '' },
      read: () => ({ markdown: page.markdown, title: 'Salt', bookTitle: null, subtitle: null }),
      readOnly: () => false,
      place: () => undefined,
      pages: () => null,
      onStored: () => {},
      onFailed: (failed) => {
        page.failed = failed
      },
      closing: () => Promise.resolve(),
    })
    const seams: BringBackSeams = {
      deps,
      pieceId: piece.id,
      pageSectionId: sectionId,
      reshape: () => saving.reshape,
      writes: () => lock.writes,
      settle: settling(deps),
    }
    return { page, saving, seams }
  }
  const at = async (content: string) => {
    const m = (await momentsOf(deps, piece.id, sectionId)).find((x) => x.content === content)!
    return { sectionId, at: m.at, content: m.content }
  }
  const versions = async () => (await deps.store.transaction((tx) => tx.versionsOf(sectionId))).sort((a, b) => a.seq - b.seq)
  const stored = async () => (await openPiece(deps, piece.id))!.sections[0]!.content
  const dump = () =>
    deps.store.transaction(async (tx) => ({
      working: await tx.working(sectionId),
      versions: await tx.versionsOf(sectionId),
      outlines: await tx.outlinesOf(piece.id),
      piece: await tx.piece(piece.id),
    }))
  return { deps, raw, piece, sectionId, lock, pageOpen, at, versions, stored, dump }
}

describe('bringing an essay back through the page that holds it', () => {
  it('over words settled under its page in a round before, brings it back, and has those as a moment (F30)', async () => {
    const s = await setup()
    const { saving, seams } = await s.pageOpen()
    const [first] = (await momentsOf(s.deps, s.piece.id, s.sectionId)).slice(-1)
    await write(s.deps, s.piece, s.sectionId, 'Typed elsewhere.')
    const back = await bringSectionBack(seams, { sectionId: s.sectionId, at: first!.at, content: first!.content })
    expect(back?.content).toBe(first!.content)
    await saving.close()
    expect(await s.stored()).toBe(first!.content)
    expect((await s.versions()).map((v) => v.content)).toContain('Typed elsewhere.')
  })

  it('keeps words typed just before in the replaced moment, and the page closing afterwards writes nothing over what came back', async () => {
    const s = await setup()
    const { page, saving, seams } = await s.pageOpen()
    // Typed, and the save has not run: only the page holds these words.
    page.markdown = 'two, and typed just now'
    saving.touch()

    const done = await bringSectionBack(seams, await s.at('one'))

    expect(done).toMatchObject({ content: 'one', changed: true })
    expect(await s.stored()).toBe('one')
    const replaced = (await s.versions()).find((v) => v.beforeBringBack)
    expect(replaced?.content).toBe('two, and typed just now')
    // The page unmounts, still holding what it typed: its closing save, its place and its moment write nothing.
    await saving.close()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await s.stored()).toBe('one')
    expect((await openPiece(s.deps, s.piece.id))!.piece.place).toBeUndefined()
    expect((await s.versions()).map((v) => v.content)).toEqual(['one', 'two', 'two, and typed just now', 'one'])
  })

  it('waits for a save under way, and the old text still stands once that save has landed', async () => {
    const s = await setup()
    const { page, saving, seams } = await s.pageOpen()
    page.markdown = 'two, and typed just now'
    saving.touch()
    const release = s.raw.stallNext()
    await vi.advanceTimersByTimeAsync(1100)

    let finished = false
    const run = bringSectionBack(seams, await s.at('one')).then((r) => {
      finished = true
      return r
    })
    await vi.advanceTimersByTimeAsync(500)
    expect(finished).toBe(false)
    expect(await s.stored()).toBe('two')

    release()
    await vi.advanceTimersByTimeAsync(10)
    expect(await run).toMatchObject({ content: 'one', changed: true })
    expect(await s.stored()).toBe('one')
    expect((await s.versions()).find((v) => v.beforeBringBack)?.content).toBe('two, and typed just now')
    await saving.close()
    expect(await s.stored()).toBe('one')
  })

  it('is refused when a save is still running after the wait, writes nothing, and the page goes on saving', async () => {
    const s = await setup()
    const { page, saving, seams } = await s.pageOpen()
    page.markdown = 'two, and typed just now'
    saving.touch()
    const release = s.raw.stallNext()
    await vi.advanceTimersByTimeAsync(1100)

    const run = bringSectionBack(seams, await s.at('one')).then(
      () => 'brought',
      (e) => e,
    )
    await vi.advanceTimersByTimeAsync(2000)
    expect(await run).toBeInstanceOf(NotBroughtBack)
    release()
    await vi.advanceTimersByTimeAsync(10)
    // What the page typed is stored by its own save; nothing came back.
    expect(await s.stored()).toBe('two, and typed just now')
    expect((await s.versions()).some((v) => v.beforeBringBack)).toBe(false)
    expect(page.failed).toBe(false)
    page.markdown = 'two, and typed just now, and more'
    saving.touch()
    await vi.advanceTimersByTimeAsync(1100)
    expect(await s.stored()).toBe('two, and typed just now, and more')
  })

  it('leaves everything as it was when the transaction fails, and the page saves again without saying it failed', async () => {
    const s = await setup()
    const { page, saving, seams } = await s.pageOpen()
    page.markdown = 'two, and typed'
    saving.touch()
    await saving.flush()
    const before = await s.dump()
    s.raw.state.refuseVersions = true

    await expect(bringSectionBack(seams, await s.at('one'))).rejects.toBeInstanceOf(NotBroughtBack)

    s.raw.state.refuseVersions = false
    expect(await s.dump()).toEqual(before)
    expect(page.failed).toBe(false)
    page.markdown = 'two, and typed, and more'
    saving.touch()
    await vi.advanceTimersByTimeAsync(1100)
    expect(await s.stored()).toBe('two, and typed, and more')
  })

  it('refuses a moment on screen that thinning has taken in another window, and writes nothing', async () => {
    const s = await setup()
    const { seams } = await s.pageOpen()
    const request = await s.at('one')
    // Another window's launch thinned the moment away: what is stored at that time is no longer what was seen.
    await s.deps.store.transaction(async (tx) => {
      const [first] = (await tx.versionsOf(s.sectionId)).sort((a, b) => a.seq - b.seq)
      await tx.putVersion({ ...first!, content: 'something else' })
    })
    const before = await s.dump()
    await expect(bringSectionBack(seams, request)).rejects.toBeInstanceOf(NotBroughtBack)
    expect(await s.dump()).toEqual(before)
  })

  it('is refused, writing nothing, in a window that lost the piece to another while it ran', async () => {
    const s = await setup()
    const { seams } = await s.pageOpen()
    const request = await s.at('one')
    const before = await s.dump()
    s.lock.writes = false
    await expect(bringSectionBack(seams, request)).rejects.toBeInstanceOf(NotBroughtBack)
    expect(await s.dump()).toEqual(before)
  })

  it('run again on the page that reopened writes nothing more, and says nothing came back', async () => {
    const s = await setup()
    const request = await s.at('one')
    const first = await s.pageOpen()
    await bringSectionBack(first.seams, request)
    const after = await s.dump()
    vi.setSystemTime(Date.now() + MIN)

    const again = await s.pageOpen()
    expect(await bringSectionBack(again.seams, request)).toBeNull()
    expect(await s.dump()).toEqual(after)
    // The page goes on as before: it still saves.
    again.page.markdown = 'one, then more'
    again.saving.touch()
    await vi.advanceTimersByTimeAsync(1100)
    expect(await s.stored()).toBe('one, then more')
  })

  it('stays the current text after a reload, and its replaced text is never thinned', async () => {
    const s = await setup()
    const { page, saving, seams } = await s.pageOpen()
    page.markdown = 'two, and typed just now'
    saving.touch()
    await bringSectionBack(seams, await s.at('one'))
    await saving.close()
    vi.setSystemTime(Date.now() + 400 * DAY)
    await thin(s.deps)
    // A reload: nothing but what is stored.
    expect(await s.stored()).toBe('one')
    expect((await s.versions()).find((v) => v.beforeBringBack)?.content).toBe('two, and typed just now')
    const reopened = await s.pageOpen()
    expect(reopened.page.markdown).toBe('one')
  })

  it('ends the section’s undo for the session', async () => {
    const s = await setup()
    const { seams } = await s.pageOpen()
    const { EditorState } = await import('prosemirror-state')
    const { history } = await import('prosemirror-history')
    const { toDoc } = await import('../../page/schema')
    const { parse } = await import('../../domain/markdown')
    keepUndo(s.sectionId, EditorState.create({ doc: toDoc(parse('one')), plugins: [history()] }))
    await bringSectionBack(seams, await s.at('one'))
    expect(takeUndo(s.sectionId, 'one')).toBeUndefined()
  })
})

describe('words put aside, and what came back', () => {
  const kept = async (s: Awaited<ReturnType<typeof setup>>) => (await momentsOf(s.deps, s.piece.id, s.sectionId)).filter((m) => m.kept).map((m) => m.content)

  it('older words the version before left are settled first, as a kept moment, and never go over the text that came back', async () => {
    const s = await setup()
    // Left a moment ago, by the real clock, and since overtaken by what is stored.
    leftByVersionBefore({ piece: s.piece, sectionId: s.sectionId, markdown: 'two, and words a failed save kept' })
    vi.setSystemTime(Date.now() + MIN)
    await write(s.deps, s.piece, s.sectionId, 'two, and more')
    const { seams } = await s.pageOpen()
    const request = await s.at('one')
    // The clock went back, behind the entry and the stored copy.
    vi.setSystemTime(START - 10 * DAY)

    const done = await bringSectionBack(seams, request)

    expect(done?.content).toBe('one')
    expect(unsaved.all()).toEqual([])
    expect(await kept(s)).toEqual(['two, and words a failed save kept'])
    expect(startsFrom({ piece: s.piece, sectionId: s.sectionId, content: 'one', updatedAt: done!.updatedAt }, new Set())).toBeUndefined()
    expect(await s.stored()).toBe('one')
  })

  it('newer words that were not stored are settled first, so they are a moment before the text comes back over them', async () => {
    const s = await setup()
    const { page, seams } = await s.pageOpen()
    page.markdown = 'two'
    // A save that failed an instant ago left these words, which no moment holds.
    vi.setSystemTime(Date.now() + MIN)
    leftByVersionBefore({ piece: s.piece, sectionId: s.sectionId, markdown: 'two, and words a failed save kept' })

    const done = await bringSectionBack(seams, await s.at('one'))

    expect(done?.content).toBe('one')
    expect(unsaved.all()).toEqual([])
    expect((await momentsOf(s.deps, s.piece.id, s.sectionId)).map((m) => m.content)).toContain('two, and words a failed save kept')
  })

  it('an odd entry, which nothing will ever write from, does not refuse it, and stays (F2)', async () => {
    const s = await setup()
    const { seams } = await s.pageOpen()
    const raw = JSON.stringify({ piece: { id: s.piece.id }, sectionId: s.sectionId, name: 'Odd.md', markdown: 'Odd words.', title: null, at: Date.now() })
    localStorage.setItem(`elbowpatch.unsaved.${s.sectionId}`, raw)

    const done = await bringSectionBack(seams, await s.at('one'))

    expect(done?.content).toBe('one')
    expect(await s.stored()).toBe('one')
    expect(localStorage.getItem(`elbowpatch.unsaved.${s.sectionId}`)).toBe(raw)
    localStorage.removeItem(`elbowpatch.unsaved.${s.sectionId}`)
  })

  it('while they cannot be settled, it is refused, and they stay for the page to open with', async () => {
    const s = await setup()
    const { page, seams } = await s.pageOpen()
    page.markdown = 'two'
    vi.setSystemTime(Date.now() + MIN)
    leftByVersionBefore({ piece: s.piece, sectionId: s.sectionId, markdown: 'two, and words a failed save kept' })
    const before = await s.dump()
    s.raw.state.refuseVersions = true

    await expect(bringSectionBack(seams, await s.at('one'))).rejects.toBeInstanceOf(NotBroughtBack)

    s.raw.state.refuseVersions = false
    expect(await s.dump()).toEqual(before)
    expect(unsaved.of(s.sectionId)[0]?.markdown).toBe('two, and words a failed save kept')
    expect(unsaved.all().map(unsaved.said)).toEqual([true])
  })
})

/** A journal of two days, each written as `one` then `two` a minute apart, with a page open on the later day. */
async function journalSetup() {
  vi.useFakeTimers({ now: START, toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  let n = 0
  const deps = { store: memoryStore(), clock: { now: () => Date.now() }, ids: { next: () => `id${++n}` } }
  let piece = newPiece(deps, 'journal', 'en')
  const days: Record<string, string> = {}
  for (const day of ['2026-09-29', '2026-09-30']) {
    let sectionId: string
    ;({ piece, sectionId } = withDay(deps, piece, day))
    days[day] = sectionId
    for (const text of ['one', 'two']) {
      vi.setSystemTime(Date.now() + MIN)
      await write(deps, piece, sectionId, text)
      await takeMoment(deps, piece.id)
    }
  }
  vi.setSystemTime(Date.now() + MIN)
  const earlier = days['2026-09-29']!
  const later = days['2026-09-30']!
  const found = (await openPiece(deps, piece.id))!
  const page = { markdown: 'two', failed: false }
  const saving: Saving = createSaving({
    deps,
    piece: found.piece,
    sectionId: later,
    stored: { markdown: 'two', title: '', bookTitle: '', subtitle: '' },
    read: () => ({ markdown: page.markdown, title: null, bookTitle: null, subtitle: null }),
    readOnly: () => false,
    place: () => undefined,
    pages: () => null,
    onStored: () => {},
    onFailed: () => {},
    closing: () => Promise.resolve(),
  })
  const seams: BringBackSeams = { deps, pieceId: piece.id, pageSectionId: later, reshape: () => saving.reshape, writes: () => true, settle: settling(deps) }
  const at = async (sectionId: string, content: string) => {
    const m = (await momentsOf(deps, piece.id, sectionId)).find((x) => x.content === content)!
    return { sectionId, at: m.at, content }
  }
  const stored = async (sectionId: string) => (await openPiece(deps, piece.id))!.sections.find((s) => s.sectionId === sectionId)!.content
  return { deps, piece, earlier, later, saving, page, seams, at, stored }
}

describe('bringing a day back', () => {
  const editorState = async (text: string) => {
    const { EditorState } = await import('prosemirror-state')
    const { history } = await import('prosemirror-history')
    const { toDoc } = await import('../../page/schema')
    const { parse } = await import('../../domain/markdown')
    return EditorState.create({ doc: toDoc(parse(text)), plugins: [history()] })
  }

  it('brings back one day and leaves the other as it was, and names that day for the page to open on', async () => {
    const s = await journalSetup()
    const done = await bringSectionBack(s.seams, await s.at(s.earlier, 'one'))
    expect(done).toMatchObject({ sectionId: s.earlier, content: 'one', changed: true })
    expect(done!.piece.sections.map((d) => d.sectionId)).toContain(s.earlier)
    expect(await s.stored(s.earlier)).toBe('one')
    expect(await s.stored(s.later)).toBe('two')
  })

  it('keeps the undo of the day the page sits on when another day is brought back, though the sealed page closes', async () => {
    const s = await journalSetup()
    const state = await editorState('two')
    await bringSectionBack(s.seams, await s.at(s.earlier, 'one'))
    // The page, sealed by the bring back, closes with its history: it was not the day that changed.
    closeUndo(s.later, state, s.saving.sealed())
    expect(takeUndo(s.later, 'two')).toBe(state)
  })

  it('still ends the undo of the day brought back, though the page sat on it', async () => {
    const s = await journalSetup()
    const state = await editorState('two')
    await bringSectionBack(s.seams, await s.at(s.later, 'one'))
    closeUndo(s.later, state, s.saving.sealed())
    expect(takeUndo(s.later, 'one')).toBeUndefined()
  })

  it('the page’s undo survives one close only, not a later sealed one', async () => {
    const s = await journalSetup()
    const state = await editorState('two')
    await bringSectionBack(s.seams, await s.at(s.earlier, 'one'))
    closeUndo(s.later, state, true)
    expect(takeUndo(s.later, 'two')).toBe(state)
    // A split on a later page seals it for good reason: its history goes.
    closeUndo(s.later, state, true)
    expect(takeUndo(s.later, 'two')).toBeUndefined()
  })

  it('older words put aside for the day are settled first, and never go over what came back', async () => {
    const s = await journalSetup()
    leftByVersionBefore({ piece: s.piece, sectionId: s.earlier, markdown: 'two, held' })
    vi.setSystemTime(Date.now() + MIN)
    await write(s.deps, s.piece, s.earlier, 'two, and more')
    vi.setSystemTime(START - 10 * DAY)

    const done = await bringSectionBack(s.seams, await s.at(s.earlier, 'one'))

    expect(done?.content).toBe('one')
    expect(unsaved.all()).toEqual([])
    expect((await momentsOf(s.deps, s.piece.id, s.earlier)).filter((m) => m.kept).map((m) => m.content)).toEqual(['two, held'])
    expect(await s.stored(s.earlier)).toBe('one')
  })
})
