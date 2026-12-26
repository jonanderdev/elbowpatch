import { describe, expect, it } from 'vitest'
import { parse } from '../domain/markdown'
import type { Place } from '../domain/model'
import { placeIn } from './place'
import { toDoc } from './schema'

const doc = (markdown: string) => toDoc(parse(markdown))
const place = (paragraph: number, offset: number, snippet: string): Place => ({ sectionId: 's', paragraph, offset, snippet, caret: true, at: 1 })

describe("where a place is in a text, as opening the piece finds it", () => {
  const text = 'One.\n\nThe second paragraph begins here and goes on.\n\nThree.'

  it('is its paragraph and offset while the paragraph still opens with the same words', () => {
    expect(placeIn(doc(text), place(1, 11, 'The second paragraph begins here'))).toEqual({ paragraph: 1, offset: 11 })
  })

  it('follows its words when paragraphs were added before it', () => {
    expect(placeIn(doc(`New.\n\nNew too.\n\n${text}`), place(1, 11, 'The second paragraph begins here'))).toEqual({ paragraph: 3, offset: 11 })
  })

  it("stops at the paragraph's end when it got shorter", () => {
    expect(placeIn(doc('One.\n\nThe second.'), place(1, 30, 'The second'))).toEqual({ paragraph: 1, offset: 11 })
  })

  it('is the paragraph now at its index when its words are gone', () => {
    expect(placeIn(doc('One.\n\nSomething else.\n\nThree.'), place(1, 4, 'The second paragraph'))).toEqual({ paragraph: 1, offset: 4 })
  })

  it('is the end of the text when its words are gone and it was past what is left', () => {
    expect(placeIn(doc('One.\n\nTwo.'), place(5, 2, 'Gone'))).toEqual({ paragraph: 1, offset: 4 })
  })

  it('counts a line break and marked words as the page does', () => {
    expect(placeIn(doc('A line\nand *another*, **bold**.'), place(0, 12, 'A line'))).toEqual({ paragraph: 0, offset: 12 })
  })
})
