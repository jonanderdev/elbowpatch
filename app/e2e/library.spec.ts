import { expect, type Page, test } from '@playwright/test'
import { allClosed, caretToEnd, firstLines, lastPiece, library, pieceNamed, pieces, saved, savedName, tab, write } from './helpers'

/** The place stored for the only piece. */
const storedPlace = (page: Page): Promise<{ field?: string; offset: number } | undefined> =>
  page.evaluate(
    () =>
      new Promise<{ field?: string; offset: number } | undefined>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const all = open.result.transaction('pieces').objectStore('pieces').getAll()
          all.onsuccess = () => {
            open.result.close()
            done((all.result as { place?: { field?: string; offset: number } }[])[0]?.place)
          }
        }
      }),
  )
/** The title field the stored place names, if any. */
const storedField = async (page: Page): Promise<string | undefined> => (await storedPlace(page))?.field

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
async function shelved(page: Page, titles: string[], kind: 'essay' | 'book' | 'journal' = 'essay') {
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
  // The book lies open, and the essay stands under it.
  await expect(pieces(page)).toHaveCount(2)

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
  await allClosed(page)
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
  await expect(lastPiece(page)).toHaveAccessibleName('Journal, Journal, 1 day, 3 words today')
  await allClosed(page)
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

test('on desktop a single row stands at the height the frames draw, whichever word is chosen', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 700, 'desktop only')
  await page.setViewportSize({ width: 1440, height: 900 })
  await shelved(page, ['One', 'Two', 'Three'])
  expect(Math.abs((await box(page, 'One')).y - 290)).toBeLessThan(0.5)
  await word(page, 'Essays').click()
  expect(Math.abs((await box(page, 'One')).y - 290)).toBeLessThan(0.5)
})

test('an essay is as drawn: its title measured from the sheet itself, each sheet under it a little smaller', async ({ page }) => {
  await shelved(page, ['One'])
  const { width, title, under } = await pieceNamed(page, 'One')
    .locator('.object')
    .evaluate((el) => {
      const sheet = el.getBoundingClientRect()
      const t = el.querySelector('.object-title')!.getBoundingClientRect()
      const size = (s: Element) => {
        const { width, height } = getComputedStyle(s)
        return [Number.parseFloat(width), Number.parseFloat(height)]
      }
      return {
        width: sheet.width,
        title: { left: (t.x - sheet.x) / sheet.width, top: (t.y - sheet.y) / sheet.height, width: t.width / sheet.width },
        under: [...el.querySelectorAll('.sheet-under')].map(size),
      }
    })
  expect(title.left * 168).toBeCloseTo(21.87, 1)
  expect(title.top * 230).toBeCloseTo(23.43, 1)
  expect(title.width * 168).toBeCloseTo(126, 1)
  // Lowest first, as the frames draw them at each size; the browser keeps a size to 1/64px.
  const drawn: Record<number, number[]> = { 156: [153.374, 212.035, 154.367, 212.794], 168: [164.589, 227.477, 165.873, 228.442] }
  const sizes = under.flat()
  for (const [i, size] of (drawn[width] ?? []).entries()) expect(Math.abs(sizes[i]! - size)).toBeLessThan(0.05)
  expect(drawn).toHaveProperty(String(width))
})

for (const kind of ['book', 'journal', 'essay'] as const)
  for (const way of ['Back', 'its address'])
    test(`the library is never empty on leaving a first ${kind} by ${way}, before its words are saved`, async ({ page }) => {
      await page.addInitScript(() => {
        Object.assign(window, { emptySeen: false })
        new MutationObserver(() => {
          if (document.querySelector('.library .start')) Object.assign(window, { emptySeen: true })
        }).observe(document, { childList: true, subtree: true })
      })
      await page.goto('./#/')
      await page.locator(`.start.${kind}`).click()
      await expect(page.locator(kind === 'essay' ? '.title' : '.book-title')).toBeFocused()
      await page.evaluate(() => Object.assign(window, { emptySeen: false }))
      await page.keyboard.type('A first piece')
      if (way === 'Back') await page.goBack()
      else await page.evaluate(() => location.assign('#/'))
      await expect(pieceNamed(page, 'A first piece')).toBeVisible()
      expect(await page.evaluate(() => (window as unknown as { emptySeen: boolean }).emptySeen)).toBe(false)
    })

