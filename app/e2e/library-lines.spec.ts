import { type Download, expect, type Locator, type Page, test } from '@playwright/test'
import { caretToEnd, library, pieceNamed, savedName } from './helpers'
import { seedBook, seedEssay } from './seeded'

// Write, and what the library says beside it (DESIGN.md, The library).

const onPhone = (page: Page): boolean => page.viewportSize()!.width < 700
const writeButton = (page: Page): Locator => page.getByRole('button', { name: 'Write', exact: true })
/** What opens from Write: a bar on a phone, a menu on desktop. */
const writeMenu = (page: Page): Locator => page.getByRole('toolbar', { name: 'Write' }).or(page.getByRole('menu', { name: 'Write' }))
const kinds = (page: Page): Locator => writeMenu(page).locator('.menu-item')
const boxOf = async (of: Locator) => (await of.boundingBox())!
const words = (page: Page): Locator => page.getByRole('navigation', { name: 'Library' })
/** The one line the library says, whichever it is. */
const line = (page: Page): Locator => page.locator('.library-line')
/** What the line stands on: nothing, or a flat surface. */
const ground = (page: Page): Locator => page.locator('.line-beside')

const DAY = 86_400_000

/** A library of essays as it would be stored, without writing each; the first is the most recent. */
async function essays(page: Page, count: number, agedDays = 0): Promise<void> {
  await page.goto('./#/')
  await expect(library(page)).toBeVisible()
  await page.evaluate(
    ({ count, aged }) =>
      new Promise<void>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const tx = open.result.transaction('pieces', 'readwrite')
          for (let i = 0; i < count; i++) {
            const at = Date.now() - i * 1000
            tx.objectStore('pieces').put({
              id: `p${i}`,
              kind: 'essay',
              lang: 'en',
              createdAt: at - aged,
              updatedAt: at,
              title: `Piece ${i + 1}.`,
              sections: [{ sectionId: `s${i}`, title: '' }],
              outlineId: null,
              words: {},
            })
          }
          tx.oncomplete = () => {
            open.result.close()
            done()
          }
        }
      }),
    { count, aged: agedDays * DAY },
  )
  await page.reload()
  await expect(page.locator('.closed-piece')).toHaveCount(count)
}

/** Words of the first piece that a closed page could not store. */
async function unsavedWords(page: Page): Promise<void> {
  await page.evaluate(() => {
    const key = 'elbowpatch.unsaved.s0'
    const piece = { id: 'p0', kind: 'essay', lang: 'en', createdAt: 0, updatedAt: 0, title: 'Piece 1.', sections: [], outlineId: null, words: {} }
    localStorage.setItem(
      key,
      JSON.stringify({ piece, pieceId: 'p0', sectionId: 's0', name: 'Piece 1.md', markdown: 'Kept words.', title: null, at: Date.now() }),
    )
    // As another window's would arrive.
    window.dispatchEvent(new StorageEvent('storage', { key }))
  })
}

async function putAway(page: Page, title: string): Promise<void> {
  await pieceNamed(page, title).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Put away' }).click()
  await expect(pieceNamed(page, title)).toHaveCount(0)
}

/** What a control is drawn with: its own shadow, or the one of the shape inside it. */
const shadows = (of: Locator): Promise<string[]> =>
  of.evaluate((el) => [el, ...el.querySelectorAll('*')].map((e) => getComputedStyle(e).boxShadow).filter((s) => s !== 'none'))

test('Write is one flat shape: 44px tall on a phone, 30px in a 44px tap area on desktop', async ({ page }) => {
  await essays(page, 2)
  const { width, height } = page.viewportSize()!
  const button = await boxOf(writeButton(page))
  const shape = await boxOf(writeButton(page).locator('.write-shape'))
  expect(await shadows(writeButton(page))).toEqual([])
  expect(button.height).toBe(44)
  if (!onPhone(page)) {
    expect(shape.height).toBe(30)
    expect(shape.y + shape.height / 2).toBe(35)
    return
  }
  expect(shape.height).toBe(44)
  expect([width - shape.x - shape.width, height - shape.y - shape.height]).toEqual([16, 16])
  // It opens where it stands, into a bar as flat.
  await writeButton(page).click()
  const bar = await boxOf(writeMenu(page))
  expect(bar.height).toBe(44)
  expect([width - bar.x - bar.width, height - bar.y - bar.height]).toEqual([16, 16])
  expect(await shadows(writeMenu(page))).toEqual([])
})

