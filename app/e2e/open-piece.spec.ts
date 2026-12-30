import { expect, type Locator, type Page, test } from '@playwright/test'
import { library, pieceNamed, saved, write } from './helpers'
import { seedEssay, seedJournal } from './seeded'

// The journal or the essay the writer was in lies open in the library too (DESIGN.md, The library). A book does in open-book.spec.ts.

const NOW = new Date('2026-10-27T10:00:00')
const TODAY = '2026-10-27'
const phone = (page: Page): boolean => page.viewportSize()!.width < 700

const openPiece = (page: Page): Locator => page.locator('.open-piece')
const sheet = (page: Page, side: 'left' | 'right'): Locator => page.locator(`.open-journal .open-sheet.${side}`)
const paper = (page: Page): Locator => page.locator('.open-essay .open-paper')
const long = (name: string, paragraphs = 40): string =>
  Array.from({ length: paragraphs }, (_, p) => Array.from({ length: 30 }, (_, w) => `${name}${p}w${w}`).join(' ')).join('\n\n')

/** The words of the text that show on a sheet, in order, and whether each line of them stands whole on it. */
async function shown(on: Locator): Promise<{ words: string[]; whole: boolean }> {
  return on.locator('.open-words').evaluate((el) => {
    const clip = el.getBoundingClientRect()
    const words: string[] = []
    let whole = true
    const walker = document.createTreeWalker(el.querySelector('.open-text')!, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const range = document.createRange()
      for (const match of node.textContent!.matchAll(/\S+/g)) {
        range.setStart(node, match.index)
        range.setEnd(node, match.index + match[0].length)
        const r = range.getBoundingClientRect()
        if (r.left >= clip.right || r.right <= clip.left || r.bottom <= clip.top || r.top >= clip.bottom) continue
        words.push(match[0])
        if (r.top < clip.top - 0.5 || r.bottom > clip.bottom + 0.5) whole = false
      }
    }
    return { words, whole }
  })
}

/** Everything stored, but the page counts the page behind the library keeps. */
const stored = (page: Page): Promise<string> =>
  page.evaluate(
    () =>
      new Promise<string>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const tx = open.result.transaction(['pieces', 'working', 'versions', 'outlines'])
          const all = ['pieces', 'working', 'versions', 'outlines'].map((name) => tx.objectStore(name).getAll())
          tx.oncomplete = () => {
            open.result.close()
            done(JSON.stringify(all.map((r) => (r.result as { pages?: unknown }[]).map(({ pages: _, ...rest }) => rest))))
          }
        }
      }),
  )

/** From the next launch on, no text can be read, until `readable` is set. */
const unreadable = (page: Page): Promise<unknown> =>
  page.addInitScript(() => {
    const get = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === 'working' && !sessionStorage.getItem('readable')) throw new Error('unreadable')
      return get.call(this, key)
    }
  })

