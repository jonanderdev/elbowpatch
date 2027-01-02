import { expect, type Page, test } from '@playwright/test'
import { caretToEnd, library, openTools, pieceNamed, saved } from './helpers'
import { seedBook, seedEssay, seedJournal } from './seeded'

// The calm line a page says when a save kept both (docs/decisions/0020): that other words are in the Time Machine, or
// that a chapter is back. The words come as another window leaves them, put aside; the page that shows the line is
// the app's own. The orders it comes in are in src/ui/app/lineToSay.test.ts.

const START = 'Salt on the windows.'
const OTHER = 'Rain on the skylight, and the harbour gone.'
const today = (): string => {
  const d = new Date()
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}
const line = (page: Page) => page.locator('.line.calm')
const kept = (section: string) => `Other words from this ${section} are kept in the Time Machine.`

/** Words of a section that a window long gone put aside, written from a text that is not the stored one. From another tab, the app hears of them at once. */
const leftAside = (page: Page, sectionId: string, words: string): Promise<void> =>
  page.evaluate(
    ({ sectionId, words }) =>
      new Promise<void>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const found = open.result.transaction('pieces').objectStore('pieces').get('book')
          found.onsuccess = () => {
            open.result.close()
            const piece = found.result
            if (!piece.sections.some((s: { sectionId: string }) => s.sectionId === sectionId)) piece.sections.push({ sectionId, title: '' })
            const entry = { piece, pieceId: 'book', sectionId, name: 'x.md', markdown: words, title: null, titles: {}, from: [{ print: 'another' }] }
            localStorage.setItem(`elbowpatch.unsaved.${sectionId}.gone`, JSON.stringify({ ...entry, at: Date.now(), page: 'gone' }))
            done()
          }
        }
      }),
    { sectionId, words },
  )

/** The book as it is once its last chapter has left it: removed when empty, or its words put back onto the one before. */
const lastChapterLeft = (page: Page, how: 'removed' | 'rejoined'): Promise<void> =>
  page.evaluate(
    (how) =>
      new Promise<void>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const tx = open.result.transaction(['pieces', 'working', 'outlines'], 'readwrite')
          const found = tx.objectStore('pieces').get('book')
          found.onsuccess = () => {
            const piece = found.result
            const left = piece.sections.at(-1)
            if (how === 'removed') {
              left.title = ''
              tx.objectStore('working').put({ sectionId: left.sectionId, pieceId: 'book', content: '', baseVersionId: null, updatedAt: piece.updatedAt })
            }
            const sections = [...piece.sections]
            // After any the app took by itself.
            const now = Date.now()
            tx.objectStore('outlines').put({ id: 'before', pieceId: 'book', parentId: null, seq: 1000, createdAt: now, title: piece.title, sections })
            delete piece.words[left.sectionId]
            // The book keeps how it left, as the app does when a chapter is removed or a split undone: stamped no earlier than the last outline to list it.
            const mark = { [left.sectionId]: { how: how === 'removed' ? 'removed' : 'unsplit', at: now } }
            tx.objectStore('pieces').put({ ...piece, sections: piece.sections.slice(0, -1), outlineId: 'before', left: mark })
          }
          tx.oncomplete = () => {
            open.result.close()
            done()
          }
        }
      }),
    how,
  )

const CHAPTERS = [
  { title: 'Salt', text: START },
  { title: 'The ferry', text: 'The ferry at seven.' },
  { title: 'Winter', text: 'Eleven boats went out.' },
]

async function chapterBack(page: Page, how: 'removed' | 'rejoined'): Promise<void> {
  await seedBook(page, { chapters: CHAPTERS, place: { chapter: 1, paragraph: 0 } })
  await lastChapterLeft(page, how)
  await leftAside(page, 'ch2', 'Nobody counted them back in.')
  await page.goto('./#/p/book')
  await page.reload()
}

const REMOVED = "A chapter you removed is back. It had words that weren't saved yet."