test('Write offers a book, a journal by today’s date, and an essay, inside the narrowest phone too', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-22T10:00:00') })
  if (onPhone(page)) await page.setViewportSize({ width: 320, height: 664 })
  await essays(page, 2)
  await writeButton(page).click()
  await expect(kinds(page)).toHaveText(['&Book', '22ndJournal', '¶Essay'])
  if (onPhone(page)) {
    expect((await boxOf(writeMenu(page))).x).toBeGreaterThanOrEqual(16)
    return
  }
  // The menu drops under Write, on its middle, and Write keeps the pressed tint.
  await page.mouse.move(0, 0)
  await writeMenu(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  const [button, menu] = [await boxOf(writeButton(page)), await boxOf(writeMenu(page))]
  expect(menu.y).toBeGreaterThanOrEqual(button.y + button.height)
  expect(menu.x + menu.width / 2).toBeCloseTo(button.x + button.width / 2, 0)
  await expect(writeButton(page).locator('.write-shape')).toHaveCSS('background-color', 'rgb(233, 233, 229)')
})

test('on every phone the bar keeps its marks at 19px, 16px from the screen’s edges, on the widest date', async ({ page }) => {
  test.skip(!onPhone(page), 'phone only')
  await page.clock.install({ time: new Date('2026-10-22T10:00:00') })
  await essays(page, 2)
  await writeButton(page).click()
  const widths: Record<number, number> = {}
  for (const width of [320, 360, 374, 375, 390]) {
    await page.setViewportSize({ width, height: 664 })
    const bar = await boxOf(writeMenu(page))
    widths[width] = bar.width
    expect(bar.x, `at ${width}`).toBeGreaterThanOrEqual(16)
    for (const mark of await writeMenu(page).locator('.mark').all()) await expect(mark, `at ${width}`).toHaveCSS('font-size', '19px')
  }
  // 375 has room for the bar as it is drawn.
  expect(widths[375]).toBe(widths[390])
})

test('Escape or a press elsewhere closes it, and the focus goes back to Write', async ({ page }) => {
  await essays(page, 2)
  for (const close of [() => page.keyboard.press('Escape'), () => page.mouse.click(page.viewportSize()!.width / 2, 5)]) {
    await writeButton(page).click()
    await expect(kinds(page).first()).toBeFocused()
    await close()
    await expect(writeMenu(page)).toHaveCount(0)
    await expect(writeButton(page)).toBeFocused()
  }
})

test('on desktop the arrows move in what Write opens, round its ends', async ({ page }) => {
  test.skip(onPhone(page), 'a phone’s is a bar')
  await essays(page, 2)
  await writeButton(page).focus()
  await page.keyboard.press('Enter')
  await expect(kinds(page).first()).toBeFocused()
  for (const [key, to] of [
    ['ArrowDown', 1],
    ['ArrowDown', 2],
    ['ArrowDown', 0],
    ['ArrowUp', 2],
    ['Home', 0],
  ] as const) {
    await page.keyboard.press(key)
    await expect(kinds(page).nth(to), key).toBeFocused()
  }
})

test('a line is plain words left of Write, and Undo or its key brings the piece back', async ({ page }) => {
  await essays(page, 3)
  await putAway(page, 'Piece 2.')
  await expect(page.getByRole('status')).toHaveText('Put away for 30 days. Undo')
  const [said, shape] = [await boxOf(line(page)), await boxOf(writeButton(page).locator('.write-shape'))]
  expect(shape.x - said.x - said.width).toBeGreaterThanOrEqual(11.99)
  expect(said.y + said.height / 2).toBeCloseTo(shape.y + shape.height / 2, 0)
  if (onPhone(page)) expect(said.x).toBe(24)
  else expect(shape.x - said.x - said.width).toBeCloseTo(12, 0)
  await expect(ground(page)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(line(page)).toHaveCSS('color', 'rgb(103, 103, 103)')
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCSS('color', 'rgb(31, 31, 31)')
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(pieceNamed(page, 'Piece 2.')).toBeVisible()
  await expect(line(page)).toHaveCount(0)

  await putAway(page, 'Piece 2.')
  await expect(line(page)).toBeVisible()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(pieceNamed(page, 'Piece 2.')).toBeVisible()
  await expect(line(page)).toHaveCount(0)
})

test('the line after putting a piece away stays about 6 seconds', async ({ page }) => {
  await essays(page, 3)
  await page.clock.install()
  await putAway(page, 'Piece 2.')
  await page.clock.runFor(5500)
  await expect(line(page)).toBeVisible()
  await page.clock.runFor(1000)
  await expect(line(page)).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(pieceNamed(page, 'Piece 2.')).toHaveCount(0)
})

test('an export made meanwhile is said once the piece put away has had its line', async ({ page }) => {
  await essays(page, 3)
  await page.clock.install()
  await putAway(page, 'Piece 3.')
  await pieceNamed(page, 'Piece 1.').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Export' }).click()
  await page.clock.runFor(5000)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /Markdown/ }).click()
  await download
  await expect(line(page)).toHaveText('Put away for 30 days. Undo')
  await page.clock.runFor(1500)
  await expect(line(page)).toContainText('Saved as Piece 1.')
  await page.clock.runFor(4500)
  await expect(line(page)).toHaveCount(0)
})

