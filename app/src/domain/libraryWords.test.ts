import { describe, expect, it } from 'vitest'
import { memoryStore } from '../adapters/memory-store'
import { libraryReader, lyingOpen, OPENING_LETTERS, openChapters, openDays, SHEET_LETTERS, shown } from './libraryWords'
import type { Block } from './markdown'
import type { Kind, Piece } from './model'
import { newPiece, putAway, rename, restore, savePages, savePlace, takeMoment, withChapter, withDay, write } from './pieces'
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

const TODAY = '2026-10-27'

describe('the piece that lies open', () => {
  const place = (sectionId: string) => ({ sectionId, paragraph: 0, offset: 0, snippet: '', caret: false, at: 1 })
  /** A book of three chapters, left in the one at `index`. */
  async function bookLeftIn(index: number) {
    const s = setup()
    let book = await s.add('book', 'First chapter.')
    for (const text of ['Second chapter.', 'Third chapter.']) {
      const next = withChapter(s.deps, book)
      await write(s.deps, next.piece, next.sectionId, text)
      book = next.piece
    }
    await savePlace(s.deps, book.id, place(book.sections[index]!.sectionId))
    return { ...s, book }
  }

  it('is the book this device opened last, if it has a place', async () => {
    const { deps, add, book } = await bookLeftIn(1)
    const other = await add('book', 'Another.')
    const { pieces } = await libraryReader(deps)()
    expect(lyingOpen(pieces, book.id)?.id).toBe(book.id)
    // Never opened here, it has no place to lie open at; nor has a piece that is not in the library.
    expect(lyingOpen(pieces, other.id)).toBeUndefined()
    expect(lyingOpen(pieces, 'gone')).toBeUndefined()
    expect(lyingOpen(pieces, undefined)).toBeUndefined()
  })

  it("comes with the whole chapter of the writer's place and the one before it, and no other", async () => {
    const { deps, book, reading } = await bookLeftIn(2)
    const [, second, third] = book.sections.map((s) => s.sectionId)
    const { result, read } = await reading(() => libraryReader(deps)(shown(book.id, TODAY)))
    expect(read.sort()).toEqual([second, third].sort())
    expect(result.words.get(third!)).toEqual([plain('Third chapter.')])
    expect(result.words.get(second!)).toEqual([plain('Second chapter.')])
    expect(openChapters(result.pieces[0]!)).toMatchObject({ at: { sectionId: third }, before: { sectionId: second }, first: false })
  })

  it('has no chapter before the first: the title page is', async () => {
    const { deps, book, reading } = await bookLeftIn(0)
    const { result, read } = await reading(() => libraryReader(deps)(shown(book.id, TODAY)))
    expect(read).toEqual([section(book)])
    const chapters = openChapters(result.pieces[0]!)
    expect(chapters).toMatchObject({ at: { sectionId: section(book) }, first: true })
    expect(chapters.before).toBeUndefined()
  })

  it('lies open at its first chapter when the chapter of its place is gone', async () => {
    const { deps, book } = await bookLeftIn(1)
    const stored = (await libraryReader(deps)()).pieces[0]!
    const without = { ...stored, sections: stored.sections.filter((s) => s.sectionId !== book.sections[1]!.sectionId) }
    expect(openChapters(without)).toMatchObject({ at: { sectionId: section(book) }, first: true })
  })

  it('reads its chapters again only once the book changed, and not for a new place', async () => {
    const { deps, book, reading } = await bookLeftIn(2)
    const read = libraryReader(deps)
    await read(shown(book.id, TODAY))
    await savePlace(deps, book.id, { ...place(book.sections[2]!.sectionId), paragraph: 4 })
    expect((await reading(() => read(shown(book.id, TODAY)))).read).toEqual([])
  })

  it('writes nothing', async () => {
    const { deps, book } = await bookLeftIn(2)
    const all = () => deps.store.transaction(async (tx) => JSON.stringify([await tx.pieces(), await tx.working(book.sections[2]!.sectionId)]))
    const before = await all()
    await libraryReader(deps)(shown(book.id, TODAY))
    expect(await all()).toBe(before)
  })

  it('gives the pieces alone when its text cannot be read', async () => {
    const { deps, book, fail } = await bookLeftIn(1)
    fail(true)
    const { pieces, words } = await libraryReader(deps)(shown(book.id, TODAY))
    expect(lyingOpen(pieces, book.id)?.id).toBe(book.id)
    expect(words.size).toBe(0)
  })
})

