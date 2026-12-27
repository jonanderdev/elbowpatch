import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryStore } from '../../adapters/memory-store'
import type { Kind, Piece } from '../../domain/model'
import { newPiece, openPiece, rename, renameSection, withChapter, write } from '../../domain/pieces'
import { copyOfPage, markdownFile, type PageTitles } from './markdownFile'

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

    it('an essay, and a book or a journal that holds only that one section, are whole: their name alone', async () => {
      expect((await copy(at([''], 'essay'), { title: 'The harbour' }))?.name).toBe('The harbour.md')
      expect((await copy(at(['Salt']), { title: 'Salt' }))?.name).toBe('The harbour in winter.md')
      expect((await copy(at(['2026-10-26'], 'journal')))?.name).toBe('The harbour in winter.md')
    })
  })

  it('from the export sheet the file is called so too, when storage refuses to be read', async () => {
    const { deps, stored, first } = await book()
    const file = await markdownFile({ ...deps, store: { transaction: REFUSES } }, stored, first, 'First.', { title: 'One' })
    expect(file.name).toBe('Untitled, One.md')
  })
})