test('in an empty library the line covers nothing, at any width', async ({ page }) => {
  await essays(page, 1)
  await putAway(page, 'Piece 1.')
  await expect(page.getByText('Begin anywhere.')).toBeVisible()
  await unsavedWords(page)
  const others = [
    page.getByRole('navigation', { name: 'About Elbowpatch' }),
    page.locator('.library-mark'),
    page.locator('.starts'),
    page.locator('.library-actions .icon-button').first(),
  ]
  for (const width of onPhone(page) ? [320, 375, 390] : [700, 820, 1020, 1440])
    for (const height of [664, 900]) {
      await page.setViewportSize({ width, height })
      const said = await boxOf(ground(page))
      for (const other of others) {
        const b = await boxOf(other)
        const apart = b.y >= said.y + said.height || b.y + b.height <= said.y || b.x >= said.x + said.width || b.x + b.width <= said.x
        expect(apart, `${width} × ${height}: ${JSON.stringify([said, b])}`).toBe(true)
      }
    }
  // The failed save is said first; the piece comes back by its key.
  await page.keyboard.press('ControlOrMeta+z')
  await expect(pieceNamed(page, 'Piece 1.')).toBeVisible()
})

test('on a phone a longer list passes under Write, a line over it stands on a flat surface, and the last row stops 24px above', async ({ page }) => {
  test.skip(!onPhone(page), 'phone only')
  await essays(page, 9)
  await putAway(page, 'Piece 9.')
  await expect(line(page)).toBeVisible()
  const [said, shape] = [await boxOf(ground(page)), await boxOf(writeButton(page).locator('.write-shape'))]
  expect([said.x, said.y, said.height]).toEqual([24, shape.y, 44])
  expect(await shadows(ground(page))).toEqual([])
  await expect(ground(page)).toHaveCSS('background-color', 'rgb(250, 250, 248)')
  // Nothing of the list is cut above the foot of the screen.
  expect((await boxOf(library(page))).height).toBe(page.viewportSize()!.height)
  await library(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
  const last = await boxOf(pieceNamed(page, 'Piece 8.'))
  expect(Math.abs(shape.y - last.y - last.height - 24)).toBeLessThan(1)
})

test('one line at a time: a failed save first, then the piece put away, then the reminder', async ({ page }) => {
  await essays(page, 3, 40)
  await expect(line(page)).toHaveText('Not exported yet · Export')
  await putAway(page, 'Piece 3.')
  await expect(line(page)).toHaveText('Put away for 30 days. Undo')
  await unsavedWords(page)
  await expect(line(page)).toHaveText("Can't save right now. Your words are still here. Save a copy")
  await expect(page.getByRole('alert')).toHaveCount(1)
  // Undo does not show, and its key still brings the piece back.
  await page.keyboard.press('ControlOrMeta+z')
  await expect(pieceNamed(page, 'Piece 3.')).toBeVisible()
  // It stays until it is solved.
  await page.clock.install()
  await page.clock.runFor(30_000)
  await expect(page.getByRole('alert')).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save a copy' }).click()
  await download
  await expect(line(page)).toHaveText('Not exported yet · Export')
})

test('on a phone the line waits above the bar while Write is open, so both can be pressed', async ({ page }) => {
  test.skip(!onPhone(page), 'phone only')
  await essays(page, 3)
  await unsavedWords(page)
  await writeButton(page).click()
  const [said, bar] = [await boxOf(ground(page)), await boxOf(writeMenu(page))]
  expect(bar.y - said.y - said.height).toBe(12)
})

test('where the desktop’s head has no room for the line, it stands under Write and never over the words', async ({ page }) => {
  test.skip(onPhone(page), 'desktop only')
  await essays(page, 3)
  await unsavedWords(page)
  const shape = writeButton(page).locator('.write-shape')
  for (const width of [1440, 1280, 1024, 820, 700]) {
    await page.setViewportSize({ width, height: 900 })
    const under = width < 1300
    await expect(async () => {
      const [said, write, head] = [await boxOf(ground(page)), await boxOf(shape), await boxOf(words(page))]
      expect(said.x, `at ${width}`).toBeGreaterThanOrEqual(20)
      if (under) {
        expect(said.y, `at ${width}`).toBeGreaterThanOrEqual(write.y + write.height)
        expect(said.height).toBe(44)
      } else expect(said.x, `at ${width}`).toBeGreaterThan(head.x + head.width)
    }).toPass()
  }
  expect(await shadows(ground(page))).toEqual([])
  // With room again, it goes back beside Write.
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(ground(page)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
})

test('a failed save stays clear of what Write opens, and Save a copy can be pressed meanwhile', async ({ page }) => {
  if (!onPhone(page)) await page.setViewportSize({ width: 1024, height: 900 })
  await essays(page, 3)
  await unsavedWords(page)
  await writeButton(page).click()
  await writeMenu(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  const [said, menu] = [await boxOf(ground(page)), await boxOf(writeMenu(page))]
  if (onPhone(page)) expect(said.y + said.height).toBeLessThanOrEqual(menu.y - 12)
  else expect(said.y).toBeGreaterThanOrEqual(menu.y + menu.height + 12)
  const copy = await boxOf(page.getByRole('button', { name: 'Save a copy' }))
  const download = page.waitForEvent('download', { timeout: 5000 })
  // A press held a moment, as a finger's is: the line must not move from under it.
  await page.mouse.move(copy.x + copy.width / 2, copy.y + copy.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(100)
  await page.mouse.up()
  await download
  await expect(line(page)).toHaveCount(0)
  await expect(writeMenu(page)).toHaveCount(0)
})

test('the export reminder is 13px secondary beside Write, with Export in the title colour', async ({ page }) => {
  await essays(page, 2, 40)
  await expect(line(page)).toHaveText('Not exported yet · Export')
  await expect(line(page)).toHaveCSS('font-size', '13px')
  await expect(line(page)).toHaveCSS('color', 'rgb(103, 103, 103)')
  await expect(line(page).getByRole('button', { name: 'Export' })).toHaveCSS('color', 'rgb(31, 31, 31)')
  const [said, shape] = [await boxOf(line(page)), await boxOf(writeButton(page).locator('.write-shape'))]
  expect(said.x + said.width).toBeLessThan(shape.x)
  expect(said.y + said.height / 2).toBeCloseTo(shape.y + shape.height / 2, 0)
})

test('Help, About and Source stand at the end of a desktop library long enough to scroll, and nowhere else', async ({ page }) => {
  const links = page.getByRole('navigation', { name: 'About Elbowpatch' })
  await essays(page, 3)
  await expect(links).toHaveCount(0)
  await page.evaluate(() => indexedDB.deleteDatabase('elbowpatch'))
  await page.goto('about:blank')
  await essays(page, 17)
  if (onPhone(page)) return expect(links).toHaveCount(0)
  await expect(links).toHaveCount(1)
  await library(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await expect(links.getByRole('link', { name: 'Source' })).toBeInViewport({ ratio: 1 })
  const last = await boxOf(pieceNamed(page, 'Piece 17.'))
  expect((await boxOf(links)).y).toBeGreaterThanOrEqual(last.y + last.height)
  // A window tall enough for all of it has none.
  await page.setViewportSize({ width: 1440, height: 2400 })
  await expect(links).toHaveCount(0)
})

test('in Safari on an iPhone the note stands after the last piece, clear of Write once scrolled to', async ({ browser }) => {
  const iphone = await browser.newContext({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    viewport: { width: 390, height: 844 },
  })
  const phone = await iphone.newPage()
  await essays(phone, 9)
  await library(phone).evaluate((el) => el.scrollTo(0, el.scrollHeight))
  const note = await boxOf(phone.locator('.first-run'))
  const last = await boxOf(pieceNamed(phone, 'Piece 9.'))
  expect(note.y).toBeGreaterThanOrEqual(last.y + last.height)
  expect(note.y + note.height).toBeLessThanOrEqual((await boxOf(writeButton(phone))).y)
  await phone.getByRole('button', { name: 'Not now' }).click()
  await expect(phone.locator('.first-run')).toHaveCount(0)
  await iphone.close()
})

test('a new version says so in the library, never on the page, and Restart starts it', async ({ page }) => {
  // One that waits, as the browser would have it.
  await page.addInitScript(() => {
    const told: unknown[] = []
    Object.assign(window, { told })
    ServiceWorkerContainer.prototype.register = async (url) => {
      const waiting = { scriptURL: new URL(url, location.href).href, state: 'installed', postMessage: (said: unknown) => told.push(said) }
      return Object.assign(new EventTarget(), { waiting }) as unknown as ServiceWorkerRegistration
    }
  })
  await seedEssay(page, 'Sunday', 'The kettle first.')
  await expect(line(page)).toHaveText('A new version is ready · Restart')
  await pieceNamed(page, 'Sunday').click()
  await expect(page.locator('.library')).toHaveCount(0)
  await expect(page.getByText('A new version is ready')).toHaveCount(0)
  await page.goBack()
  await page.getByRole('button', { name: 'Restart' }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { told: unknown[] }).told)).toContainEqual({ type: 'SKIP_WAITING' })
})

test('Save a copy gives a file for each chapter that waits, named after it, and none takes another’s name', async ({ page }) => {
  await essays(page, 1)
  await page.evaluate(() => {
    IDBDatabase.prototype.transaction = () => {
      throw new DOMException('The disk is full.', 'QuotaExceededError')
    }
    const titles = ['The ferry', '', '']
    const sections = titles.map((title, i) => ({ sectionId: `c${i}`, title }))
    const piece = { id: 'b', kind: 'book', lang: 'en', createdAt: 0, updatedAt: 0, title: 'The harbour in winter', sections, outlineId: null, words: {} }
    for (const [i, { sectionId }] of sections.entries()) {
      const key = `elbowpatch.unsaved.${sectionId}.gone${i}`
      const entry = {
        piece,
        pieceId: 'b',
        sectionId,
        name: 'x.md',
        markdown: `Words ${i}.`,
        title: null,
        from: [],
        refused: true,
        at: 10 - i,
        page: `gone${i}`,
      }
      localStorage.setItem(key, JSON.stringify(entry))
      window.dispatchEvent(new StorageEvent('storage', { key }))
    }
  })
  const files: Download[] = []
  page.on('download', (d) => files.push(d))
  await page.getByRole('button', { name: 'Save a copy' }).click()
  await expect.poll(() => files.length).toBe(3)
  const given: Record<string, string> = {}
  for (const file of files) {
    let text = ''
    for await (const chunk of (await file.createReadStream()) as unknown as AsyncIterable<Uint8Array>) text += new TextDecoder().decode(chunk)
    given[savedName(file)] = text.match(/Words \d/)?.[0] ?? text
  }
  expect(given).toEqual({
    'The harbour in winter, The ferry.md': 'Words 0',
    'The harbour in winter, one chapter.md': 'Words 1',
    'The harbour in winter, one chapter (2).md': 'Words 2',
  })
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('with the disk full, a chapter written before the next one was started is not called the whole book', async ({ page }) => {
  await seedBook(page, { chapters: [{ title: 'Salt', text: 'Salt on the windows.' }], place: { chapter: 0, paragraph: 0 } })
  await page.goto('./#/p/book')
  await expect(page.locator('.body')).toContainText('Salt on the windows.')
  // Reads work, and writes are refused.
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('The disk is full.', 'QuotaExceededError')
    }
  })
  await caretToEnd(page)
  await page.keyboard.type(' And on.')
  await expect(page.getByRole('alert')).toContainText("Can't save right now")
  if (onPhone(page)) {
    await page.locator('.page-button').click()
    await page.locator('.tools .count').click()
  }
  await page.getByRole('button', { name: '+ New chapter' }).click()
  await expect(page.locator('.title')).toBeFocused()
  await page.keyboard.type('The ferry')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Eleven boats went out.')
  await expect(page.getByRole('alert')).toContainText("Can't save right now")
  await page.locator('.head .home').click()
  await expect(library(page)).toBeVisible()
  await expect(page.getByRole('alert')).toContainText("Can't save right now")
  const files: string[] = []
  page.on('download', (d) => files.push(savedName(d)))
  await page.getByRole('button', { name: 'Save a copy' }).click()
  await expect.poll(() => files.length).toBe(2)
  expect(files.sort()).toEqual(['The harbour in winter, Salt.md', 'The harbour in winter, The ferry.md'])
})
