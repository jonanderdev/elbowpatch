import { expect, type Page, test } from '@playwright/test'
import { openTools } from './helpers'
import { seedEssay } from './seeded'

// Once a file is saved from the page, the phone's tools bar closes with the sheet, so "Saved as …" stands beside the
// page button and covers no text (DESIGN.md, Export). With the phone's keyboard up: foot-card.spec.ts.

// One paragraph, so its lines go on to the page's foot.
const FULL = Array(12)
  .fill('Nobody remembers the first draft. It is written in a hurry, at the kitchen table or on the train, and it is mostly a list of things.')
  .join(' ')
const phone = (page: Page) => page.viewportSize()!.width < 700
const card = (page: Page) => page.locator('.line.surface')
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Export' })
const row = (page: Page, kind: 'Markdown' | 'PDF') => sheet(page).getByRole('button', { name: new RegExp(kind) })

async function openExport(page: Page): Promise<void> {
  await seedEssay(page, 'The second draft', FULL)
  await page.goto('./#/p/book')
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
  await openTools(page)
  await page.locator('.tools, .head-tools').getByRole('button', { name: 'Export' }).filter({ visible: true }).press('Enter')
  await expect(row(page, 'Markdown')).toBeFocused()
}

/** The foot of the lowest line of text on the page in view. */
const textEnds = (page: Page) =>
  page.evaluate(() => {
    const range = document.createRange()
    range.selectNodeContents(document.querySelector('.body')!)
    const width = document.documentElement.clientWidth
    return Math.max(...[...range.getClientRects()].filter((b) => b.left >= 0 && b.right <= width && b.height < 40).map((b) => b.bottom))
  })

for (const [kind, name] of [
  ['Markdown', 'The second draft.md'],
  ['PDF', 'The second draft.pdf'],
] as const) {
  test(`${kind} saved on a phone: the tools close, the card stands beside the page button clear of the text, and the button has the focus`, async ({
    page,
  }) => {
    test.skip(!phone(page), 'the tools bar is a phone’s')
    await openExport(page)
    await row(page, kind).press('Enter')
    await expect(card(page)).toHaveText(`Saved as ${name}.`, { timeout: 60_000 })
    await expect(card(page)).toHaveAttribute('role', 'status')
    await expect(sheet(page)).toHaveCount(0)
    await expect(page.locator('.tools')).toHaveCount(0)
    await expect(page.locator('.page-button')).toBeFocused()

    const box = (await card(page).boundingBox())!
    const button = (await page.locator('.page-button').boundingBox())!
    expect(box.x).toBe(16)
    expect(box.y + box.height).toBeCloseTo(button.y + button.height, 0)
    expect(button.x - (box.x + box.width)).toBeGreaterThanOrEqual(12)
    const end = await textEnds(page)
    // A full page: its last line reaches where the card stood above the open bar, 56px up.
    expect(end).toBeGreaterThan(box.y - 56)
    expect(end).toBeLessThanOrEqual(box.y)
  })

  test(`${kind} saved on desktop: the focus goes back to Export in the head`, async ({ page }) => {
    test.skip(phone(page), 'a phone has no head tools')
    await openExport(page)
    await row(page, kind).press('Enter')
    await expect(card(page)).toHaveText(`Saved as ${name}.`, { timeout: 60_000 })
    await expect(page.locator('.head-tools').getByRole('button', { name: 'Export' })).toBeFocused()
  })
}

test.describe('with nothing saved', () => {
  test.use({ serviceWorkers: 'block' })

  test('the tools stay open while the pages are set, after a PDF that cannot be made, and after Done', async ({ page }) => {
    test.skip(!phone(page), 'the tools bar is a phone’s')
    let fail = (): void => {}
    const asked = new Promise<void>((done) => {
      fail = done
    })
    await page.route(/\/assets\/(pdf|makePdf)-.*\.js$/, async (route) => {
      await asked
      await route.abort()
    })
    await openExport(page)
    await row(page, 'PDF').press('Enter')
    await expect(sheet(page)).toContainText('Setting your pages…')
    await expect(page.locator('.tools')).toBeVisible()
    fail()
    await expect(sheet(page)).toContainText('Couldn’t make the PDF just now.')
    await expect(page.locator('.tools')).toBeVisible()
    await sheet(page).getByRole('button', { name: 'Done' }).press('Enter')
    await expect(sheet(page)).toHaveCount(0)
    await expect(page.locator('.tools')).toBeVisible()
    await expect(card(page)).toHaveCount(0)
  })
})