test.describe('a journal', () => {
  test.beforeEach(({ page }) => page.clock.setFixedTime(NOW))

  test('lies open at its last written day and today, which waits to be begun', async ({ page }) => {
    await seedJournal(page, { '2026-10-12': 'An older day.', '2026-10-26': 'Woke before the alarm.\n\nWalked to the bakery anyway.' })
    await expect(sheet(page, 'left').locator('.open-title')).toHaveText('Monday 26 October')
    await expect(sheet(page, 'left').locator('.open-text p')).toHaveText(['Woke before the alarm.', 'Walked to the bakery anyway.'])
    await expect(sheet(page, 'left').locator('.open-day-words')).toHaveText('9 words')
    await expect(sheet(page, 'right').locator('.open-title')).toHaveText('Tuesday 27 October')
    await expect(sheet(page, 'right').locator('.open-text')).toHaveText('Begin anywhere.')
    await expect(sheet(page, 'right').locator('.open-text')).toHaveCSS('color', 'rgb(103, 103, 103)')
    await expect(sheet(page, 'right').locator('.open-day-words')).toHaveText('0 words')
    await expect(openPiece(page).locator('.open-name')).toHaveText('Journal')
    await expect(openPiece(page).locator('.open-place')).toHaveText('2 days · nothing yet today')
    await expect(openPiece(page)).toHaveAccessibleName('Journal, Journal, 2 days, nothing yet today')
    await expect(page.locator('.open-journal')).toHaveAttribute('aria-hidden', 'true')
    // On a phone only today shows: yesterday's words are all off the screen.
    const words = (await sheet(page, 'left').locator('.open-text p').first().boundingBox())!
    expect(words.x + words.width <= 0).toBe(phone(page))
    const today = (await sheet(page, 'right').boundingBox())!
    expect(today.x >= 0 && today.x + today.width <= page.viewportSize()!.width).toBe(true)
  })

  test('shows today’s text once it is begun, and its words under the journal', async ({ page }) => {
    await seedJournal(page, { '2026-10-14': 'Fog.', [TODAY]: 'The rain has stopped.' })
    await expect(sheet(page, 'left').locator('.open-title')).toHaveText('Wednesday 14 October')
    await expect(sheet(page, 'right').locator('.open-text')).toHaveText('The rain has stopped.')
    await expect(sheet(page, 'right').locator('.open-day-words')).toHaveText('4 words')
    await expect(openPiece(page).locator('.open-place')).toHaveText('2 days · 4 words today')
  })

  test('shows each long day from its start, whole lines only, wherever the writer was in it', async ({ page }) => {
    await seedJournal(page, { '2026-10-26': long('y'), [TODAY]: long('t') }, { place: { chapter: 1, paragraph: 35 } })
    for (const [side, name] of [
      ['left', 'y'],
      ['right', 't'],
    ] as const) {
      const { words, whole } = await shown(sheet(page, side))
      expect(words[0]).toBe(`${name}0w0`)
      expect(words.length).toBeGreaterThan(20)
      expect(words).toEqual(long(name).split(/\s+/).slice(0, words.length))
      expect(whole).toBe(true)
      await expect(sheet(page, side).locator('.open-day-words')).toHaveText('1.200 words')
    }
  })

  test('with no earlier day shows its title page, and on desktop its name is not said twice', async ({ page }) => {
    await seedJournal(page, { [TODAY]: 'The first words.' }, { title: 'Dream journal', subtitle: 'kept by the bed' })
    await expect(sheet(page, 'left').locator('.open-book-title')).toHaveText('Dream journal')
    await expect(sheet(page, 'left').locator('.open-subtitle')).toHaveText('kept by the bed')
    await expect(sheet(page, 'left').locator('.open-day-words')).toHaveCount(0)
    await expect(openPiece(page).locator('.open-name')).toHaveCount(phone(page) ? 1 : 0)
    await expect(openPiece(page)).toHaveAccessibleName('Dream journal, Journal, 1 day, 3 words today')
  })

  test('has its margin rule down both sheets, left of the text, in the colour of a sheet’s edge', async ({ page }) => {
    await seedJournal(page, { '2026-10-26': 'Rain.' })
    // Paper's edge is #e3e3dd, night's #3b3b39.
    for (const [colorScheme, edge] of [
      ['light', '227, 227, 221'],
      ['dark', '59, 59, 57'],
    ] as const) {
      await page.emulateMedia({ colorScheme })
      for (const side of ['left', 'right'] as const)
        await expect(sheet(page, side)).toHaveCSS('background-image', new RegExp(`^linear-gradient\\(rgb\\(${edge}\\), rgb\\(${edge}\\)\\)`))
    }
    await expect(sheet(page, 'right')).toHaveCSS('background-position-x', phone(page) ? /^30px/ : /^36px/)
    await expect(page.locator('.open-journal')).toHaveCSS('border-top-right-radius', '14px')
  })

  test('has pages rounded at their outer corners to follow the cover, and square at the fold', async ({ page }) => {
    await seedJournal(page, { '2026-10-26': 'Rain.' })
    // Top left, top right, bottom right, bottom left: the cover's 14px less the 7px of it round a page.
    await expect(sheet(page, 'left')).toHaveCSS('border-radius', '7px 0px 0px 7px')
    await expect(sheet(page, 'right')).toHaveCSS('border-radius', '0px 7px 7px 0px')
  })

  test('opens on today, though it was left on another day', async ({ page }) => {
    await seedJournal(page, { '2026-10-12': 'Fog.', '2026-10-26': 'Rain.' }, { place: { chapter: 0, paragraph: 0 } })
    await openPiece(page).click()
    await expect(library(page)).toHaveCount(0)
    await expect(page.locator('.page-screen .title')).toHaveText('Tuesday 27 October')
    await expect(page.locator('.page-screen .title')).toBeInViewport()
    await expect(page.locator('.book-title')).not.toBeInViewport()
  })

  test('at midnight today is the new day, and what was today lies on the left', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-10-27T23:50:00') })
    await seedJournal(page, { '2026-10-26': 'Rain.', [TODAY]: 'The rain has stopped.' })
    await expect(sheet(page, 'right').locator('.open-title')).toHaveText('Tuesday 27 October')
    await page.clock.runFor(11 * 60_000)
    await expect(sheet(page, 'right').locator('.open-title')).toHaveText('Wednesday 28 October')
    await expect(sheet(page, 'right').locator('.open-text')).toHaveText('Begin anywhere.')
    await expect(sheet(page, 'left').locator('.open-title')).toHaveText('Tuesday 27 October')
    await expect(sheet(page, 'left').locator('.open-text')).toHaveText('The rain has stopped.')
    await expect(openPiece(page).locator('.open-place')).toHaveText('2 days · nothing yet today')
    // Pressed, it opens the new day.
    await openPiece(page).click()
    await expect(page.locator('.page-screen .title')).toHaveText('Wednesday 28 October')
  })

  test('on coming back the next day, today is the new day', async ({ page }) => {
    await seedJournal(page, { [TODAY]: 'The rain has stopped.' })
    await expect(sheet(page, 'left').locator('.open-book-title')).toHaveText('Journal')
    await page.clock.setFixedTime(new Date('2026-10-28T08:00:00'))
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(sheet(page, 'right').locator('.open-title')).toHaveText('Wednesday 28 October')
    await expect(sheet(page, 'left').locator('.open-title')).toHaveText('Tuesday 27 October')
  })

  test('if a day cannot be read, lies open with blank sheets and its name, and still opens', async ({ page }) => {
    await seedJournal(page, { '2026-10-26': 'Rain.' })
    await unreadable(page)
    await page.reload()
    await expect(openPiece(page).locator('.open-name')).toHaveText('Journal')
    await expect(page.locator('.open-journal')).toHaveText('')
    await page.evaluate(() => sessionStorage.setItem('readable', '1'))
    await openPiece(page).click()
    await expect(page.locator('.page-screen .title')).toHaveText('Tuesday 27 October')
  })

  test('written and left, lies open with the words just written', async ({ page }) => {
    await page.goto('./#/')
    await write(page, 'Journal')
    await expect(page.locator('.book-title')).toBeFocused()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.locator('.body').focus()
    await page.keyboard.type('Four words for today.')
    await saved(page, 'Four words for today.')
    await page.locator('.head .home').click()
    await expect(sheet(page, 'right').locator('.open-text')).toHaveText('Four words for today.')
    await expect(openPiece(page).locator('.open-place')).toHaveText('1 day · 4 words today')
    await pieceNamed(page, 'Journal').click()
    await expect(page.locator('.body')).toContainText('Four words for today.')
  })
})

