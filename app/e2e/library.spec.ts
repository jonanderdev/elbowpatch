import { expect, type Page, test } from '@playwright/test'
import { caretToEnd, lastPiece, library, pieceNamed, saved, savedName, write } from './helpers'

/** The title field the stored place names, if any. */
const storedField = (page: Page): Promise<string | undefined> =>
  page.evaluate(
    () =>
      new Promise<string | undefined>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const all = open.result.transaction('pieces').objectStore('pieces').getAll()
          all.onsuccess = () => {
            open.result.close()
            done((all.result as { place?: { field?: string } }[])[0]?.place?.field)
          }
        }
      }),
  )

async function essay(page: Page, title: string, text: string) {
  await page.goto('./#/')
  if (await page.locator('.start.essay').count()) await page.locator('.start.essay').click()
  else {
    await write(page, 'Essay')
  }
  await expect(page.locator('.title')).toBeFocused()
  await page.keyboard.type(title)
  await page.keyboard.press('Enter')
  await page.keyboard.type(text)
  await saved(page, text)
  await page.locator('.head .home').click()
  await expect(pieceNamed(page, title)).toBeVisible()
}

test('rename and export from the piece menu', async ({ page }) => {
  await essay(page, 'First draft', 'One.')
  await essay(page, 'Second draft', 'Two.')
  const row = pieceNamed(page, 'First draft')
  await row.click({ button: 'right' })
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Rename' }).click()
  await expect(page.getByRole('textbox', { name: 'Title' })).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('A better name')
  await page.keyboard.press('Enter')
  await expect(pieceNamed(page, 'A better name')).toBeFocused()

  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menu')).toBeVisible()
  await page.getByRole('menuitem', { name: 'Export' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /Markdown/ }).click()
  const file = await download
  expect(savedName(file)).toBe('A better name.md')
  await expect(page.getByRole('status').filter({ hasText: 'Saved as A better name.md.' })).toBeVisible()

  await page.reload()
  await page.goto('./#/')
  await expect(pieceNamed(page, 'A better name')).toBeVisible()
})

/** The word shown as the one open, in the library's head. */
const openWord = (page: Page) => page.getByRole('navigation', { name: 'Library' }).locator('[aria-current]')
const word = (page: Page, name: string) => page.getByRole('navigation', { name: 'Library' }).getByRole('button', { name, exact: true })

/** A library as it would be stored, without writing each piece. */
async function shelved(page: Page, titles: string[], kind: 'essay' | 'book' = 'essay') {
  await page.goto('./#/')
  await expect(page.locator('.start.essay')).toBeVisible()
  await page.evaluate(
    ({ titles, kind }) =>
      new Promise<void>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const tx = open.result.transaction('pieces', 'readwrite')
          titles.forEach((title, i) => {
            const at = Date.now() - i * 1000
            const sections = [{ sectionId: `s${i}`, title: '' }]
            tx.objectStore('pieces').put({ id: `p${i}`, kind, lang: 'en', createdAt: at, updatedAt: at, title, sections, outlineId: null, words: {} })
          })
          tx.oncomplete = () => {
            open.result.close()
            done()
          }
        }
      }),
    { titles, kind },
  )
  await page.reload()
  await expect(page.locator('.closed-piece')).toHaveCount(titles.length)
}

const box = async (page: Page, title: string) => (await pieceNamed(page, title).locator('.object').boundingBox())!

