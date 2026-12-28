import { expect, type Page, test } from '@playwright/test'
import { openTools, saved } from './helpers'

// A card at the page's foot with the phone's keyboard up (DESIGN.md, Lines at the page's foot): above the
// writing bar, and the line being written clear of it.
test.skip(({ viewport }) => viewport!.width >= 700, 'the keyboard is a phone’s')

const PARAGRAPH =
  'Nobody remembers the first draft. It is written in a hurry, at the kitchen table or on the train, and it is mostly a list of things the writer hopes to say.'
const FAILED = "Can't save right now. Your words are still here."
/** The line being written stands 16px clear of the card; a browser scrolls by whole pixels. */
const CLEAR = 15

/** An essay of `paragraphs`, stored, the caret after its last word. One page of it is about five. */
async function essay(page: Page, paragraphs: number) {
  await page.goto('./')
  await page.locator('.start.essay').click()
  await expect(page.locator('.title')).toBeFocused()
  await page.keyboard.type('The second draft')
  for (let i = 1; i <= paragraphs; i++) {
    await page.keyboard.press('Enter')
    await page.keyboard.insertText(`${i}. ${PARAGRAPH}`)
  }
  await page.keyboard.type(' Stored.')
  await saved(page, 'Stored.')
}

/** The keyboard comes up, as a browser that shortens the window for it does. */
async function keyboardUp(page: Page, height = 500) {
  await page.setViewportSize({ width: page.viewportSize()!.width, height })
  await expect(page.locator('.page-screen')).toHaveAttribute('data-keyboard')
}

/** Storage refuses every save, or takes them again. */
const refuse = (page: Page, on: boolean) =>
  page.evaluate((on) => {
    const w = window as unknown as { tx?: IDBDatabase['transaction'] }
    w.tx ??= IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction = on
      ? () => {
          throw new DOMException('The disk is full.', 'QuotaExceededError')
        }
      : w.tx
  }, on)

const card = (page: Page) => page.locator('.line.surface')

/** What stands where on screen, and how far the page is slid up. */
const measured = (page: Page) =>
  page.evaluate(() => {
    const top = (s: string) => document.querySelector(s)?.getBoundingClientRect().top
    const sel = getSelection()!
    const range = sel.getRangeAt(0).cloneRange()
    const at = sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode?.parentElement
    const caret = [...range.getClientRects()].at(-1) ?? at!.getBoundingClientRect()
    return {
      caret: caret.bottom,
      caretTop: caret.top,
      card: top('.line.surface'),
      bar: top('.writing-bar'),
      slid: document.querySelector('.page-scroll')!.scrollTop,
    }
  })

/** The caret in the lowest line whose foot is above `y`, put there by a tap. */
async function tapLineAbove(page: Page, y: number) {
  const line = await page.evaluate((y) => {
    const range = document.createRange()
    range.selectNodeContents(document.querySelector('.body')!)
    const width = document.documentElement.clientWidth
    const boxes = [...range.getClientRects()].filter((b) => b.left >= 0 && b.right <= width && b.width > 60 && b.height < 40 && b.bottom < y)
    const low = boxes.reduce((a, b) => (b.bottom > a.bottom ? b : a))
    return { x: low.left + 40, y: (low.top + low.bottom) / 2 }
  }, y)
  await page.mouse.click(line.x, line.y)
}

/** The save fails, and the card says so. The words typed go in at the caret. */
async function fail(page: Page) {
  await refuse(page, true)
  await page.keyboard.type('x')
  await expect(card(page)).toBeVisible()
  await expect(card(page)).toContainText('Save a copy')
}

test('a failed save’s card stands above the writing bar, the row wide, a line for each sentence, and Save a copy can be pressed', async ({ page }) => {
  await essay(page, 1)
  await keyboardUp(page)
  await fail(page)
  await expect(page.getByRole('alert')).toContainText(FAILED)
  const box = (await card(page).boundingBox())!
  const bar = (await page.locator('.writing-bar').boundingBox())!
  expect(box.x).toBe(16)
  expect(box.width).toBe(358)
  expect(box.y + box.height).toBeCloseTo(bar.y - 12, 0)
  // Two lines of 18.2px, 10px round them and the edge.
  expect(box.height).toBeCloseTo(58.4, 0)
  const first = (await card(page).getByText("Can't save right now.", { exact: true }).boundingBox())!
  const second = (await card(page).getByText('Your words are still here.', { exact: true }).boundingBox())!
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height - 1)
  const button = page.getByRole('button', { name: 'Save a copy' })
  const pressed = (await button.boundingBox())!
  expect(pressed.x + pressed.width).toBeCloseTo(374 - 17, 0)
  // A press lands on the button, not on the bar over it.
  const download = page.waitForEvent('download')
  await button.click()
  await download
})

