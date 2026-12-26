import { expect, type Locator, type Page, test } from '@playwright/test'
import { library, pieceNamed, saved, write } from './helpers'

// The book the writer was in lies open in the library, at their place (DESIGN.md, The library).

const BOOK = 'The harbour in winter'
const phone = (page: Page): boolean => page.viewportSize()!.width < 700

/** A chapter's words, each its own, so a sheet's words say where in the chapter they are. */
const paragraph = (chapter: number, index: number, words = 40): string => Array.from({ length: words }, (_, w) => `c${chapter}p${index}w${w}`).join(' ')
const chapter = (number: number, paragraphs: number, words = 40): string => Array.from({ length: paragraphs }, (_, p) => paragraph(number, p, words)).join('\n\n')
const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean)

interface Seed {
  /** Each chapter's title and text. */
  chapters: { title: string; text: string }[]
  /** The writer's place: the chapter, from 0, and the paragraph in it. */
  place?: { chapter: number; paragraph: number; offset?: number; page?: number }
  /** Each chapter's pages on this screen's page; none, and no chapter is counted. */
  pages?: number[]
  subtitle?: string
  title?: string
  /** Other pieces, closed, each never opened on this device. */
  others?: { title: string; kind: 'book' | 'journal' | 'essay' }[]
  /** Text settings on this device. */
  settings?: Record<string, unknown>
}

/** A library as it would be stored, with a book this device opened last. */
async function seed(page: Page, { chapters, place, pages, subtitle, title = BOOK, others = [], settings = {} }: Seed): Promise<void> {
  await page.goto('./#/')
  await expect(page.locator('.start.essay')).toBeVisible()
  await page.evaluate(
    ({ chapters, place, pages, subtitle, title, others, settings, screen }) =>
      new Promise<void>((done) => {
        const now = Date.now()
        const sections = chapters.map((c, i) => ({ sectionId: `ch${i}`, title: c.title }))
        const at = place && chapters[place.chapter]!.text.split('\n\n')[place.paragraph]!
        const book = {
          id: 'book',
          kind: 'book',
          lang: 'en',
          createdAt: now,
          updatedAt: now,
          title,
          ...(subtitle ? { subtitle } : {}),
          sections,
          outlineId: null,
          words: Object.fromEntries(sections.map((s, i) => [s.sectionId, chapters[i]!.text.split(/\s+/).length])),
          ...(pages ? { pages: { [screen]: Object.fromEntries(sections.map((s, i) => [s.sectionId, pages[i]])) } } : {}),
          ...(place
            ? {
                place: {
                  sectionId: `ch${place.chapter}`,
                  paragraph: place.paragraph,
                  offset: place.offset ?? 0,
                  snippet: at!.replace(/[*>]/g, '').trim().slice(0, 160),
                  ...(place.page ? { page: place.page, screen } : {}),
                  caret: false,
                  at: now,
                },
              }
            : {}),
        }
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const tx = open.result.transaction(['pieces', 'working'], 'readwrite')
          tx.objectStore('pieces').put(book)
          chapters.forEach((c, i) => {
            tx.objectStore('working').put({ sectionId: `ch${i}`, pieceId: 'book', content: c.text, baseVersionId: null, updatedAt: now })
          })
          others.forEach((other, i) => {
            const then = now - (i + 1) * 60_000
            tx.objectStore('pieces').put({
              id: `other${i}`,
              kind: other.kind,
              lang: 'en',
              createdAt: then,
              updatedAt: then,
              title: other.title,
              sections: [{ sectionId: `o${i}`, title: '' }],
              outlineId: null,
              words: {},
            })
          })
          tx.oncomplete = () => {
            open.result.close()
            localStorage.setItem('elbowpatch.last', 'book')
            const all = { size: 'm', leading: 'normal', measure: 'narrow', align: 'left', dropcap: false, indent: false, ...settings }
            localStorage.setItem('elbowpatch.settings', JSON.stringify(all))
            // The counts stored were laid out at these settings: nothing forgets them.
            localStorage.setItem('elbowpatch.layout', [all.size, all.leading, all.measure, all.align, all.dropcap, all.indent].join(' '))
            done()
          }
        }
      }),
    { chapters, place, pages, subtitle, title, others, settings, screen: phone(page) ? 'phone' : 'desktop' },
  )
  await page.reload()
  await expect(library(page)).toBeVisible()
}

