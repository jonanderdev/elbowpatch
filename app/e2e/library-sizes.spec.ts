import { expect, type Locator, type Page, test } from '@playwright/test'
import { library, sheet, shown } from './helpers'
import { type SeededBook, seedBook, seedEssay, seedJournal } from './seeded'

// The library keeps its shape at every size (DESIGN.md, The library): one piece alone, a short phone, a full desktop
// library, and the widths and heights in between.

const NOW = new Date('2026-10-27T10:00:00')
const onPhone = (page: Page): boolean => page.viewportSize()!.width < 700
const chapter = (number: number, paragraphs: number): string =>
  Array.from({ length: paragraphs }, (_, p) => Array.from({ length: 40 }, (_, w) => `c${number}p${p}w${w}`).join(' ')).join('\n\n')
const others = (n: number): NonNullable<SeededBook['others']> =>
  Array.from({ length: n }, (_, i) => ({ title: `Piece ${i + 1}`, kind: (['book', 'journal', 'essay'] as const)[i % 3]! }))

const BOOK: SeededBook = {
  chapters: [
    { title: 'First boat', text: chapter(1, 30) },
    { title: 'Salt on the windows', text: chapter(2, 40) },
  ],
  place: { chapter: 1, paragraph: 20, page: 3 },
  pages: [5, 9],
}
const KINDS = ['book', 'journal', 'essay'] as const
/** A library whose open piece is of this kind, with `n` others. */
const seed = (page: Page, kind: (typeof KINDS)[number], n: number): Promise<void> =>
  kind === 'book'
    ? seedBook(page, { ...BOOK, others: others(n) })
    : kind === 'journal'
      ? seedJournal(page, { '2026-10-26': chapter(1, 9) }, { others: others(n) })
      : seedEssay(page, 'The second draft', chapter(1, 9), { others: others(n) })

const object = (page: Page): Locator => page.locator('.open-book, .open-essay')
const covers = (page: Page): Locator => page.locator('.closed-piece .object')
const words = (page: Page): Locator => page.getByRole('navigation', { name: 'Library' })
/** Where a thing stands, in whole pixels: from the left, from the top, its width and height. */
async function at(what: Locator): Promise<number[]> {
  // As it is laid out: an essay's sheets are tilted, not the object that holds them.
  const { x, y, width, height } = (await what.first().boundingBox())!
  return [x, y, width, height].map(Math.round)
}
const bottom = async (what: Locator): Promise<number> => what.evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().bottom)))
const scrolls = (page: Page): Promise<{ down: boolean; across: boolean; window: boolean }> =>
  library(page).evaluate((el) => ({
    down: el.scrollHeight > el.clientHeight,
    across: el.scrollWidth > el.clientWidth,
    window: document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth,
  }))
/** The first of the head's things that stand on one another, or past the window's sides. */
const headClash = (page: Page): Promise<string | undefined> =>
  page.locator('.library-top').evaluate((head) => {
    const boxes = [...head.querySelectorAll('.library-mark, .library-words, .write, .icon-button')].map((el) => ({ el, box: el.getBoundingClientRect() }))
    for (const [i, a] of boxes.entries()) {
      if (a.box.left < 0 || a.box.right > innerWidth) return a.el.className
      for (const b of boxes.slice(i + 1))
        if (a.box.left < b.box.right && b.box.left < a.box.right && a.box.top < b.box.bottom && b.box.top < a.box.bottom)
          return `${a.el.className} on ${b.el.className}`
    }
  })

/** No chapter gets its pages counted, which would read the library again and lay its sheets out anew by itself. */
const neverCounted = (page: Page): Promise<unknown> => page.addInitScript(() => Object.assign(window, { requestIdleCallback: () => 0 }))

/**
 * The next frame laid out, sooner than anything stored could be read again. A fixed clock makes `requestAnimationFrame` a
 * timer, which on a busy machine can come before the frame; a ResizeObserver is told in it, after the library's own.
 */
const nextFrame = (page: Page): Promise<unknown> =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        const laidOut = new ResizeObserver(() => {
          laidOut.disconnect()
          done()
        })
        laidOut.observe(document.body)
      }),
  )

test.beforeEach(({ page }) => page.clock.setFixedTime(NOW))