describe('an open essay', () => {
  it('comes with more of its opening than a closed one: a sheet full', async () => {
    const { deps, add } = setup()
    const long = 'word '.repeat(5_000).trim()
    const [essay, other] = [await add('essay', long), await add('essay', long)]
    await savePlace(deps, essay.id, { sectionId: section(essay), paragraph: 0, offset: 20_000, snippet: '', caret: false, at: 1 })
    const { pieces, words } = await libraryReader(deps)(shown(essay.id, TODAY))
    expect(lyingOpen(pieces, essay.id)?.id).toBe(essay.id)
    // From its start, wherever the writer was in it.
    expect(words.get(section(essay))).toEqual([plain(long.slice(0, SHEET_LETTERS))])
    expect(words.get(section(other))).toEqual([plain(long.slice(0, OPENING_LETTERS))])
  })
})

describe('an open journal', () => {
  /** A journal with these days written, each with its date for text, left on its last one. */
  async function journalOf(...days: string[]) {
    const s = setup()
    let journal = newPiece(s.deps, 'journal', 'en')
    for (const day of days) {
      const next = withDay(s.deps, journal, day)
      await write(s.deps, next.piece, next.sectionId, `Written on ${day}.`)
      journal = next.piece
    }
    const on = (day: string): string => journal.sections.find((x) => x.title === day)!.sectionId
    await savePlace(s.deps, journal.id, { sectionId: on(days.at(-1)!), paragraph: 0, offset: 0, snippet: '', caret: false, at: 1 })
    const stored = async (): Promise<Piece> => (await libraryReader(s.deps)()).pieces[0]!
    return { ...s, journal, on, stored }
  }

  it('comes with the last written day before today, and today, and no other', async () => {
    const { deps, journal, on, reading } = await journalOf('2026-10-12', '2026-10-26', TODAY)
    const { result, read } = await reading(() => libraryReader(deps)(shown(journal.id, TODAY)))
    expect(lyingOpen(result.pieces, journal.id)?.id).toBe(journal.id)
    expect(read.sort()).toEqual([on('2026-10-26'), on(TODAY)].sort())
    expect(result.words.get(on('2026-10-26'))).toEqual([plain('Written on 2026-10-26.')])
    expect(openDays(result.pieces[0]!, TODAY)).toEqual({
      today: { sectionId: on(TODAY), title: TODAY },
      before: { sectionId: on('2026-10-26'), title: '2026-10-26' },
    })
  })

  it('has no today while today is not begun', async () => {
    const { on, stored } = await journalOf('2026-10-12', '2026-10-14')
    expect(openDays(await stored(), TODAY)).toEqual({ before: { sectionId: on('2026-10-14'), title: '2026-10-14' } })
  })

  it('has no day before today when none was written: its title page is there', async () => {
    const { on, stored } = await journalOf(TODAY)
    expect(openDays(await stored(), TODAY)).toEqual({ today: { sectionId: on(TODAY), title: TODAY } })
  })

  it('passes over a day left empty, and one still to come', async () => {
    const { deps, journal, on, stored } = await journalOf('2026-10-20', '2026-10-26', '2026-10-28')
    await write(deps, journal, on('2026-10-26'), '')
    expect(openDays(await stored(), TODAY)).toEqual({ before: { sectionId: on('2026-10-20'), title: '2026-10-20' } })
  })

  it('turns the page at midnight: today becomes the day before', async () => {
    const { on, stored } = await journalOf('2026-10-26', TODAY)
    expect(openDays(await stored(), '2026-10-28')).toEqual({ before: { sectionId: on(TODAY), title: TODAY } })
  })
})