const openPiece = (page: Page): Locator => page.locator('.open-piece')
const sheet = (page: Page, side: 'left' | 'right'): Locator => page.locator(`.open-book .sheet-${side}`)

/** The words of the text a sheet shows, in order, and whether every line of them stands whole on it. */
async function shown(page: Page, side: 'left' | 'right'): Promise<{ words: string[]; whole: boolean }> {
  return sheet(page, side).evaluate((el) => {
    const box = el.getBoundingClientRect()
    const words: string[] = []
    let whole = true
    const walker = document.createTreeWalker(el.closest('.open-book')!, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.parentElement!.closest('.sheet-text')) continue
      const range = document.createRange()
      for (const match of node.textContent!.matchAll(/\S+/g)) {
        range.setStart(node, match.index)
        range.setEnd(node, match.index + match[0].length)
        const r = range.getBoundingClientRect()
        const across = r.left + r.width / 2
        const down = r.top + r.height / 2
        // What the sheet shows is what its text's window does not clip.
        const clip = node.parentElement!.closest('.spread, .sheet-words')!.getBoundingClientRect()
        if (across < box.left || across > box.right || across < clip.left || across > clip.right) continue
        if (r.bottom <= clip.top || r.top >= clip.bottom) continue
        if (down < box.top || down > box.bottom) continue
        words.push(match[0])
        if (r.top < clip.top - 0.5 || r.bottom > clip.bottom + 0.5) whole = false
      }
    }
    return { words, whole }
  })
}

const LONG = [
  { title: 'First boat', text: chapter(1, 30) },
  { title: 'Salt on the windows', text: chapter(2, 40) },
]

test('the book lies open at the place: its column on the right sheet, the one before on the left, whole lines only', async ({ page }) => {
  await seed(page, { chapters: LONG, place: { chapter: 1, paragraph: 20, page: 3 }, pages: [5, 9] })
  const [left, right] = [await shown(page, 'left'), await shown(page, 'right')]
  expect(right.words).toContain('c2p20w0')
  expect(right.whole).toBe(true)
  expect(left.whole).toBe(true)
  // One run of the chapter's words, the left sheet's then the right's, with none left out or said twice.
  const all = wordsOf(LONG[1]!.text)
  const from = all.indexOf(left.words[0]!)
  expect(from).toBeGreaterThan(0)
  expect([...left.words, ...right.words]).toEqual(all.slice(from, from + left.words.length + right.words.length))
  // A sheet holds a good part of a page, never a line or two.
  expect(left.words.length).toBeGreaterThan(60)
  expect(right.words.length).toBeGreaterThan(60)
})

test('later sheets carry the chapter in small italic, and the numbers of the page left and the one before', async ({ page }) => {
  await seed(page, { chapters: LONG, place: { chapter: 1, paragraph: 20, page: 3 }, pages: [5, 9] })
  for (const side of ['left', 'right'] as const) {
    await expect(sheet(page, side).locator('.sheet-head')).toHaveText('Salt on the windows')
    await expect(sheet(page, side).locator('.sheet-head')).toHaveCSS('font-style', 'italic')
    await expect(sheet(page, side).locator('.sheet-head')).toHaveCSS('font-size', '11.3px')
  }
  // Chapter 2 starts on page 6, so its third page is the book's 8th, of 14.
  await expect(sheet(page, 'right').locator('.sheet-folio')).toHaveText('8')
  await expect(sheet(page, 'left').locator('.sheet-folio')).toHaveText('7')
  await expect(openPiece(page).locator('.open-name')).toHaveText(BOOK)
  await expect(openPiece(page).locator('.open-place')).toHaveText('Page 8 of 14 · today')
})

