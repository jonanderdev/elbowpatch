import { expect, type Locator, type Page, test } from '@playwright/test'
import { caretToEnd, openTools, saved } from './helpers'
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

for (const [what, press, said] of [
  ['brought back', 'Bring essay back', 'Brought back from'],
  ['kept as a copy', 'Keep a copy', 'A copy of'],
] as const)
  test(`the line said as the Time Machine closes has the text thin out under it too: ${what}`, async ({ page }) => {
    await short(page)
    await seedEssay(page, 'The harbour', TEXT)
    await page.goto('./#/p/book')
    await expect(text(page)).toHaveAttribute('contenteditable', 'true')
    const machine = page.locator('.time-machine')
    const open = async () => {
      await openTools(page)
      await page.getByRole('button', { name: 'Time Machine' }).click()
      await expect(machine).toBeVisible()
    }
    // Opened once, it keeps the words as they are; changed since, they can be brought back.
    await open()
    await expect(machine.locator('.moment-name, .moment-note').first()).not.toHaveText('Finding your moments…')
    await machine.getByRole('button', { name: 'Back to now' }).click()
    await expect(machine).toHaveCount(0)
    await caretToEnd(page)
    await page.keyboard.type(' Since.')
    await saved(page, 'Since.')
    await open()
    await machine.getByRole('button', { name: press }).click()
    await expect(machine).toHaveCount(0)
    await expect(line(page)).toContainText(said)
    await page.evaluate(() => window.scrollTo(0, 0))
    await thinsOut(page)
  })