test('words kept since are said on the page they came to, once, and a tick in the Time Machine leads to them', async ({ page, context }) => {
  await seedEssay(page, 'The harbour', START)
  await page.goto('./#/p/book')
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
  await caretToEnd(page)
  await page.keyboard.type(' Written here.')
  await saved(page, 'Written here.')
  const before = await page.locator('.body').boundingBox()

  const second = await context.newPage()
  await second.goto('./#/settings')
  await leftAside(second, 'ch0', OTHER)
  await page.bringToFront()
  await expect(line(page)).toHaveText(kept('essay'), { timeout: 15_000 })
  await expect(line(page)).toHaveAttribute('role', 'status')
  // Nothing moved, and the caret is where it was.
  expect(await page.locator('.body').boundingBox()).toEqual(before)
  await page.keyboard.type(' And on.')
  await expect(page.locator('.body')).toHaveText(`${START} Written here. And on.`)

  await expect(line(page)).toHaveCount(0, { timeout: 8000 })
  await page.reload()
  await expect(page.locator('.body')).toContainText('And on.')
  await page.waitForTimeout(1500)
  await expect(line(page)).toHaveCount(0)

  await openTools(page)
  await page.getByRole('button', { name: 'Time Machine' }).click()
  const machine = page.locator('.time-machine')
  await expect(machine.locator('.tick[data-kept]')).toHaveCount(1)
  // Its ticks taken one by one from the first, the kept one has the words.
  const at = await machine.locator('.tick').evaluateAll((all) => all.findIndex((t) => t.hasAttribute('data-kept')))
  await machine.getByRole('slider').focus()
  await page.keyboard.press('Home')
  for (let i = 0; i < at; i++) await page.keyboard.press('ArrowRight')
  await expect(machine.getByRole('slider')).toHaveAttribute('aria-valuenow', String(at))
  await expect(machine.locator('.body')).toHaveText(OTHER)
})

test('at launch the line waits behind the library, and is said once the piece is opened', async ({ page }) => {
  await seedEssay(page, 'The harbour', START)
  await leftAside(page, 'ch0', OTHER)
  await page.reload()
  await expect(library(page)).toBeVisible()
  // Longer than the line stands: the page is laid out behind the library all along.
  await page.waitForTimeout(6000)
  await expect(line(page)).toHaveCount(0)
  await pieceNamed(page, 'The harbour').click()
  await expect(line(page)).toHaveText(kept('essay'))
})

test('with the tools open on a full page, the line never lies over the text: it waits until they close', async ({ page, context }) => {
  test.skip(page.viewportSize()!.width >= 700, 'the tools open on a phone alone')
  await seedEssay(page, 'The harbour', Array(60).fill('Eleven boats went out before the light, and eleven came back.').join(' '))
  await page.goto('./#/p/book')
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
  await openTools(page)
  await expect(page.locator('.tools')).toBeVisible()
  const second = await context.newPage()
  await second.goto('./#/settings')
  await leftAside(second, 'ch0', OTHER)
  await page.bringToFront()
  // Settled within the 5 seconds words put aside are tried again.
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('elbowpatch.unsaved.'))), { timeout: 15_000 }).toBe(false)
  await page.waitForTimeout(500)
  // Asked once: waited for, it would be gone by itself.
  expect(await line(page).count()).toBe(0)
  await page.keyboard.press('Escape')
  await expect(line(page)).toHaveText(kept('essay'))
})

test('on a journal’s day the line has the foot to itself: the day’s words stand aside, and come back after it', async ({ page }) => {
  await seedJournal(page, { [today()]: START })
  await leftAside(page, 'ch0', OTHER)
  await page.goto('./#/p/book')
  await page.reload()
  await expect(line(page)).toHaveText(kept('day'))
  await expect(page.locator('.day-words')).toHaveCount(0)
  await expect(line(page)).toHaveCount(0, { timeout: 8000 })
  await expect(page.locator('.day-words')).toHaveText('4 words')
})

for (const [how, said] of [
  ['removed', REMOVED],
  ['rejoined', "A chapter that had left the book is back. It had words that weren't saved yet."],
] as const)
  test(`a chapter ${how} that came back is said on another page of its book, and Contents lists it`, async ({ page }) => {
    await chapterBack(page, how)
    await expect(line(page)).toHaveText(said)
    await expect(page.locator('.body')).toHaveText('The ferry at seven.')
    if (page.viewportSize()!.width < 700) await page.locator('.running-control').click()
    await expect(page.locator('.contents-row')).toHaveCount(3)
  })
