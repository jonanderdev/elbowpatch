import { expect, type Locator, type Page, test } from '@playwright/test'
import { caretToEnd, library, openTools, pieceNamed, saved } from './helpers'
import { seedBook, seedEssay } from './seeded'

// A plain line at the page's foot in a window smaller than the page (DESIGN.md, Lines at the page's foot): the text
// thins out before it meets the words. Where the whole page fits, and under a card, nothing does.

// One paragraph, so it fills each page to its last line.
const TEXT = Array(30).fill('Eleven boats went out before the light, and eleven came back, and nobody on the quay had counted them.').join(' ')
const OTHER = 'Rain on the skylight, and the harbour gone.'

const onPhone = (page: Page) => page.viewportSize()!.width < 700
const short = (page: Page) => page.setViewportSize(onPhone(page) ? { width: 390, height: 600 } : { width: 1440, height: 640 })
const line = (page: Page): Locator => page.locator('.line.calm')
const text = (page: Page): Locator => page.locator('.page-screen:not(.time-machine) .body')

/** Words of the first section put aside by a window long gone: the page that opens it says they are kept. */
const leftAside = (page: Page): Promise<void> =>
  page.evaluate(
    (markdown) =>
      new Promise<void>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const found = open.result.transaction('pieces').objectStore('pieces').get('book')
          found.onsuccess = () => {
            open.result.close()
            const entry = {
              piece: found.result,
              pieceId: 'book',
              sectionId: 'ch0',
              name: 'x.md',
              markdown,
              title: null,
              titles: {},
              from: [{ print: 'another' }],
            }
            localStorage.setItem('elbowpatch.unsaved.ch0.gone', JSON.stringify({ ...entry, at: Date.now(), page: 'gone' }))
            done()
          }
        }
      }),
    OTHER,
  )

/** The piece seeded opens, saying that other words are kept. */
async function openSaying(page: Page): Promise<void> {
  await leftAside(page)
  await page.goto('./#/p/book')
  await page.reload()
  await expect(line(page)).toBeVisible()
}

/** How strong the darkest mark is in each row of the text column, from the window's foot up, in 0–255 off the page's colour. */
async function inkFromFoot(page: Page): Promise<number[]> {
  const column = (await text(page).locator('p').first().boundingBox())!
  const height = page.viewportSize()!.height
  const shot = await page.screenshot({ clip: { x: column.x, y: height - 260, width: 270, height: 260 }, scale: 'css' })
  return page.evaluate(
    async (src) => {
      const img = new Image()
      img.src = src
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const at = canvas.getContext('2d')!
      at.drawImage(img, 0, 0)
      const { data } = at.getImageData(0, 0, img.width, img.height)
      const ground = getComputedStyle(document.documentElement).getPropertyValue('--page').trim()
      at.fillStyle = ground
      at.fillRect(0, 0, 1, 1)
      const clear = at.getImageData(0, 0, 1, 1).data[0]!
      return Array.from({ length: img.height }, (_, up) => {
        const row = img.height - 1 - up
        let most = 0
        for (let x = 0; x < img.width; x++) most = Math.max(most, Math.abs(data[(row * img.width + x) * 4]! - clear))
        return most
      })
    },
    `data:image/png;base64,${shot.toString('base64')}`,
  )
}
const most = (rows: number[], from: number, to: number) => Math.max(...rows.slice(from, to))

/** The text reaches the foot under the words, then thins out from full strength to nothing before them. */
async function thinsOut(page: Page): Promise<void> {
  // With the words themselves out of the picture, only what is behind them is left.
  const words = await page.addStyleTag({ content: '.line { visibility: hidden }' })
  const rows = await inkFromFoot(page)
  await words.evaluate((el) => el.parentNode!.removeChild(el))
  expect(most(rows, 0, 70), 'nothing behind the words').toBeLessThanOrEqual(2)
  expect(most(rows, 72, 98), 'thinner near them').toBeLessThan(most(rows, 100, 128))
  expect(most(rows, 130, 180), 'whole above').toBeGreaterThan(150)
}

