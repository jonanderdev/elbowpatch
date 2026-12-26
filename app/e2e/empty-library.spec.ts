import { expect, type Locator, type Page, test } from '@playwright/test'
import { allClosed, library, pieceNamed, pieces, saved, write } from './helpers'

// The empty library and an empty kind (DESIGN.md, The library): one line over blank objects to start from.

const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'

const start = (page: Page, words: string): Locator => library(page).getByRole('button', { name: words, exact: true })
const writeButton = (page: Page): Locator => page.getByRole('button', { name: 'Write', exact: true })
const words = (page: Page): Locator => page.getByRole('navigation', { name: 'Library' })
const links = (page: Page): Locator => page.getByRole('navigation', { name: 'About Elbowpatch' })
const object = (page: Page, name: string): Locator => start(page, name).locator('.object')
const boxOf = async (l: Locator) => (await l.boundingBox())!
const isPhone = (page: Page): boolean => page.viewportSize()!.width < 700

async function near(l: Locator, drawn: { x: number; y: number; width: number; height: number }): Promise<void> {
  const b = await boxOf(l)
  for (const side of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(b[side] - drawn[side]), `${side}: ${b[side]}`).toBeLessThan(1)
}

/** Each stands wholly under the one before it. */
async function inOrder(all: Locator[]): Promise<void> {
  let foot = 0
  for (const [i, l] of all.entries()) {
    const b = await boxOf(l)
    expect(b.y, `the ${i + 1}th`).toBeGreaterThanOrEqual(foot)
    foot = b.y + b.height
  }
}

test('an empty library offers three blank objects, and nothing else to choose or press', async ({ page }) => {
  await page.goto('./#/')
  await expect(library(page).getByText('Begin anywhere.')).toBeVisible()
  await expect(writeButton(page)).toHaveCount(0)
  await expect(words(page)).toHaveCount(0)
  const phone = isPhone(page)
  const names = ['Start a book', 'Start a journal', 'Start an essay']
  for (const [i, name] of names.entries()) {
    await near(object(page, name), phone ? { x: 24 + 121 * i, y: 327.6, width: 100, height: 137 } : { x: 371 + 254 * i, y: 305.6, width: 190, height: 260 })
    // Blank: its words stand under it, not on it.
    await expect(object(page, name)).toHaveText('')
  }
  // The words' middle: each link is 44px tall to tap.
  const foot = await boxOf(links(page))
  expect(Math.abs(foot.x + foot.width / 2 - (phone ? 195 : 720))).toBeLessThan(1)
  expect(Math.abs(foot.y + foot.height / 2 - (phone ? 809.5 : 865.5))).toBeLessThan(1)
  await expect(links(page)).toHaveText('Help·About·Source')
})

for (const [name, field] of [
  ['Start a book', '.book-title'],
  ['Start a journal', '.body'],
  ['Start an essay', '.title'],
] as const)
  test(`${name}: its first page opens, ready to write`, async ({ page }) => {
    await page.goto('./#/')
    await start(page, name).click()
    await expect(page.locator(field).first()).toBeVisible()
    await expect.poll(() => page.evaluate(() => (document.activeElement as HTMLElement | null)?.isContentEditable)).toBe(true)
  })

test('an empty kind says one line over its one object, and keeps the words and Write', async ({ page }) => {
  await essayAnd(page, 'Book')
  await words(page).getByRole('button', { name: 'Journal' }).click()
  await expect(library(page).getByText('No journal yet.')).toBeVisible()
  await expect(writeButton(page)).toBeVisible()
  await expect(library(page).getByRole('button', { name: /^Start / })).toHaveCount(1)
  await near(object(page, 'Start a journal'), isPhone(page) ? { x: 117, y: 287.6, width: 156, height: 214 } : { x: 625, y: 305.6, width: 190, height: 260 })
  await start(page, 'Start a journal').click()
  await expect(library(page)).toBeHidden()
})

/** An essay and a piece of this kind, back in the library. */
async function essayAnd(page: Page, kind: 'Book'): Promise<void> {
  await page.goto('./#/')
  await write(page, 'Essay')
  await expect(page.locator('.title')).toBeFocused()
  await page.keyboard.type('First draft')
  await page.keyboard.press('Enter')
  await page.keyboard.type('One.')
  await saved(page, 'One.')
  await page.locator('.head .home').click()
  await write(page, kind)
  await expect(page.locator('.book-title')).toBeFocused()
  await page.keyboard.type('Small rooms')
  await page.locator('.head .home').click()
  await expect(pieces(page)).toHaveCount(2)
}