test("a chapter's opening shows its title and no running head, with the end of the chapter before on the left", async ({ page }) => {
  await seed(page, { chapters: LONG, place: { chapter: 1, paragraph: 0, page: 1 }, pages: [5, 9] })
  const [left, right] = [await shown(page, 'left'), await shown(page, 'right')]
  expect(right.words[0]).toBe('c2p0w0')
  await expect(sheet(page, 'right').locator('.sheet-title')).toHaveText('Salt on the windows')
  await expect(sheet(page, 'right').locator('.sheet-title')).toHaveCSS('font-size', '23.94px')
  await expect(sheet(page, 'right').locator('.sheet-head')).toHaveCount(0)
  // The left sheet ends the chapter before, under that chapter's name.
  expect(left.words.at(-1)).toBe(wordsOf(LONG[0]!.text).at(-1))
  expect(left.whole).toBe(true)
  await expect(sheet(page, 'left').locator('.sheet-head')).toHaveText('First boat')
  await expect(sheet(page, 'right').locator('.sheet-folio')).toHaveText('6')
  await expect(sheet(page, 'left').locator('.sheet-folio')).toHaveText('5')
})

test("at the book's very start the left sheet is its title page, with no number, and on desktop the name is not said twice", async ({ page }) => {
  await seed(page, { chapters: LONG, place: { chapter: 0, paragraph: 0, page: 2 }, pages: [5, 9], subtitle: 'a novel in four seasons' })
  await expect(sheet(page, 'left').locator('.sheet-book-title')).toHaveText(BOOK)
  await expect(sheet(page, 'left').locator('.sheet-book-title')).toHaveCSS('text-align', 'center')
  await expect(sheet(page, 'left').locator('.sheet-folio')).toHaveCount(0)
  await expect(sheet(page, 'left').locator('.sheet-head')).toHaveCount(0)
  expect((await shown(page, 'left')).words).toEqual([])
  await expect(sheet(page, 'right').locator('.sheet-title')).toHaveText('First boat')
  await expect(sheet(page, 'right').locator('.sheet-head')).toHaveCount(0)
  expect((await shown(page, 'right')).words[0]).toBe('c1p0w0')
  // The app counts the title page, so chapter 1 opens on page 2.
  await expect(sheet(page, 'right').locator('.sheet-folio')).toHaveText('2')
  await expect(openPiece(page).locator('.open-place')).toHaveText('Page 2 of 14 · today')
  // A phone's left sheet runs off the screen, so there the name stays under the book.
  await expect(openPiece(page).locator('.open-name')).toHaveCount(phone(page) ? 1 : 0)
  await expect(openPiece(page)).toHaveAccessibleName(`${BOOK}, Page 2 of 14, today`)
})

test('a number that is not known stands aside, on the sheets and under the book', async ({ page }) => {
  // No chapter counted on this screen's page: neither the page nor the pages are known.
  await seed(page, { chapters: LONG, place: { chapter: 1, paragraph: 20, page: 3 } })
  // The page behind the library counts its own chapter; the one before it is still unknown, and so is the place's page.
  await page.addInitScript(() => Object.assign(window, { requestIdleCallback: () => 0 }))
  await page.reload()
  await expect(openPiece(page).locator('.open-place')).toHaveText('today')
  await expect(page.locator('.open-book .sheet-folio')).toHaveCount(0)
  expect((await shown(page, 'right')).words).toContain('c2p20w0')
  await expect(openPiece(page)).toHaveAccessibleName(`${BOOK}, today`)
})

