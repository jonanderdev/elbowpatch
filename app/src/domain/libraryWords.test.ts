import { describe, expect, it } from 'vitest'
import { memoryStore } from '../adapters/memory-store'
import { libraryReader, OPENING_LETTERS } from './libraryWords'
import type { Block } from './markdown'
import type { Kind, Piece } from './model'
import { newPiece, putAway, rename, restore, savePages, takeMoment, write } from './pieces'
import type { Store } from './ports'

/** A store that says which sections' texts were read, and can be made to fail them. */
function setup() {
  let t = 1_000
  let n = 0
  let failing = false
  const texts: string[] = []
  const inner = memoryStore()
  const store: Store = {
    transaction: (fn) =>
      inner.transaction((tx) =>
        fn({
          ...tx,
          working: async (id) => {
            texts.push(id)
            if (failing) throw new Error('unreadable')
            return tx.working(id)
          },
        }),
      ),
  }
  const deps = { store, clock: { now: () => ++t }, ids: { next: () => `id${++n}` } }
  const add = async (kind: Kind, text: string): Promise<Piece> => {
    const piece = newPiece(deps, kind, 'en')
    await write(deps, piece, piece.sections[0]!.sectionId, text)
    return piece
  }
  return {
    deps,
    add,
    fail: (now: boolean) => {
      failing = now
    },
    /** What `run` gives, and the sections whose texts it read. */
    async reading<T>(run: () => Promise<T>): Promise<{ result: T; read: string[] }> {
      texts.length = 0
      const result = await run()
      return { result, read: [...texts] }
    },
  }
}

const section = (piece: Piece): string => piece.sections[0]!.sectionId
const plain = (text: string): Block => ({ type: 'paragraph', spans: [{ text, marks: [] }] })

describe("the library's words", () => {
  it("gives an essay's opening from its working copy, with the pieces", async () => {
    const { deps, add } = setup()
    const essay = await add('essay', 'Nobody remembers the first draft.\n\nIt is written fast.')
    const { pieces, words } = await libraryReader(deps)()
    expect(pieces.map((p) => p.id)).toEqual([essay.id])
    expect(words.get(section(essay))).toEqual([plain('Nobody remembers the first draft.'), plain('It is written fast.')])
  })

  it('gives the latest version when there is no working copy', async () => {
    const { deps, add } = setup()
    const essay = await add('essay', 'Earlier words.')
    await takeMoment(deps, essay.id)
    await write(deps, essay, section(essay), 'Later words.')
    await takeMoment(deps, essay.id)
    await deps.store.transaction((tx) => tx.deleteWorking(section(essay)))
    expect((await libraryReader(deps)()).words.get(section(essay))).toEqual([plain('Later words.')])
  })

  it('gives nothing for an essay with only a title', async () => {
    const { deps } = setup()
    const essay = newPiece(deps, 'essay', 'en')
    await rename(deps, essay, 'A title')
    const { pieces, words } = await libraryReader(deps)()
    expect(pieces[0]!.title).toBe('A title')
    expect(words.get(section(essay))).toEqual([])
  })

  it('keeps a pull quote and marks as they read, not as they are written', async () => {
    const { deps, add } = setup()
    const essay = await add('essay', '> Begin *anywhere*.\n\n**Then** go on.')
    expect((await libraryReader(deps)()).words.get(section(essay))).toEqual([
      {
        type: 'quote',
        spans: [
          { text: 'Begin ', marks: [] },
          { text: 'anywhere', marks: ['em'] },
          { text: '.', marks: [] },
        ],
      },
      {
        type: 'paragraph',
        spans: [
          { text: 'Then', marks: ['strong'] },
          { text: ' go on.', marks: [] },
        ],
      },
    ])
  })

  it('gives only the opening of a long essay, however it is broken into paragraphs', async () => {
    const { deps, add } = setup()
    const whole = await add('essay', 'word '.repeat(5_000).trim())
    const broken = await add('essay', Array(5_000).fill('word').join('\n\n'))
    const { words } = await libraryReader(deps)()
    const letters = (piece: Piece) =>
      words.get(section(piece))!.reduce((sum, b) => sum + (b.type === 'raw' ? b.text : b.spans.map((s) => s.text).join('')).length, 0)
    expect(letters(whole)).toBe(OPENING_LETTERS)
    expect(letters(broken)).toBe(OPENING_LETTERS)
  })

  it('reads no text of a book or a journal, nor of a piece put away', async () => {
    const { deps, add, reading } = setup()
    await add('book', 'A chapter.')
    const away = await add('essay', 'Away.')
    await putAway(deps, away.id)
    const { result, read } = await reading(libraryReader(deps))
    expect(read).toEqual([])
    expect(result.pieces.map((p) => p.kind)).toEqual(['book'])
    await restore(deps, away.id)
    expect((await libraryReader(deps)()).words.get(section(away))).toEqual([plain('Away.')])
  })

  it("reads an essay again only once it changed, and none for a book's page count", async () => {
    const { deps, add, reading } = setup()
    const book = await add('book', 'A chapter.')
    const one = await add('essay', 'One.')
    const two = await add('essay', 'Two.')
    const read = libraryReader(deps)
    await read()

    await savePages(deps, book.id, 'phone', section(book), 7)
    const counted = await reading(read)
    expect(counted.read).toEqual([])
    expect(counted.result.words.get(section(one))).toEqual([plain('One.')])

    await write(deps, two, section(two), 'Two, and more.')
    const changed = await reading(read)
    expect(changed.read).toEqual([section(two)])
    expect(changed.result.words.get(section(one))).toEqual([plain('One.')])
    expect(changed.result.words.get(section(two))).toEqual([plain('Two, and more.')])
  })

  it('gives the pieces without words when a text cannot be read, and the words once it can', async () => {
    const { deps, add, fail } = setup()
    const essay = await add('essay', 'One.')
    const read = libraryReader(deps)
    fail(true)
    const { pieces, words } = await read()
    expect(pieces.map((p) => p.id)).toEqual([essay.id])
    expect(words.size).toBe(0)
    fail(false)
    expect((await read()).words.get(section(essay))).toEqual([plain('One.')])
  })

  it('gives whole sections of any piece when asked for them', async () => {
    const { deps, add } = setup()
    const long = 'word '.repeat(1_000).trim()
    const book = await add('book', long)
    const { words } = await libraryReader(deps)((piece) => piece.sections)
    expect(words.get(section(book))).toEqual([plain(long)])
  })
})