test.describe('an essay', () => {
  test('lies open at its first page, with only its words and the day under it', async ({ page }) => {
    await seedEssay(page, 'The second draft', long('e'), { place: { chapter: 0, paragraph: 30 } })
    await expect(paper(page).locator('.open-title')).toHaveText('The second draft')
    const { words, whole } = await shown(paper(page))
    expect(words).toEqual(long('e').split(/\s+/).slice(0, words.length))
    expect(words.length).toBeGreaterThan(phone(page) ? 25 : 60)
    expect(whole).toBe(true)
    await expect(openPiece(page).locator('.open-name')).toHaveCount(0)
    await expect(openPiece(page).locator('.open-place')).toHaveText('1.200 words · today')
    await expect(openPiece(page)).toHaveAccessibleName('The second draft, Essay, 1.200 words, today')
    await expect(page.locator('.open-essay')).toHaveAttribute('aria-hidden', 'true')
  })

  test('untitled, says so in secondary, and with no words what an empty page says', async ({ page }) => {
    await seedEssay(page, '', '')
    await expect(paper(page).locator('.open-title')).toHaveText('Untitled')
    await expect(paper(page).locator('.open-title')).toHaveCSS('color', 'rgb(103, 103, 103)')
    await expect(paper(page).locator('.open-text')).toHaveText('Begin anywhere.')
    await expect(openPiece(page)).toHaveAccessibleName('Untitled, Essay, 0 words, today')
  })

  test('opens at the writer’s place', async ({ page }) => {
    await seedEssay(page, 'The second draft', long('e'), { place: { chapter: 0, paragraph: 30 } })
    await openPiece(page).click()
    await expect(library(page)).toHaveCount(0)
    await expect
      .poll(() =>
        page.locator('.pager').evaluate((pager) => {
          const box = pager.getBoundingClientRect()
          const at = [...pager.querySelectorAll('.body p')].find((p) => p.textContent!.startsWith('e30w0'))!.getClientRects()[0]!
          return at.left >= box.left - 1 && at.right <= box.right + 1
        }),
      )
      .toBe(true)
  })

  test('if it cannot be read, lies open blank with its name under it, and still opens', async ({ page }) => {
    await seedEssay(page, 'The second draft', 'Nobody remembers the first draft.')
    await unreadable(page)
    await page.reload()
    await expect(page.locator('.open-essay')).toHaveText('')
    await expect(openPiece(page).locator('.open-name')).toHaveText('The second draft')
    await page.evaluate(() => sessionStorage.setItem('readable', '1'))
    await openPiece(page).click()
    await expect(page.locator('.body')).toContainText('Nobody remembers the first draft.')
  })

  test('is closed among the essays, with its first lines', async ({ page }) => {
    await seedEssay(page, 'The second draft', 'Nobody remembers the first draft.', { others: [{ title: 'Journal', kind: 'journal' }] })
    await expect(page.locator('.closed-piece .object-title')).toHaveText(['Journal'])
    await page.getByRole('navigation', { name: 'Library' }).getByRole('button', { name: 'Essays', exact: true }).click()
    await expect(openPiece(page)).toHaveCount(0)
    await expect(page.locator('.first-lines')).toHaveText('Nobody remembers the first draft.')
  })
})

