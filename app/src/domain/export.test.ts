import { describe, expect, it } from 'vitest'
import { fileName, pieceAsMarkdown } from './export'
import type { Kind, Piece } from './model'

const piece = (kind: Kind, titles: string[], title = 'The harbour in winter'): Piece => ({
  id: 'piece',
  kind,
  lang: 'en',
  createdAt: 0,
  updatedAt: 0,
  title,
  sections: titles.map((title, i) => ({ sectionId: `s${i}`, title })),
  outlineId: null,
  words: {},
})
const holding = (p: Piece, ...which: number[]) => which.map((i) => ({ ...p.sections[i]!, content: 'The words.' }))

describe('the name of a file made from a piece', () => {
  it('is the piece’s alone when the file holds all of it', () => {
    const book = piece('book', ['Salt', 'The ferry'])
    expect(fileName(book, holding(book, 0, 1), 'pdf')).toBe('The harbour in winter.pdf')
    const one = piece('book', ['Salt'])
    expect(fileName(one, holding(one, 0), 'pdf')).toBe('The harbour in winter.pdf')
    const essay = piece('essay', [''], 'The harbour')
    expect(fileName(essay, holding(essay, 0), 'pdf')).toBe('The harbour.pdf')
  })

  it.each(['md', 'pdf'] as const)('says which chapter or day when the file holds that one alone, as .%s', (ext) => {
    const book = piece('book', ['', 'The ferry'])
    expect(fileName(book, holding(book, 1), ext)).toBe(`The harbour in winter, The ferry.${ext}`)
    expect(fileName(book, holding(book, 0), ext)).toBe(`The harbour in winter, one chapter.${ext}`)
    const journal = piece('journal', ['2026-10-25', '2026-10-26'])
    expect(fileName(journal, holding(journal, 1), ext)).toBe(`The harbour in winter, Monday 26 October 2026.${ext}`)
    expect(pieceAsMarkdown(book, holding(book, 1)).name).toBe('The harbour in winter, The ferry.md')
  })
})
