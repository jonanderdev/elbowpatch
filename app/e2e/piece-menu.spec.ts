import { expect, type Locator, type Page, test } from '@playwright/test'
import { caretToEnd, library, pieceNamed, saved, savedName, write } from './helpers'
import { type SeededBook, seedBook, seedEssay } from './seeded'

// A piece held on a phone, or asked for its menu on desktop (DESIGN.md, The piece menu).

const phone = (page: Page): boolean => page.viewportSize()!.width < 700
const menu = (page: Page): Locator => page.getByRole('menu')
const item = (page: Page, name: string): Locator => page.getByRole('menuitem', { name, exact: true })
const field = (page: Page): Locator => page.getByRole('textbox', { name: 'Title' })
const quiet = (page: Page): Locator => page.locator('.library-quiet')
const openPiece = (page: Page): Locator => page.locator('.open-piece')
/** Anywhere else on a phone while a piece is held: over the open book's text. */
const ELSEWHERE = { x: 200, y: 250 }

const OTHERS: SeededBook['others'] = [
  { title: 'A year of small rooms', kind: 'book' },
  { title: 'Nights', kind: 'journal' },
  { title: 'The second draft', kind: 'essay' },
  { title: 'Notes from the night ferry', kind: 'essay' },
]
const BOOK: SeededBook = {
  chapters: [
    { title: 'The ferry', text: 'The boat came in late.' },
    { title: 'Salt on the windows', text: 'Ana made tea and sat at the counter with the ledger open, not reading it.\n\nTomorrow, she thought.' },
  ],
  place: { chapter: 1, paragraph: 1, page: 3 },
  pages: [1, 1],
  others: OTHERS,
}

const boxOf = async (of: Locator): Promise<{ x: number; y: number; width: number; height: number }> => (await of.boundingBox())!
/** The object of a piece, grown as far as it will. */
async function grown(page: Page, title: string) {
  const object = pieceNamed(page, title).locator('.object, .open-book, .open-essay')
  await object.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  return boxOf(object)
}
/** Asks for a piece's menu as a mouse does; on a phone's screen that holds it too. */
const ask = (page: Page, title: string): Promise<void> => pieceNamed(page, title).click({ button: 'right' })

/** The titles as stored. */
const titles = (page: Page): Promise<string[]> =>
  page.evaluate(
    () =>
      new Promise<string[]>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const all = open.result.transaction('pieces').objectStore('pieces').getAll()
          all.onsuccess = () => {
            open.result.close()
            done((all.result as { title: string }[]).map((p) => p.title))
          }
        }
      }),
  )

/** From the next launch on, storage refuses every write while `refuse` is set, as a full disk does. */
const refusing = (page: Page): Promise<unknown> =>
  page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (sessionStorage.getItem('refuse')) throw new DOMException('full', 'QuotaExceededError')
      return put.apply(this, args)
    }
  })

/**
 * Stops the database for a while, as a slow disk does: nothing asked after `when` is answered until `release`.
 * `named`: right after a new name is stored and the library is read again.
 */
async function stalled(page: Page, when: 'now' | 'named'): Promise<() => Promise<void>> {
  await page.evaluate(
    (when) =>
      new Promise<void>((done) => {
        const w = window as unknown as { go?: boolean; holding?: boolean }
        const all = IDBObjectStore.prototype.getAll
        const put = IDBObjectStore.prototype.put
        const hold = (db: IDBDatabase): void => {
          w.holding = true
          const pieces = db.transaction([...db.objectStoreNames], 'readwrite').objectStore('pieces')
          const again = (): void => {
            if (!w.go) pieces.count().onsuccess = again
          }
          again()
        }
        if (when === 'now') {
          const open = indexedDB.open('elbowpatch')
          open.onsuccess = () => {
            hold(open.result)
            done()
          }
          return
        }
        let stored = false
        let reads = 0
        IDBObjectStore.prototype.put = function (...args) {
          if ((args[0] as { title?: string }).title === 'Typed name') stored = true
          return put.apply(this, args)
        }
        IDBObjectStore.prototype.getAll = function (...args) {
          const request = all.apply(this, args as [])
          // The library is read twice: its pieces with their words, then every piece.
          if (stored && this.name === 'pieces' && ++reads === 2) hold(this.transaction.db)
          return request
        }
        done()
      }),
    when,
  )
  return () =>
    page.evaluate(() => {
      ;(window as unknown as { go?: boolean }).go = true
    })
}

