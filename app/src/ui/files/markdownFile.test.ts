import { describe, expect, it, vi } from 'vitest'
import { memoryStore } from '../../adapters/memory-store'
import { newPiece, openPiece, renameSection, withChapter, write } from '../../domain/pieces'
import { copyOfPage, markdownFile } from './markdownFile'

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
    const file = await markdownFile(deps, piece, sectionId, '', '')
    expect(file.text).toBe('# Untitled\n\n## One\n\nFirst.\n\n## Two\n\nSecond.\n')
  })

  it('has its words and title as the page holds them, where the draft has it', async () => {
    const { deps, stored, first } = await book()
    const { piece, sectionId } = withChapter(deps, stored, first)
    const file = await markdownFile(deps, piece, sectionId, 'Between.', 'Interlude')
    expect(file.text).toBe('# Untitled\n\n## One\n\nFirst.\n\n## Interlude\n\nBetween.\n\n## Two\n\nSecond.\n')
  })
})

describe('Save a copy, beside "Can’t save right now"', () => {
  it('has the whole piece, with the words as the page holds them, while storage can be read', async () => {
    const { deps, stored, first } = await book()
    const file = await copyOfPage(deps, stored, first, 'First. And on.', 'One')
    expect(file.text).toBe('# Untitled\n\n## One\n\nFirst. And on.\n\n## Two\n\nSecond.\n')
  })

  it.each([
    ['answers nothing', () => new Promise<never>(() => {})],
    ['refuses', () => Promise.reject(new Error('The disk is full.'))],
  ])('has what the page holds, words and title, within 2 seconds, while storage %s', async (_, transaction) => {
    vi.useFakeTimers()
    try {
      const { deps, stored, first } = await book()
      let file: { text: string } | undefined
      void copyOfPage({ ...deps, store: { transaction } }, stored, first, 'First. And on.', 'One, renamed').then((f) => {
        file = f
      })
      await vi.advanceTimersByTimeAsync(2000)
      expect(file?.text).toBe('# Untitled\n\n## One, renamed\n\nFirst. And on.\n')
    } finally {
      vi.useRealTimers()
    }
  })
})