test.describe('one piece', () => {
  // The book as drawn; the journal is bound as it is, and the essay is as much larger.
  const DRAWN = {
    book: { phone: [-277, 143, 634, 424], desktop: [311, 163, 818, 508] },
    journal: { phone: [-277, 143, 634, 424], desktop: [311, 163, 818, 508] },
    essay: { phone: [35, 152, 320, 426], desktop: [513, 170, 414, 512] },
  }
  for (const kind of KINDS)
    test(`an open ${kind} lies open alone and larger, with no words in the head`, async ({ page }) => {
      await seed(page, kind, 0)
      await expect(words(page)).toHaveCount(0)
      expect(await at(object(page))).toEqual(DRAWN[kind][onPhone(page) ? 'phone' : 'desktop'])
      expect(await scrolls(page)).toEqual({ down: false, across: false, window: false })
      if (kind === 'essay') return
      const { whole } = await shown(page, 'right')
      expect(whole).toBe(true)
    })

  for (const kind of KINDS)
    test(`an open ${kind} alone fits a shorter window, its sheets shorter`, async ({ page }) => {
      await seed(page, kind, 0)
      const drawn = (await at(object(page)))[3]!
      await page.setViewportSize({ width: onPhone(page) ? 390 : 1280, height: 600 })
      expect((await at(object(page)))[3]).toBeLessThan(drawn)
      expect(await scrolls(page)).toEqual({ down: false, across: false, window: false })
      const foot = onPhone(page) ? (await at(page.locator('.write')))[1]! : 600
      expect(await bottom(page.locator('.open-caption'))).toBeLessThan(foot - 10)
    })

  test('never opened on this device, it stands on one large cover, with no words', async ({ page }) => {
    await seed(page, 'book', 0)
    await page.evaluate(() => localStorage.removeItem('elbowpatch.last'))
    await page.reload()
    await expect(covers(page)).toHaveCount(1)
    await expect(object(page)).toHaveCount(0)
    await expect(words(page)).toHaveCount(0)
    expect((await at(covers(page)))[2]).toBeGreaterThan(150)
  })
})

test.describe('a phone', () => {
  test.beforeEach(({ page }) => test.skip(!onPhone(page), 'phone only'))

  /** From a sheet's words to its edge. */
  const SIDE = 41
  const SHORT = { book: [-277, 117, 634, 226], journal: [-277, 117, 634, 226], essay: [65, 126, 260, 228] }
  for (const kind of KINDS)
    test(`390 × 664 holds an open ${kind} and its row, clear of Write`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 664 })
      await seed(page, kind, 6)
      expect(await at(object(page))).toEqual(SHORT[kind])
      expect(await at(covers(page))).toEqual([24, 422, 88, 120])
      expect((await at(covers(page).nth(1)))[0]).toBe(138)
      expect(await scrolls(page)).toEqual({ down: false, across: false, window: false })
      expect(await bottom(page.locator('.piece-caption'))).toBeLessThan((await at(page.locator('.write')))[1]! - 10)
      // Its journals' second line is shorter there, and heard whole.
      const journal = page.locator('.closed-piece').nth(1)
      expect(await journal.locator('.piece-caption').innerText()).toMatch(/nothing yet$/)
      await expect(journal).toHaveAccessibleName('Piece 2, Journal, 0 days, nothing yet today')
      if (kind === 'journal') expect(await page.locator('.open-place').innerText()).toBe('1 day · nothing yet')
      if (kind !== 'essay') expect(await shown(page, 'right')).toMatchObject({ whole: true })
    })

  test('between 664 and 844 tall the open piece gives up the height, and all of it still fits', async ({ page }) => {
    await seed(page, 'book', 6)
    for (const height of [664, 700, 725, 726, 760, 800, 844]) {
      await page.setViewportSize({ width: 390, height })
      await nextFrame(page)
      expect(await scrolls(page), `${height}`).toEqual({ down: false, across: false, window: false })
      expect(await bottom(page.locator('.piece-caption')), `${height}`).toBeLessThan((await at(page.locator('.write')))[1]! - 10)
      expect((await at(object(page)))[3], `${height}`).toBeGreaterThanOrEqual(226)
      // The row keeps its size until the sheets are as short as they are drawn.
      expect((await at(covers(page)))[2], `${height}`).toBe(height < 726 ? 88 : 108)
      expect(await shown(page, 'right'), `${height}`).toMatchObject({ whole: true, words: expect.arrayContaining(['c2p20w0']) })
    }
  })

  for (const width of [320, 360, 390, 430, 599])
    test(`${width}px wide, the right sheet is whole on the screen and only the row scrolls`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await seed(page, 'book', 6)
      const [x, , w] = (await at(sheet(page, 'right'))) as [number, number, number]
      expect(x).toBeGreaterThan(0)
      expect(x + w).toBeLessThan(width)
      // The left sheet's words are all off the screen, never cut at its edge.
      const [leftX, , leftWidth] = (await at(sheet(page, 'left'))) as [number, number, number]
      expect(leftX + leftWidth - SIDE).toBeLessThanOrEqual(0)
      expect(await shown(page, 'right')).toMatchObject({ whole: true, words: expect.arrayContaining(['c2p20w0']) })
      expect(await scrolls(page)).toEqual({ down: false, across: false, window: false })
      expect(await headClash(page)).toBeUndefined()
      expect(await page.locator('.pieces').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    })

  test('turned on its side it takes the desktop’s library, and the sheets still show the place', async ({ page }) => {
    await neverCounted(page)
    await seed(page, 'book', 6)
    await page.setViewportSize({ width: 844, height: 390 })
    await expect(page.locator('.library-mark')).toContainText('Elbowpatch')
    await nextFrame(page)
    expect(await shown(page, 'right')).toMatchObject({ whole: true, words: expect.arrayContaining(['c2p20w0']) })
    await page.setViewportSize({ width: 390, height: 844 })
    await nextFrame(page)
    expect(await shown(page, 'right')).toMatchObject({ whole: true, words: expect.arrayContaining(['c2p20w0']) })
  })
})