test.describe('held on a phone', () => {
  test.beforeEach(({ page }) => test.skip(!phone(page), 'a phone holds a piece'))

  test('the piece grows as drawn, and its menu stands 8px above it, inside its margins', async ({ page }) => {
    await seedBook(page, BOOK)
    const rest = await boxOf(pieceNamed(page, 'A year of small rooms').locator('.object'))
    await ask(page, 'A year of small rooms')
    const held = await grown(page, 'A year of small rooms')
    // Drawn 108 × 148 at rest and 113.4 × 155.4 held, on the same middle.
    expect(held.width).toBeCloseTo(113.4, 1)
    expect(held.x + held.width / 2).toBeCloseTo(rest.x + rest.width / 2, 1)
    expect(held.y + held.height / 2).toBeCloseTo(rest.y + rest.height / 2, 1)
    // Centred on the first piece it would leave the screen: it stands at the margin, as drawn.
    const first = await boxOf(menu(page))
    expect(first.x).toBeCloseTo(24, 0)
    expect(first.height).toBeCloseTo(44, 2)
    expect(held.y - first.y - first.height).toBeCloseTo(8, 0)
    await page.keyboard.press('Escape')

    await ask(page, 'Nights')
    const journal = await grown(page, 'Nights')
    const second = await boxOf(menu(page))
    expect(second.x + second.width / 2).toBeCloseTo(journal.x + journal.width / 2, 0)
    await page.keyboard.press('Escape')

    // The third is cut off at the screen's edge: it comes into view, whole, and the menu keeps 16px from that edge.
    await ask(page, 'Notes from the night ferry')
    const last = await grown(page, 'Notes from the night ferry')
    expect(last.x + last.width).toBeLessThanOrEqual(390)
    const third = await boxOf(menu(page))
    expect(third.x + third.width).toBeCloseTo(374, 0)
  })

  test('at once with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await seedBook(page, BOOK)
    await ask(page, 'Nights')
    await expect(menu(page)).toBeVisible()
    const object = pieceNamed(page, 'Nights').locator('.object')
    expect(await object.evaluate((el) => el.getAnimations().length)).toBe(0)
    expect((await boxOf(object)).width).toBeCloseTo(113.4, 1)
  })

  test('in 160ms otherwise', async ({ page }) => {
    await seedBook(page, BOOK)
    await expect(pieceNamed(page, 'Nights').locator('.object')).toHaveCSS('transition-duration', '0.16s')
  })

  test('everything else lies under the page colour at 66%, out of reach', async ({ page }) => {
    await seedBook(page, BOOK)
    await ask(page, 'Nights')
    await expect(quiet(page)).toBeVisible()
    expect(await boxOf(quiet(page))).toEqual({ x: 0, y: 0, width: 390, height: 844 })
    const colour = await quiet(page).evaluate((el) => {
      const canvas = document.createElement('canvas').getContext('2d')!
      canvas.fillStyle = getComputedStyle(el).backgroundColor
      canvas.fillRect(0, 0, 1, 1)
      return [...canvas.getImageData(0, 0, 1, 1).data]
    })
    expect(colour[3]! / 255).toBeCloseTo(0.66, 2)
    // What can be pressed on the screen: the menu's words and nothing else.
    const pressed = await page.evaluate(() => {
      const found = new Set<string>()
      for (let y = 2; y < innerHeight; y += 6)
        for (let x = 2; x < innerWidth; x += 6) {
          const button = document.elementFromPoint(x, y)?.closest('button, a')
          if (button) found.add(button.textContent || button.getAttribute('aria-label')!)
        }
      return [...found].sort()
    })
    expect(pressed).toEqual(['Close', 'Export', 'Put away', 'Rename'])
    // Nor is anything else there for the keyboard or a screen reader, but the piece that is held.
    const names = await library(page)
      .locator('button, a, nav, h1')
      .evaluateAll((all) => all.filter((el) => !el.closest('[inert], [role=menu]')).map((el) => el.getAttribute('aria-label') ?? el.textContent))
    expect(names).toEqual([expect.stringMatching(/^Nights, Journal/)])
  })

  test('a press elsewhere closes the menu and does nothing else', async ({ page }) => {
    await seedBook(page, BOOK)
    for (const at of [ELSEWHERE, { x: 78, y: 630 }, { x: 336, y: 806 }]) {
      await ask(page, 'Nights')
      await expect(menu(page)).toBeVisible()
      await page.touchscreen.tap(at.x, at.y)
      await expect(menu(page)).toHaveCount(0)
      await expect(quiet(page)).toHaveCount(0)
      await expect(page).toHaveURL(/#\/$/)
      await expect(page.getByRole('toolbar', { name: 'Write' })).toHaveCount(0)
      await expect(library(page)).toBeVisible()
    }
    // And it is all in reach again.
    await page.getByRole('button', { name: 'Write', exact: true }).click()
    await expect(page.getByRole('toolbar', { name: 'Write' })).toBeVisible()
  })

  test('a finger holding a piece opens its menu, not the piece, and lifting it leaves the menu', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'a finger is sent through Chromium’s own touch input')
    await seedBook(page, BOOK)
    const at = await boxOf(pieceNamed(page, 'Nights').locator('.object'))
    const finger = { x: at.x + 50, y: at.y + 60 }
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] })
    await expect(menu(page)).toBeVisible()
    // A finger is never quite still.
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: finger.x + 2, y: finger.y + 1 }] })
    // And one that wanders off while it holds takes neither the row nor the menu with it.
    for (const dx of [15, 35, 60, 90]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: finger.x - dx, y: finger.y }] })
    await page.waitForTimeout(100)
    expect(await page.locator('.in-row').evaluate((el) => el.scrollLeft)).toBe(0)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    // Long enough for a click the lift would make.
    await page.waitForTimeout(400)
    await expect(menu(page)).toBeVisible()
    await expect(page).toHaveURL(/#\/$/)
    // Closed, the next press opens the piece: the hold's is not remembered.
    await page.touchscreen.tap(ELSEWHERE.x, ELSEWHERE.y)
    await expect(menu(page)).toHaveCount(0)
    await page.touchscreen.tap(finger.x, finger.y)
    await expect(page).toHaveURL(/#\/p\/other1/)
  })

  test('a finger that moves off scrolls the row, and holds nothing', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'a finger is sent through Chromium’s own touch input')
    await seedBook(page, BOOK)
    const at = await boxOf(pieceNamed(page, 'Nights').locator('.object'))
    const cdp = await page.context().newCDPSession(page)
    const points = (dx: number) => [{ x: at.x + 60 - dx, y: at.y + 60 }]
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(0) })
    for (const dx of [10, 25, 40, 55]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(dx) })
    await page.waitForTimeout(700)
    await expect(menu(page)).toHaveCount(0)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(page).toHaveURL(/#\/$/)
  })

  test('words the menu would cut across go while it is open, and only those', async ({ page }) => {
    await seedBook(page, BOOK)
    const [name, place] = [page.locator('.open-name'), page.locator('.open-place')]
    await ask(page, 'Nights')
    await expect(place).toBeHidden()
    await expect(name).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(place).toBeVisible()

    // The first of a kind: its menu would cut the library's words.
    const words = page.locator('.library-words')
    await words.getByText('Essays').click()
    await ask(page, 'The second draft')
    await expect(menu(page)).toBeVisible()
    await expect(words).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(words).toBeVisible()
  })

  test('a piece partly off the screen comes into view first', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 560 })
    const many = Array.from({ length: 9 }, (_, i) => ({ title: `Room ${i + 1}`, kind: 'essay' as const }))
    await seedBook(page, { ...BOOK, others: many })
    const inside = async (title: string) => {
      const [held, bar, caption] = [await grown(page, title), await boxOf(menu(page)), await boxOf(pieceNamed(page, title))]
      // Clear of the head's line, and whole at the foot.
      expect(bar.y).toBeGreaterThanOrEqual(54)
      expect(held.y - bar.y - bar.height).toBeCloseTo(8, 0)
      expect(caption.y + caption.height).toBeLessThanOrEqual(560)
      expect(held.x).toBeGreaterThanOrEqual(0)
      expect(held.x + held.width).toBeLessThanOrEqual(390)
    }
    // Its caption is under the foot of the screen.
    const at = await boxOf(pieceNamed(page, 'Room 1'))
    expect(at.y + at.height).toBeGreaterThan(560)
    await page.mouse.click(at.x + 50, at.y + 40, { button: 'right' })
    await inside('Room 1')
    await page.keyboard.press('Escape')

    // Under the head: scrolled so that only its foot shows.
    await library(page).evaluate((el) => el.scrollTo(0, 0))
    await page.locator('.library-words').getByText('Essays').click()
    await library(page).evaluate((el) => el.scrollTo(0, 200))
    const under = await boxOf(pieceNamed(page, 'Room 1').locator('.object'))
    expect(under.y).toBeLessThan(0)
    await pieceNamed(page, 'Room 1').dispatchEvent('contextmenu')
    await inside('Room 1')
  })
})