test('in a window smaller than the page the text thins out before the line, and is whole again once it goes', async ({ page }) => {
  await short(page)
  await seedEssay(page, 'The harbour', TEXT)
  await openSaying(page)
  const before = await text(page).boundingBox()
  await thinsOut(page)

  await expect(line(page)).toHaveCount(0, { timeout: 8000 })
  expect(await text(page).boundingBox()).toEqual(before)
  // The text runs to the window's foot, with nothing over it.
  expect(most(await inkFromFoot(page), 0, 60)).toBeGreaterThan(150)
})

test('a press under the line goes to the text, as if nothing lay over it, and on a phone to the page button', async ({ page }) => {
  await short(page)
  await seedEssay(page, 'The harbour', TEXT)
  await openSaying(page)
  const under = (x: number, up: number) =>
    page.evaluate(
      ([x, up]) =>
        document
          .elementFromPoint(x!, innerHeight - up!)
          ?.closest('.flow, .page-button')
          ?.className.split(' ')[0],
      [x, up],
    )
  const { x } = (await text(page).locator('p').first().boundingBox())!
  for (const up of onPhone(page) ? [76, 110] : [6, 76, 110]) expect(await under(x + 100, up)).toBe('flow')
  if (onPhone(page)) {
    await expect(page.locator('.page-button')).toBeVisible()
    expect(await under(390 - 38, 46)).toBe('page-button')
    await page.locator('.page-button').click()
    await expect(page.locator('.tools')).toBeVisible()
  }
})

test('the strip is as wide as the page and stays under the rail', async ({ page }) => {
  test.skip(onPhone(page), 'the rail is desktop’s')
  await short(page)
  const chapters = Array.from({ length: 24 }, (_, i) => ({ title: `Chapter ${i + 1}`, text: i ? 'Words.' : TEXT }))
  await seedBook(page, { chapters, place: { chapter: 0, paragraph: 0 } })
  await openSaying(page)
  const strip = (await page.locator('.foot-strip').boundingBox())!
  // The page at its least, 540 × 0.9, on the window's middle; 70px and a 58px fade.
  expect(strip.width).toBeCloseTo(486, 0)
  expect(strip.x + strip.width / 2).toBeCloseTo(720, 0)
  expect(strip).toMatchObject({ y: 640 - 128, height: 128 })
  const rail = (await page.locator('.contents-rail').boundingBox())!
  expect(rail.x + rail.width).toBeLessThanOrEqual(strip.x)

  // Narrower, where the rail opens over the text, it lies over the strip too.
  await page.setViewportSize({ width: 800, height: 640 })
  await openSaying(page)
  await page.locator('.rail-toggle').click()
  await expect(page.locator('.contents-rail')).not.toHaveAttribute('data-folded')
  await expect(page.locator('.foot-strip')).toBeVisible()
  const over = () =>
    page.evaluate(() => {
      const strip = document.querySelector<HTMLElement>('.foot-strip')!
      strip.style.pointerEvents = 'auto'
      const { left } = strip.getBoundingClientRect()
      const top = document.elementFromPoint(left + 20, innerHeight - 100)
      return { crosses: left + 20 < 336, rail: !!top?.closest('.contents-rail') }
    })
  // Once it has slid in.
  await expect.poll(over).toEqual({ crosses: true, rail: true })
})

test('where the whole page fits there is no strip', async ({ page }) => {
  // The least window each page fits.
  await page.setViewportSize(onPhone(page) ? { width: 390, height: 658 } : { width: 1440, height: 765 })
  await seedEssay(page, 'The harbour', TEXT)
  await openSaying(page)
  await expect(page.locator('.foot-strip')).toBeHidden()
})

test('a card gets no strip', async ({ page }) => {
  await short(page)
  await seedEssay(page, 'The harbour', TEXT)
  await page.goto('./#/p/book')
  await openTools(page)
  await page.getByRole('button', { name: 'Export' }).click()
  await page.getByRole('button', { name: /Markdown/ }).click()
  await expect(page.locator('.line.surface')).toContainText('Saved as')
  await expect(page.locator('.foot-strip')).toHaveCount(0)
})

/** The Time Machine, open on the words the page had before it was written in just now. */
async function lookBack(page: Page): Promise<Locator> {
  const machine = page.locator('.time-machine')
  const open = async () => {
    await openTools(page)
    await page.getByRole('button', { name: 'Time Machine' }).click()
    await expect(machine).toBeVisible()
    await expect(machine.locator('.moment-name, .moment-note').first()).not.toHaveText('Finding your moments…')
  }
  // Opened once, it keeps the words as they are; changed since, they can be brought back.
  await open()
  await machine.getByRole('button', { name: 'Back to now' }).click()
  await expect(machine).toHaveCount(0)
  await caretToEnd(page)
  await page.keyboard.type(' Since.')
  await saved(page, 'Since.')
  await open()
  return machine
}

