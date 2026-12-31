import { expect, type Page, test } from '@playwright/test'
import { seedBook } from './seeded'

// The line being written stays where it is (src/ui/page/useHeldStill.ts). Chromium looks for the caret in the wrong place in
// a paragraph that runs over from the page before, so that is where these are written: with a phone's keyboard up, where
// the page scrolls, and in a desktop window shorter than the page, where the window does.

const PARAGRAPH =
  'Nobody remembers the first draft. It is written in a hurry, at the kitchen table or on the train, and it is mostly a list of things the writer hopes to say.'
const GOES_ON = ' And so it goes on, a line and then one more, under the last one.'

const onPhone = (page: Page) => page.viewportSize()!.width < 700

/** What scrolls: the page over a phone's keyboard, the window on desktop. */
const scroller = (page: Page) => page.locator(onPhone(page) ? '.page-scroll' : 'html')

const settled = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done)))))

/** The last letter before the caret, from the window's top, how far the page is slid up, and what stands over and under the text. */
const line = (page: Page) =>
  page.evaluate(() => {
    const { focusNode, focusOffset } = getSelection()!
    const range = document.createRange()
    range.setStart(focusNode!, focusOffset - 1)
    range.setEnd(focusNode!, focusOffset)
    const { top, bottom } = [...range.getClientRects()].at(-1)!
    return {
      top,
      bottom,
      slid: document.querySelector('.page-scroll')!.scrollTop + document.scrollingElement!.scrollTop,
      head: document.querySelector('.head')!.getBoundingClientRect().bottom,
      foot: document.querySelector('.writing-bar')?.getBoundingClientRect().top ?? document.documentElement.clientHeight,
    }
  })

/** An essay whose last paragraph, `long` × PARAGRAPH, comes after `before` of them, the caret at its end on page `on`; and too little height for the page. */
async function writing(page: Page, before: number, long: number, on = 2) {
  await page.goto('./')
  await page.locator('.start.essay').click()
  await expect(page.locator('.title')).toBeFocused()
  await page.keyboard.type('The second draft')
  await page.keyboard.press('Enter')
  await expect(page.locator('.body')).toBeFocused()
  for (let i = 0; i < before; i++) {
    await page.keyboard.insertText(PARAGRAPH)
    await page.keyboard.press('Enter')
  }
  await page.keyboard.insertText(Array(long).fill(PARAGRAPH).join(' '))
  if (onPhone(page)) await expect(page.locator('.page-button')).toHaveAttribute('aria-label', new RegExp(`^Page ${on} of ${on}\\b`))
  else await expect(page.locator('.head-tools .count .visually-hidden')).toHaveText(new RegExp(`^Page ${on} of ${on}\\b`))
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 500 })
  if (onPhone(page)) await expect(page.locator('.writing-bar')).toBeVisible()
  await expect.poll(() => line(page).then((l) => l.foot - l.bottom)).toBeGreaterThan(0)
  await settled(page)
}

/** The writer puts the line `at` px from the top, or as near as the page goes. */
async function lineAt(page: Page, at: number) {
  const { top } = await line(page)
  await scroller(page).evaluate((el, by) => el.scrollBy(0, by), top - at)
  await settled(page)
  return line(page)
}

/** How far the page is slid up in every frame from now on; the answer gives each place it stood. */
async function everyFrame(page: Page): Promise<() => Promise<number[]>> {
  await page.evaluate(() => {
    const slid: number[] = []
    ;(window as unknown as { slid: number[] }).slid = slid
    const look = () => {
      slid.push(document.querySelector('.page-scroll')!.scrollTop + document.scrollingElement!.scrollTop)
      requestAnimationFrame(look)
    }
    look()
  })
  return async () => {
    await settled(page)
    return page.evaluate(() => [...new Set((window as unknown as { slid: number[] }).slid)])
  }
}

for (const [paragraph, before, long, at] of [
  ['runs over from the page before, just', { phone: 4, desktop: 6 }, { phone: 2, desktop: 3 }, 176],
  ['runs over from the page before, many lines in', { phone: 4, desktop: 5 }, { phone: 5, desktop: 5 }, 230],
  ['starts on the page', { phone: 6, desktop: 8 }, { phone: 1, desktop: 1 }, 230],
] as const) {
  test(`the line being written stays where it is in a paragraph that ${paragraph}`, async ({ page }) => {
    const screen = onPhone(page) ? 'phone' : 'desktop'
    await writing(page, before[screen], long[screen])
    const was = await lineAt(page, at)
    const frames = await everyFrame(page)
    await page.keyboard.type('.')
    expect((await line(page)).top).toBeCloseTo(was.top, 0)
    await page.keyboard.type(GOES_ON)
    await page.keyboard.press('Backspace')
    // The words went on to new lines, and the page never moved, not for a frame.
    expect((await line(page)).top).toBeGreaterThan(was.top + 15)
    expect(await frames()).toEqual([was.slid])
  })
}

