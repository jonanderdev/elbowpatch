import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryStore } from '../../adapters/memory-store'
import type { Kind, Piece } from '../../domain/model'
import { newPiece, openPiece, rename, renameSection, storedPiece, withChapter, withDay, write } from '../../domain/pieces'
import { forgetAside, ownStorage } from '../stores/testAside'
import { type PutAside, unsaved } from '../stores/unsaved'
import { copyOfPage, markdownFile, type PageTitles, pieceAsPageHolds } from './markdownFile'

ownStorage()

async function book() {
  let n = 0
  const deps = { store: memoryStore(), clock: { now: () => 1000 }, ids: { next: () => `id${++n}` } }
  const piece = newPiece(deps, 'book', 'en')
  const first = piece.sections[0]!.sectionId
  await write(deps, piece, first, 'First.')
  await renameSection(deps, piece, first, 'One')
  const second = withChapter(deps, piece)
  await write(deps, second.piece, second.sectionId, 'Second.')
  await renameSection(deps, second.piece, second.sectionId, 'Two')
  const stored = (await openPiece(deps, piece.id))!.piece
  return { deps, stored, first }
}

describe('the book as one Markdown file, from a chapter not stored yet', () => {
  it('leaves out a chapter with nothing in it', async () => {
    const { deps, stored } = await book()
    const { piece, sectionId } = withChapter(deps, stored)
    const file = await markdownFile(deps, piece, sectionId, '', { title: '' })
    expect(file.text).toBe('# Untitled\n\n## One\n\nFirst.\n\n## Two\n\nSecond.\n')
  })

  it('has its words and title as the page holds them, where the draft has it', async () => {
    const { deps, stored, first } = await book()
    const { piece, sectionId } = withChapter(deps, stored, first)
    const file = await markdownFile(deps, piece, sectionId, 'Between.', { title: 'Interlude' })
    expect(file.text).toBe('# Untitled\n\n## One\n\nFirst.\n\n## Interlude\n\nBetween.\n\n## Two\n\nSecond.\n')
  })
})

describe('a journal from a window on a day another window has stored since, under another id (0020)', () => {
  const TODAY = '## Monday 5 October 2026'
  async function journal() {
    let n = 0
    const deps = { store: memoryStore(), clock: { now: () => 1000 }, ids: { next: () => `id${++n}` } }
    const first = withDay(deps, newPiece(deps, 'journal', 'en'), '2026-10-04')
    await write(deps, first.piece, first.sectionId, 'First.')
    const stored = (await storedPiece(deps, first.piece.id))!
    const mine = withDay(deps, stored, '2026-10-05')
    const theirs = withDay(deps, stored, '2026-10-05')
    await write(deps, theirs.piece, theirs.sectionId, 'Rain.')
    return { deps, mine, theirs }
  }
  afterEach(forgetAside)

  /** Each way out of the page, as the text of its days. */
  const ways = {
    Markdown: markdownFile,
    'Save a copy': copyOfPage,
    PDF: async (...page: Parameters<typeof pieceAsPageHolds>) => {
      const { sections } = await pieceAsPageHolds(...page)
      return { text: `# Journal\n\n${sections.map((s) => `${s.title === '2026-10-04' ? '## Sunday 4 October 2026' : TODAY}\n\n${s.content}\n`).join('\n')}` }
    },
  }
  const holding = (today: string): string => `# Journal\n\n## Sunday 4 October 2026\n\nFirst.\n\n${TODAY}\n\n${today}\n`

  it.each(Object.entries(ways))('%s has that day once, with its words, while this page is empty', async (_, way) => {
    const { deps, mine } = await journal()
    expect((await way(deps, mine.piece, mine.sectionId, '', { title: 'Monday 5 October' })).text).toBe(holding('Rain.'))
  })

  it.each(Object.entries(ways))('%s has it once, with the words on this page, as its save will leave it', async (_, way) => {
    const { deps, mine } = await journal()
    expect((await way(deps, mine.piece, mine.sectionId, 'Sun.', { title: 'Monday 5 October' })).text).toBe(holding('Sun.'))
  })

  it('has the stored words where the window only reads', async () => {
    const { deps, mine } = await journal()
    expect((await markdownFile(deps, mine.piece, mine.sectionId, 'Sun.', { reads: true })).text).toBe(holding('Rain.'))
  })

  it('goes by the bare name while this page’s own words wait under its id: that day is in the file', async () => {
    const { deps, mine } = await journal()
    const entry: PutAside = {
      piece: mine.piece,
      pieceId: mine.piece.id,
      sectionId: mine.sectionId,
      name: '',
      markdown: 'Sun.',
      title: null,
      bookTitle: null,
      subtitle: null,
      titles: {},
      from: [],
    }
    unsaved.put(unsaved.opened(), entry, 1)
    expect((await markdownFile(deps, mine.piece, mine.sectionId, 'Sun.', { name: 'By the sea' })).name).toBe('By the sea.md')
    expect(unsaved.allIn((await openPiece(deps, mine.piece.id))!)).toBe(true)
  })
})