test.describe('on desktop', () => {
  test.beforeEach(({ page }) => test.skip(phone(page), 'a menu over the pieces'))

  test('the menu is centred over its piece, 12px above it and inside the window, and nothing goes quiet', async ({ page }) => {
    await seedBook(page, BOOK)
    for (const title of OTHERS!.map((o) => o.title)) {
      const rest = await boxOf(pieceNamed(page, title).locator('.object'))
      await ask(page, title)
      const bar = await boxOf(menu(page))
      expect(bar.x + bar.width / 2).toBeCloseTo(rest.x + rest.width / 2, 0)
      expect(rest.y - bar.y - bar.height).toBeCloseTo(12, 0)
      expect(await grown(page, title)).toEqual(rest)
      await page.keyboard.press('Escape')
    }
    await ask(page, 'Nights')
    await expect(quiet(page)).toHaveCount(0)
    await expect(page.locator('[inert] :is(.library-words, .open-piece, .closed-piece)')).toHaveCount(0)
    await expect(page.locator('.open-place')).toBeVisible()
    // A press on another piece closes it, and opens that one.
    await pieceNamed(page, 'The second draft').click()
    await expect(page).toHaveURL(/#\/p\/other2/)
  })

  test('at the ends of a row, and in a short window, the menu and its tooltip stay inside', async ({ page }) => {
    await seedBook(page, { ...BOOK, others: Array.from({ length: 8 }, (_, i) => ({ title: `Room ${i + 1}`, kind: 'book' as const })) })
    const tip = page.getByRole('tooltip')
    for (const [title, height] of [
      ['Room 1', 900],
      ['Room 8', 900],
      ['The harbour in winter', 520],
    ] as const) {
      await page.setViewportSize({ width: 1440, height })
      await pieceNamed(page, title).focus()
      await page.keyboard.press('Shift+F10')
      await item(page, 'Put away').hover()
      await expect(tip).toBeVisible()
      for (const b of [await boxOf(menu(page)), await boxOf(tip)]) {
        expect(b.x, title).toBeGreaterThanOrEqual(16)
        expect(b.x + b.width, title).toBeLessThanOrEqual(1424)
        expect(b.y, title).toBeGreaterThanOrEqual(0)
        expect(b.y + b.height, title).toBeLessThanOrEqual(height)
      }
      await page.keyboard.press('Escape')
    }
  })

  test('Put away says what it does, on hover and on focus, and to a screen reader', async ({ page }) => {
    await seedBook(page, BOOK)
    const tip = page.getByRole('tooltip')
    await ask(page, 'Nights')
    await expect(item(page, 'Put away')).toHaveAccessibleDescription('Hidden for 30 days. Bring it back from Settings.')
    await expect(tip).toBeHidden()
    await item(page, 'Put away').hover()
    await expect(tip).toBeVisible()
    // As drawn: 300.15 and 314.87 × 33, with 6px before the first word.
    expect((await boxOf(menu(page))).width).toBeCloseTo(300.15, 0)
    expect((await boxOf(item(page, 'Rename'))).x - (await boxOf(menu(page))).x).toBeCloseTo(6, 1)
    expect((await boxOf(tip)).width).toBeCloseTo(314.87, 0)
    expect((await boxOf(tip)).height).toBeCloseTo(33, 1)
    expect((await boxOf(menu(page))).y - (await boxOf(tip)).y - (await boxOf(tip)).height).toBeCloseTo(8, 0)
    await page.mouse.move(700, 20)
    await expect(tip).toBeHidden()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect(item(page, 'Put away')).toBeFocused()
    await expect(tip).toBeVisible()
  })
})

test.describe('from the keyboard', () => {
  for (const key of ['Shift+F10', 'ContextMenu'])
    test(`${key} opens it, the arrows move in it, Escape closes it and gives the focus back`, async ({ page }) => {
      await seedBook(page, BOOK)
      for (const title of ['Nights', 'The harbour in winter']) {
        await pieceNamed(page, title).focus()
        await page.keyboard.press(key)
        await expect(page.getByRole('menu', { name: title })).toBeVisible()
        for (const [press, name] of [
          ['ArrowRight', 'Export'],
          ['ArrowDown', 'Put away'],
          ['ArrowRight', 'Close'],
          ['ArrowRight', 'Rename'],
          ['ArrowLeft', 'Close'],
          ['Home', 'Rename'],
          ['End', 'Close'],
        ] as const) {
          await page.keyboard.press(press)
          await expect(menu(page).getByText(name).or(menu(page).getByLabel(name)).first()).toBeFocused()
        }
        await page.keyboard.press('Escape')
        await expect(menu(page)).toHaveCount(0)
        await expect(pieceNamed(page, title)).toBeFocused()
      }
    })

  test('tabbing out, either way, closes it', async ({ page }) => {
    await seedBook(page, BOOK)
    for (const [to, out] of [
      ['End', 'Tab'],
      ['Home', 'Shift+Tab'],
    ] as const) {
      await pieceNamed(page, 'Nights').focus()
      await page.keyboard.press('Shift+F10')
      await expect(item(page, 'Rename')).toBeFocused()
      await page.keyboard.press(to)
      await page.keyboard.press(out)
      await expect(menu(page)).toHaveCount(0)
      await expect(pieceNamed(page, 'Nights')).toBeFocused()
    }
  })
})

test.describe('the open piece', () => {
  test('its menu stands 8px under it, in its caption’s place', async ({ page }) => {
    await seedBook(page, BOOK)
    await ask(page, 'The harbour in winter')
    const [book, bar] = [await grown(page, 'The harbour in winter'), await boxOf(menu(page))]
    expect(bar.y - book.y - book.height).toBeCloseTo(8, 0)
    if (phone(page)) expect(bar.x).toBeCloseTo(24, 0)
    else expect(bar.x + bar.width / 2).toBeCloseTo(720, 0)
    await expect(page.locator('.open-name')).toBeHidden()
    await expect(page.locator('.open-place')).toBeHidden()
    await expect(quiet(page)).toHaveCount(phone(page) ? 1 : 0)
    await item(page, 'Export').click()
    await expect(page.getByRole('dialog', { name: 'Export' })).toContainText('The harbour in winter')
    await expect(quiet(page)).toHaveCount(0)
    await expect(page.locator('.open-name')).toBeVisible()
  })

  test('its new name is written in the caption’s place, and nothing moves', async ({ page }) => {
    await seedBook(page, BOOK)
    const row = await boxOf(pieceNamed(page, 'Nights'))
    const name = await boxOf(page.locator('.open-name'))
    await ask(page, 'The harbour in winter')
    await item(page, 'Rename').click()
    await expect(field(page)).toBeFocused()
    await expect(field(page)).toHaveValue('The harbour in winter')
    const at = await boxOf(field(page))
    expect(at.y).toBeCloseTo(name.y, 0)
    expect(at.height).toBeCloseTo(name.height, 0)
    expect((await boxOf(pieceNamed(page, 'Nights'))).y).toBeCloseTo(row.y, 0)
    await page.keyboard.type('The harbour in spring')
    await page.keyboard.press('Enter')
    await expect(page.locator('.open-name')).toHaveText('The harbour in spring')
    await expect(openPiece(page)).toBeFocused()
    // It is still the one that lies open, at the writer's place.
    await openPiece(page).click()
    await expect(page.locator('.body')).toContainText('Tomorrow, she thought.')
  })

  test('an essay’s too, though its name is on its page', async ({ page }) => {
    await seedEssay(page, 'The long table', 'One two three.', { others: OTHERS })
    const row = await boxOf(pieceNamed(page, 'Nights'))
    await ask(page, 'The long table')
    await item(page, 'Rename').click()
    const [paper, at] = [await boxOf(page.locator('.open-paper')), await boxOf(field(page))]
    expect(at.y).toBeGreaterThan(paper.y + paper.height)
    expect((await boxOf(pieceNamed(page, 'Nights'))).y).toBeCloseTo(row.y, 0)
    await page.keyboard.type('Kept')
    await page.keyboard.press('Enter')
    await expect(page.locator('.open-essay .open-title')).toHaveText('Kept')
    await expect(openPiece(page)).toBeFocused()
  })

  test('renamed right after writing in it, it keeps its new name and every word', async ({ page }) => {
    await page.goto('./#/')
    await write(page, 'Essay')
    await expect(page.locator('.title')).toBeFocused()
    await page.keyboard.type('First name')
    await page.keyboard.press('Enter')
    await page.keyboard.type('One two three.')
    // Left at once, before the save has come round.
    await page.locator('.head .home').click()
    await ask(page, 'First name')
    await item(page, 'Rename').click()
    await page.keyboard.type('Second name')
    await page.keyboard.press('Enter')
    await expect(pieceNamed(page, 'Second name')).toBeFocused()
    await pieceNamed(page, 'Second name').click()
    await expect(page.locator('.title')).toHaveText('Second name')
    await expect(page.locator('.body')).toHaveText('One two three.')
    await caretToEnd(page)
    await page.keyboard.type(' Four.')
    await saved(page, 'One two three. Four.')
    await page.reload()
    await expect(page.locator('.title')).toHaveText('Second name')
    await expect(page.locator('.body')).toHaveText('One two three. Four.')
  })

  test('put away, the others stand on the larger covers, and Undo brings it back open', async ({ page }) => {
    await seedBook(page, BOOK)
    const small = await boxOf(pieceNamed(page, 'Nights').locator('.object'))
    await ask(page, 'The harbour in winter')
    await item(page, 'Put away').click()
    await expect(openPiece(page)).toHaveCount(0)
    await expect(page.locator('.closed-piece')).toHaveCount(4)
    expect((await boxOf(pieceNamed(page, 'Nights').locator('.object'))).width).toBeGreaterThan(small.width + 40)
    await expect(quiet(page)).toHaveCount(0)
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(openPiece(page)).toHaveAccessibleName(/^The harbour in winter, Book/)
    await expect(page.locator('.closed-piece')).toHaveCount(4)
    expect((await boxOf(pieceNamed(page, 'Nights').locator('.object'))).width).toBeCloseTo(small.width, 0)
    await openPiece(page).click()
    await expect(page.locator('.body')).toContainText('Tomorrow, she thought.')
  })
})

test.describe('a new name', () => {
  test('is kept by Enter and by leaving the field, dropped by Escape, and the focus follows the piece', async ({ page }) => {
    await seedBook(page, BOOK)
    const rename = async (title: string): Promise<void> => {
      await pieceNamed(page, title).focus()
      await page.keyboard.press('Shift+F10')
      await page.keyboard.press('Enter')
      await expect(field(page)).toBeFocused()
      await expect(quiet(page)).toHaveCount(0)
    }
    // On its own cover.
    await rename('The second draft')
    const cover = await boxOf(page.locator('.object:has(input)'))
    const at = await boxOf(field(page))
    expect(at.x).toBeGreaterThan(cover.x)
    expect(at.y + at.height).toBeLessThan(cover.y + cover.height)
    await page.keyboard.type('Dropped')
    await page.keyboard.press('Escape')
    await expect(pieceNamed(page, 'The second draft')).toBeFocused()
    await expect(pieceNamed(page, 'Dropped')).toHaveCount(0)

    // Kept, it is the piece touched last, so it moves to the front, and the focus with it.
    await rename('The second draft')
    await page.keyboard.type('The third draft')
    await page.keyboard.press('Enter')
    await expect(page.locator('.closed-piece').first()).toContainText('The third draft')
    await expect(pieceNamed(page, 'The third draft')).toBeFocused()

    await rename('Nights')
    await page.keyboard.type('Mornings')
    await field(page).evaluate((el) => el.blur())
    await expect(page.locator('.closed-piece').first()).toContainText('Mornings')
    await expect(pieceNamed(page, 'Mornings')).toBeFocused()
    await page.reload()
    await expect(pieceNamed(page, 'Mornings')).toBeVisible()
    await expect(pieceNamed(page, 'The third draft')).toBeVisible()
  })

  /** Types a new name for a piece and stays in the field. */
  const typing = async (page: Page, title: string): Promise<void> => {
    await ask(page, title)
    await item(page, 'Rename').click()
    await expect(field(page)).toBeFocused()
    await page.keyboard.type('Typed name')
  }

  for (const title of ['The harbour in winter', 'Nights'])
    for (const [how, leave] of [
      // The library's own history: a piece opened and left, so Back goes to its page.
      [
        'Back',
        async (page: Page) => {
          await page.goBack()
          await expect(library(page)).toHaveCount(0)
          await page.goto('./#/')
        },
      ],
      ['a reload', (page: Page) => page.reload()],
      [
        'closing the tab',
        async (page: Page) => {
          await page.goto('about:blank')
          await page.goto('./#/')
        },
      ],
    ] as const)
      test(`is kept when ${title} is left in its field by ${how}`, async ({ page }) => {
        await seedBook(page, BOOK)
        await pieceNamed(page, 'The second draft').click()
        await expect(library(page)).toHaveCount(0)
        await page.locator('.head .home').click()
        await expect(library(page)).toBeVisible()
        // That one lies open now: the book again, for the one that lies open.
        await pieceNamed(page, 'The harbour in winter').click()
        await expect(library(page)).toHaveCount(0)
        await page.locator('.head .home').click()
        await typing(page, title)
        await leave(page)
        await expect(pieceNamed(page, 'Typed name')).toBeVisible()
        await expect.poll(() => titles(page)).toContain('Typed name')
        expect(await titles(page)).not.toContain(title)
        await expect(page.getByRole('alert')).toHaveCount(0)
      })

  test('is kept as the app goes to the background, where a phone may close it', async ({ page }) => {
    await seedBook(page, BOOK)
    await typing(page, 'Nights')
    const kept = await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      // Read in the same breath: nothing that takes time may run after this.
      return JSON.stringify({ ...localStorage })
    })
    expect(kept).toContain('Typed name')
  })

  test('is not kept by Escape, whatever comes after', async ({ page }) => {
    await seedBook(page, BOOK)
    await typing(page, 'Nights')
    await page.keyboard.press('Escape')
    await page.reload()
    await expect(pieceNamed(page, 'Nights')).toBeVisible()
    expect(await titles(page)).not.toContain('Typed name')
  })

  test('Escape and Enter while a character is composed end that, not the name', async ({ page }) => {
    await seedBook(page, BOOK)
    await typing(page, 'Nights')
    // Safari says the composition is over first, and then sends the key that ended it, with the code of a key an input method took.
    for (const how of [{ isComposing: true }, { keyCode: 229 }])
      for (const key of ['Escape', 'Enter']) {
        await field(page).evaluate((el, init) => el.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true })), { key, ...how })
        await expect(field(page)).toHaveValue('Typed name')
      }
    await page.keyboard.press('Enter')
    await expect(pieceNamed(page, 'Typed name')).toBeFocused()
  })

  for (const title of ['The harbour in winter', 'Nights'])
    test(`that storage refuses for ${title} stays, is said, and is stored once it can be`, async ({ page }) => {
      const errors: Error[] = []
      page.on('pageerror', (e) => errors.push(e))
      await refusing(page)
      await seedBook(page, BOOK)
      await page.evaluate(() => sessionStorage.setItem('refuse', 'yes'))
      await typing(page, title)
      await page.keyboard.press('Enter')
      const said = page.getByRole('alert')
      await expect(said).toHaveText("Can't save right now. Your words are still here. Save a copy")
      await expect(pieceNamed(page, 'Typed name')).toBeVisible()
      await expect(pieceNamed(page, title)).toHaveCount(0)
      expect(await titles(page)).toContain(title)

      // Still refused after a reload: still there, and still said.
      await page.reload()
      await expect(pieceNamed(page, 'Typed name')).toBeVisible()
      await expect(said).toBeVisible()
      // Its own page has it too.
      if (title === 'The harbour in winter' && !phone(page)) {
        await pieceNamed(page, 'Typed name').click()
        await expect(page.locator('.path')).toContainText('Typed name')
        await page.locator('.head .home').click()
        await expect(pieceNamed(page, 'Typed name')).toBeVisible()
      }

      const download = page.waitForEvent('download')
      await said.getByRole('button', { name: 'Save a copy' }).click()
      expect(savedName(await download)).toBe('Typed name.md')
      await expect(said).toHaveCount(0)
      await expect(pieceNamed(page, 'Typed name')).toBeVisible()

      await page.evaluate(() => sessionStorage.removeItem('refuse'))
      await expect.poll(() => titles(page), { timeout: 10_000 }).toContain('Typed name')
      await page.reload()
      await expect(pieceNamed(page, 'Typed name')).toBeVisible()
      expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('unsaved')))).toEqual([])
      expect(errors).toEqual([])
    })

  test('that storage refused goes in by itself, and the line with it', async ({ page }) => {
    await refusing(page)
    await seedBook(page, BOOK)
    await page.evaluate(() => sessionStorage.setItem('refuse', 'yes'))
    await typing(page, 'Nights')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('alert')).toBeVisible()
    await page.evaluate(() => sessionStorage.removeItem('refuse'))
    await expect(page.getByRole('alert')).toHaveCount(0, { timeout: 10_000 })
    expect(await titles(page)).toContain('Typed name')
  })

  for (const [kind, title, field] of [
    ['an essay', 'The second draft', 'h1.title'],
    ['a book', 'The harbour in winter', '.book-title'],
  ] as const)
    test(`that storage refused gives way to the old title typed back on the page of ${kind}`, async ({ page }) => {
      await refusing(page)
      await seedBook(page, { ...BOOK, place: { chapter: 0, paragraph: 0, page: 1 } })
      await page.evaluate(() => sessionStorage.setItem('refuse', 'yes'))
      await typing(page, title)
      await page.keyboard.press('Enter')
      await expect(page.getByRole('alert')).toBeVisible()
      await pieceNamed(page, 'Typed name').click()
      const named = page.locator(field)
      await expect(named).toHaveText('Typed name')
      await expect(named).toHaveAttribute('contenteditable')
      await named.fill(title)
      await page.evaluate(() => sessionStorage.removeItem('refuse'))
      await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('unsaved'))), { timeout: 10_000 }).toEqual([])
      expect(await titles(page)).toContain(title)
      await page.reload()
      await expect(named).toHaveText(title)
      expect(await titles(page)).not.toContain('Typed name')
    })

  test('is on the page of a piece opened before storage has it', async ({ page }) => {
    await seedEssay(page, 'Sunday', 'The kettle first.')
    const release = await stalled(page, 'now')
    await typing(page, 'Sunday')
    await page.keyboard.press('Enter')
    await openPiece(page).click()
    await expect(library(page)).toHaveCount(0)
    await release()
    await expect.poll(() => titles(page)).toContain('Typed name')
    await expect(page.locator('h1.title')).toHaveText('Typed name')
    // Nor does the page put the old one back.
    await caretToEnd(page)
    await page.keyboard.type(' Then the window.')
    await saved(page, 'Then the window.')
    expect(await titles(page)).toEqual(['Typed name'])
  })

  test('takes no words with it that are typed while it is stored', async ({ page }) => {
    await seedEssay(page, 'Sunday', 'The kettle first.')
    const release = await stalled(page, 'named')
    await typing(page, 'Sunday')
    await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => (window as unknown as { holding?: boolean }).holding)).toBe(true)
    await openPiece(page).click()
    await expect(library(page)).toHaveCount(0)
    await caretToEnd(page)
    await page.keyboard.type(' Then the window.')
    await release()
    await page.waitForTimeout(500)
    await expect(page.locator('.body')).toHaveText('The kettle first. Then the window.')
    await saved(page, 'Then the window.')
    await page.reload()
    await expect(page.locator('.body')).toHaveText('The kettle first. Then the window.')
    await expect(page.locator('h1.title')).toHaveText('Typed name')
  })

  test('reaches the page of the piece in another window, which does not put the old one back', async ({ page, context }) => {
    await seedEssay(page, 'Sunday', 'The kettle first.')
    const other = await context.newPage()
    await other.goto(page.url())
    await openPiece(other).click()
    const title = other.locator('h1.title')
    await expect(title).toHaveText('Sunday')
    await typing(page, 'Sunday')
    await page.keyboard.press('Enter')
    await expect(title).toHaveText('Typed name')
    await expect.poll(() => titles(page)).toEqual(['Typed name'])
    await other.reload()
    await expect(title).toHaveText('Typed name')
  })

  /** An essay's page written in a second window, while the first shows the library. */
  const secondWindow = async (page: Page): Promise<{ other: Page; title: Locator }> => {
    const other = await page.context().newPage()
    await refusing(other)
    await other.goto('./#/')
    await openPiece(other).click()
    const title = other.locator('h1.title')
    // The first window holds the piece, behind its library.
    await other.getByRole('button', { name: 'Write here' }).click()
    await expect(title).toHaveAttribute('contenteditable')
    await expect(title).toHaveText('Sunday')
    return { other, title }
  }

  test('changed on a page in another window and changed back is the one stored, whichever window stores first', async ({ page }) => {
    const refuse = (on: Page, yes: boolean) => on.evaluate((yes) => (yes ? sessionStorage.setItem('refuse', 'yes') : sessionStorage.removeItem('refuse')), yes)
    const kept = (on: Page) => on.evaluate(() => JSON.stringify({ ...localStorage }))
    await refusing(page)
    await seedEssay(page, 'Sunday', 'The kettle first.')
    const { other, title } = await secondWindow(page)
    await refuse(page, true)
    await refuse(other, true)
    await typing(page, 'Sunday')
    await page.keyboard.press('Enter')
    await expect(title).toHaveText('Typed name')
    await title.fill('Typed names')
    await expect.poll(() => kept(page)).toContain('elbowpatch.unsaved-name.')
    // The library's window stores it, while the page's still cannot.
    await refuse(page, false)
    await expect.poll(() => titles(page), { timeout: 10_000 }).toEqual(['Typed names'])
    await expect.poll(() => kept(page)).not.toContain('elbowpatch.unsaved-name.')
    await title.fill('Typed name')
    // The title waiting with the page's words is the one it shows.
    const waiting = () =>
      page.evaluate(() => {
        const key = Object.keys(localStorage).find((k) => k.startsWith('elbowpatch.unsaved.ch0.'))
        return JSON.parse((key && localStorage.getItem(key)) || '{}').title
      })
    await expect.poll(waiting, { timeout: 10_000 }).toBe('Typed name')
    await refuse(other, false)
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Typed name'])
    await other.reload()
    await expect(title).toHaveText('Typed name')
  })

  test('from another window leaves the caret where it was in a title being written', async ({ page }) => {
    await seedEssay(page, 'Sunday', 'The kettle first.')
    const { other, title } = await secondWindow(page)
    const caretAt = (at: number) =>
      title.evaluate((el, at) => {
        el.focus()
        getSelection()!.collapse(el.firstChild, at)
      }, at)
    await caretAt('Sunday'.length)
    await typing(page, 'Sunday')
    await page.keyboard.press('Enter')
    await expect(title).toHaveText('Typed name')
    await other.keyboard.type('s')
    await expect(title).toHaveText('Typed names')
    await expect(pieceNamed(page, 'Typed name')).toBeVisible()

    // In the middle, it stays as many letters in.
    await caretAt(5)
    await ask(page, 'Typed name')
    await item(page, 'Rename').click()
    await page.keyboard.type('Third name')
    await page.keyboard.press('Enter')
    await expect(title).toHaveText('Third name')
    await other.keyboard.type('!')
    await expect(title).toHaveText('Third! name')
  })

  test('from another window leaves a character being composed in the title, whose name is then the newest', async ({ page, browserName }) => {
    await seedEssay(page, 'Sunday', 'The kettle first.')
    const { other, title } = await secondWindow(page)
    await title.evaluate((el) => {
      el.focus()
      getSelection()!.collapse(el.firstChild, 6)
    })
    // Only Chromium can be given a real one. Elsewhere its events and two letters typed stand in for it.
    const ime = browserName === 'chromium' ? await page.context().newCDPSession(other) : undefined
    const [composed, ended] = ime ? ['に', '日'] : ['x', 'y']
    const composition = (type: string) => title.evaluate((el, type) => el.dispatchEvent(new CompositionEvent(type, { bubbles: true })), type)
    if (ime) await ime.send('Input.imeSetComposition', { text: composed, selectionStart: 1, selectionEnd: 1 })
    else {
      await composition('compositionstart')
      await other.keyboard.type(composed)
    }
    await expect(title).toHaveText(`Sunday${composed}`)
    await typing(page, 'Sunday')
    await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('unsaved-name')))).toEqual([])
    await expect(title).toHaveText(`Sunday${composed}`)
    if (ime) await ime.send('Input.insertText', { text: ended })
    else {
      await title.evaluate((el) => getSelection()!.setBaseAndExtent(el.firstChild!, 6, el.firstChild!, 7))
      await other.keyboard.type(ended)
      await composition('compositionend')
    }
    await expect(title).toHaveText(`Sunday${ended}`)
    await expect.poll(() => titles(page), { timeout: 10_000 }).toEqual([`Sunday${ended}`])
  })

  /** A letter typed in the second window's title and still being composed when the first gives a name, stored at once. */
  const givenWhileComposing = async (page: Page) => {
    await seedEssay(page, 'Sunday', 'The kettle first.')
    const { other, title } = await secondWindow(page)
    await typing(page, 'Sunday')
    await title.evaluate((el) => {
      el.focus()
      getSelection()!.collapse(el.firstChild, 6)
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    })
    await other.keyboard.type('x')
    await page.keyboard.press('Enter')
    await expect.poll(() => titles(page)).toEqual(['Typed name'])
    // The page's own save, due within a second of the letter.
    await page.waitForTimeout(1800)
    await expect(title).toHaveText('Sundayx')
    return { other, title }
  }

  test('from another window is stored and shown after a composition that ends with nothing more typed', async ({ page }) => {
    const { other, title } = await givenWhileComposing(page)
    await title.evaluate((el) => el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })))
    await expect(title).toHaveText('Typed name')
    await page.waitForTimeout(1800)
    expect(await titles(page)).toEqual(['Typed name'])
    await other.reload()
    await expect(title).toHaveText('Typed name')
  })

  test('from another window is kept when the page closes in the middle of a composition', async ({ page }) => {
    const { other } = await givenWhileComposing(page)
    await other.close()
    await page.reload()
    await expect(pieceNamed(page, 'Typed name')).toBeVisible()
    expect(await titles(page)).toEqual(['Typed name'])
  })

  test('given while another window is opening the piece is on its page', async ({ page }) => {
    await seedEssay(page, 'Sunday', 'The kettle first.')
    const url = await page.evaluate(() => `${location.origin}${location.pathname}#/p/book`)
    await typing(page, 'Sunday')
    const other = await page.context().newPage()
    // The launch screen stays a while: the piece is read, and its page not there yet.
    await other.addInitScript(() => {
      Object.defineProperty(document.fonts, 'ready', { value: new Promise((r) => setTimeout(r, 5000)) })
    })
    await other.goto(url)
    await other.waitForTimeout(1500)
    await expect(other.locator('h1.title')).toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect.poll(() => titles(page)).toEqual(['Typed name'])
    await expect(other.locator('h1.title')).toHaveText('Typed name', { timeout: 10_000 })
  })

  test('that reaches a window only reading the piece never brings its older words back', async ({ page }) => {
    // More blank lines than the page keeps, as in a file brought in: read, the text looks changed.
    await seedEssay(page, 'Sunday', 'The kettle first.\n\n\n\nThen the window.')
    await openPiece(page).click()
    await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
    const other = await page.context().newPage()
    await other.goto(page.url())
    await expect(other.getByRole('button', { name: 'Write here' })).toBeVisible()
    await caretToEnd(page)
    await page.keyboard.type(' And the door.')
    await saved(page, 'And the door.')
    await page.locator('.head .home').click()
    await typing(page, 'Sunday')
    await page.keyboard.press('Enter')
    await expect(other.locator('h1.title')).toHaveText('Typed name')
    await other.waitForTimeout(1800)
    await other.close()
    await page.reload()
    await openPiece(page).click()
    await expect(page.locator('.body')).toContainText('And the door.')
    await expect(page.locator('h1.title')).toHaveText('Typed name')
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('unsaved')))).toEqual([])
  })

  test('from another window during a composition takes no moment', async ({ page }) => {
    await seedEssay(page, 'Sunday', 'The kettle first.')
    const { title } = await secondWindow(page)
    await typing(page, 'Sunday')
    await title.evaluate((el) => {
      el.focus()
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    })
    const moments = () =>
      page.evaluate(
        () =>
          new Promise<number>((done) => {
            const open = indexedDB.open('elbowpatch')
            open.onsuccess = () => {
              const all = open.result.transaction('outlines').objectStore('outlines').count()
              all.onsuccess = () => {
                open.result.close()
                done(all.result)
              }
            }
          }),
      )
    const before = await moments()
    await page.keyboard.press('Enter')
    await expect.poll(() => titles(page)).toEqual(['Typed name'])
    await page.waitForTimeout(4500)
    expect(await moments()).toBe(before)
  })
})
