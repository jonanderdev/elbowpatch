import { describe, expect, it } from 'vitest'
import { pieceDate, pieceSize } from './captions'
import type { Kind, Piece } from './model'

const at = (iso: string): number => new Date(`${iso}T12:00:00`).getTime()
const TODAY = '2026-10-27'
const NOW = at(TODAY)

const piece = (kind: Kind, sections: Record<string, number>, updated = '2026-10-26'): Piece => ({
  id: 'p',
  kind,
  lang: 'en',
  createdAt: 0,
  updatedAt: at(updated),
  title: 'A piece',
  sections: Object.keys(sections).map((title) => ({ sectionId: title, title })),
  outlineId: null,
  words: sections,
})

describe('the size under a piece', () => {
  it('counts the chapters of a book', () => {
    expect(pieceSize(piece('book', { One: 4, Two: 0, Three: 9 }))).toBe('3 chapters')
    expect(pieceSize(piece('book', { One: 4 }))).toBe('1 chapter')
  })

  it('counts the words of an essay, with a dot for thousands', () => {
    expect(pieceSize(piece('essay', { text: 1240 }))).toBe('1.240 words')
    expect(pieceSize(piece('essay', { text: 1 }))).toBe('1 word')
    expect(pieceSize(piece('essay', { text: 0 }))).toBe('0 words')
  })

  it('counts the written days of a journal, as its rail does', () => {
    expect(pieceSize(piece('journal', { '2026-10-25': 12, '2026-10-26': 30 }))).toBe('2 days')
    expect(pieceSize(piece('journal', { '2026-10-26': 30 }))).toBe('1 day')
    expect(pieceSize(piece('journal', { '2026-10-25': 0, '2026-10-26': 30 }))).toBe('1 day')
    expect(pieceSize(piece('journal', {}))).toBe('0 days')
  })
})

describe('the date under a piece', () => {
  it('is the day a book or an essay was last written in', () => {
    expect(pieceDate(piece('book', { One: 4 }), TODAY, NOW)).toBe('26 Oct')
    expect(pieceDate(piece('essay', { text: 4 }, '2026-09-14'), TODAY, NOW)).toBe('14 Sep')
    expect(pieceDate(piece('essay', { text: 4 }, '2025-09-14'), TODAY, NOW)).toBe('14 Sep 2025')
  })

  it('says a journal is waiting for today when yesterday was written', () => {
    expect(pieceDate(piece('journal', { '2026-10-25': 12, '2026-10-26': 30 }), TODAY, NOW)).toBe('nothing yet today')
  })

  it('knows yesterday across a month and a year', () => {
    expect(pieceDate(piece('journal', { '2026-10-31': 12 }), '2026-11-01', at('2026-11-01'))).toBe('nothing yet today')
    expect(pieceDate(piece('journal', { '2026-12-31': 12 }), '2027-01-01', at('2027-01-01'))).toBe('nothing yet today')
  })

  it('says today once a journal has words today', () => {
    expect(pieceDate(piece('journal', { '2026-10-26': 30, '2026-10-27': 1 }), TODAY, NOW)).toBe('today')
  })

  it('does not take a day opened and left empty for one begun', () => {
    expect(pieceDate(piece('journal', { '2026-10-26': 30, '2026-10-27': 0 }), TODAY, NOW)).toBe('nothing yet today')
  })

  it('is the last written day of an older journal, whatever changed since', () => {
    expect(pieceDate(piece('journal', { '2026-10-14': 30, '2026-10-20': 0 }), TODAY, NOW)).toBe('14 Oct')
    expect(pieceDate(piece('journal', { '2025-10-14': 30 }), TODAY, NOW)).toBe('14 Oct 2025')
  })

  it('says a journal with no written day has nothing yet today', () => {
    expect(pieceDate(piece('journal', {}), TODAY, NOW)).toBe('nothing yet today')
  })
})