test('the words choose what shows, and the library opens on All again', async ({ page }) => {
  // One piece: nothing to choose between, so no words.
  await essay(page, 'First draft', 'One.')
  await expect(page.getByRole('navigation', { name: 'Library' })).toHaveCount(0)

  await write(page, 'Book')
  await expect(page.locator('.book-title')).toBeFocused()
  await page.keyboard.type('A year of small rooms')
  await page.locator('.head .home').click()
  await expect(openWord(page)).toHaveText('All')
  await expect(page.locator('.closed-piece')).toHaveCount(2)

  await word(page, 'Books').click()
  await expect(openWord(page)).toHaveText('Books')
  await expect(page.locator('.closed-piece')).toHaveCount(1)
  await expect(pieceNamed(page, 'A year of small rooms')).toBeVisible()
  // A kind with nothing in it says so, and offers to start one.
  await word(page, 'Journal').click()
  await expect(page.getByText('No journal yet.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start a journal' })).toBeVisible()

  await word(page, 'Essays').click()
  await pieceNamed(page, 'First draft').click()
  await expect(page.locator('.title')).toHaveText('First draft')
  await page.locator('.head .home').click()
  await expect(openWord(page)).toHaveText('All')
})

test('a piece is one button, named by its title, its kind, its size and its date, and the menu key opens its menu', async ({ page }) => {
  await essay(page, 'First draft', 'One two three.')
  const button = page.getByRole('listitem').getByRole('button', { name: /^First draft, Essay, 3 words, \d{1,2} \w{3}$/ })
  await expect(button).toHaveCount(1)
  await button.focus()
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menu', { name: 'First draft' }).getByRole('menuitem', { name: 'Rename' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(button).toBeFocused()
})

test('a journal says whether today is begun', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-07T10:00:00') })
  await page.goto('./#/')
  await write(page, 'Journal')
  await expect(page.locator('.book-title')).toBeFocused()
  await caretToEnd(page)
  await page.keyboard.type('Today I wrote.')
  await saved(page, 'Today I wrote.')
  await page.locator('.head .home').click()
  await expect(lastPiece(page)).toHaveAccessibleName('Journal, Journal, 1 day, today')
  await page.clock.setFixedTime(new Date('2026-11-08T10:00:00'))
  await page.reload()
  await expect(lastPiece(page)).toHaveAccessibleName('Journal, Journal, 1 day, nothing yet today')
  await page.clock.setFixedTime(new Date('2026-11-09T10:00:00'))
  await page.reload()
  await expect(lastPiece(page)).toHaveAccessibleName('Journal, Journal, 1 day, 7 Nov')
})

test('the pieces stand two across on a phone and four on desktop, and a few in the middle of the window', async ({ page }) => {
  const { width, height } = page.viewportSize()!
  const across = width < 700 ? 2 : 4
  await shelved(page, ['One', 'Two', 'Three', 'Four', 'Five'])
  const boxes = await Promise.all(['One', 'Two', 'Three', 'Four', 'Five'].map((title) => box(page, title)))
  expect(boxes.filter((b) => b.y === boxes[0]!.y)).toHaveLength(across)
  // A row that is not full starts where the others do.
  expect(boxes[4]!.x).toBe(boxes[0]!.x)
  if (width < 700) return
  await page.evaluate(() => indexedDB.deleteDatabase('elbowpatch'))
  await page.goto('about:blank')
  await shelved(page, ['One', 'Two'])
  const [one, two] = [await box(page, 'One'), await box(page, 'Two')]
  expect((one.x + two.x + two.width) / 2).toBeCloseTo(width / 2, 0)
  expect(Math.abs(one.y + one.height / 2 - height / 2)).toBeLessThan(60)
})

test('a title stops at five lines, and a long word makes it smaller before it is broken', async ({ page }) => {
  const long = 'The winter boats, and other things nobody thought to ask him about, in the order that he remembered them'
  const nobody = 'Our winter boats, and other things nobody thought to ask him about'
  await shelved(page, [long, nobody, 'Short', 'Unquestionably', 'Antidisestablishmentarianism'], 'book')
  const set = (title: string) =>
    pieceNamed(page, title)
      .locator('.object-title')
      .evaluate((el) => {
        const { fontSize, lineHeight, paddingBottom } = getComputedStyle(el)
        const height = el.getBoundingClientRect().height - Number.parseFloat(paddingBottom)
        return { size: Number.parseFloat(fontSize), lines: Math.round(height / Number.parseFloat(lineHeight)) }
      })
  expect(await set('Short')).toEqual({ size: 19, lines: 1 })
  expect(await set(long)).toEqual({ size: 19, lines: 5 })
  // A title cut off after its fifth line is long, not wide: its words fit, so it keeps its size.
  expect(await set(nobody)).toEqual({ size: 19, lines: 5 })
  expect(await set('Unquestionably')).toEqual({ size: 13, lines: 1 })
  // Never smaller than 12: past that, the word breaks.
  expect(await set('Antidisestablishmentarianism')).toEqual({ size: 12, lines: 2 })
  // Whatever shows, the whole title is the piece's name.
  await expect(pieceNamed(page, long)).toHaveAccessibleName(new RegExp(`^${long}, Book`))
})