test.describe('a desktop', () => {
  test.beforeEach(({ page }) => test.skip(onPhone(page), 'desktop only'))

  test('a full library: the open book is shorter, the next row shows at the foot, and the links stand at the end', async ({ page }) => {
    await seed(page, 'book', 17)
    expect(await at(object(page))).toEqual([345, 89, 750, 406])
    expect(await at(covers(page))).toEqual([81, 604, 116, 159])
    expect((await at(covers(page).nth(8)))[1]).toBe(856)
    expect(await shown(page, 'left')).toMatchObject({ whole: true })
    expect(await shown(page, 'right')).toMatchObject({ whole: true, words: expect.arrayContaining(['c2p20w0']) })
    // Scrolled to the end, as drawn, the head on its strip and fade.
    await library(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await expect(page.locator('.library-top')).toHaveAttribute('data-scrolled', 'true')
    for (const [i, top] of [
      [0, 96],
      [8, 348],
      [16, 600],
    ] as const)
      expect((await at(covers(page).nth(i)))[1]).toBe(top)
    const links = await at(page.locator('.colophon-links .text-link'))
    expect(links[1]! + links[3]! / 2).toBeCloseTo(865, -0.5)
    expect(await scrolls(page)).toEqual({ down: true, across: false, window: false })
  })

  for (const kind of ['journal', 'essay'] as const)
    test(`with an open ${kind} the next row shows at the foot too`, async ({ page }) => {
      await seed(page, kind, 17)
      const next = (await at(covers(page).nth(8)))[1]!
      expect(next).toBeGreaterThan(800)
      expect(next).toBeLessThan(880)
    })

  for (const [width, across] of [
    [700, 4],
    [834, 4],
    [1024, 5],
    [1280, 7],
    [1440, 8],
    [1920, 8],
    [2560, 8],
  ] as const)
    test(`${width}px wide, ${across} pieces stand in a row, and nothing overlaps or is cut`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await seed(page, 'book', 17)
      const [x, top, w] = (await at(object(page))) as [number, number, number]
      expect(x).toBeGreaterThanOrEqual(40)
      expect(x + w / 2).toBeCloseTo(width / 2, 0)
      expect(w).toBe(Math.min(750, width - 80))
      expect(top).toBe(89)
      const tops = await covers(page).evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))
      expect(tops.filter((t) => t === tops[0])).toHaveLength(across)
      // The next row shows at the foot.
      expect(tops[across]).toBeLessThan(900 - 30)
      expect(tops[across]).toBeGreaterThan(800)
      for (const side of ['left', 'right'] as const) expect(await shown(page, side)).toMatchObject({ whole: true })
      expect((await shown(page, 'right')).words).toContain('c2p20w0')
      expect(await scrolls(page)).toEqual({ down: true, across: false, window: false })
      expect(await headClash(page)).toBeUndefined()
      // With just as many as a row holds there is no next row to show, and nothing scrolls.
      await words(page).getByRole('button', { name: 'Books', exact: true }).click()
      const large = await covers(page).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()))
      expect(large.filter((b) => b.top === large[0].top).length).toBeLessThanOrEqual(4)
      expect(Math.max(...large.map((b) => b.right))).toBeLessThanOrEqual(width - 40)
    })

  test('a row that holds every piece leaves the open book its full height', async ({ page }) => {
    await seed(page, 'book', 5)
    expect(await at(object(page))).toEqual([345, 89, 750, 466])
    await page.setViewportSize({ width: 1024, height: 900 })
    await nextFrame(page)
    expect((await at(object(page)))[3]).toBe(466)
    expect(await scrolls(page)).toEqual({ down: false, across: false, window: false })
    // One fewer across, and the last has gone on to the next row.
    await page.setViewportSize({ width: 834, height: 900 })
    await nextFrame(page)
    expect((await at(object(page)))[3]).toBe(406)
  })

  test('a short window makes the open book shorter first, then scrolls the library, with the head on its fade', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await seed(page, 'book', 4)
    expect((await at(object(page)))[3]).toBeLessThan(466)
    expect(await scrolls(page)).toEqual({ down: false, across: false, window: false })
    await page.setViewportSize({ width: 1280, height: 480 })
    await nextFrame(page)
    expect(await scrolls(page)).toEqual({ down: true, across: false, window: false })
    expect(await shown(page, 'right')).toMatchObject({ whole: true, words: expect.arrayContaining(['c2p20w0']) })
    await library(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await expect(page.locator('.library-top')).toHaveAttribute('data-scrolled', 'true')
    expect(await bottom(page.locator('.piece-caption'))).toBeLessThan(480)
    // The links at the end stand clear of the last row.
    expect((await at(page.locator('.colophon-links .text-link')))[1]).toBeGreaterThan(await bottom(page.locator('.piece-caption')))
  })

  test('a window that changes size lays the sheets out again, at the place', async ({ page }) => {
    await neverCounted(page)
    await seed(page, 'book', 17)
    for (const [width, height] of [
      [700, 700],
      [1024, 1300],
      // Taller alone: no chapter's pages change, so nothing but the sheets' own size says so.
      [1280, 640],
      [1280, 760],
      [390, 700],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height })
      await nextFrame(page)
      expect(await shown(page, 'right'), `${width} × ${height}`).toMatchObject({ whole: true, words: expect.arrayContaining(['c2p20w0']) })
    }
  })

  for (const { title, subtitle } of [
    { title: 'The harbour in winter', subtitle: 'a novel in four seasons' },
    { title: 'The winter boats, and other things nobody thought to ask him about', subtitle: 'a novel in four seasons' },
  ])
    test(`in a short window no line of the title page is cut: ${title}`, async ({ page }) => {
      await page.setViewportSize({ width: 1024, height: 600 })
      await seedBook(page, { ...BOOK, title, subtitle, place: { chapter: 0, paragraph: 0, page: 2 }, others: others(3) })
      const cut = await page.locator('.open-title-page').evaluate((on) => {
        const clip = on.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(on)
        return [...range.getClientRects()].filter((r) => r.left < clip.right && r.top < clip.bottom - 1 && r.bottom > clip.bottom + 3).length
      })
      expect(cut).toBe(0)
      await expect(page.locator('.open-book-title')).toHaveText(title)
    })
})