for (const size of [
  { width: 1440, height: 420 },
  { width: 390, height: 420 },
  { width: 320, height: 480 },
])
  test(`in a window too short, ${size.width} × ${size.height}, an empty library scrolls and nothing overlaps`, async ({ page }) => {
    await page.setViewportSize(size)
    await page.goto('./#/')
    await expect(start(page, 'Start a book')).toBeVisible()
    await inOrder([page.locator('.library-mark'), library(page).getByText('Begin anywhere.'), start(page, 'Start a journal'), links(page)])
    await links(page).getByRole('link', { name: 'Help' }).scrollIntoViewIfNeeded()
    const foot = await boxOf(links(page))
    expect(foot.y + foot.height).toBeLessThanOrEqual(size.height)
    expect(await library(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  })

test('the only piece put away: its line stands over nothing', async ({ page }) => {
  await page.goto('./#/')
  await write(page, 'Essay')
  await expect(page.locator('.title')).toBeFocused()
  await page.keyboard.type('The only one')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Alone.')
  await saved(page, 'Alone.')
  await page.locator('.head .home').click()
  await allClosed(page)
  await pieceNamed(page, 'The only one').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Put away' }).click()
  await expect(library(page).getByText('Begin anywhere.')).toBeVisible()
  const line = await boxOf(page.getByRole('status').filter({ hasText: 'Put away for 30 days.' }))
  for (const l of [links(page), start(page, 'Start a book')]) {
    const b = await boxOf(l)
    const apart = b.y >= line.y + line.height || b.y + b.height <= line.y || b.x >= line.x + line.width || b.x + b.width <= line.x
    expect(apart).toBe(true)
  }
})

test('at night the words under the objects are as bright as the line over them, not dimmed by the shade', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('./#/')
  await page.evaluate(() => document.fonts.ready)
  await expect(library(page)).toHaveCSS('opacity', '1')
  const png = [...(await start(page, 'Start a journal').locator('.start-words').screenshot({ animations: 'disabled', scale: 'css' }))]
  const brightest = await page.evaluate(async (png) => {
    const image = await createImageBitmap(new Blob([new Uint8Array(png)]))
    const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')!
    canvas.drawImage(image, 0, 0)
    return Math.max(...canvas.getImageData(0, 0, image.width, image.height).data.filter((_, i) => i % 4 === 0))
  }, png)
  // #e6e6e3; under the shade it was about 214.
  expect(brightest).toBeGreaterThan(220)
})

test.describe('in Safari outside the Home Screen', () => {
  test.use({ userAgent: IPHONE_SAFARI })

  const note = (page: Page): Locator => library(page).locator('p', { hasText: 'Write from your Home Screen and your words stay.' })

  test('the note stands under the start objects, and Not now ends it', async ({ page }) => {
    await page.goto('./#/')
    await expect(note(page)).toBeVisible()
    if (isPhone(page)) expect(Math.abs((await boxOf(note(page))).y - 600)).toBeLessThan(1)
    const before = await boxOf(start(page, 'Start a book'))
    await inOrder([start(page, 'Start a book'), note(page), page.getByRole('link', { name: 'Show me how' }), links(page)])
    await page.getByRole('button', { name: 'Not now' }).click()
    await expect(note(page)).toHaveCount(0)
    // Nothing the writer was about to press moves.
    expect(await boxOf(start(page, 'Start a book'))).toEqual(before)
    await page.reload()
    await expect(start(page, 'Start a book')).toBeVisible()
    await expect(note(page)).toHaveCount(0)
  })

  for (const height of [664, 480])
    test(`on a phone ${height} tall it covers nothing`, async ({ page }) => {
      await page.setViewportSize({ width: 375, height })
      await page.goto('./#/')
      await expect(note(page)).toBeVisible()
      await inOrder([
        page.locator('.library-mark'),
        library(page).getByText('Begin anywhere.'),
        start(page, 'Start a journal'),
        note(page),
        page.getByRole('link', { name: 'Show me how' }),
        links(page),
      ])
    })
})