for (const [what, press, said] of [
  ['brought back', 'Bring essay back', 'Brought back from'],
  ['kept as a copy', 'Keep a copy', 'A copy of'],
] as const)
  test(`the line said as the Time Machine closes has the text thin out under it too: ${what}`, async ({ page }) => {
    await short(page)
    await seedEssay(page, 'The harbour', TEXT)
    await page.goto('./#/p/book')
    await expect(text(page)).toHaveAttribute('contenteditable', 'true')
    const machine = await lookBack(page)
    await machine.getByRole('button', { name: press }).click()
    await expect(machine).toHaveCount(0)
    await expect(line(page)).toContainText(said)
    await page.evaluate(() => window.scrollTo(0, 0))
    await thinsOut(page)
  })

// The line being written, or the moving end of a selection, stays in view: the page slides up just enough to have it
// out of the fade, as it does for a card over a phone's keyboard, and with the same manners.

/** What stands where, from the window's top, and how far the page has slid. */
const measured = (page: Page) =>
  page.evaluate(() => {
    const s = getSelection()!
    const range = document.createRange()
    range.setStart(s.focusNode!, s.focusOffset)
    const caret = [...range.getClientRects()].at(-1)!
    const strip = document.querySelector('.foot-strip')?.getBoundingClientRect()
    const root = document.scrollingElement!
    return {
      top: caret.top,
      bottom: caret.bottom,
      strip: strip?.height ? strip.top : null,
      slid: root.scrollTop,
      room: root.scrollHeight - root.clientHeight - root.scrollTop,
      head: document.querySelector('.head')!.getBoundingClientRect().bottom,
    }
  })

/** The caret on the lowest line on this page whose foot is above `y` from the window's top, with the focus in the text. */
async function caretAbove(page: Page, y: number): Promise<void> {
  await text(page).evaluate((body, y) => {
    ;(body as HTMLElement).focus({ preventScroll: true })
    const node = body.querySelector('p')!.firstChild as Text
    const width = document.documentElement.clientWidth
    const at = document.createRange()
    let found = 0
    let low = 0
    for (let i = 0; i < node.length; i += 5) {
      at.setStart(node, i)
      at.setEnd(node, i + 1)
      const b = at.getBoundingClientRect()
      if (b.left < 0 || b.right > width || b.bottom > y || b.bottom <= low) continue
      low = b.bottom
      found = i
    }
    getSelection()!.collapse(node, found + 10)
  }, y)
  // The editor has heard of it: it keeps its own caret else.
  await page.waitForTimeout(150)
}

/** The page open with no line yet, and `sayNow` to bring one on it. */
async function openQuiet(page: Page): Promise<() => Promise<void>> {
  await seedEssay(page, 'The harbour', TEXT)
  await page.goto('./#/p/book')
  await expect(text(page)).toHaveAttribute('contenteditable', 'true')
  const other = await page.context().newPage()
  await other.goto('./#/settings')
  return async () => {
    await leftAside(other)
    await page.bringToFront()
    await expect(line(page)).toBeVisible({ timeout: 15_000 })
  }
}

/** How far the selection menu stands above the words it is for: 10px. */
const menuAbove = (page: Page) =>
  page.evaluate(() => {
    const words = [...getSelection()!.getRangeAt(0).getClientRects()].filter((b) => b.height > 0 && b.left >= 0 && b.right <= innerWidth)
    const menu = document.querySelector('.selection-menu')
    return menu && Math.round(Math.min(...words.map((b) => b.top)) - menu.getBoundingClientRect().bottom)
  })