const DRAFT =
  'Nobody remembers the first draft. It is written fast, on the train or at the kitchen table, and it is mostly a list of what the writer hopes to say. It has the right shape the way a coat over a chair has the right shape. The second draft is where the piece begins to listen to itself. A sentence that seemed clever on Tuesday turns out to be standing in front of a better one. Most of the work is not adding. It is noticing what was already there.'

test.describe('an essay’s first lines', () => {
  test('stand on its sheets, two essays apart, and only for the eye', async ({ page }) => {
    await essay(page, 'First draft', 'Nobody remembers it.')
    await essay(page, 'Second draft', 'It listens to itself.')
    await expect(firstLines(page, 'First draft')).toHaveText('Nobody remembers it.')
    await expect(firstLines(page, 'Second draft')).toHaveText('It listens to itself.')
    await expect(pieceNamed(page, 'First draft').locator('.first-lines')).toHaveAttribute('aria-hidden', 'true')
    await expect(pieceNamed(page, 'First draft')).toHaveAccessibleName(/^First draft, Essay, 3 words, \d{1,2} \w{3}$/)
  })

  test('are the new ones on coming back from the essay, by § or by Back', async ({ page }) => {
    await essay(page, 'First draft', 'One.')
    await lastPiece(page).click()
    await caretToEnd(page)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('Two.')
    await page.locator('.head .home').click()
    await expect(firstLines(page, 'First draft')).toHaveText('Two.')

    await lastPiece(page).click()
    await caretToEnd(page)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('Three.')
    await saved(page, 'Three.')
    await page.goBack()
    await expect(firstLines(page, 'First draft')).toHaveText('Three.')
  })

  /** From now on, what each piece's sheets hold whenever the library changes; "no pieces" while it is there without any. */
  const watchSheets = (page: Page) =>
    page.addInitScript(() => {
      const seen: string[] = []
      Object.assign(window, { seen })
      new MutationObserver(() => {
        if (!document.querySelector('.library')) return
        const pieces = [...document.querySelectorAll('.closed-piece, .open-piece')]
        seen.push(...(pieces.length ? pieces.map((p) => p.querySelector('.first-lines, .open-essay .open-text')?.textContent || 'blank') : ['no pieces']))
      }).observe(document, { childList: true, subtree: true, characterData: true })
    })
  const sheetsSeen = (page: Page) => page.evaluate(() => [...new Set((window as unknown as { seen: string[] }).seen.splice(0))])
  /** A new essay, its words typed but not waited for. */
  const typeEssay = async (page: Page) => {
    await page.goto('./#/')
    await page.locator('.start.essay').click()
    await expect(page.locator('.title')).toBeFocused()
    await sheetsSeen(page)
    await page.keyboard.type('First draft')
    await page.keyboard.press('Enter')
    await page.keyboard.type('One.')
  }

  test('are there the moment the library is, at launch and on coming back', async ({ page }) => {
    await watchSheets(page)
    await typeEssay(page)
    await saved(page, 'One.')
    await page.goBack()
    await expect(firstLines(page, 'First draft')).toHaveText('One.')
    expect(await sheetsSeen(page)).toEqual(['One.'])
    await page.reload()
    await expect(firstLines(page, 'First draft')).toHaveText('One.')
    expect(await sheetsSeen(page)).toEqual(['One.'])
  })

  test('are there the moment the library is, by Back before the words were saved', async ({ page }) => {
    await watchSheets(page)
    await typeEssay(page)
    await page.goBack()
    await expect(firstLines(page, 'First draft')).toHaveText('One.')
    expect(await sheetsSeen(page)).toEqual(['One.'])

    // An essay already there: never its old lines first.
    await lastPiece(page).click()
    await caretToEnd(page)
    await page.keyboard.press('ControlOrMeta+a')
    await sheetsSeen(page)
    await page.keyboard.type('Two.')
    await page.goBack()
    await expect(firstLines(page, 'First draft')).toHaveText('Two.')
    expect(await sheetsSeen(page)).toEqual(['Two.'])
  })

  test('Back shows the library even when the words cannot be saved', async ({ page }) => {
    await watchSheets(page)
    await typeEssay(page)
    await page.evaluate(() => {
      IDBDatabase.prototype.transaction = () => {
        throw new Error('no database')
      }
    })
    await page.goBack()
    await expect(library(page)).toBeVisible({ timeout: 3000 })
  })

  /** Another transaction holds the database until `letGo`: a save neither fails nor ends. */
  const holdDatabase = (page: Page) =>
    page.evaluate(
      () =>
        new Promise<void>((held) => {
          const open = indexedDB.open('elbowpatch')
          open.onsuccess = () => {
            const store = open.result.transaction(['pieces', 'working', 'versions', 'outlines'], 'readwrite').objectStore('pieces')
            const hold = () => {
              if ('letGo' in window) return open.result.close()
              store.count().onsuccess = hold
            }
            store.count().onsuccess = () => {
              held()
              hold()
            }
          }
        }),
    )
  const letGo = (page: Page) => page.evaluate(() => Object.assign(window, { letGo: true }))
  const putAside = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('elbowpatch.unsaved.')))
  const WAYS = [
    ['Back', (page: Page) => page.goBack()],
    ['§', (page: Page) => page.locator('.head .home').click()],
  ] as const

  for (const [way, leave] of WAYS) {
    /** An essay stored as "One.", then "One. Two." while the database is stuck, left for the library and for a new essay. */
    const leftForAnother = async (page: Page) => {
      await typeEssay(page)
      await saved(page, 'One.')
      await holdDatabase(page)
      await page.keyboard.type(' Two.')
      await leave(page)
      await expect(library(page)).toBeVisible({ timeout: 3000 })
      await write(page, 'Essay')
      await expect(page.locator('.title')).toHaveText('')
      await expect(page.locator('.title')).toBeFocused()
    }

    test(`words left by ${way} for a new piece during a slow save are there after the tab closes`, async ({ page }) => {
      await watchSheets(page)
      await leftForAnother(page)
      await page.goto('about:blank')
      await page.goto('./#/')
      await expect(firstLines(page, 'First draft')).toHaveText('One. Two.')
      expect(await putAside(page)).toEqual([])
    })

    test(`words left by ${way} for a new piece during a slow save are put aside only until it ends, and never go over newer ones`, async ({ page }) => {
      await watchSheets(page)
      await leftForAnother(page)
      expect(await putAside(page)).toHaveLength(1)
      await letGo(page)
      await saved(page, 'One. Two.')
      await expect.poll(() => putAside(page)).toEqual([])
      await page.goBack()
      await pieceNamed(page, 'First draft').click()
      await expect(page.locator('.body')).toHaveText('One. Two.')
      await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
      await caretToEnd(page)
      await page.keyboard.type(' Three.')
      await saved(page, 'One. Two. Three.')
      await page.reload()
      await expect(page.locator('.body')).toHaveText('One. Two. Three.')
      expect(await putAside(page)).toEqual([])
    })
  }

  for (const [way, leave] of WAYS)
    for (const [what, make] of [
      [
        'imported with two blank lines in a row',
        async (page: Page) => {
          await page.goto('./#/settings/export')
          await page.locator('input[type=file]').evaluate((el: HTMLInputElement) => {
            const files = new DataTransfer()
            files.items.add(new File(['One.\n\n\n\nTwo.\n'], 'read.md', { type: 'text/markdown' }))
            el.files = files.files
            el.dispatchEvent(new Event('change', { bubbles: true }))
          })
          await page.getByRole('dialog', { name: 'Import' }).getByRole('button', { name: 'Import' }).click()
          await expect(page.getByText('1 piece added.')).toBeVisible()
          await page.goto('./#/')
        },
      ],
      [
        'with a line break at its very end',
        async (page: Page) => {
          await typeEssay(page)
          await page.keyboard.press('Shift+Enter')
          await saved(page, 'One.\n')
          await page.goto('./#/')
          await page.reload()
        },
      ],
    ] as const)
      test(`a text ${what}, only read and left by ${way} for a new piece, puts nothing aside`, async ({ page }) => {
        await watchSheets(page)
        await make(page)
        await lastPiece(page).click()
        await expect(page.locator('.body')).toContainText('One.')
        await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
        await leave(page)
        await expect(library(page)).toBeVisible()
        await write(page, 'Essay')
        await expect(page.locator('.title')).toHaveText('')
        expect(await putAside(page)).toEqual([])
        await page.goBack()
        await expect(library(page)).toBeVisible()
        await expect(page.getByRole('alert')).toHaveCount(0)
      })

  for (const [way, leave] of WAYS)
    test(`${way} never waits long for a slow save, and the essay comes with its words`, async ({ page }) => {
      await watchSheets(page)
      await typeEssay(page)
      await holdDatabase(page)
      await leave(page)
      await expect(library(page)).toBeVisible({ timeout: 3000 })
      await expect(pieces(page)).toHaveCount(0)
      await letGo(page)
      await expect(firstLines(page, 'First draft')).toHaveText('One.')
      expect(await sheetsSeen(page)).toEqual(['no pieces', 'One.'])
    })

  test('are left out when they cannot be read, and the library opens all the same', async ({ page }) => {
    await essay(page, 'First draft', 'One.')
    await page.addInitScript(() => {
      const get = IDBObjectStore.prototype.get
      IDBObjectStore.prototype.get = function (key) {
        if (this.name === 'working') throw new Error('unreadable')
        return get.call(this, key)
      }
    })
    await page.reload()
    await expect(pieceNamed(page, 'First draft')).toBeVisible()
    await expect(firstLines(page, 'First draft')).toHaveCount(0)
  })

  test('are as drawn: under the title, small, and gone before the foot', async ({ page }) => {
    const { width } = page.viewportSize()!
    await essay(page, 'The second draft', DRAFT)
    await allClosed(page)
    const drawn = async () =>
      pieceNamed(page, 'The second draft')
        .locator('.object')
        .evaluate((el) => {
          const sheet = el.getBoundingClientRect()
          const title = document.createRange()
          title.selectNodeContents(el.querySelector('.object-title')!)
          const lines = el.querySelector('.first-lines')!
          const { fontSize, lineHeight } = getComputedStyle(lines)
          return {
            size: fontSize,
            leading: Number.parseFloat(lineHeight) / Number.parseFloat(fontSize),
            left: (lines.getBoundingClientRect().x - sheet.x) / sheet.width,
            width: lines.getBoundingClientRect().width / sheet.width,
            top: lines.getBoundingClientRect().y - sheet.y,
          }
        })
    const large = await drawn()
    expect(large.size).toBe('7px')
    expect(large.leading).toBeCloseTo(1.55, 2)
    expect(large.left * 168).toBeCloseTo(21.87, 1)
    expect(large.width * 168).toBeCloseTo(126, 1)
    // The frames' own place for them, under a title of two lines: 21.8 + 50.57 on a phone, 23.43 + 50.57 on desktop.
    expect(large.top).toBeCloseTo(width < 700 ? 72.37 : 74, 0)

    // Dark where they start, and only the sheet itself for the last seventh of it.
    const b = await box(page, 'The second draft')
    const row = (from: number, to: number) =>
      [...Array(40)].flatMap((_, x) =>
        [...Array(12)].map((_, y) => ({ x: b.x + b.width * (0.14 + x * 0.018), y: b.y + b.height * (from + ((to - from) * y) / 12) })),
      )
    expect(new Set(await colours(page, row(0.38, 0.48))).size).toBeGreaterThan(5)
    expect(new Set(await colours(page, row(0.86, 0.97)))).toEqual(new Set(['253,253,251']))

    if (width < 700) {
      await page.setViewportSize({ width: 320, height: 664 })
      expect((await drawn()).size).toBe('5.5px')
    }
  })
})

