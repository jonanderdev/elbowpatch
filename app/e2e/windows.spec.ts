import { expect, type Page, test } from '@playwright/test'
import { caretToEnd, openTools, saved, savedName } from './helpers'
import { seedBook } from './seeded'

test('a second window opens the piece read-only, and Write here hands it over', async ({ page, context }) => {
  await page.goto('./')
  await page.locator('.start.essay').click()
  await expect(page.locator('.title')).toBeFocused()
  await page.keyboard.type('Two windows')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Written in the first.')
  await saved(page, 'Written in the first.')

  const second = await context.newPage()
  await second.goto(page.url())
  await expect(second.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
  await expect(second.locator('.body')).toHaveAttribute('contenteditable', 'false')

  // Words typed a moment before the other window takes over are not lost.
  await page.keyboard.type(' Last words here.')
  await second.getByRole('button', { name: 'Write here' }).click()
  // The first window saved before letting go; the second starts from it.
  await expect(second.locator('.body')).toContainText('Written in the first. Last words here.')
  await expect(second.locator('.body')).toHaveAttribute('contenteditable', 'true')
  await expect(page.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'false')

  await caretToEnd(second)
  await second.keyboard.type(' And in the second.')
  await saved(second, 'And in the second.')
  await second.reload()
  await expect(second.locator('.body')).toContainText('Last words here. And in the second.')
})

const machine = (page: Page) => page.locator('.time-machine')
const bringBack = (page: Page) => machine(page).getByRole('button', { name: 'Bring essay back' })

async function lookBack(page: Page): Promise<void> {
  await openTools(page)
  await page.getByRole('button', { name: 'Time Machine' }).click()
  await expect(machine(page)).toBeVisible()
  await expect(machine(page).locator('.moment-name, .moment-note').first()).not.toHaveText('Finding your moments…')
}

/** An essay in the first window with a moment behind it: "Earlier words." then "Later words.". */
async function essayWithAMoment(page: Page): Promise<void> {
  await page.goto('./')
  await page.locator('.start.essay').click()
  await expect(page.locator('.title')).toBeFocused()
  await page.keyboard.type('Two windows')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Earlier words.')
  await saved(page, 'Earlier words.')
  await lookBack(page)
  await machine(page).getByRole('button', { name: 'Back to now' }).click()
  // It fades out over the page for a moment before it is gone.
  await expect(machine(page)).toHaveCount(0)
  await caretToEnd(page)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Later words.')
  await saved(page, 'Later words.')
}

test('another window can look back, but bring back is off and Copy stands alone', async ({ page, context }) => {
  await essayWithAMoment(page)
  const second = await context.newPage()
  await second.goto(page.url())
  await expect(second.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
  await lookBack(second)
  await expect(machine(second).locator('.body')).toContainText('Earlier words.')

  // Standing in secondary, and doing nothing.
  await expect(bringBack(second)).toHaveAttribute('aria-disabled', 'true')
  await bringBack(second).click({ force: true })
  await expect(machine(second)).toBeVisible()
  await expect(machine(second).getByRole('alert')).toHaveCount(0)

  // Selected words offer Copy alone.
  await machine(second)
    .locator('.body')
    .evaluate((body) => {
      const range = document.createRange()
      range.selectNodeContents(body.querySelector('p')!)
      getSelection()!.removeAllRanges()
      getSelection()!.addRange(range)
    })
  await expect(second.getByRole('toolbar', { name: 'Selected words' }).getByRole('button')).toHaveText(['Copy'])

  // Nothing was written: the piece is as the first window left it.
  await second.getByRole('button', { name: 'Back to now' }).click()
  await expect(machine(second)).toHaveCount(0)
  await expect(second.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
  await expect(second.getByRole('button', { name: 'Write here' })).toBeVisible()
  await expect(second.locator('.body')).toContainText('Later words.')
  await second.reload()
  await expect(second.locator('.body')).toContainText('Later words.')

  // Keep a copy leaves the piece alone, and still works.
  await lookBack(second)
  await machine(second).getByRole('button', { name: 'Keep a copy' }).click()
  await expect(machine(second)).toHaveCount(0)
  await expect(second.locator('.line.calm')).toContainText('kept as a new essay')
})

test('losing the piece to another window while looking back turns bring back off', async ({ page, context }) => {
  await essayWithAMoment(page)
  await lookBack(page)
  await expect(bringBack(page)).not.toHaveAttribute('aria-disabled', 'true')

  const second = await context.newPage()
  await second.goto(page.url())
  await second.getByRole('button', { name: 'Write here' }).click()
  await expect(second.locator('.body')).toHaveAttribute('contenteditable', 'true')

  await expect(bringBack(page)).toHaveAttribute('aria-disabled', 'true')
  await bringBack(page).click({ force: true })
  await expect(machine(page)).toBeVisible()
  await page.getByRole('button', { name: 'Back to now' }).click()
  await expect(machine(page)).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Write here' })).toBeVisible()
  await expect(page.locator('.body')).toContainText('Later words.')
})

test('a window that only reads exports the titles as the other window has stored them', async ({ page, context }) => {
  await seedBook(page, {
    subtitle: 'A year',
    chapters: [
      { title: 'Salt', text: 'Salt on the windows.' },
      { title: 'The ferry', text: 'Eleven boats went out.' },
    ],
    place: { chapter: 0, paragraph: 0 },
  })
  await page.goto('./#/p/book')
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
  const second = await context.newPage()
  await second.goto('./#/p/book')
  await expect(second.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()

  await page.locator('.subtitle').fill('Two years')
  await page.locator('.title').fill('The ice')
  await expect.poll(() => bookTitles(second)).toEqual(['Two years', 'The ice'])

  await openTools(second)
  await second.getByRole('button', { name: 'Export' }).filter({ visible: true }).first().click()
  const coming = second.waitForEvent('download')
  await second.getByRole('button', { name: /Markdown/ }).click()
  const file = await coming
  expect(savedName(file)).toBe('The harbour in winter.md')
  let text = ''
  for await (const chunk of (await file.createReadStream()) as unknown as AsyncIterable<Uint8Array>) text += new TextDecoder().decode(chunk)
  expect(text).toBe('# The harbour in winter\n\n*Two years*\n\n## The ice\n\nSalt on the windows.\n\n## The ferry\n\nEleven boats went out.\n')
})

/** The book's subtitle and its first chapter's title, as stored. */
const bookTitles = (page: Page): Promise<string[]> =>
  page.evaluate(
    () =>
      new Promise<string[]>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const found = open.result.transaction('pieces').objectStore('pieces').get('book')
          found.onsuccess = () => {
            open.result.close()
            done([found.result.subtitle, found.result.sections[0].title])
          }
        }
      }),
  )