test('bold, italic and pull quotes show, at the library’s own sizes whatever the text settings', async ({ page }) => {
  const marked = ['Plain words to begin, with **bold ones** and *italic ones* among them.', '> A pull quote, set apart.', paragraph(1, 2), paragraph(1, 3)].join('\n\n')
  await seed(page, {
    chapters: [{ title: 'First boat', text: marked }],
    place: { chapter: 0, paragraph: 0, page: 2 },
    pages: [3],
    settings: { size: 'l', leading: 'loose', align: 'justify', indent: true, dropcap: true, measure: 'wide' },
  })
  const text = sheet(page, 'right').locator('..').locator('.sheet-text')
  await expect(text.locator('strong')).toHaveText('bold ones')
  await expect(text.locator('strong')).toHaveCSS('font-weight', '600')
  await expect(text.locator('em')).toHaveText('italic ones')
  await expect(text.locator('em')).toHaveCSS('font-style', 'italic')
  await expect(text.locator('blockquote.pull')).toHaveText('A pull quote, set apart.')
  await expect(text.locator('blockquote.pull')).toHaveCSS('text-align', 'center')
  const first = text.locator('p').first()
  await expect(first).toHaveCSS('font-size', '12.6px')
  await expect(first).toHaveCSS('line-height', '19.53px')
  await expect(first).toHaveCSS('text-align', /^(left|start)$/)
  await expect(text.locator('p').nth(1)).toHaveCSS('text-indent', '0px')
  // No drop cap: the first letter is a letter of its line.
  expect(await first.evaluate((p) => getComputedStyle(p, '::first-letter').fontSize)).toBe('12.6px')
})

test('the book and its caption are one button, named by the title then the place, and its sheets are for the eye only', async ({ page }) => {
  await seed(page, { chapters: LONG, place: { chapter: 1, paragraph: 20, page: 3 }, pages: [5, 9], others: [{ title: 'Notes', kind: 'essay' }] })
  const button = page.getByRole('button', { name: `${BOOK}, Page 8 of 14, today`, exact: true })
  await expect(button).toHaveCount(1)
  await expect(button).toHaveClass(/open-piece/)
  // Nothing on the sheets is read out: not the text, the chapter or the numbers.
  await expect(page.locator('.open-book')).toHaveAttribute('aria-hidden', 'true')
  expect(await button.evaluate((el) => [...el.querySelectorAll('*')].filter((n) => n.matches('button, a, input, [tabindex], [contenteditable]')).length)).toBe(0)
  // It is reached by the keyboard, with the ring every control has.
  await button.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(button).toBeFocused()
})

test('pressing the open book opens it at that place', async ({ page }) => {
  await seed(page, { chapters: LONG, place: { chapter: 1, paragraph: 20, page: 3 }, pages: [5, 9] })
  await openPiece(page).click()
  await expect(library(page)).toHaveCount(0)
  await expect(page.locator('.page-screen .title')).toHaveText('Salt on the windows')
  // The page in view holds the place's words.
  await expect
    .poll(() =>
      page.locator('.pager').evaluate((pager) => {
        const box = pager.getBoundingClientRect()
        const at = [...pager.querySelectorAll('.body p')].find((p) => p.textContent!.startsWith('c2p20w0'))!.getClientRects()[0]!
        return at.left >= box.left && at.right <= box.right + 1
      }),
    )
    .toBe(true)
})

test('the row under it leaves the open book out, and Books still shows it, closed', async ({ page }) => {
  const others = [
    { title: 'A year of small rooms', kind: 'book' as const },
    { title: 'Journal', kind: 'journal' as const },
    { title: 'The second draft', kind: 'essay' as const },
  ]
  await seed(page, { chapters: LONG, place: { chapter: 1, paragraph: 20, page: 3 }, pages: [5, 9], others })
  await expect(page.locator('.closed-piece')).toHaveCount(3)
  await expect(page.locator('.closed-piece .object-title')).toHaveText(others.map((o) => o.title))
  // Under the book and its caption.
  const [caption, first] = [await openPiece(page).boundingBox(), await page.locator('.closed-piece').first().boundingBox()]
  expect(first!.y).toBeGreaterThan(caption!.y + caption!.height)

  await page.getByRole('navigation', { name: 'Library' }).getByRole('button', { name: 'Books', exact: true }).click()
  await expect(openPiece(page)).toHaveCount(0)
  await expect(page.locator('.closed-piece .object-title')).toHaveText([BOOK, 'A year of small rooms'])
  await expect(pieceNamed(page, BOOK)).toHaveAccessibleName(new RegExp(`^${BOOK}, Book, 2 chapters, `))
  await page.getByRole('navigation', { name: 'Library' }).getByRole('button', { name: 'All', exact: true }).click()
  await expect(openPiece(page)).toBeVisible()
})

