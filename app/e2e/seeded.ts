import { expect, type Page } from '@playwright/test'
import { library } from './helpers'

// A library as it would be stored, without writing each piece: for what depends on where the writer left a book.

export interface SeededBook {
  /** Another kind is seeded as a book is: a journal's chapters are its days, an essay has one. */
  kind?: 'book' | 'journal' | 'essay'
  /** Each chapter's title and text. */
  chapters: { title: string; text: string }[]
  /** The writer's place: the chapter, from 0, and the paragraph in it. */
  place?: { chapter: number; paragraph: number; offset?: number; page?: number }
  /** Each chapter's pages on this screen's page; none, and no chapter is counted. */
  pages?: number[]
  subtitle?: string
  title?: string
  /** Other pieces, closed, each never opened on this device. */
  others?: { title: string; kind: 'book' | 'journal' | 'essay' }[]
  /** Text settings on this device. */
  settings?: Record<string, unknown>
}

/** A journal this device opened last, with these days, by their date, left on its last one. */
export const seedJournal = (page: Page, days: Record<string, string>, rest: Omit<SeededBook, 'kind' | 'chapters'> = {}): Promise<void> => {
  const chapters = Object.entries(days).map(([title, text]) => ({ title, text }))
  return seedBook(page, { kind: 'journal', title: 'Journal', chapters, place: { chapter: chapters.length - 1, paragraph: 0 }, ...rest })
}

/** An essay this device opened last. */
export const seedEssay = (page: Page, title: string, text: string, rest: Omit<SeededBook, 'kind' | 'chapters' | 'title'> = {}): Promise<void> =>
  seedBook(page, { kind: 'essay', title, chapters: [{ title: '', text }], place: { chapter: 0, paragraph: 0 }, ...rest })

/** A library as it would be stored, with a book this device opened last. */
export async function seedBook(
  page: Page,
  { kind = 'book', chapters, place, pages, subtitle, title = 'The harbour in winter', others = [], settings = {} }: SeededBook,
): Promise<void> {
  await page.goto('./#/')
  await expect(page.locator('.start.essay')).toBeVisible()
  await page.evaluate(
    ({ kind, chapters, place, pages, subtitle, title, others, settings, screen }) =>
      new Promise<void>((done) => {
        const now = Date.now()
        const sections = chapters.map((c, i) => ({ sectionId: `ch${i}`, title: c.title }))
        const at = place && chapters[place.chapter]!.text.split('\n\n')[place.paragraph]!
        const book = {
          id: 'book',
          kind,
          lang: 'en',
          createdAt: now,
          updatedAt: now,
          title,
          ...(subtitle ? { subtitle } : {}),
          sections,
          outlineId: null,
          words: Object.fromEntries(sections.map((s, i) => [s.sectionId, chapters[i]!.text.split(/\s+/).filter(Boolean).length])),
          ...(pages ? { pages: { [screen]: Object.fromEntries(sections.map((s, i) => [s.sectionId, pages[i]])) } } : {}),
          ...(place
            ? {
                place: {
                  sectionId: `ch${place.chapter}`,
                  paragraph: place.paragraph,
                  offset: place.offset ?? 0,
                  snippet: at!.replace(/[*>]/g, '').trim().slice(0, 160),
                  ...(place.page ? { page: place.page, screen } : {}),
                  caret: false,
                  at: now,
                },
              }
            : {}),
        }
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const tx = open.result.transaction(['pieces', 'working'], 'readwrite')
          tx.objectStore('pieces').put(book)
          chapters.forEach((c, i) => {
            tx.objectStore('working').put({ sectionId: `ch${i}`, pieceId: 'book', content: c.text, baseVersionId: null, updatedAt: now })
          })
          others.forEach((other, i) => {
            const then = now - (i + 1) * 60_000
            tx.objectStore('pieces').put({
              id: `other${i}`,
              kind: other.kind,
              lang: 'en',
              createdAt: then,
              updatedAt: then,
              title: other.title,
              sections: [{ sectionId: `o${i}`, title: '' }],
              outlineId: null,
              words: {},
            })
          })
          tx.oncomplete = () => {
            open.result.close()
            localStorage.setItem('elbowpatch.last', 'book')
            const all = { size: 'm', leading: 'normal', measure: 'narrow', align: 'left', dropcap: false, indent: false, ...settings }
            localStorage.setItem('elbowpatch.settings', JSON.stringify(all))
            // The counts stored were laid out at these settings: nothing forgets them.
            localStorage.setItem('elbowpatch.layout', [all.size, all.leading, all.measure, all.align, all.dropcap, all.indent].join(' '))
            done()
          }
        }
      }),
    { kind, chapters, place, pages, subtitle, title, others, settings, screen: page.viewportSize()!.width < 700 ? 'phone' : 'desktop' },
  )
  await page.reload()
  await expect(library(page)).toBeVisible()
}
