// The sheets of the piece that lies open in the library (DESIGN.md, The library): a picture of its text, laid out as
// the page is (pager.ts), in columns, one per sheet, so no line is ever cut: a column breaks between lines. In a book
// the column that holds the writer's place lies on the right sheet and the one before it on the left; a journal's days
// and an essay show their first column.

import type { Block } from '../domain/markdown'
import type { Place } from '../domain/model'
import { proseOf } from './measure'
import { type Geometry, pageAt } from './pager'
import { placeIn } from './place'
import { toDoc } from './schema'

/** A chapter as a sheet shows it. */
export interface SheetChapter {
  title: string
  blocks: Block[]
  lang: string
}

/** More letters than two sheets hold: the text past the place's column moves no line before it. */
const PAST_THE_PLACE = 4000

/**
 * A chapter set in columns: its title, then its text. With a place, the text stops a little past it, since only
 * the columns up to the place's are ever shown, and a long chapter is then laid out no further than it is read.
 * The place is found as opening the piece finds it: by its paragraph, its offset and its words.
 */
export function sheetFlow(
  chapter: SheetChapter,
  place?: Pick<Place, 'paragraph' | 'offset' | 'snippet'>,
): { flow: HTMLElement; at?: { paragraph: number; offset: number } } {
  const flow = document.createElement('div')
  flow.className = 'open-flow'
  flow.lang = chapter.lang
  if (chapter.title.trim()) {
    const title = flow.appendChild(document.createElement('div'))
    title.className = 'open-title'
    title.textContent = chapter.title
  }
  const text = flow.appendChild(document.createElement('div'))
  text.className = 'open-text'
  const at = place && placeIn(toDoc(chapter.blocks), place)
  text.append(proseOf(at ? upTo(chapter.blocks, at.paragraph) : chapter.blocks))
  return { flow, ...(at && { at }) }
}

/** The text as far as a paragraph, and enough after it to fill the sheets it stands on. */
function upTo(blocks: Block[], paragraph: number): Block[] {
  let letters = 0
  let end = paragraph + 1
  while (end < blocks.length && letters < PAST_THE_PLACE) {
    const block = blocks[end++]!
    letters += block.type === 'raw' ? block.text.length : block.spans.reduce((sum, s) => sum + s.text.length, 0)
  }
  return blocks.slice(0, end)
}

/** The columns as the flow is set: one sheet's text wide, a stride apart. */
function geometryOf(flow: HTMLElement): Geometry {
  const style = getComputedStyle(flow)
  const measure = Number.parseFloat(style.columnWidth) || flow.clientWidth
  return { measure, side: 0, stride: measure + (Number.parseFloat(style.columnGap) || 0) }
}

/** The column holding a point of the text, from 0. */
function columnAt(flow: HTMLElement, rect: DOMRect | undefined): number {
  return rect ? pageAt(rect.left - flow.getBoundingClientRect().left, geometryOf(flow)) : 0
}

/** The column that holds a place in the text: where the letter at its offset is drawn. */
export function columnOf(flow: HTMLElement, at: { paragraph: number; offset: number }): number {
  const block = flow.querySelector('.open-text')?.children[at.paragraph]
  if (!block) return 0
  return columnAt(flow, letterAt(block, at.offset) ?? block.getClientRects()[0])
}

/** The chapter's last column: where its last line is drawn. */
export function lastColumn(flow: HTMLElement): number {
  const lines = flow.querySelector('.open-text')?.lastElementChild?.getClientRects()
  return columnAt(flow, lines?.[lines.length - 1])
}

/** Where a letter of a paragraph is drawn, by its offset as the page counts it: a line break counts for one. */
function letterAt(block: Element, offset: number): DOMRect | undefined {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  let left = offset
  let last: Text | undefined
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeName === 'BR') left -= 1
    if (!(node instanceof Text)) continue
    if (left < node.length) return letterIn(node, left)
    left -= node.length
    if (node.length) last = node
  }
  // Past the last letter: the end of the paragraph is where that letter is.
  return last && letterIn(last, last.length - 1)
}

function letterIn(text: Text, index: number): DOMRect | undefined {
  const range = document.createRange()
  range.setStart(text, index)
  range.setEnd(text, index + 1)
  return range.getClientRects()[0]
}

/**
 * Moves the flow so that a column lies on a sheet of its window: `sheet` 0 is the window's first column's place,
 * 1 the next. Only the flow moves; where its lines break does not.
 */
export function showColumn(flow: HTMLElement, column: number, sheet = 0): void {
  flow.style.transform = `translateX(${(sheet - column) * geometryOf(flow).stride}px)`
}