test('the page slides up only as far as the line being written needs, and stays when the card goes', async ({ page }) => {
  await essay(page, 8)
  await page.keyboard.press('PageUp')
  await keyboardUp(page)

  // High on the page, the line is clear already: nothing moves.
  await tapLineAbove(page, 300)
  let before = await measured(page)
  await fail(page)
  let after = await measured(page)
  expect(after.slid).toBe(before.slid)
  expect(after.caretTop).toBeCloseTo(before.caretTop, 0)
  await refuse(page, false)
  await expect(card(page)).toHaveCount(0, { timeout: 15000 })

  // Just above the writing bar, the card would cover it.
  await tapLineAbove(page, (await measured(page)).bar!)
  await page.keyboard.type('y')
  before = await measured(page)
  expect(before.caret).toBeGreaterThan(400)
  await fail(page)
  after = await measured(page)
  expect(after.card! - after.caret).toBeGreaterThanOrEqual(CLEAR)
  expect(after.card! - after.caret).toBeLessThan(17)
  expect(after.slid).toBeGreaterThan(before.slid)

  // The card goes: the page stays, and typing on moves nothing.
  await refuse(page, false)
  await expect(card(page)).toHaveCount(0, { timeout: 15000 })
  expect((await measured(page)).slid).toBe(after.slid)
  await page.keyboard.type('z')
  expect((await measured(page)).slid).toBe(after.slid)
})

test('the page’s last line clears the card, and the page does not fall back when the card goes', async ({ page }) => {
  await essay(page, 8)
  await page.keyboard.press('PageUp') // the caret to the end of a full page
  await keyboardUp(page)
  await fail(page)
  const { caret, card: top, slid } = await measured(page)
  expect(top! - caret).toBeGreaterThanOrEqual(CLEAR)
  // The scroll's end leaves it clear too.
  await page.locator('.page-scroll').evaluate((el) => el.scrollTo(0, el.scrollHeight))
  const end = await measured(page)
  expect(end.card! - end.caret).toBeGreaterThanOrEqual(CLEAR)
  expect(end.slid).toBeGreaterThanOrEqual(slid)

  await refuse(page, false)
  await expect(card(page)).toHaveCount(0, { timeout: 15000 })
  expect((await measured(page)).slid).toBe(end.slid)

  // The room goes with the keyboard.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.page-screen')).not.toHaveAttribute('data-keyboard')
  expect(await page.locator('.page-scroll').evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0)
})

test('the card comes and goes while someone types on the last line: the caret is never covered, and the page never goes back', async ({ page }) => {
  await essay(page, 2)
  await keyboardUp(page)
  await page.evaluate(() => {
    const seen: { covered: number; slid: number; caret: number; cards: number }[] = []
    ;(window as unknown as { seen: typeof seen }).seen = seen
    const look = () => {
      const range = getSelection()!.getRangeAt(0)
      const caret = [...range.getClientRects()].at(-1)
      const card = document.querySelector('.line.surface')?.getBoundingClientRect()
      const bar = document.querySelector('.writing-bar')?.getBoundingClientRect()
      if (caret && bar)
        seen.push({
          covered: caret.bottom - (card ?? bar).top,
          slid: document.querySelector('.page-scroll')!.scrollTop,
          caret: getSelection()!.focusOffset,
          cards: card ? 1 : 0,
        })
      requestAnimationFrame(look)
    }
    look()
  })
  const words = 'And she wrote on, '
  let typed = ''
  for (const refused of [true, false, true, false]) {
    await refuse(page, refused)
    await expect(async () => {
      typed += words
      await page.keyboard.type(words, { delay: 90 })
      await expect(card(page)).toHaveCount(refused ? 1 : 0, { timeout: 1 })
    }).toPass({ timeout: 20000, intervals: [1] })
  }
  // The last frame, with the card gone.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  // All on one page, which a turn would rightly bring back to its top.
  await expect(page.locator('.page-button')).toHaveAttribute('aria-label', /^Page 1 of 1\b/)
  const seen = await page.evaluate(() => (window as unknown as { seen: { covered: number; slid: number; caret: number; cards: number }[] }).seen)
  expect(seen.filter((s, i) => i > 0 && s.cards !== seen[i - 1]!.cards).length).toBeGreaterThanOrEqual(4)
  expect(Math.max(...seen.map((s) => s.covered))).toBeLessThanOrEqual(0)
  expect(seen.every((s, i) => i === 0 || (s.slid >= seen[i - 1]!.slid && s.caret >= seen[i - 1]!.caret))).toBe(true)
  // Every letter went in where the caret was.
  await expect(page.locator('.body p').last()).toHaveText(`2. ${PARAGRAPH} Stored.${typed}`.trimEnd())
})

