import { expect, type Page, test } from '@playwright/test'
import { library, write } from './helpers'

// A piece nothing stores yet, while the database takes no writes: its words wait, put aside (docs/decisions/0020),
// and every way back to their page finds them there. Reads go on working, as they do when a disk is full.

const NOW = new Date(2026, 9, 30, 10, 0)
const phone = (page: Page): boolean => page.viewportSize()!.width < 700

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    // The store asks for every transaction as one that may write: what is refused is the writing itself.
    for (const write of ['put', 'add', 'delete'] as const) {
      const real = IDBObjectStore.prototype[write] as (...args: unknown[]) => IDBRequest
      IDBObjectStore.prototype[write] = function (this: IDBObjectStore, ...args: unknown[]) {
        if (sessionStorage.getItem('refuse')) throw new DOMException('The disk is full.', 'QuotaExceededError')
        return real.apply(this, args)
      } as never
    }
  })
  await page.clock.setFixedTime(NOW)
  await page.goto('./')
})

/** Types where the text is, with the database refusing every write from here on. */
async function typeRefused(page: Page, words: string): Promise<void> {
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
  await page.evaluate(() => sessionStorage.setItem('refuse', 'yes'))
  await page.locator('.body').click()
  await page.keyboard.insertText(words)
  await expect(page.getByRole('alert')).toContainText("Can't save right now")
}
/** The text of every section the database holds. */
const stored = (page: Page): Promise<string[]> =>
  page.evaluate(
    () =>
      new Promise<string[]>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const all = open.result.transaction('working').objectStore('working').getAll()
          all.onsuccess = () => {
            open.result.close()
            done((all.result as { content: string }[]).map((w) => w.content))
          }
        }
      }),
  )
const worksAgain = (page: Page): Promise<void> => page.evaluate(() => sessionStorage.removeItem('refuse'))

test('a book’s first chapter, left for a new chapter and turned back to, opens with its words (F14)', async ({ page }) => {
  await write(page, 'Book')
  await typeRefused(page, 'Words of the first chapter.')
  const contents = phone(page) ? page.getByRole('dialog', { name: 'Contents' }) : page.getByRole('navigation', { name: 'Contents' })
  if (phone(page)) {
    await page.locator('.page-button').click()
    await page.locator('.tools .count').click()
  }
  await contents.getByRole('button', { name: '+ New chapter' }).click()
  await expect(page.locator('.body')).toHaveText('')
  await expect(page.locator('.title')).toHaveText('')
  await page.locator('.body').click()
  await page.keyboard.press('PageUp')
  await expect(page.locator('.body')).toHaveText('Words of the first chapter.')
  expect(await stored(page)).toEqual([])
  // Once storage works, they are stored once, and nothing beside them.
  await worksAgain(page)
  await expect.poll(() => stored(page), { timeout: 15_000 }).toEqual(['Words of the first chapter.'])
})

test('a journal’s today, left for another day and come back to, opens with its words, and is one day once stored (F9)', async ({ page }) => {
  test.skip(!phone(page), 'the month sheet is a phone’s')
  const month = page.getByRole('dialog', { name: 'Days' })
  const openMonth = async (): Promise<void> => {
    await page.locator('.page-button').click()
    await page.locator('.tools button.count').click()
    await expect(month).toBeVisible()
  }
  await write(page, 'Journal')
  await typeRefused(page, 'Written today.')
  await openMonth()
  await month.getByRole('button', { name: '4 October, nothing written', exact: true }).click()
  await expect(page.locator('.title')).toHaveText('Sunday 4 October')
  await expect(page.locator('.body')).toHaveText('')
  await openMonth()
  await month.getByRole('button', { name: /^30 October, / }).click()
  await expect(page.locator('.title')).toHaveText('Friday 30 October')
  await expect(page.locator('.body')).toHaveText('Written today.')
  await worksAgain(page)
  await expect.poll(() => stored(page), { timeout: 15_000 }).toEqual(['Written today.'])
})

test('a reload finds the library, which says the words wait; once storage works the piece is there with them', async ({ page }) => {
  await write(page, 'Essay')
  await typeRefused(page, 'Words not stored yet.')
  await page.reload()
  await expect(library(page)).toBeVisible()
  await expect(page.getByRole('alert')).toContainText("Can't save right now")
  await worksAgain(page)
  await expect.poll(() => stored(page), { timeout: 15_000 }).toEqual(['Words not stored yet.'])
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.locator('.open-piece, .closed-piece')).toHaveCount(1)
})

for (const kind of ['Essay', 'Book'] as const)
  test(`${kind}: left for the library and come back to, it opens with its words`, async ({ page }) => {
    await write(page, kind)
    await typeRefused(page, 'Words not stored yet.')
    await page.locator('.head .home').click()
    await expect(library(page)).toBeVisible()
    await page.goBack()
    await expect(page.locator('.body')).toHaveText('Words not stored yet.', { timeout: 8000 })
    expect(await stored(page)).toEqual([])
  })
