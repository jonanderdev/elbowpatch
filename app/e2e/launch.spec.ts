import { expect, type Page, test } from '@playwright/test'
import { openTools, pieceNamed } from './helpers'
import { seedBook, seedJournal } from './seeded'

// A launch the service worker cannot answer: the first after installing, or after the browser cleared it.
test.use({ serviceWorkers: 'block' })

test('on a slow launch the launch screen shows, and stays long enough to read', async ({ page }) => {
  const asked: string[] = []
  page.on('request', (r) => asked.push(r.url()))
  await page.route('**/assets/index-*', async (route) => {
    await new Promise((r) => setTimeout(r, 1500))
    await route.continue()
  })
  await page.addInitScript(() => {
    const seen = window as unknown as { shown?: number; gone?: number }
    requestAnimationFrame(() => {
      seen.shown = performance.now()
    })
    new MutationObserver(() => {
      if (document.getElementById('launch')?.hidden) seen.gone ??= performance.now()
    }).observe(document, { subtree: true, attributes: true })
  })

  await page.goto('./')
  await expect(page.locator('#launch')).toBeHidden()

  const onScreen = await page.evaluate(() => {
    const { shown, gone } = window as unknown as { shown: number; gone: number }
    return gone - shown
  })
  expect(onScreen).toBeGreaterThan(900)
  // The mark comes with the page, so it needs no second trip to the network.
  expect(asked.filter((url) => url.includes('launch-mark'))).toEqual([])
})

/** Leaves words as the app once lost them: stored and counted under a section that neither the piece nor any outline lists, with two moments. */
async function lose(page: Page, first: string, then: string, at: number): Promise<void> {
  await page.evaluate(
    ({ first, then, at }) =>
      new Promise<void>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const tx = open.result.transaction(['pieces', 'working', 'versions'], 'readwrite')
          const own = { pieceId: 'book', sectionId: 'lost' }
          const pieces = tx.objectStore('pieces')
          const book = pieces.get('book')
          book.onsuccess = () => pieces.put({ ...book.result, words: { ...book.result.words, lost: then.split(' ').length } })
          tx.objectStore('versions').put({ ...own, id: 'v1', parentId: null, seq: 1, createdAt: at, content: first })
          tx.objectStore('versions').put({ ...own, id: 'v2', parentId: 'v1', seq: 2, createdAt: at + 600_000, content: then })
          tx.objectStore('working').put({ ...own, content: then, baseVersionId: 'v2', updatedAt: at + 600_000 })
          tx.oncomplete = () => {
            open.result.close()
            done()
          }
        }
      }),
    { first, then, at },
  )
}

const listed = (page: Page): Promise<string[]> =>
  page.evaluate(
    () =>
      new Promise((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const book = open.result.transaction('pieces').objectStore('pieces').get('book')
          book.onsuccess = () => {
            open.result.close()
            done(book.result.sections.map((s: { title: string }) => s.title))
          }
        }
      }),
  )

const TWO = [
  { title: 'One', text: 'Salt on the windows.' },
  { title: 'Two', text: 'The ferry.' },
]

test('a chapter whose words never joined the book is its last after a launch, with its moments, once, though two windows open together', async ({
  page,
  context,
}) => {
  await seedBook(page, { chapters: TWO, title: 'The harbour', place: { chapter: 0, paragraph: 0 } })
  await lose(page, 'A lost page.', 'A lost page, found.', Date.now() - 86_400_000)
  const other = await context.newPage()
  await Promise.all([page.reload(), other.goto('./#/')])
  await expect(pieceNamed(page, 'The harbour')).toBeVisible()
  await expect(pieceNamed(other, 'The harbour')).toBeVisible()
  expect(await listed(page)).toEqual(['One', 'Two', ''])
  await other.close()
  await page.reload()

  await pieceNamed(page, 'The harbour').click()
  const phone = page.viewportSize()!.width < 700
  if (phone) {
    await openTools(page)
    await page.locator('.tools .count').click()
  }
  const contents = phone ? page.getByRole('dialog', { name: 'Contents' }) : page.getByRole('navigation', { name: 'Contents' })
  await expect(contents.locator('.contents-title')).toHaveText(['One', 'Two', 'Untitled'])
  await contents.locator('.contents-row').last().click()
  await expect(page.locator('.body')).toHaveText('A lost page, found.')
  expect(await listed(page)).toEqual(['One', 'Two', ''])

  await openTools(page)
  await page.getByRole('button', { name: 'Time Machine' }).click()
  await expect(page.locator('.time-machine .body')).toHaveText('A lost page.')
})

test('a journal’s day whose words never joined it is back under its date after a launch', async ({ page }) => {
  await seedJournal(page, { '2026-10-26': 'Salt on the windows.', '2026-10-29': 'The ferry.' })
  // By this device's calendar, whatever its time zone.
  await lose(page, 'A lost page.', 'A lost page, found.', new Date(2026, 9, 27, 0, 30).getTime())
  await page.reload()
  await expect(pieceNamed(page, 'Journal')).toBeVisible()
  expect(await listed(page)).toEqual(['2026-10-26', '2026-10-27', '2026-10-29'])
})