test('the page slides up just enough for the line being written, at once, and stays when the line goes', async ({ page }) => {
  await short(page)
  const sayNow = await openQuiet(page)
  await caretAbove(page, page.viewportSize()!.height - 10)
  const before = await measured(page)
  expect(before.slid).toBe(0)
  await sayNow()
  const now = await measured(page)
  expect(before.bottom).toBeGreaterThan(now.strip!)
  expect(now.strip! - now.bottom).toBeGreaterThanOrEqual(-1)
  expect(now.strip! - now.bottom).toBeLessThanOrEqual(1)
  // Typed on, it stays there.
  await page.keyboard.type(' On')
  const typed = await measured(page)
  expect(typed.strip! - typed.bottom).toBeGreaterThanOrEqual(-1)
  await expect(line(page)).toHaveCount(0, { timeout: 8000 })
  expect((await measured(page)).slid).toBe(typed.slid)
})

test('at the page’s end there is room to slide, which goes once the page is scrolled back out of it', async ({ page }) => {
  await short(page)
  const sayNow = await openQuiet(page)
  await page.evaluate(() => window.scrollTo(0, 9999))
  const end = (await page.evaluate(() => document.scrollingElement!.scrollTop)) as number
  await caretAbove(page, page.viewportSize()!.height)
  await sayNow()
  const now = await measured(page)
  expect(now.slid).toBeGreaterThan(end)
  expect(now.strip! - now.bottom).toBeGreaterThanOrEqual(-1)
  await expect(line(page)).toHaveCount(0, { timeout: 8000 })
  expect((await measured(page)).slid).toBe(now.slid)
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect.poll(() => measured(page).then((m) => m.room)).toBe(end)
})

test('nothing slides for a line in the clear, nor for a writer who scrolled away from the caret to read', async ({ page }) => {
  await short(page)
  const sayNow = await openQuiet(page)
  await caretAbove(page, 300)
  await sayNow()
  expect((await measured(page)).slid).toBe(0)
  await expect(line(page)).toHaveCount(0, { timeout: 8000 })

  // The caret on the first line, gone under the head.
  await caretAbove(page, 200)
  await page.setViewportSize({ width: page.viewportSize()!.width - 10, height: 330 })
  // Laid out at that width before anything is measured.
  await page.waitForTimeout(500)
  await page.evaluate(() => window.scrollTo(0, 260))
  const away = await measured(page)
  expect(away.bottom).toBeLessThan(away.head)
  await sayNow()
  expect((await measured(page)).slid).toBe(away.slid)
})

test('a selection grown to the foot keeps its moving end in view', async ({ page }) => {
  await short(page)
  const sayNow = await openQuiet(page)
  await caretAbove(page, 300)
  await page.keyboard.down('Shift')
  while ((await measured(page)).bottom < page.viewportSize()!.height - (onPhone(page) ? 80 : 40)) await page.keyboard.press('ArrowDown')
  await page.keyboard.up('Shift')
  await sayNow()
  const now = await measured(page)
  expect(now.slid).toBeGreaterThan(0)
  expect(now.strip! - now.bottom).toBeGreaterThanOrEqual(-1)
  await expect.poll(() => menuAbove(page)).toBe(10)
})

test('the selection menu stays over its words as the writer scrolls the window', async ({ page }) => {
  await short(page)
  await openQuiet(page)
  await caretAbove(page, 400)
  await page.keyboard.press('Shift+ArrowDown')
  await expect.poll(() => menuAbove(page)).toBe(10)
  await page.mouse.move(200, 300)
  await page.mouse.wheel(0, 50)
  await expect.poll(() => measured(page).then((m) => m.slid)).toBe(50)
  await expect.poll(() => menuAbove(page)).toBe(10)
})

test('a window resized while the line shows does not pull back a writer who scrolled away to read', async ({ page }) => {
  // Short enough to scroll the caret out of sight.
  const width = page.viewportSize()!.width
  await page.setViewportSize({ width, height: 400 })
  const sayNow = await openQuiet(page)
  await caretAbove(page, 200)
  await page.evaluate(() => window.scrollTo(0, 240))
  const away = await measured(page)
  expect(away.bottom).toBeLessThan(away.head)
  await sayNow()
  // As much as a phone's browser bar gives back.
  await page.setViewportSize({ width, height: 440 })
  await page.waitForTimeout(400)
  await expect(line(page)).toBeVisible()
  // Within what the resize itself moves, nowhere near the caret.
  expect(Math.abs((await measured(page)).slid - away.slid)).toBeLessThanOrEqual(5)
})

