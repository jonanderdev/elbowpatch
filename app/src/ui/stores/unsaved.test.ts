import { afterEach, expect, it } from 'vitest'
import type { Kind } from '../../domain/model'
import { forgetAside, ownStorage } from './testAside'
import { copyOf, type PutAside, unsaved } from './unsaved'

// The file *Save a copy* gives in the library, for words put aside (DESIGN.md, When a save fails).
ownStorage()
afterEach(forgetAside)

function waiting(kind: Kind, sections: string[], more: Partial<PutAside> = {}) {
  const piece = {
    id: 'piece',
    kind,
    lang: 'en' as const,
    createdAt: 0,
    updatedAt: 0,
    title: 'The harbour in winter',
    sections: sections.map((title, i) => ({ sectionId: `s${i}`, title })),
    outlineId: null,
    words: {},
  }
  unsaved.put('page', { piece, pieceId: 'piece', sectionId: 's0', name: 'x.md', markdown: 'The words.', title: null, from: [], ...more })
  return copyOf(unsaved.all()[0]!)
}

it('says which chapter or day it holds, when its piece has others', () => {
  expect(waiting('book', ['Salt', 'Two']).name).toBe('The harbour in winter, Salt.md')
  expect(waiting('book', ['', 'Two']).name).toBe('The harbour in winter, one chapter.md')
  expect(waiting('journal', ['2026-10-26', '2026-10-27']).name).toBe('The harbour in winter, Monday 26 October 2026.md')
})

it('goes by the name and title typed on its page and not stored yet', () => {
  expect(waiting('book', ['Salt', 'Two'], { title: 'The ferry', titles: { title: 'The ferry' }, bookTitle: 'The ice' })).toEqual({
    name: 'The ice, The ferry.md',
    text: '# The ice\n\n## The ferry\n\nThe words.\n',
  })
})

it('has the piece’s name alone for an essay, and for a book or a journal that holds only that one section', () => {
  expect(waiting('essay', ['']).name).toBe('The harbour in winter.md')
  expect(waiting('book', ['Salt']).name).toBe('The harbour in winter.md')
  expect(waiting('journal', ['2026-10-26']).name).toBe('The harbour in winter.md')
})