const MANY = Array.from({ length: 10 }, (_, i) => ({ title: `Piece ${i + 1}`, kind: (['book', 'journal', 'essay'] as const)[i % 3]! }))

test('on a phone the left sheet runs off the screen, and the row scrolls sideways to the screen’s edge with its rings whole', async ({ page }) => {
  test.skip(!phone(page), 'phone only')
  await seed(page, { chapters: LONG, place: { chapter: 1, paragraph: 20, page: 3 }, pages: [5, 9], others: MANY })
  const width = page.viewportSize()!.width
  const [left, right, book] = [await sheet(page, 'left').boundingBox(), await sheet(page, 'right').boundingBox(), await page.locator('.open-book').boundingBox()]
  expect(left!.x).toBeLessThan(0)
  expect(right!.x).toBeGreaterThan(0)
  // As drawn: the book ends 33px from the screen's right edge, and its right sheet is whole on the screen.
  expect(book!.x + book!.width).toBeCloseTo(width - 33, 0)
  expect(right!.x + right!.width).toBeLessThan(width)
  // The library itself never scrolls sideways.
  expect(await library(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)

  const row = page.locator('.pieces')
  const edges = await row.evaluate((el) => ({ right: el.getBoundingClientRect().right, scrolls: el.scrollWidth > el.clientWidth }))
  expect(edges.right).toBe(width)
  expect(edges.scrolls).toBe(true)
  expect((await page.locator('.closed-piece .object').first().boundingBox())!.x).toBe(24)
  // The next piece shows cut off at the edge: the only sign that it scrolls.
  const boxes = await page.locator('.closed-piece .object').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()))
  expect(boxes.some((b) => b.left < width && b.right > width)).toBe(true)
  // A ring is 2px wide and 2px off its object: the row leaves it room on every side, at its first piece and its last.
  for (const piece of [page.locator('.closed-piece').first(), page.locator('.closed-piece').last()]) {
    await piece.focus()
    const room = await piece.locator('.object').evaluate((el) => {
      const [o, clip] = [el.getBoundingClientRect(), el.closest('.pieces')!.getBoundingClientRect()]
      return Math.min(o.left - clip.left, o.top - clip.top, clip.right - o.right, clip.bottom - o.bottom)
    })
    expect(room).toBeGreaterThanOrEqual(4)
  }
})