test('a window made smaller while the line shows: the strip comes, and the line being written is clear of it', async ({ page }) => {
  // Another width too, as a window only made shorter is taken for a phone's keyboard.
  const phone = onPhone(page)
  await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 })
  const sayNow = await openQuiet(page)
  await caretAbove(page, phone ? 520 : 690)
  await sayNow()
  await expect(page.locator('.foot-strip')).toBeHidden()
  await page.setViewportSize(phone ? { width: 380, height: 600 } : { width: 1400, height: 640 })
  await expect(page.locator('.foot-strip')).toBeVisible()
  await expect.poll(() => measured(page).then((m) => m.strip! - m.bottom)).toBeGreaterThanOrEqual(-1)
  expect((await measured(page)).top).toBeGreaterThanOrEqual((await measured(page)).head)
})

test('with the tools open over a line, the strip reaches as far up as the line does', async ({ page }) => {
  test.skip(!onPhone(page), 'the tools open on a phone alone')
  await short(page)
  await seedEssay(page, 'The harbour', TEXT)
  await page.goto('./#/p/book')
  await expect(text(page)).toHaveAttribute('contenteditable', 'true')
  await (await lookBack(page)).getByRole('button', { name: 'Keep a copy' }).click()
  await expect(page.locator('.time-machine')).toHaveCount(0)
  await openTools(page)
  await expect(page.locator('.tools')).toBeVisible()
  await expect(line(page)).toBeVisible()
  const top = (await line(page).boundingBox())!.y
  expect(600 - top).toBe(124)
  const hide = await page.addStyleTag({ content: '.line, .tools { visibility: hidden }' })
  const rows = await inkFromFoot(page)
  await hide.evaluate((el) => el.parentNode!.removeChild(el))
  expect(most(rows, 0, 124)).toBeLessThanOrEqual(2)
  expect(most(rows, 190, 240)).toBeGreaterThan(150)
})

test('a passage brought back near the foot, left selected, has its end in view', async ({ page }) => {
  await short(page)
  const parts = Array.from({ length: 14 }, (_, i) => `Paragraph ${i + 1} is one short line.`)
  await seedEssay(page, 'The harbour', parts.join('\n\n'))
  await page.goto('./#/p/book')
  await expect(text(page)).toHaveAttribute('contenteditable', 'true')
  const machine = await lookBack(page)
  // The paragraph that lands lowest in the window, but in it.
  const which = onPhone(page) ? 9 : 12
  if (onPhone(page)) await page.keyboard.press('PageDown')
  await machine.locator('.body').evaluate((body, which) => {
    getSelection()!.selectAllChildren(body.querySelectorAll('p')[which - 1]!)
  }, which)
  await page.getByRole('toolbar', { name: 'Selected words' }).getByRole('button', { name: 'Bring part back' }).click()
  await expect(machine).toHaveCount(0)
  await expect(line(page)).toContainText('Brought back from')
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe(parts[which - 1])
  const now = await measured(page)
  expect(now.slid).toBeGreaterThan(0)
  expect(now.strip! - now.bottom).toBeGreaterThanOrEqual(-1)
  expect(now.top).toBeGreaterThan(now.head)
  await expect.poll(() => menuAbove(page)).toBe(10)
})

test('back from the library with a line waiting, the caret put back near the foot is in view', async ({ page }) => {
  test.skip(onPhone(page), 'on a phone the caret waits for a tap')
  await short(page)
  await seedEssay(page, 'The harbour', TEXT)
  await page.goto('./#/p/book')
  await expect(text(page)).toHaveAttribute('contenteditable', 'true')
  await caretAbove(page, 630)
  const { bottom } = await measured(page)
  await page.locator('.head .home').click()
  await expect(library(page)).toBeVisible()
  const other = await page.context().newPage()
  await other.goto('./#/settings')
  await leftAside(other)
  // Settled: the line waits only for the page.
  await expect.poll(() => other.evaluate(() => localStorage.getItem('elbowpatch.unsaved.ch0.gone')), { timeout: 15_000 }).toBeNull()
  await page.bringToFront()
  await pieceNamed(page, 'The harbour').click()
  await expect(line(page)).toBeVisible()
  await expect(text(page)).toBeFocused()
  const now = await measured(page)
  expect(now.bottom + now.slid).toBeCloseTo(bottom, 0)
  expect(now.strip! - now.bottom).toBeGreaterThanOrEqual(-1)
})
