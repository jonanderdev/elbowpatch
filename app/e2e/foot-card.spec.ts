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

/** The next save gets stuck: the connection has dropped, and opening the database again never answers, until `answers`. */
const hang = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { hung?: IDBOpenDBRequest }
    const { transaction } = IDBDatabase.prototype
    const { open } = IDBFactory.prototype
    IDBDatabase.prototype.transaction = () => {
      IDBDatabase.prototype.transaction = transaction
      IDBFactory.prototype.open = function (...name) {
        IDBFactory.prototype.open = open
        w.hung = open.apply(this, name)
        w.hung.addEventListener('success', (e) => e.isTrusted && e.stopImmediatePropagation())
        return w.hung
      }
      throw new DOMException('The connection is gone.', 'InvalidStateError')
    }
  })
const answers = (page: Page) => page.evaluate(() => void (window as unknown as { hung: IDBOpenDBRequest }).hung.dispatchEvent(new Event('success')))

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

test('a save stuck for 5 seconds is said there too, clear of the line being written, and the card goes once it lands', async ({ page }) => {
  await essay(page, 8)
  await page.keyboard.press('PageUp')
  await keyboardUp(page)
  await hang(page)
  await page.keyboard.type('x')
  await page.waitForFunction(() => (window as unknown as { hung?: unknown }).hung !== undefined)
  await expect(card(page)).toHaveCount(0)
  await expect(page.getByRole('alert')).toContainText(FAILED, { timeout: 10_000 })
  await standsAboveTheBar(page)
  expect((await card(page).boundingBox())!.width).toBe(358)
  const now = await measured(page)
  expect(now.card! - now.caret).toBeGreaterThanOrEqual(CLEAR)
  await page.getByRole('button', { name: 'Save a copy' }).click({ trial: true })
  await answers(page)
  await expect(card(page)).toHaveCount(0, { timeout: 15_000 })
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

/** Inside the row, 12px above the writing bar's place, with nothing of it cut. */
async function standsAboveTheBar(page: Page) {
  const { width, height } = page.viewportSize()!
  const box = (await card(page).boundingBox())!
  expect(box.x).toBe(16)
  expect(box.x + box.width).toBeLessThanOrEqual(width - 16)
  expect(box.y + box.height).toBeCloseTo(height - 12 - 44 - 12, 0)
  expect(await card(page).evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true)
}

for (const width of [390, 320]) {
  test(`“Saved as …” stands above the writing bar at ${width}, as wide as its words, and the line being written clear of it`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await essay(page, 8)
    await page.keyboard.press('PageUp')
    await keyboardUp(page)
    await openTools(page)
    await page.getByRole('button', { name: 'Export' }).click()
    await page.getByRole('button', { name: /Markdown/ }).click()
    await expect(card(page)).toHaveText('Saved as The second draft.md.')
    await standsAboveTheBar(page)
    expect((await card(page).boundingBox())!.width).toBeLessThan(260)
    // Back to the text while it is still there.
    await tapLineAbove(page, (await measured(page)).card!)
    await page.keyboard.type('x')
    await expect(page.locator('.writing-bar')).toBeVisible()
    await standsAboveTheBar(page)
    const now = await measured(page)
    expect(now.card! - now.caret).toBeGreaterThanOrEqual(CLEAR)
  })

  test(`“Open in another window” stands there too at ${width}, and Write here can be pressed`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 844 })
    await essay(page, 3)
    await keyboardUp(page)
    const second = await context.newPage()
    await second.goto(page.url())
    await second.getByRole('button', { name: 'Write here' }).click()
    await expect(card(page)).toContainText('Open in another window')
    await standsAboveTheBar(page)
    await page.getByRole('button', { name: 'Write here' }).click()
    await expect(card(page)).toHaveCount(0)
    await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
  })
}

test('on the narrowest phone a failed save’s card fills the row, each sentence whole on its line', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await essay(page, 3)
  await keyboardUp(page, 300)
  await fail(page)
  await standsAboveTheBar(page)
  const box = (await card(page).boundingBox())!
  expect(box.width).toBe(288)
  expect(box.height).toBeCloseTo(58.4, 0)
  await page.getByRole('button', { name: 'Save a copy' }).click({ trial: true })
  const now = await measured(page)
  expect(now.card! - now.caret).toBeGreaterThanOrEqual(CLEAR)
})

test('on a wide touch screen the card stands 12px above the writing bar, a book’s rail open too', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.goto('./')
  await page.locator('.start.book').click()
  await expect(page.locator('.book-title')).toBeFocused()
  await page.keyboard.type('The harbour in winter')
  await expect(page.locator('.contents-rail:not([data-folded]) .new-chapter')).toBeVisible()
  await keyboardUp(page, 480)
  await fail(page)
  const box = (await card(page).boundingBox())!
  const bar = (await page.locator('.writing-bar').boundingBox())!
  expect(bar.y - (box.y + box.height)).toBeCloseTo(12, 0)
})