test('the page turns under the card as it fills, and the line being written is in sight at the next one’s top', async ({ page }) => {
  await essay(page, 5)
  await keyboardUp(page)
  await fail(page)
  await page.keyboard.insertText(` ${PARAGRAPH} ${PARAGRAPH}`)
  await page.keyboard.type(' On.')
  await expect(page.locator('.page-button')).toHaveAttribute('aria-label', /^Page 2 of 2\b/)
  const { caret, caretTop, card: top } = await measured(page)
  expect(caretTop).toBeGreaterThanOrEqual(64)
  expect(top! - caret).toBeGreaterThanOrEqual(CLEAR)
})

test('the card comes while a word is being composed: the composition goes on, clear of it', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium lets a test compose')
  await essay(page, 8)
  await page.keyboard.press('PageUp')
  await keyboardUp(page)
  await tapLineAbove(page, (await measured(page)).bar!)
  await refuse(page, true)
  await page.evaluate(() => {
    const w = window as unknown as { ended: number }
    w.ended = 0
    document.addEventListener('compositionend', () => w.ended++)
  })
  const ime = await page.context().newCDPSession(page)
  await ime.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 })
  await expect(card(page)).toBeVisible({ timeout: 10000 })
  let now = await measured(page)
  expect(now.card! - now.caret).toBeGreaterThanOrEqual(CLEAR)
  expect(await page.evaluate(() => (window as unknown as { ended: number }).ended)).toBe(0)
  await ime.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 })
  now = await measured(page)
  expect(now.card! - now.caret).toBeGreaterThanOrEqual(CLEAR)
  await ime.send('Input.insertText', { text: '日本' })
  await expect(page.locator('.body')).toContainText('日本')
  await expect(page.locator('.body')).not.toContainText('に')
})

test('a writer who scrolled away from the caret to read is not brought back by the card', async ({ page }) => {
  await essay(page, 8)
  await page.keyboard.press('PageUp')
  await keyboardUp(page)
  await refuse(page, true)
  await page.keyboard.type('x')
  await page.locator('.page-scroll').evaluate((el) => el.scrollTo(0, 0))
  await expect(card(page)).toBeVisible()
  expect((await measured(page)).slid).toBe(0)
})

test('the keyboard comes up with the card already there, and the line tapped stands clear of it', async ({ page }) => {
  await essay(page, 8)
  await page.keyboard.press('PageUp')
  await fail(page)
  await keyboardUp(page)
  await expect.poll(async () => measured(page).then((m) => m.card! - m.caret)).toBeGreaterThanOrEqual(CLEAR)
})

test('“Saved as …” stands above the writing bar too, as wide as its words', async ({ page }) => {
  await essay(page, 3)
  await keyboardUp(page)
  await openTools(page)
  await page.getByRole('button', { name: 'Export' }).click()
  await page.getByRole('button', { name: /Markdown/ }).click()
  await expect(card(page)).toHaveText('Saved as The second draft.md.')
  const box = (await card(page).boundingBox())!
  expect(box.x).toBe(16)
  expect(box.width).toBeLessThan(300)
  // 12px above the bar, whichever bar stands there.
  expect(box.y + box.height).toBeCloseTo(500 - 12 - 44 - 12, 0)
})

test('“Open in another window” stands there too, and Write here can be pressed', async ({ page, context }) => {
  await essay(page, 3)
  await keyboardUp(page)
  const second = await context.newPage()
  await second.goto(page.url())
  await second.getByRole('button', { name: 'Write here' }).click()
  await expect(card(page)).toContainText('Open in another window')
  const box = (await card(page).boundingBox())!
  expect(box.x).toBe(16)
  expect(box.y + box.height).toBeCloseTo(500 - 12 - 44 - 12, 0)
  await page.getByRole('button', { name: 'Write here' }).click()
  await expect(card(page)).toHaveCount(0)
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
})

test('on a small phone, a title being written stands clear of the card', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await page.goto('./')
  await page.locator('.start.book').click()
  await expect(page.locator('.book-title')).toBeFocused()
  await page.keyboard.type('The harbour in winter')
  await page.keyboard.press('Enter')
  await expect(page.locator('.subtitle')).toBeFocused()
  await page.keyboard.type('a novel')
  await saved(page, '')
  await keyboardUp(page, 364)
  await fail(page)
  const now = await measured(page)
  expect(now.card! - now.caret).toBeGreaterThanOrEqual(CLEAR)
  // It goes on to more lines, and stays clear.
  await page.keyboard.type(' in four seasons, with a ferry, a lighthouse and a winter that would not end')
  await expect.poll(() => measured(page).then((m) => m.card! - m.caret)).toBeGreaterThanOrEqual(CLEAR)
})