const OTHERS = Array.from({ length: 8 }, (_, i) => ({ title: `Piece ${i + 1}`, kind: (['book', 'journal', 'essay'] as const)[i % 3]! }))

const KINDS = [
  { kind: 'journal', seed: (page: Page) => seedJournal(page, { '2026-10-26': 'Rain.' }, { others: OTHERS }), says: 'Begin anywhere.' },
  { kind: 'essay', seed: (page: Page) => seedEssay(page, 'The second draft', long('e'), { others: OTHERS }), says: 'e0w0' },
]
const DRAWN: Record<string, { phone: number[]; desktop: number[] }> = {
  journal: { phone: [-277, 117, 634, 344], desktop: [345, 89, 750, 466] },
  essay: { phone: [65, 126, 260, 346], desktop: [530, 96, 380, 470] },
}

for (const { kind, seed, says } of KINDS) {
  test(`an open ${kind} stands where it is drawn, with the row under it, and nothing scrolls`, async ({ page }) => {
    await page.clock.setFixedTime(NOW)
    await seed(page)
    const at = async (selector: string) => {
      const { x, y, width, height } = (await page.locator(selector).first().boundingBox())!
      return [x, y, width, height].map((n) => Math.round(n))
    }
    expect(await at(`.open-${kind}`)).toEqual(DRAWN[kind]![phone(page) ? 'phone' : 'desktop'])
    expect((await at('.closed-piece .object'))[1]).toBe(phone(page) ? 560 : 664)
    expect(await library(page).evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true)
  })

  test(`showing an open ${kind} writes nothing: no text, place, day or moment`, async ({ page }) => {
    await page.clock.setFixedTime(NOW)
    await seed(page)
    const before = await stored(page)
    await page.reload()
    await expect(openPiece(page)).toContainText(says)
    await page.waitForTimeout(1500)
    expect(await stored(page)).toBe(before)
  })
}