test('the loose sheets of an essay fan out as far at every size', async ({ page }) => {
  await seed(page, 'book', 6)
  const essay = page.locator('.closed-piece .essay-sheets').first()
  /** How far the lowest sheet's corners stand out at the left and the top, and the middle one's at the right and the top. */
  const fan = () =>
    essay.evaluate((el) => {
      const [low, middle, top] = [...el.children].map((sheet) => sheet.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect]
      return { width: Math.round(top.width), out: [top.left - low.left, top.top - low.top, middle.right - top.right, top.top - middle.top] }
    })
  const same = async (width: number): Promise<void> => {
    const { width: built, out } = await fan()
    expect(built).toBe(width)
    for (const [i, drawn] of [4.08, 2.93, 2.47, 1.78].entries()) expect(Math.abs(out[i]! - drawn), `${width}px, ${i}: ${out[i]}`).toBeLessThan(0.15)
  }
  await same(onPhone(page) ? 108 : 116)
  if (onPhone(page)) {
    await page.setViewportSize({ width: 390, height: 664 })
    await nextFrame(page)
    await same(88)
  }
  // The larger covers of a kind.
  await words(page).getByRole('button', { name: 'Essays', exact: true }).click()
  await same(onPhone(page) ? 156 : 168)
})

test.describe('at night', () => {
  test.use({ colorScheme: 'dark' })

  test('the shade of the objects never dims the words under them', async ({ page }) => {
    if (onPhone(page)) await page.setViewportSize({ width: 390, height: 664 })
    await seed(page, 'book', 6)
    /** The brightest any of its letters is painted, from 0 to 255. */
    const brightest = async (words: Locator): Promise<number> => {
      const png = (await words.screenshot({ animations: 'disabled' })).toString('base64')
      return page.evaluate(async (png) => {
        const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
        const canvas = new OffscreenCanvas(picture.width, picture.height).getContext('2d')!
        canvas.drawImage(picture, 0, 0)
        return Math.max(...canvas.getImageData(0, 0, picture.width, picture.height).data.filter((_, i) => i % 4 === 0))
      }, png)
    }
    const captions = ['.open-name', '.open-place', '.piece-size'].map((words) => page.locator(words).first())
    await expect(captions[0]!).toHaveCSS('color', 'rgb(230, 230, 227)')
    const shaded = []
    for (const words of captions) shaded.push(await brightest(words))
    await page.addStyleTag({ content: '.open-book, .cover, .sheet-under, .sheet-top { box-shadow: none !important; }' })
    for (const [i, words] of captions.entries()) expect(shaded[i], `${i}`).toBeGreaterThanOrEqual((await brightest(words)) - 2)
  })
})