test('moving the caret along the line, or selecting, does not move the page', async ({ page }) => {
  await writing(page, onPhone(page) ? 4 : 5, 5)
  const was = await lineAt(page, 230)
  const frames = await everyFrame(page)
  for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowRight', 'Shift+ArrowLeft', 'Shift+ArrowLeft', 'Alt+Shift+ArrowLeft']) {
    await page.keyboard.press(key)
    await settled(page)
  }
  expect((await line(page)).top).toBeCloseTo(was.top, 0)
  expect(await frames()).toEqual([was.slid])
})

test('a caret that leaves sight is followed, only as far as it needs', async ({ page }) => {
  await writing(page, onPhone(page) ? 4 : 5, onPhone(page) ? 5 : 9)
  // Down past the foot by writing.
  const low = await lineAt(page, onPhone(page) ? 380 : 440)
  for (const word of (GOES_ON + GOES_ON).split(/(?= )/)) {
    await page.keyboard.type(word)
    const { bottom, foot } = await line(page)
    expect(foot - bottom).toBeGreaterThanOrEqual(12)
    expect(foot - bottom).toBeLessThan(60)
  }
  if (onPhone(page)) expect((await line(page)).slid).toBeGreaterThan(low.slid)
  // Up past the head by ←.
  await lineAt(page, 100)
  for (let i = 0; i < 90; i++) await page.keyboard.press('ArrowLeft')
  await expect.poll(() => line(page).then((l) => l.top - l.head)).toBeGreaterThanOrEqual(0)
})

test('a writer who scrolled away to read is left alone, and comes back to the line by typing', async ({ page }) => {
  await writing(page, onPhone(page) ? 4 : 6, onPhone(page) ? 5 : 8)
  await lineAt(page, 380)
  await scroller(page).evaluate((el) => el.scrollTo(0, 0))
  await settled(page)
  expect(await scroller(page).evaluate((el) => el.scrollTop)).toBe(0)
  await page.keyboard.type('.')
  await expect.poll(() => line(page).then((l) => l.bottom <= l.foot && l.top >= l.head)).toBe(true)
})

/** Where the field with the focus stands from the window's top, and what stands over and under it. */
const field = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement!.getBoundingClientRect()
    const foot = document.querySelector('.writing-bar')?.getBoundingClientRect().top ?? document.documentElement.clientHeight
    return { top: Math.round(at.top), inSight: at.bottom > 70 && at.top >= 0 && at.top < foot }
  })

test('a key that goes from the text to the title shows the title', async ({ page }) => {
  await writing(page, 1, 1, 1)
  await page.setViewportSize({ width: page.viewportSize()!.width, height: onPhone(page) ? 420 : 400 })
  await settled(page)
  await scroller(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await settled(page)
  await page.keyboard.press('Shift+Tab')
  await expect(page.locator('.title')).toBeFocused()
  await settled(page)
  expect(await field(page)).toMatchObject({ inSight: true })
  await page.keyboard.type('x')
  await settled(page)
  expect(await field(page)).toMatchObject({ inSight: true })
})

test('a turn from the text to the book’s title page shows its title', async ({ page }) => {
  await seedBook(page, { chapters: [{ title: 'Salt', text: Array(3).fill(PARAGRAPH).join('\n\n') }], place: { chapter: 0, paragraph: 2 } })
  await page.goto('./#/p/book')
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
  await page.locator('.body p').last().click()
  await page.setViewportSize({ width: page.viewportSize()!.width, height: onPhone(page) ? 420 : 400 })
  await settled(page)
  await scroller(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await settled(page)
  await page.keyboard.press('PageUp')
  await expect(page.locator('.book-title')).toBeFocused()
  await settled(page)
  expect(await field(page)).toMatchObject({ inSight: true })
})

test('the wheel moves the page as far with someone typing as without', async ({ page }) => {
  test.skip(onPhone(page), 'a phone has no wheel')
  await writing(page, 5, 7)
  await page.mouse.move(720, 250)
  const frames = await everyFrame(page)
  for (let i = 0; i < 10; i++) {
    await page.keyboard.type('a')
    await page.mouse.wheel(0, 10)
  }
  await expect.poll(() => line(page).then((l) => l.slid)).toBe(100)
  const slid = await frames()
  expect(slid).toEqual([...slid].sort((a, b) => a - b))
})

test.describe('on an Android phone', () => {
  // The editor goes by this: there it hears of Backspace a moment late.
  test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Mobile Safari/537.36' })

  test('the line being written stays where it is as words are composed and taken back', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium' || !onPhone(page), 'only Chromium lets a test compose, and the keyboard is a phone’s')
    await writing(page, 4, 5)
    const was = await lineAt(page, 230)
    const frames = await everyFrame(page)
    await page.evaluate(() => {
      const w = window as unknown as { ended: number }
      w.ended = 0
      document.addEventListener('compositionend', () => w.ended++)
    })
    const ime = await page.context().newCDPSession(page)
    for (const text of ['w', 'wo', 'wor', 'word']) await ime.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    expect(await page.evaluate(() => (window as unknown as { ended: number }).ended)).toBe(0)
    await ime.send('Input.insertText', { text: 'words' })
    await expect(page.locator('.body p').last()).toHaveText(/words$/)
    for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace', { delay: 60 })
    await expect(page.locator('.body p').last()).toHaveText(/wo$/)
    expect(await frames()).toEqual([was.slid])
  })
})
