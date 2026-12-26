import { afterEach, describe, expect, it } from 'vitest'
import { memoryStore } from '../../adapters/memory-store'
import { newPiece, rename, storedPiece, write } from '../../domain/pieces'
import { named, names } from '../stores/names'
import { replayNames } from './storeNames'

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
})