// A browser zoomed to 200% gives the app half the window: 1440 × 900 is 720 × 450, and 1280 × 720 is 640 × 360.
for (const [width, height] of [
  [720, 450],
  [640, 360],
] as const)
  test(`zoomed to 200% every piece can be read and reached, at ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await seed(page, 'book', 9)
    expect((await scrolls(page)).across).toBe(false)
    expect(await shown(page, 'right')).toMatchObject({ whole: true, words: expect.arrayContaining(['c2p20w0']) })
    expect(await headClash(page)).toBeUndefined()
    // Both sheets stand whole in the window.
    const [x, , w] = (await at(object(page))) as [number, number, number]
    expect(x).toBeGreaterThanOrEqual(20)
    expect(x + w).toBeLessThanOrEqual(width - 20)
    const last = page.locator('.closed-piece').last()
    await last.scrollIntoViewIfNeeded()
    await library(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
    const box = (await last.boundingBox())!
    const foot = width < 700 ? (await at(page.locator('.write')))[1]! : height
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.y + box.height).toBeLessThanOrEqual(foot)
    await last.click()
    await expect(library(page)).toHaveCount(0)
  })

// Some browsers make the letters alone larger, and leave the window as it is.
test('with its letters alone twice as large, no caption runs into the next and every word in the head is reached', async ({ page }) => {
  await seed(page, 'book', 9)
  await page.evaluate(() => {
    const sized = [...document.querySelectorAll<HTMLElement>('.library *')].map((el) => ({ el, size: Number.parseFloat(getComputedStyle(el).fontSize) }))
    for (const { el, size } of sized) el.style.fontSize = `${size * 2}px`
  })
  const clash = await page.locator('.closed-piece .piece-caption > span').evaluateAll((els) => {
    const boxes = els.map((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return { text: el.textContent, piece: el.closest('.closed-piece'), box: range.getBoundingClientRect() }
    })
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1))
        if (a.piece !== b.piece && a.box.left < b.box.right && b.box.left < a.box.right && a.box.top < b.box.bottom && b.box.top < a.box.bottom)
          return `${a.text} on ${b.text}`
  })
  expect(clash).toBeUndefined()
  const essays = words(page).getByRole('button', { name: 'Essays' })
  await essays.scrollIntoViewIfNeeded()
  const box = (await essays.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThan(page.viewportSize()!.width + 1)
  expect((await scrolls(page)).across).toBe(false)
  await essays.click()
  await expect(essays).toHaveAttribute('aria-current', /.+/)
})

// Android's keyboard shortens the window. Nothing moves while a name is written (docs/decisions/0015).
test.describe('a keyboard that shortens the window', () => {
  /** Where the open piece, its sheets' words and the row stand in the library, however far it is scrolled. */
  const standing = (page: Page) =>
    library(page).evaluate((el) =>
      [...el.querySelectorAll('.open-book, .open-essay, .closed-piece .object, .piece-size')].map((of) => {
        const { x, y, width, height } = of.getBoundingClientRect()
        return [x, y + el.scrollTop, width, height].map(Math.round)
      }),
    )
  const rename = async (page: Page, piece: Locator): Promise<Locator> => {
    await piece.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    const field = page.getByRole('textbox', { name: 'Title' })
    await expect(field).toBeFocused()
    return field
  }

  for (const [which, n, sizes] of [
    ['the open piece', 6, { phone: [390, 844, 500], desktop: [834, 1112, 640] }],
    ['a piece in the row', 6, { phone: [390, 844, 500], desktop: [834, 1112, 640] }],
    ['the open piece on a short phone', 6, { phone: [390, 690, 380], desktop: [1024, 768, 400] }],
    ['the only piece', 0, { phone: [390, 844, 500], desktop: [834, 1112, 640] }],
  ] as const)
    test(`moves nothing while ${which} is renamed`, async ({ page }) => {
      const [width, tall, short] = sizes[onPhone(page) ? 'phone' : 'desktop']
      await page.setViewportSize({ width, height: tall })
      await seed(page, 'book', n)
      const field = await rename(page, page.locator(which === 'a piece in the row' ? '.closed-piece' : '.open-piece').first())
      const before = await standing(page)
      const sheets = await shown(page, 'right')
      await page.setViewportSize({ width, height: short })
      await nextFrame(page)
      expect(await standing(page)).toEqual(before)
      expect(await shown(page, 'right')).toEqual(sheets)
      // It is reached above the keyboard.
      await field.scrollIntoViewIfNeeded()
      const box = (await field.boundingBox())!
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.y + box.height).toBeLessThanOrEqual(short)
      // The name is given before the keyboard has gone.
      await field.press('Enter')
      await expect(field).toHaveCount(0)
      expect(await standing(page)).toEqual(before)
      await page.setViewportSize({ width, height: tall })
      await nextFrame(page)
      expect(await standing(page)).toEqual(before)
    })

  for (const word of ['Books', 'Journal', 'Essays'])
    test(`moves nothing while a piece is renamed under ${word}`, async ({ page }) => {
      const [width, tall, short] = onPhone(page) ? [390, 844, 500] : [834, 1112, 640]
      await page.setViewportSize({ width, height: tall })
      // A few pieces, which stand in the middle of a desktop window.
      await seed(page, 'book', 6)
      await words(page).getByRole('button', { name: word, exact: true }).click()
      const field = await rename(page, page.locator('.closed-piece').first())
      const before = await standing(page)
      expect(before.length).toBeGreaterThan(2)
      await page.setViewportSize({ width, height: short })
      await nextFrame(page)
      expect(await standing(page)).toEqual(before)
      await field.scrollIntoViewIfNeeded()
      const box = (await field.boundingBox())!
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.y + box.height).toBeLessThanOrEqual(short)
      await field.press('Enter')
      await expect(field).toHaveCount(0)
      expect(await standing(page)).toEqual(before)
      await page.setViewportSize({ width, height: tall })
      await nextFrame(page)
      expect(await standing(page)).toEqual(before)
    })

  test('a window left short after a name is written takes its own size again', async ({ page }) => {
    await seed(page, 'book', 6)
    const width = page.viewportSize()!.width
    const drawn = (await at(object(page)))[3]!
    const field = await rename(page, page.locator('.open-piece'))
    await page.setViewportSize({ width, height: 600 })
    await field.press('Escape')
    await expect.poll(async () => (await at(object(page)))[3]).toBeLessThan(drawn)
  })
})

test.describe('a scrollbar that always shows', () => {
  test.beforeEach(({ page }) => test.skip(onPhone(page), 'desktop only'))
  /** The browser under test hides its scrollbars: a border takes the same room from what the library holds. */
  const bar = (page: Page): Promise<unknown> => page.addStyleTag({ content: '.library { border-right: 15px solid transparent; }' })

  for (const [width, n, across] of [
    [1365, 8, 7],
    [1200, 7, 6],
    [1034, 6, 5],
    [866, 5, 4],
  ] as const)
    test(`${width}px wide, with ${n} pieces and room for ${across}, the next row shows at the foot`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await seed(page, 'book', n)
      await bar(page)
      await nextFrame(page)
      const tops = await covers(page).evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))
      expect(tops.filter((t) => t === tops[0])).toHaveLength(across)
      expect(tops[across]).toBeLessThan(900 - 30)
    })

  test('the open book stands 40px from each side of the room it leaves', async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 900 })
    await seed(page, 'book', 6)
    await bar(page)
    await nextFrame(page)
    const [x, , w] = (await at(object(page))) as [number, number, number]
    expect(x).toBeGreaterThanOrEqual(40)
    expect(x + w).toBeLessThanOrEqual(720 - 15 - 40)
  })
})