test('on desktop both sheets show, the book is centred, and the row is centred, eight across, going on in rows below', async ({ page }) => {
  test.skip(phone(page), 'desktop only')
  await page.setViewportSize({ width: 1440, height: 900 })
  await seed(page, { chapters: LONG, place: { chapter: 1, paragraph: 20, page: 3 }, pages: [5, 9], others: MANY })
  const book = (await page.locator('.open-book').boundingBox())!
  expect(book).toMatchObject({ x: 345, y: 89, width: 750, height: 466 })
  const [left, right] = [(await sheet(page, 'left').boundingBox())!, (await sheet(page, 'right').boundingBox())!]
  expect(left).toMatchObject({ x: 354, y: 96, width: 366, height: 452 })
  expect(right).toMatchObject({ x: 720, y: 96, width: 366, height: 452 })
  const name = (await openPiece(page).locator('.open-name').boundingBox())!
  expect(name.x + name.width / 2).toBeCloseTo(720, 0)

  const boxes = await page.locator('.closed-piece .object').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()))
  const first = boxes.filter((b) => b.top === boxes[0]!.top)
  expect(first).toHaveLength(8)
  expect(boxes[0]!.top).toBe(664)
  expect(boxes[0]!.width).toBe(116)
  expect(boxes[1]!.left - boxes[0]!.right).toBe(50)
  expect((first[0]!.left + first[7]!.right) / 2).toBeCloseTo(720, 0)
  // The ninth and tenth go on under the first, from the row's left.
  expect(boxes[8]!.top).toBeGreaterThan(boxes[0]!.bottom)
  expect(boxes[8]!.left).toBe(boxes[0]!.left)
  expect(await library(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('if the text cannot be read, the book lies open with blank sheets and still opens', async ({ page }) => {
  await seed(page, { chapters: LONG, place: { chapter: 1, paragraph: 20, page: 3 }, pages: [5, 9] })
  await page.addInitScript(() => {
    const get = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === 'working' && !sessionStorage.getItem('readable')) throw new Error('unreadable')
      return get.call(this, key)
    }
  })
  await page.reload()
  await expect(openPiece(page)).toBeVisible()
  await expect(page.locator('.open-book .sheet-left')).toBeVisible()
  await expect(page.locator('.open-book .sheet-text')).toHaveCount(0)
  await expect(page.locator('.open-book .sheet-head')).toHaveCount(0)
  await expect(openPiece(page).locator('.open-name')).toHaveText(BOOK)
  await page.evaluate(() => sessionStorage.setItem('readable', '1'))
  await openPiece(page).click()
  await expect(page.locator('.page-screen .title')).toHaveText('Salt on the windows')
  await expect(page.locator('.body')).toContainText('c2p20w0')
})

test('showing the open book writes nothing: no text, place or moment', async ({ page }) => {
  await seed(page, { chapters: LONG, place: { chapter: 1, paragraph: 20, page: 3 }, pages: [5, 9] })
  /** Everything stored but the page counts, which the page behind the library keeps as it lays its chapter out. */
  const stored = () =>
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
  const before = await stored()
  await page.reload()
  await expect(openPiece(page)).toBeVisible()
  expect((await shown(page, 'right')).words).toContain('c2p20w0')
  await page.getByRole('navigation', { name: 'Library' }).or(openPiece(page)).first().hover()
  await page.waitForTimeout(1500)
  expect(await stored()).toBe(before)
})

test('written and left, the book lies open at the page its foot said, and opens there again', async ({ page }) => {
  await page.goto('./#/')
  await write(page, 'Book')
  await expect(page.locator('.book-title')).toBeFocused()
  await page.keyboard.type('The Long Winter')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(page.locator('.chapter-opening')).toBeFocused()
  await page.keyboard.type('Salt on the windows')
  await page.keyboard.press('Enter')
  for (let i = 0; i < 6; i++) {
    await page.keyboard.insertText(paragraph(1, i, 60))
    await page.keyboard.press('Enter')
  }
  await page.keyboard.type('The last words written.')
  await saved(page, 'The last words written.')
  const folio = await page.locator('.folio').innerText()
  expect(Number(folio)).toBeGreaterThan(2)
  await page.locator('.head .home').click()
  await expect(openPiece(page).locator('.open-place')).toHaveText(`Page ${folio} of ${folio} · today`)
  await expect(sheet(page, 'right').locator('.sheet-folio')).toHaveText(folio)
  await expect(sheet(page, 'right').locator('.sheet-head')).toHaveText('Salt on the windows')
  const right = await shown(page, 'right')
  expect(right.words.slice(-4)).toEqual(['The', 'last', 'words', 'written.'])
  // The shared helper finds it by its name, open as it is.
  await pieceNamed(page, 'The Long Winter').click()
  await expect(page.locator('.folio')).toHaveText(folio)
  await expect(page.locator('.body')).toBeFocused()
})