/** The colours of the screen at these points, as "r,g,b". */
async function colours(page: Page, points: { x: number; y: number }[]): Promise<string[]> {
  const png = [...(await page.screenshot({ animations: 'disabled', caret: 'hide', scale: 'css' }))]
  return page.evaluate(
    async ({ png, points }) => {
      const image = await createImageBitmap(new Blob([new Uint8Array(png)]))
      const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')!
      canvas.drawImage(image, 0, 0)
      return points.map(({ x, y }) => [...canvas.getImageData(Math.floor(x), Math.floor(y), 1, 1).data.slice(0, 3)].join())
    },
    { png, points },
  )
}

for (const kind of ['essay', 'book'] as const)
  test(`the focus ring shows whole round the object: ${kind}`, async ({ page, browserName }) => {
    await shelved(page, ['One', 'Two'], kind)
    // Whole pixels, so a point is on the ring or off it.
    await page.addStyleTag({ content: '.pieces { position: fixed; top: 200px; left: 24px; margin: 0 } .object { height: 230px !important }' })
    await pieceNamed(page, 'One').focus()
    await page.keyboard.press(`Shift+${tab(browserName)}`)
    await page.keyboard.press(tab(browserName))
    await expect(pieceNamed(page, 'One')).toBeFocused()
    const b = await box(page, 'One')
    // Along the middle of the ring: 2px wide, 2px off the object.
    const along = [0.03, 0.1, 0.3, 0.5, 0.7, 0.9, 0.97]
    const ring = [
      ...along.flatMap((f) => [
        { x: b.x + b.width * f, y: b.y - 3 },
        { x: b.x + b.width * f, y: b.y + b.height + 2.5 },
        { x: b.x - 3, y: b.y + b.height * f },
        { x: b.x + b.width + 2.5, y: b.y + b.height * f },
      ]),
    ]
    const title = await library(page).evaluate((el) => {
      const probe = document.createElement('i')
      probe.style.color = 'var(--title)'
      el.append(probe)
      const rgb = getComputedStyle(probe).color.match(/\d+/g)!.join()
      probe.remove()
      return rgb
    })
    expect(new Set(await colours(page, ring))).toEqual(new Set([title]))
  })

test('a journal’s title cut off after five lines keeps its last line in the middle, ellipsis and all', async ({ page }) => {
  const long = 'A journal for the year we lived above the chandler’s shop'
  await shelved(page, [long, 'Short'], 'journal')
  const title = pieceNamed(page, 'A journal for').locator('.object-title')
  const { off, lines, end, clipped } = await title.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const rects = [...range.getClientRects()]
    const middle = (r: DOMRect) => r.x + r.width / 2
    const own = el.getBoundingClientRect()
    return { off: rects.map((r) => middle(r) - middle(own)), lines: rects.length, end: el.textContent, clipped: el.scrollWidth > el.clientWidth }
  })
  expect(lines).toBe(5)
  expect(end).toMatch(/…$/)
  expect(clipped).toBe(false)
  for (const o of off) expect(Math.abs(o)).toBeLessThan(3)
  await expect(pieceNamed(page, 'A journal for')).toHaveAccessibleName(new RegExp(`^${long}, Journal`))
  // A title that fits is left alone.
  await expect(pieceNamed(page, 'Short').locator('.object-title')).toHaveText('Short')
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
    // The place is stored after the text.
    await expect.poll(async () => (await storedPlace(page))?.offset).toBe('One. Two.'.length)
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