test('the head stays as the list scrolls, with its words, and the last piece stops clear of Write', async ({ page }) => {
  await shelved(
    page,
    [...Array(16)].map((_, i) => `Piece ${i + 1}.`),
  )
  const head = page.locator('.library-top')
  const home = (await page.locator('.library-mark .home').boundingBox())!
  const words = (await word(page, 'Essays').boundingBox())!
  await expect(head).not.toHaveAttribute('data-scrolled')
  await library(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await expect(head).toHaveAttribute('data-scrolled')
  expect(await page.locator('.library-mark .home').boundingBox()).toEqual(home)
  expect(await word(page, 'Essays').boundingBox()).toEqual(words)
  // Nothing scrolls sideways.
  expect(await library(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  const last = (await pieceNamed(page, 'Piece 16.').boundingBox())!
  if (page.viewportSize()!.width < 700) {
    const write = (await page.getByRole('button', { name: 'Write', exact: true }).boundingBox())!
    expect(last.y + last.height).toBeLessThanOrEqual(write.y)
  } else expect(last.y + last.height).toBeLessThan(page.viewportSize()!.height)
  // On desktop paper / night stands where it does on a page, 44px in, so it does not move between the two.
  if (page.viewportSize()!.width >= 700) {
    const theme = (await head.locator('.library-actions .icon-button').last().boundingBox())!
    expect(page.viewportSize()!.width - theme.x - theme.width / 2).toBe(44)
  }
  // Chosen from there, another word shows its pieces from the top.
  await word(page, 'Essays').click()
  await expect(pieceNamed(page, 'Piece 1.')).toBeInViewport()
})

test('the piece menu stays inside the window from every piece of a row', async ({ page }) => {
  const width = page.viewportSize()!.width
  for (const w of width < 700 ? [320, 390] : [700, 834, 1040, 1440]) {
    await page.setViewportSize({ width: w, height: 900 })
    if (w === 320 || w === 700) await shelved(page, ['One', 'Two', 'Three', 'Four'])
    for (const title of ['One', 'Two', 'Three', 'Four']) {
      await pieceNamed(page, title).click({ button: 'right' })
      const menu = (await page.getByRole('menu').boundingBox())!
      expect(menu.x, `${title} at ${w}`).toBeGreaterThanOrEqual(0)
      expect(menu.x + menu.width, `${title} at ${w}`).toBeLessThanOrEqual(w)
      await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menu')).toHaveCount(0)
    }
  }
})

test('on desktop Escape goes back one place: an area to Settings, Settings to the library', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 700, 'Escape is the desktop way back')
  await page.goto('/#/settings/about')
  await expect(page.getByRole('heading', { name: 'About & privacy' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(library(page)).toBeVisible()
})

test.describe('the caret comes back to a piece left while writing', () => {
  test.skip(({ hasTouch }) => hasTouch, 'on a phone the caret waits for a tap')

  test('opened from the library, once another piece has been open', async ({ page }) => {
    await essay(page, 'First draft', 'One.')
    await essay(page, 'Second draft', 'Two.')
    await pieceNamed(page, 'First draft').click()
    await expect(page.locator('.body')).toBeFocused()
    await page.keyboard.type('X')
    await expect(page.locator('.body')).toContainText('One.X')
  })

  test('left with the Back button, and opened again', async ({ page }) => {
    await essay(page, 'First draft', 'One.')
    await lastPiece(page).click()
    await expect(page.locator('.body')).toBeFocused()
    await page.goBack()
    await lastPiece(page).click()
    await expect(page.locator('.body')).toBeFocused()
  })

  test('left with the Back button, and opened again after a reload', async ({ page }) => {
    await essay(page, 'First draft', 'One.')
    await lastPiece(page).click()
    await expect(page.locator('.body')).toBeFocused()
    await page.keyboard.type(' Two.')
    await page.goBack()
    await expect(library(page)).toBeVisible()
    await saved(page, 'One. Two.')
    await page.reload()
    await lastPiece(page).click()
    await expect(page.locator('.body')).toBeFocused()
    await page.keyboard.type('X')
    await expect(page.locator('.body')).toContainText('One. Two.X')
  })

  test('left in the title, and opened again', async ({ page }) => {
    await essay(page, 'First draft', 'One.')
    await lastPiece(page).click()
    await page.locator('.title').click()
    await page.locator('.head .home').click()
    await lastPiece(page).click()
    await expect(page.locator('.title')).toBeFocused()
    await page.keyboard.type('X')
    await expect(page.locator('.title')).toHaveText('First draftX')
  })

  test('left in the title, and opened again after a reload', async ({ page }) => {
    await essay(page, 'First draft', 'One.')
    await lastPiece(page).click()
    await page.locator('.title').click()
    await page.keyboard.type('!')
    await page.locator('.head .home').click()
    await expect(lastPiece(page)).toBeVisible()
    await expect.poll(() => storedField(page)).toBe('title')
    await page.reload()
    await lastPiece(page).click()
    await expect(page.locator('.title')).toBeFocused()
    await page.keyboard.type('X')
    await expect(page.locator('.title')).toContainText('X')
    await expect(page.locator('.body')).toHaveText('One.')
  })

  test("left in a book's subtitle, on its title page, after a reload", async ({ page }) => {
    await page.goto('./#/')
    await write(page, 'Book')
    await expect(page.locator('.book-title')).toBeFocused()
    await page.keyboard.type('A book')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Its subtitle')
    await page.locator('.head .home').click()
    await expect(lastPiece(page)).toBeVisible()
    await expect.poll(() => storedField(page)).toBe('subtitle')
    await page.reload()
    await lastPiece(page).click()
    await expect(page.locator('.subtitle')).toBeFocused()
    await expect(page.locator('.subtitle')).toBeInViewport()
    await page.keyboard.type('X')
    await expect(page.locator('.subtitle')).toHaveText('Its subtitleX')
  })

  test('a title clicked out of is reading again: no caret', async ({ page }) => {
    await essay(page, 'First draft', 'One.')
    await lastPiece(page).click()
    await page.locator('.title').click()
    await page.locator('.title').evaluate((el: HTMLElement) => el.blur())
    await page.locator('.head .home').click()
    await expect(lastPiece(page)).toBeVisible()
    await expect.poll(() => storedField(page)).toBeUndefined()
    await page.reload()
    await lastPiece(page).click()
    await expect(page.locator('.page-screen:not([inert])')).toBeVisible()
    await expect(page.locator('.title')).not.toBeFocused()
    await expect(page.locator('.body')).not.toBeFocused()
  })

  test('a journal opened on a new day: the caret in the empty page', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-11-07T10:00:00') })
    await page.goto('./#/')
    await write(page, 'Journal')
    await expect(page.locator('.book-title')).toBeFocused()
    await caretToEnd(page)
    await page.keyboard.type('Today I wrote.')
    await saved(page, 'Today I wrote.')
    await page.locator('.head .home').click()
    await expect(library(page)).toBeVisible()
    await page.clock.setFixedTime(new Date('2026-11-08T10:00:00'))
    await page.reload()
    await lastPiece(page).click()
    await expect(page.locator('.body')).toBeFocused()
    await page.keyboard.type('Tomorrow.')
    await expect(page.locator('.body')).toHaveText('Tomorrow.')
  })
})