describe('Save a copy, beside "Can’t save right now"', () => {
  it('has the whole piece, with the words as the page holds them, while storage can be read', async () => {
    const { deps, stored, first } = await book()
    const file = await copyOfPage(deps, stored, first, 'First. And on.', { title: 'One' })
    expect(file.text).toBe('# Untitled\n\n## One\n\nFirst. And on.\n\n## Two\n\nSecond.\n')
  })

  it('has the titles as the page holds them too, not stored yet', async () => {
    const { deps, stored, first } = await book()
    const file = await copyOfPage(deps, stored, first, 'First.', { title: 'One, renamed', name: 'The harbour in winter', subtitle: 'A year' })
    expect(file).toEqual({ name: 'The harbour in winter.md', text: '# The harbour in winter\n\n*A year*\n\n## One, renamed\n\nFirst.\n\n## Two\n\nSecond.\n' })
  })

  it('keeps the stored titles of fields the page does not have, and takes a subtitle emptied there', async () => {
    const { deps, stored, first } = await book()
    await rename(deps, stored, 'The harbour')
    await deps.store.transaction(async (tx) => tx.putPiece({ ...(await tx.piece(stored.id))!, subtitle: 'A year' }))
    expect((await copyOfPage(deps, stored, first, 'First.', {})).text).toMatch(/^# The harbour\n\n\*A year\*\n\n## One\n/)
    expect((await copyOfPage(deps, stored, first, 'First.', { subtitle: '' })).text).toMatch(/^# The harbour\n\n## One\n/)
  })

  const HANGS = () => new Promise<never>(() => {})
  const REFUSES = () => Promise.reject(new Error('The disk is full.'))

  describe.each([
    ['answers nothing', HANGS],
    ['refuses', REFUSES],
  ])('while storage %s, has what the page holds within 2 seconds, and its name says when that is not the whole piece', (_, transaction) => {
    beforeEach(() => void vi.useFakeTimers())
    afterEach(() => void vi.useRealTimers())

    const at = (sections: string[], kind: Kind = 'book', title = 'The harbour in winter'): Piece => ({
      id: 'piece',
      kind,
      lang: 'en',
      createdAt: 0,
      updatedAt: 0,
      title,
      sections: sections.map((title, i) => ({ sectionId: `s${i}`, title })),
      outlineId: null,
      words: {},
    })
    async function copy(piece: Piece, titles: PageTitles = {}, sectionId = 's0') {
      const deps = { store: { transaction }, clock: { now: () => 0 }, ids: { next: () => 'x' } }
      let file: { name: string; text: string } | undefined
      void copyOfPage(deps, piece, sectionId, 'The words.', titles).then((f) => {
        file = f
      })
      await vi.advanceTimersByTimeAsync(2000)
      return file
    }

    it('a chapter of several, by its title on the page', async () => {
      expect(await copy(at(['Salt', 'The ferries']), { title: 'The ferry' }, 's1')).toEqual({
        name: 'The harbour in winter, The ferry.md',
        text: '# The harbour in winter\n\n## The ferry\n\nThe words.\n',
      })
    })

    it('a chapter with no title, or none a file name can hold', async () => {
      for (const title of ['', '  ', '?']) expect((await copy(at(['', 'Two']), { title }))?.name).toBe('The harbour in winter, one chapter.md')
    })

    it('a day, by its date with the year', async () => {
      expect(await copy(at(['2026-10-25', '2026-10-26'], 'journal'), {}, 's1')).toEqual({
        name: 'The harbour in winter, Monday 26 October 2026.md',
        text: '# The harbour in winter\n\n## Monday 26 October 2026\n\nThe words.\n',
      })
    })

    it('with the name and subtitle typed on the page, or none', async () => {
      expect(await copy(at(['Salt', 'Two']), { title: 'Salt', name: 'The ice: a year', subtitle: 'Notes' })).toEqual({
        name: 'The ice a year, Salt.md',
        text: '# The ice: a year\n\n*Notes*\n\n## Salt\n\nThe words.\n',
      })
      expect((await copy(at(['Salt', 'Two']), { title: 'Salt', name: '' }))?.name).toBe('Untitled, Salt.md')
    })

    it('an essay is whole; a book or a journal says its chapter or day, though the page knows of no other', async () => {
      expect((await copy(at([''], 'essay'), { title: 'The harbour' }))?.name).toBe('The harbour.md')
      expect((await copy(at(['Salt']), { title: 'Salt' }))?.name).toBe('The harbour in winter, Salt.md')
      expect((await copy(at(['2026-10-26'], 'journal')))?.name).toBe('The harbour in winter, Monday 26 October 2026.md')
    })
  })

  it('from the export sheet the file is called so too, when storage refuses to be read', async () => {
    const { deps, stored, first } = await book()
    const file = await markdownFile({ ...deps, store: { transaction: REFUSES } }, stored, first, 'First.', { title: 'One' })
    expect(file.name).toBe('Untitled, One.md')
  })
})

describe('made from the stored book, while words of it wait that the book does not have', () => {
  afterEach(forgetAside)

  /** Another chapter's words, put aside by its page. */
  const waits = (piece: Piece, sectionId: string, more: Partial<PutAside> = {}) =>
    unsaved.put(sectionId, { piece, pieceId: piece.id, sectionId, name: 'x.md', markdown: 'Eleven boats went out.', title: null, from: [], ...more })

  async function oneChapter() {
    let n = 0
    const deps = { store: memoryStore(), clock: { now: () => 1000 }, ids: { next: () => `id${++n}` } }
    const piece = newPiece(deps, 'book', 'en')
    const salt = piece.sections[0]!.sectionId
    await write(deps, piece, salt, 'First.')
    await rename(deps, piece, 'The harbour in winter')
    await renameSection(deps, piece, salt, 'Salt')
    return { deps, salt, piece: (await openPiece(deps, piece.id))!.piece }
  }

  it('a book of one chapter says which it is, while another waits (F11)', async () => {
    const { deps, piece, salt } = await oneChapter()
    const name = async () => (await copyOfPage(deps, piece, salt, 'First.', { title: 'Salt' })).name
    expect(await name()).toBe('The harbour in winter.md')
    const ferry = withChapter(deps, piece)
    waits(ferry.piece, ferry.sectionId)
    expect(await name()).toBe('The harbour in winter, Salt.md')
  })

  it('one of several says that it holds some, and has them all', async () => {
    const { deps, stored, first } = await book()
    const third = withChapter(deps, stored)
    waits(third.piece, third.sectionId)
    const file = await markdownFile(deps, stored, first, 'First.', { title: 'One' })
    expect(file).toEqual({ name: 'Untitled, some chapters.md', text: '# Untitled\n\n## One\n\nFirst.\n\n## Two\n\nSecond.\n' })
  })

  it('is whole for what waits of a chapter it has, of one with nothing in it, or of another piece', async () => {
    const { deps, stored, first } = await book()
    waits(stored, stored.sections[1]!.sectionId)
    const third = withChapter(deps, stored)
    waits(third.piece, third.sectionId, { markdown: '' })
    waits({ ...stored, id: 'another', sections: [{ sectionId: 'far', title: '' }] }, 'far')
    expect((await markdownFile(deps, stored, first, 'First.', { title: 'One' })).name).toBe('Untitled.md')
  })
})

describe('from a window that only reads the piece', () => {
  it('has the titles as they are stored now, not as its page still shows them (F13)', async () => {
    const { deps, stored, first } = await book()
    await rename(deps, stored, 'The harbour')
    await renameSection(deps, stored, first, 'Salt')
    const file = await markdownFile(deps, stored, first, 'First.', { title: 'One', name: 'Old', subtitle: 'Old', reads: true })
    expect(file).toEqual({ name: 'The harbour.md', text: '# The harbour\n\n## Salt\n\nFirst.\n\n## Two\n\nSecond.\n' })
  })

  it('has the page’s where there are none stored: a chapter it could not store before it lost the piece', async () => {
    const { deps, stored } = await book()
    const { piece, sectionId } = withChapter(deps, stored)
    const file = await markdownFile(deps, piece, sectionId, 'Third.', { title: 'Three', reads: true })
    expect(file.text).toContain('## Three\n\nThird.')
  })
})