/** The line being written is on screen, whole, with nothing over it; and where it stands. */
const lineInSight = (page: Page) =>
  page.evaluate(() => {
    const caret = [...getSelection()!.getRangeAt(0).getClientRects()].at(-1)!
    const seen = [caret.top + 2, caret.bottom - 2].every((y) => [-3, -40].every((x) => !!document.elementFromPoint(caret.left + x, y)?.closest('.flow')))
    return { seen, top: Math.round(caret.top) }
  })

// What is left above the keyboard of a phone on its side, and of a small one upright.
for (const [width, height, left] of [
  [844, 390, 181],
  [667, 375, 166],
  [320, 568, 225],
] as const) {
  for (const carded of [false, true]) {
    test(`with ${left}px left above the keyboard at ${width}, the line being written stays in sight ${carded ? 'with a card' : 'with none'}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height })
      await essay(page, 2)
      await keyboardUp(page, left)
      if (carded) await fail(page)
      const tops = new Set<number>()
      for (const letter of 'and so') {
        await page.keyboard.type(letter)
        const now = await lineInSight(page)
        expect(now.seen).toBe(true)
        tops.add(now.top)
      }
      // It stands still while its words are typed.
      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1)
      if (carded) await page.getByRole('button', { name: 'Save a copy' }).click({ trial: true })
    })
  }
}

for (const [width, height, left] of [
  [844, 390, 181],
  [667, 375, 166],
] as const) {
  test(`on its side at ${width}, a book’s card stands level with the writing bar, touching neither it nor the page button`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('./')
    await page.locator('.start.book').click()
    await expect(page.locator('.book-title')).toBeFocused()
    await page.keyboard.type('The harbour')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.keyboard.type('One')
    await page.keyboard.press('Enter')
    await expect(page.locator('.body')).toBeFocused()
    await keyboardUp(page, left)
    await fail(page)
    const box = (await card(page).boundingBox())!
    const bar = (await page.locator('.writing-bar').boundingBox())!
    expect(box.y + box.height / 2).toBeCloseTo(bar.y + bar.height / 2, 0)
    expect(box.x - (bar.x + bar.width)).toBeGreaterThanOrEqual(6)
    const button = await page.locator('.page-button').boundingBox()
    expect((button?.x ?? width) - (box.x + box.width)).toBeGreaterThanOrEqual(6)
  })
}

test('on its side, “Saved as …” stands clear of the tools bar it came from, however long the name', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 })
  await essay(page, 1)
  await page.locator('.title').focus()
  await page.keyboard.type(' of a long letter about the harbour and the ferry in winter')
  await keyboardUp(page, 166)
  await openTools(page)
  await page.getByRole('button', { name: 'Export' }).click()
  // By key: the sheet is so short here that the middle of its button is out of view.
  await page.getByRole('button', { name: /Markdown/ }).press('Enter')
  await expect(card(page)).toContainText('Saved as')
  const box = (await card(page).boundingBox())!
  const tools = (await page.locator('.tools').boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(16)
  expect(tools.x - (box.x + box.width)).toBeGreaterThanOrEqual(6)
  // Beside the writing bar once the tools are closed.
  await page.keyboard.press('Escape')
  await expect(page.locator('.tools')).toHaveCount(0)
  await page.locator('.body').focus()
  await expect(page.locator('.writing-bar')).toBeVisible()
  const beside = (await card(page).boundingBox())!
  const bar = (await page.locator('.writing-bar').boundingBox())!
  expect(beside.x - (bar.x + bar.width)).toBeGreaterThanOrEqual(6)
})

test('Return right after a letter in the title does not slide the page to the text', async ({ page }) => {
  await page.goto('./')
  await page.locator('.start.essay').click()
  await expect(page.locator('.title')).toBeFocused()
  // Long enough for the text to start under the writing bar.
  await page.keyboard.insertText('The second draft of a long letter about the harbour, the ferry and the winter that would not end, whatever anyone said')
  await keyboardUp(page, 300)
  await page.locator('.page-scroll').evaluate((el) => el.scrollTo(0, 0))
  // Both in one frame, as a fast hand or a phone's keyboard gives them.
  await page.evaluate(() => {
    document.execCommand('insertText', false, 'x')
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  await expect(page.locator('.body')).toBeFocused()
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  // Still where it was, under the bar: the app slid nothing for it. (Firefox shows the title's own caret by itself.)
  const { caret, bar } = await measured(page)
  expect(caret).toBeGreaterThan(bar!)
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