test.describe('a PDF that is ready late', () => {
  test.use({ serviceWorkers: 'block' })

  /** Starts a PDF and closes the sheet while it is made. The file comes once the answer is called. */
  async function pdfLater(page: Page): Promise<() => void> {
    let go = (): void => {}
    const held = new Promise<void>((done) => {
      go = done
    })
    await page.route(/\/assets\/(pdf|makePdf)-.*\.js$/, async (route) => {
      await held
      await route.continue()
    })
    await openExport(page)
    await row(page, 'PDF').press('Enter')
    await expect(sheet(page)).toContainText('Setting your pages…')
    await sheet(page).getByRole('button', { name: 'Done' }).press('Enter')
    await expect(sheet(page)).toHaveCount(0)
    return go
  }
  const said = (page: Page) => expect(card(page)).toHaveText('Saved as The second draft.pdf.', { timeout: 60_000 })
  /** Long enough for a focus given back a frame later to have landed. */
  const settled = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))

  test('with the sheet closed and the tools still open, the tools close and the page button has the focus', async ({ page }) => {
    test.skip(!phone(page), 'the tools bar is a phone’s')
    const ready = await pdfLater(page)
    await expect(page.locator('.tools')).toBeVisible()
    ready()
    await said(page)
    await expect(page.locator('.tools')).toHaveCount(0)
    await expect(page.locator('.page-button')).toBeFocused()
  })

  test('back in the text, the caret and the page stay where they are, and typing goes on there', async ({ page }) => {
    const ready = await pdfLater(page)
    if (phone(page)) await page.keyboard.press('Escape')
    await expect(page.locator('.tools')).toHaveCount(0)
    const { width, height } = page.viewportSize()!
    await page.mouse.click(width / 2, height / 2)
    await expect(page.locator('.body')).toBeFocused()
    await page.keyboard.type('one')
    const place = () =>
      page.evaluate(() => {
        const s = getSelection()!
        const text = document.querySelector('.body p')!.getBoundingClientRect()
        return { at: s.focusOffset, in: s.focusNode?.textContent, left: text.left, top: text.top }
      })
    const before = await place()
    ready()
    await said(page)
    await settled(page)
    await expect(page.locator('.body')).toBeFocused()
    expect(await place()).toEqual(before)
    await page.keyboard.type('two')
    await expect(page.locator('.body')).toContainText('onetwo')
  })

  test('the tools opened again, and a sheet from them, stay open', async ({ page }) => {
    test.skip(!phone(page), 'the tools bar is a phone’s')
    const ready = await pdfLater(page)
    await page.keyboard.press('Escape')
    await expect(page.locator('.tools')).toHaveCount(0)
    await page.locator('.page-button').press('Enter')
    await page.locator('.tools').getByRole('button', { name: 'Text settings' }).press('Enter')
    const settings = page.getByRole('dialog', { name: 'Text settings' })
    await expect(settings.getByRole('radio', { name: 'Medium' })).toBeFocused()
    ready()
    await said(page)
    await settled(page)
    await expect(settings).toBeVisible()
    await expect(page.locator('.tools')).toBeVisible()
    await expect(settings.getByRole('radio', { name: 'Medium' })).toBeFocused()
  })

  test('the tools opened again on their own stay open', async ({ page }) => {
    test.skip(!phone(page), 'the tools bar is a phone’s')
    const ready = await pdfLater(page)
    await page.keyboard.press('Escape')
    await expect(page.locator('.tools')).toHaveCount(0)
    await page.locator('.page-button').press('Enter')
    await expect(page.locator('.tools')).toBeVisible()
    ready()
    await said(page)
    await settled(page)
    await expect(page.locator('.tools')).toBeVisible()
  })
})
