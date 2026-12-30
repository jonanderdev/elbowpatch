import { afterEach, describe, expect, it } from 'vitest'
import { memoryStore } from '../../adapters/memory-store'
import { newPiece, rename, storedPiece, write } from '../../domain/pieces'
import type { Store } from '../../domain/ports'
import { named, names } from '../stores/names'
import { forgetAside } from '../stores/testAside'
import { unsaved } from '../stores/unsaved'
import { replayNames, storeName } from './storeNames'

/** A stored essay called "Nights", and a clock an hour behind the real one, which stamps the kept names. */
async function nights() {
  let n = 0
  let t = Date.now() - 3_600_000
  const store = memoryStore()
  const deps = { store, clock: { now: () => t }, ids: { next: () => `id${++n}` } }
  const draft = newPiece(deps, 'essay', 'en')
  await write(deps, draft, draft.sections[0]!.sectionId, 'Words.')
  await rename(deps, draft, 'Nights')
  const piece = (await storedPiece(deps, draft.id))!
  return {
    deps,
    store,
    piece,
    title: async () => (await storedPiece(deps, piece.id))?.title,
    later: () => {
      t = Date.now() + 60_000
    },
  }
}

afterEach(() => {
  for (const kept of names.all()) names.stored(kept)
})

describe('a new name not stored yet', () => {
  it('is stored at the next launch, even when the piece was written in after it', async () => {
    const { deps, piece, title, later } = await nights()
    names.keep(piece, 'Typed name')
    later()
    await write(deps, piece, piece.sections[0]!.sectionId, 'More words.')
    await replayNames(deps)
    expect(await title()).toBe('Typed name')
    expect(names.all()).toEqual([])
  })

  it('stays kept when storage refuses it, and goes in the next time', async () => {
    const { deps, store, piece, title } = await nights()
    names.keep(piece, 'Typed name')
    store.failNext(new Error('full'))
    await replayNames(deps)
    expect(await title()).toBe('Nights')
    expect(names.all()).toMatchObject([{ title: 'Typed name', failed: true }])
    expect(named(piece).title).toBe('Typed name')
    await replayNames(deps)
    expect(await title()).toBe('Typed name')
    expect(names.all()).toEqual([])
  })

  it('does not replace a name given after it', async () => {
    const { deps, piece, title, later } = await nights()
    names.keep(piece, 'Typed name')
    later()
    await rename(deps, piece, 'Newer name')
    names.typed(piece.id, 'Newer name')
    await replayNames(deps)
    expect(await title()).toBe('Newer name')
    expect(names.all()).toEqual([])
  })

  it('gives way to the next one given in the library', async () => {
    const { deps, piece, title } = await nights()
    names.keep(piece, 'First')
    names.keep(named(piece), 'Second')
    await replayNames(deps)
    expect(await title()).toBe('Second')
  })

  it('does not bring back a piece that is gone for good', async () => {
    const { deps, store, piece, title } = await nights()
    names.keep(piece, 'Typed name')
    await store.transaction((tx) => tx.deletePiece(piece.id))
    await replayNames(deps)
    expect(await title()).toBeUndefined()
    expect(names.all()).toEqual([])
  })

  it('is stored though another window named the piece before it, and wrote in it after', async () => {
    const { deps, piece, title, later } = await nights()
    await rename(deps, piece, 'Gamma')
    // This library has not read that yet: it still shows "Nights".
    names.keep(piece, 'Typed name')
    later()
    await write(deps, piece, piece.sections[0]!.sectionId, 'More words.')
    await replayNames(deps)
    expect(await title()).toBe('Typed name')
  })

  /** Runs `then` once, right after the next transaction, where another window's would land. */
  const thenRun = (deps: { store: Store }, then: () => Promise<unknown>) => {
    let done = false
    const store: Store = {
      async transaction(fn) {
        const result = await deps.store.transaction(fn)
        if (!done) {
          done = true
          await then()
        }
        return result
      },
    }
    return { ...deps, store }
  }

  it('is not written over a name from another window that lands while it is stored', async () => {
    const { deps, piece, title } = await nights()
    names.keep(piece, 'Typed name')
    await replayNames(thenRun(deps, () => rename(deps, piece, 'Gamma')) as typeof deps)
    expect(await title()).toBe('Gamma')
  })

  it('does not bring back a piece that goes for good while it is stored', async () => {
    const { deps, store, piece, title } = await nights()
    names.keep(piece, 'Typed name')
    await replayNames(thenRun(deps, () => store.transaction((tx) => tx.deletePiece(piece.id))) as typeof deps)
    expect(await title()).toBeUndefined()
  })

  it('gives way to the old title typed back on the page', async () => {
    const { deps, store, piece, title } = await nights()
    names.keep(piece, 'Typed name')
    store.failNext(new Error('full'))
    await replayNames(deps)
    names.typed(piece.id, 'Nights')
    expect(names.all()).toMatchObject([{ title: 'Nights', failed: true }])
    await replayNames(deps)
    expect(await title()).toBe('Nights')
    expect(names.all()).toEqual([])
  })

  it('takes the place of an older one waiting with the words of its page, but not of a page still open, which hears of it', async () => {
    const { piece } = await nights()
    const sectionId = piece.sections[0]!.sectionId
    unsaved.put('a page', { piece, pieceId: piece.id, sectionId, name: 'x.md', markdown: 'More words.', title: 'Older', from: [] })
    await unsaved.renamed(piece)
    expect(unsaved.of(sectionId)[0]).toMatchObject({ markdown: 'More words.', title: null, from: [] })
    forgetAside()
    const page = unsaved.opened()
    unsaved.put(page, { piece, pieceId: piece.id, sectionId, name: 'x.md', markdown: 'More words.', title: 'Older', from: [] })
    await unsaved.renamed(piece)
    expect(unsaved.of(sectionId)[0]).toMatchObject({ title: 'Older' })
    unsaved.closed(page)
    forgetAside()
  })

  it('is the newest one as it is stored, given after storing was asked', async () => {
    const { deps, piece, title } = await nights()
    names.keep(piece, 'Typed name')
    const store: Store = {
      transaction: (fn) => {
        names.typed(piece.id, 'Newer name')
        return deps.store.transaction(fn)
      },
    }
    await storeName({ ...deps, store }, names.all()[0]!)
    expect(await title()).toBe('Newer name')
    expect(names.all()).toEqual([])
  })
})
