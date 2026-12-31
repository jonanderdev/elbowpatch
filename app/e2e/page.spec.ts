import { expect, type Page, test } from '@playwright/test'
import { lastPiece, library, openTools, pieceNamed, saved, TO_END, TO_START, write } from './helpers'

const PARAGRAPH =
  'Nobody remembers the first draft. It is written in a hurry, at the kitchen table or on the train, and it is mostly a list of things the writer hopes to say.'

async function newEssay(page: Page, title = 'The second draft') {
  await page.goto('./')
  await page.locator('.start.essay').click()
  await expect(page.locator('.title')).toBeFocused()
  await page.keyboard.type(title)
  await page.keyboard.press('Enter')
  await expect(page.locator('.body')).toBeFocused()
}

async function fill(page: Page, paragraphs: number) {
  for (let i = 0; i < paragraphs; i++) {
    await page.keyboard.insertText(`${i + 1}. ${PARAGRAPH} ${PARAGRAPH}`)
    await page.keyboard.press('Enter')
  }
}

const pageLabel = (page: Page) => page.locator('.page-button').getAttribute('aria-label')
/** The page shown, from the page button's label: it is there on every page, the folio is not (and on desktop only hidden). */
const pageNow = async (page: Page) => Number((await pageLabel(page))?.match(/^Page (\d+) of/)?.[1])
const onPage = (page: Page, n: string | number) => expect(page.locator('.page-button')).toHaveAttribute('aria-label', new RegExp(`^Page ${n} of `))

test('the desktop head says an essay’s words alone, and a screen reader hears the page too', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 700, 'a phone’s tools bar says the page')
  await newEssay(page)
  await page.keyboard.type('Four words are here.')
  await expect(page.locator('.head-tools .count > [aria-hidden]')).toHaveText('4 words')
  await expect(page.locator('.head-tools .count .visually-hidden')).toHaveText('Page 1 of 1, 4 words')
})

test('the desktop head’s tools stand as drawn: 8px from the words to the line, the last icon 44px in', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 700, 'a phone’s tools are in its bar')
  await newEssay(page)
  const tools = page.locator('.head-tools')
  const words = (await tools.locator('.count > [aria-hidden]').boundingBox())!
  const line = (await tools.locator('.bar-separator').boundingBox())!
  expect(line.x - (words.x + words.width)).toBeCloseTo(8, 0)
  const last = (await tools.getByRole('button').last().boundingBox())!
  expect(page.viewportSize()!.width - (last.x + last.width / 2)).toBeCloseTo(44, 0)
})

test('what is typed is there after a reload', async ({ page }) => {
  await newEssay(page)
  await page.keyboard.type('Some *italic* and **bold** words.')
  await expect(page.locator('.body em')).toHaveText('italic')
  await expect(page.locator('.body strong')).toHaveText('bold')
  await saved(page, '**bold**')
  await page.reload()
  await expect(page.locator('.title')).toHaveText('The second draft')
  await expect(page.locator('.body em')).toHaveText('italic')
  await expect(page.locator('.body strong')).toHaveText('bold')
})

test('leaving the page saves at once', async ({ page }) => {
  await newEssay(page)
  await page.keyboard.type('Written just before leaving.')
  await page.locator('.head .home').click()
  await expect(library(page)).toBeVisible()
  await page.reload()
  await lastPiece(page).click()
  await expect(page.locator('.body')).toContainText('Written just before leaving.')
})

test('a long text pages instead of scrolling, and the caret stays in view', async ({ page }) => {
  await newEssay(page)
  await fill(page, 8)
  await page.keyboard.type('The last line.')
  const label = await pageLabel(page)
  const [, current, total] = label!.match(/Page (\d+) of (\d+)/)!.map(Number)
  expect(total).toBeGreaterThan(1)
  expect(current).toBe(total) // typing at the end shows the last page

  // The caret's line is on screen, inside the text column.
  const caret = await page.evaluate(() => {
    const r = window.getSelection()!.getRangeAt(0).getBoundingClientRect()
    const col = document.querySelector('.pager')!.getBoundingClientRect()
    return r.left >= col.left - 1 && r.right <= col.right + 1 && r.top >= col.top - 1 && r.bottom <= col.bottom + 1
  })
  expect(caret).toBe(true)

  await page.keyboard.press('PageUp')
  await onPage(page, String(current! - 1))
  await page.keyboard.press('PageDown')
  await onPage(page, String(current))

  // Nothing scrolls vertically: the page is what fits the screen.
  const scrolls = await page.evaluate(() => document.querySelector('.pager')!.scrollTop)
  expect(scrolls).toBe(0)
})

test('the title opens page 1 and becomes the running head after it', async ({ page }) => {
  await newEssay(page)
  await fill(page, 8)
  await expect(page.locator('.running-head')).toHaveText('The second draft')
  for (let i = 0; i < 10; i++) await page.keyboard.press('PageUp')
  await onPage(page, '1')
  await expect(page.locator('.running-head')).toHaveCount(0)
  await expect(page.locator('.title')).toBeInViewport()
})

test('when a save fails the words stay, the page says so, and it recovers', async ({ page }) => {
  await newEssay(page)
  await page.keyboard.type('Before.')
  await saved(page, 'Before.')
  await page.evaluate(() => {
    const w = window as unknown as { __tx: unknown }
    w.__tx = IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction = () => {
      throw new DOMException('The disk is full.', 'QuotaExceededError')
    }
  })
  await page.keyboard.type(' After.')
  await expect(page.getByRole('alert')).toContainText("Can't save right now. Your words are still here.")
  await expect(page.getByRole('button', { name: 'Save a copy' })).toBeVisible()
  await expect(page.locator('.body')).toContainText('Before. After.')
  await page.evaluate(() => {
    IDBDatabase.prototype.transaction = (window as unknown as { __tx: typeof IDBDatabase.prototype.transaction }).__tx
  })
  await expect(page.getByRole('alert')).toHaveCount(0, { timeout: 8000 })
  await page.reload()
  await expect(page.locator('.body')).toContainText('Before. After.')
})

test('paper and night, remembered', async ({ page }) => {
  await newEssay(page)
  await page.keyboard.type('Words.')
  await openTools(page)
  const toggle = page.getByRole('button', { name: /^(Night|Paper)$/ })
  const before = await page.evaluate(() => document.documentElement.dataset.theme)
  await toggle.click()
  const after = await page.evaluate(() => document.documentElement.dataset.theme)
  expect(after).not.toBe(before)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', after!)
})

test('text settings change the page live', async ({ page }) => {
  await newEssay(page)
  await fill(page, 14)
  const pagesAt = async () => Number((await pageLabel(page))!.match(/of (\d+)/)![1])
  const medium = await pagesAt()
  await openTools(page)
  await page.getByRole('button', { name: 'Text settings' }).click()
  await page.getByRole('radio', { name: 'Large' }).click()
  await page.getByRole('radio', { name: 'Loose' }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  await page.keyboard.press('Escape')
  await expect.poll(pagesAt).toBeGreaterThan(medium)
})

test('a new piece left empty is not kept', async ({ page }) => {
  await page.goto('./')
  await page.locator('.start.essay').click()
  await page.locator('.head .home').click()
  await expect(page.locator('.empty-library')).toBeVisible()
  await page.reload()
  await page.goto('./#/')
  await expect(page.locator('.empty-library')).toBeVisible()
})

test('formatting from the selection menu, without Markdown', async ({ page, isMobile }) => {
  test.skip(isMobile, 'phones use the writing bar')
  await newEssay(page)
  await page.keyboard.type('Make this word bold, then italic.')
  await page
    .locator('.body p')
    .first()
    .dblclick({ position: { x: 60, y: 10 } })
  const menu = page.getByRole('toolbar', { name: 'Formatting' })
  await expect(menu).toBeVisible()
  await menu.getByRole('button', { name: 'Bold' }).click()
  await expect(page.locator('.body strong')).toHaveCount(1)
  await expect(menu.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true')
  await menu.getByRole('button', { name: 'Italic' }).click()
  await expect(page.locator('.body strong em, .body em strong')).toHaveCount(1)
  await menu.getByRole('button', { name: 'Pull quote' }).click()
  await expect(page.locator('.body blockquote.pull')).toHaveCount(1)
  // The selection is still there: the menu never took focus from the text.
  expect(await page.evaluate(() => getSelection()!.toString().length)).toBeGreaterThan(0)
  await menu.getByRole('button', { name: 'Keep this moment' }).click()
  await saved(page, '> ')
  await page.reload()
  await expect(page.locator('.body blockquote.pull strong em, .body blockquote.pull em strong')).toHaveCount(1)
})

test('a selection grown back across pages shows where it now ends', async ({ page }) => {
  await newEssay(page)
  await fill(page, 8)
  await page.keyboard.type('The end.')
  expect(await pageNow(page)).toBeGreaterThan(1)
  // Selected to the start: the page turns to it, so nothing selected is out of sight behind the page in view.
  await page.keyboard.press(`Shift+${TO_START}`)
  expect(await page.evaluate(() => getSelection()!.toString())).toContain('1. Nobody')
  await onPage(page, '1')
})

/** The caret to the text's first letter, on page 1 (again until it holds: the typing may still be settling). */
async function toStart(page: Page) {
  await expect
    .poll(async () => {
      await page.evaluate(() => {
        const r = document.createRange()
        r.setStart(document.querySelector('.body p')!.firstChild!, 0)
        getSelection()!.removeAllRanges()
        getSelection()!.addRange(r)
      })
      return pageNow(page).then(String)
    })
    .toBe('1')
}

/** Waits until the selection menu stands at the selected words on the page in view, just above or below them and across them. */
async function menuAtWords(page: Page) {
  await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(() => {
        const menu = document.querySelector('.selection-menu')!.getBoundingClientRect()
        const text = document.querySelector('.pager')!.getBoundingClientRect()
        const shown = [...getSelection()!.getRangeAt(0).getClientRects()].filter((b) => b.height > 0 && b.right > text.left + 1 && b.left < text.right - 1)
        const top = Math.max(text.top, Math.min(...shown.map((b) => b.top)))
        const bottom = Math.min(text.bottom, Math.max(...shown.map((b) => b.bottom)))
        const across = menu.left + menu.width / 2 > text.left && menu.left + menu.width / 2 < text.right
        const above = Math.abs(menu.bottom + 10 - top) < 2
        const below = Math.abs(menu.top - 10 - bottom) < 2
        return across && (above || below)
      }),
    )
    .toBe(true)
}

test('a selection across pages keeps its menu at the words on the page in view', async ({ page, isMobile }) => {
  test.skip(isMobile, 'phones use the writing bar')
  await newEssay(page)
  await fill(page, 8)
  await toStart(page)
  // Starting on the page before.
  await page.keyboard.press('Shift+PageDown')
  await onPage(page, '2')
  await page.keyboard.press('Shift+ArrowUp')
  await menuAtWords(page)
  // Running on to the page after.
  await page.keyboard.press(TO_END)
  await page.keyboard.press(`Shift+${TO_START}`)
  await onPage(page, '1')
  await menuAtWords(page)
})

test('the selection menu stays at the words when the window changes size', async ({ page, isMobile }) => {
  test.skip(isMobile, 'phones use the writing bar')
  await newEssay(page)
  await fill(page, 2)
  await page.keyboard.press('Shift+ArrowUp')
  await page.keyboard.press('Shift+ArrowUp')
  await menuAtWords(page)
  await page.setViewportSize({ width: 1000, height: 700 })
  await menuAtWords(page)
})

test('Alt + Shift + → selects as the system does, and never turns the page', async ({ page }) => {
  await newEssay(page)
  await fill(page, 8)
  await toStart(page)
  await page.keyboard.press('Alt+Shift+ArrowRight')
  await page.keyboard.press('Alt+Shift+ArrowRight')
  await onPage(page, '1')
  // Alone, it still turns.
  await page.keyboard.press('Alt+ArrowRight')
  await onPage(page, '2')
})

test('Shift + ↓ grows a selection on to the next page, and the page turns once with it', async ({ page }) => {
  await newEssay(page)
  await fill(page, 8)
  await toStart(page)
  const seen: number[] = []
  for (let i = 0; i < 80 && !seen.includes(2); i++) {
    await page.keyboard.press('Shift+ArrowDown')
    seen.push(await pageNow(page))
  }
  expect(seen).toContain(2)
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Shift+ArrowDown')
    seen.push(await pageNow(page))
  }
  // Never back to page 1 once on page 2, and the selection still starts at the first letter.
  expect(seen.slice(seen.indexOf(2))).not.toContain(1)
  expect(await page.evaluate(() => getSelection()!.toString())).toMatch(/^1\. Nobody/)
})

test('Shift + Page Down grows a selection to the end of the next page', async ({ page }) => {
  await newEssay(page)
  await fill(page, 8)
  await toStart(page)
  await page.keyboard.press('Shift+PageDown')
  await onPage(page, '2')
  const selected = await page.evaluate(() => getSelection()!.toString())
  expect(selected).toMatch(/^1\. Nobody/)
  // Plain Page Up drops it, as a turn does.
  await page.keyboard.press('PageUp')
  await onPage(page, '1')
  expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(true)
  expect(selected.length).toBeGreaterThan(PARAGRAPH.length)
})

test('the caret and the pages move together', async ({ page }) => {
  await newEssay(page)
  await fill(page, 8)
  await page.keyboard.type('The end.')
  const lastPage = await pageNow(page)
  expect(lastPage).toBeGreaterThan(1)

  // Page Up takes the caret along: typing lands where the writer is looking, and stays in view.
  // (A word typed at a line's start may fit on the line before, and the page follows it there.)
  await page.keyboard.press('PageUp')
  await onPage(page, String(lastPage - 1))
  await page.keyboard.type('HERE ')
  const inView = () =>
    page.evaluate(() => {
      const col = document.querySelector('.pager')!.getBoundingClientRect()
      const caret = getSelection()!.getRangeAt(0).getBoundingClientRect()
      const word = [...document.querySelectorAll('.body p')].find((p) => p.textContent!.includes('HERE'))!
      const range = document.createRange()
      const node = [...word.childNodes].find((n) => n.textContent!.includes('HERE'))!
      const at = node.textContent!.indexOf('HERE')
      range.setStart(node, at)
      range.setEnd(node, at + 4)
      const w = range.getBoundingClientRect()
      const inside = (r: DOMRect) => r.left >= col.left - 1 && r.right <= col.right + 1
      return inside(caret) && inside(w)
    })
  expect(await inView()).toBe(true)
  expect(await pageNow(page)).toBeGreaterThanOrEqual(lastPage - 2)

  // Arrow keys walk the caret across a page edge, and the page follows.
  for (let i = 0; i < 60; i++) await page.keyboard.press('ArrowDown')
  await onPage(page, String(lastPage))
  for (let i = 0; i < 80; i++) await page.keyboard.press('ArrowUp')
  await expect.poll(async () => await pageNow(page)).toBeLessThan(lastPage)
})

test('↓ and ↑ walk every line, across pages and back, and the caret is always on the page shown', async ({ page }) => {
  await newEssay(page)
  await fill(page, 6)
  // From the very start of the text (again until it holds: the typing may still be settling).
  await expect
    .poll(async () => {
      await page.evaluate(() => {
        const r = document.createRange()
        r.setStart(document.querySelector('.body p')!.firstChild!, 0)
        getSelection()!.removeAllRanges()
        getSelection()!.addRange(r)
      })
      return pageNow(page).then(String)
    })
    .toBe('1')
  const probe = () =>
    page.evaluate(() => {
      const s = getSelection()!
      const pager = document.querySelector('.pager')!.getBoundingClientRect()
      const range = s.getRangeAt(0).cloneRange()
      const rects = range.getClientRects()
      let r = rects[rects.length - 1] ?? range.getBoundingClientRect()
      if (!r.height) r = (s.focusNode!.nodeType === 1 ? (s.focusNode as Element) : s.focusNode!.parentElement!).getBoundingClientRect()
      return {
        at: `${s.focusNode!.textContent!.slice(0, 3)}${s.focusOffset}`,
        page: Number(
          document
            .querySelector('.page-button')!
            .getAttribute('aria-label')!
            .match(/^Page (\d+)/)![1],
        ),
        top: Math.round(r.top),
        shown: r.left >= pager.left - 2 && r.left <= pager.right + 2 && r.top >= pager.top - 2 && r.bottom <= pager.bottom + 2,
      }
    })
  const pages = new Set<number>()
  for (const key of ['ArrowDown', 'ArrowUp']) {
    let before = await probe()
    for (let i = 0; i < 200; i++) {
      await page.keyboard.press(key)
      const now = await probe()
      expect(now.shown, `${key} ${i}: on the page shown`).toBe(true)
      if (now.at === before.at) break // the end of the text that way
      // A line further that way: lower on the same page, or the next page.
      if (now.page === before.page) expect(key === 'ArrowDown' ? now.top > before.top : now.top < before.top, `${key} ${i}: one line`).toBe(true)
      else expect(now.page - before.page, `${key} ${i}: one page`).toBe(key === 'ArrowDown' ? 1 : -1)
      pages.add(now.page)
      before = now
    }
    // Down to the last page, up to the first letter.
    if (key === 'ArrowDown') expect(await page.locator('.page-button').getAttribute('aria-label')).toBe(`Page ${before.page} of ${before.page}. Open tools`)
    else expect(before.at).toBe('1. 0')
  }
  expect(pages.size).toBeGreaterThan(1)
  // From the right edge, ↓ aims past the ends of shorter lines. It never stops after a line's last
  // space where the line wraps, placed on that line: it is also the next line's start, and Firefox
  // paints it there.
  const first = (await page.locator('.body p').first().boundingBox())!
  await page.mouse.click(first.x + first.width - 2, first.y + 8)
  const atWrap = () =>
    page.evaluate(() => {
      const s = getSelection()!
      const t = s.focusNode!
      const o = s.focusOffset
      if (t.nodeType !== 3 || o === 0 || o >= t.textContent!.length || !/\s/.test(t.textContent![o - 1] ?? '')) return false
      const r = document.createRange()
      r.setStart(t, o - 1)
      r.setEnd(t, o)
      const a = r.getBoundingClientRect()
      r.setStart(t, o)
      r.setEnd(t, o + 1)
      const b = r.getBoundingClientRect()
      if (Math.abs(a.top - b.top) < 4 && Math.abs(a.left - b.left) < 600) return false
      // Where the browser places it: on the line before (a wrap's end), or the next (its start).
      const rects = s.getRangeAt(0).getClientRects()
      const caret = rects[rects.length - 1]
      return !!caret && Math.abs(caret.top - a.top) < 4 && Math.abs(caret.left - a.right) < 8
    })
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('ArrowDown')
    expect(await atWrap(), `↓ ${i} from the right edge`).toBe(false)
  }
  await expect(page.locator('.body')).toBeFocused()
})

test('turning back while writing takes the caret to the end of the text on the page, never into the title', async ({ page }) => {
  await page.goto('./')
  await page.locator('.start.book').click()
  await expect(page.locator('.book-title')).toBeFocused()
  await page.keyboard.type('The Long Winter')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(page.locator('.chapter-opening')).toBeFocused()
  await page.keyboard.type('Salt')
  await page.keyboard.press('Enter')
  await expect(page.locator('.body')).toBeFocused()
  await fill(page, 8)
  const caret = () =>
    page.evaluate(() => {
      const s = getSelection()!
      if (!document.querySelector('.body')!.contains(s.focusNode)) return document.activeElement!.className
      // Where a line wraps the caret's position has two boxes, the line's end and the next one's
      // start; it is drawn at the last.
      const rects = s.getRangeAt(0).getClientRects()
      const r = rects[rects.length - 1] ?? (s.focusNode as Element).parentElement!.getBoundingClientRect()
      const pager = document.querySelector('.pager')!.getBoundingClientRect()
      // The page's text, line by line: the caret is on its last line.
      const lines = [...document.querySelectorAll('.body p')].flatMap((p) => {
        const range = document.createRange()
        range.selectNodeContents(p)
        // (a line's last space may hang past the column's edge)
        return [...range.getClientRects()].filter((q) => q.left >= pager.left - 2 && q.left <= pager.right)
      })
      const last = Math.max(...lines.map((q) => q.bottom))
      const onLast = r.left >= pager.left - 2 && r.left <= pager.right + 2 && r.bottom >= last - 2 && r.top < last
      return onLast ? 'end' : `not at the end, at ${Math.round(r.left)},${Math.round(r.top)} (last line ends ${Math.round(last)})`
    })
  // Back page by page: each time at the end of the page's text; on the title page, in the book's title.
  for (let n = await pageNow(page); n > 1; n--) {
    await page.keyboard.press('PageUp')
    await onPage(page, String(n - 1))
    expect(await caret()).toBe(n - 1 === 1 ? 'book-title' : 'end')
  }
})

test('on desktop a turn always leaves the caret ready to type, even while reading', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 700, 'on a phone a swipe does not raise the keyboard')
  await newEssay(page)
  await fill(page, 10)
  for (const key of ['PageUp', 'PageUp', 'PageDown']) {
    // Reading: the text not focused.
    await page.evaluate(() => (document.activeElement as HTMLElement).blur())
    const before = await pageNow(page)
    await page.keyboard.press(key)
    await onPage(page, String(before + (key === 'PageDown' ? 1 : -1)))
    await expect(page.locator('.body')).toBeFocused()
    // A letter typed at once lands on the page shown, which stays: a full last line must not
    // wrap it on to the next page. Measured from the letter, not the caret, which Firefox gives
    // no box in an empty paragraph.
    await page.keyboard.type('Q')
    await onPage(page, String(before + (key === 'PageDown' ? 1 : -1)))
    const shown = await page.evaluate(() => {
      const s = getSelection()!
      const range = document.createRange()
      // The letter before the caret: in its text node, or the last letter of the node before it.
      let t: Node | undefined = s.focusNode!
      let at = s.focusOffset
      if (t.nodeType !== 3) {
        t = t.childNodes[at - 1]
        at = t?.textContent?.length ?? 0
      }
      if (t?.nodeType !== 3 || at < 1 || t.textContent![at - 1] !== 'Q') return 'no Q before the caret'
      range.setStart(t, at - 1)
      range.setEnd(t, at)
      const r = range.getBoundingClientRect()
      const col = document.querySelector('.pager')!.getBoundingClientRect()
      return r.left >= col.left - 2 && r.right <= col.right + 2 ? 'shown' : `at ${Math.round(r.left)} of ${Math.round(col.left)}-${Math.round(col.right)}`
    })
    expect(shown).toBe('shown')
    await page.keyboard.press('Backspace')
  }
})

test("← and → across a page break never leave the caret where it is painted at the page's top", async ({ page }) => {
  await newEssay(page)
  await fill(page, 10)
  // The caret is wrong when it sits where a page breaks mid-paragraph, after the earlier page's
  // last space, and is drawn on that earlier page: Firefox paints it at the page's top there.
  const atBadBreak = () =>
    page.evaluate(() => {
      const s = getSelection()!
      const t = s.focusNode
      if (t?.nodeType !== 3 || s.focusOffset === 0 || s.focusOffset >= t.textContent!.length) return false
      if (!/\s/.test(t.textContent![s.focusOffset - 1] ?? '')) return false
      const r = document.createRange()
      const page = (x: number) => Math.floor((x - document.querySelector('.flow')!.getBoundingClientRect().left + 40) / innerWidth)
      r.setStart(t, s.focusOffset - 1)
      r.setEnd(t, s.focusOffset)
      const before = page(r.getBoundingClientRect().left)
      r.setStart(t, s.focusOffset)
      r.setEnd(t, s.focusOffset + 1)
      if (before === page(r.getBoundingClientRect().left)) return false
      const rects = s.getRangeAt(0).getClientRects()
      const caret = rects[rects.length - 1]
      return !!caret && page(caret.left) === before
    })
  // To page 2's first letter, from the end of page 1, a letter at a time, and back.
  for (let i = 0; i < 12; i++) await page.keyboard.press('PageUp')
  await onPage(page, '1')
  await page.keyboard.press('PageDown')
  await page.keyboard.press('PageUp') // the end of page 1's text
  // The page the letter before the caret is on, counted from the text's first.
  const letterPage = () =>
    page.evaluate(() => {
      const s = getSelection()!
      const r = document.createRange()
      r.setStart(s.focusNode!, Math.max(s.focusOffset - 1, 0))
      r.setEnd(s.focusNode!, s.focusOffset)
      return Math.floor((r.getBoundingClientRect().left - document.querySelector('.flow')!.getBoundingClientRect().left + 40) / innerWidth)
    })
  const start = await letterPage()
  // That end may be a word back, where the last line is full: enough steps to cross either way.
  for (const [key, steps, to] of [
    ['ArrowRight', 12, start + 1],
    ['ArrowLeft', 14, start],
  ] as const) {
    for (let i = 0; i < steps; i++) {
      await page.keyboard.press(key)
      // As quick as a key held down, no quicker: ten in a few milliseconds can outrun the browser's word that the caret moved.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))))
      await expect.poll(atBadBreak, { message: `after ${key}` }).toBe(false)
    }
    expect(await letterPage(), `${key} crosses the break`).toBe(to)
  }
})

test('a piece left while writing opens with the caret where it was, ready to type', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 700, 'on a phone the caret waits for a tap')
  await newEssay(page)
  await fill(page, 3)
  // Into the second paragraph's first line, on page 1 (it may run on to the next page), and a word there.
  for (let i = 0; i < 3; i++) await page.keyboard.press('PageUp')
  const first = await page
    .locator('.body p')
    .nth(1)
    .evaluate((p) => p.getClientRects()[0]!.toJSON())
  await page.mouse.click(first.left + 60, first.top + 10)
  await page.keyboard.type('HERE')
  await saved(page, 'HERE')
  await page.locator('.head .home').click()
  await lastPiece(page).click()
  await expect(page.locator('.body')).toBeFocused()
  await page.keyboard.type('NOW')
  await expect(page.locator('.body p').nth(1)).toContainText('HERENOW')
})

test('→ at the last letter of a page turns to the next, and ← turns back', async ({ page }) => {
  await newEssay(page)
  await fill(page, 8)
  for (let i = 0; i < 6; i++) await page.keyboard.press('PageUp')
  await onPage(page, '1')
  // Walk right until the caret leaves page 1: the page must go with it.
  // Where the caret is drawn: at a soft line break the range has two rects, the line's end
  // and the next line's start; the caret is drawn at the latter.
  const caretInView = () =>
    page.evaluate(() => {
      const rects = getSelection()!.getRangeAt(0).getClientRects()
      const r = rects[rects.length - 1] ?? getSelection()!.getRangeAt(0).getBoundingClientRect()
      const col = document.querySelector('.pager')!.getBoundingClientRect()
      return r.left >= col.left - 1 && r.left <= col.right + 1
    })
  let turned = false
  for (let i = 0; i < 3000 && !turned; i++) {
    await page.keyboard.press('ArrowRight')
    // The page follows on the next frame, once the caret is drawn.
    await expect.poll(caretInView, { timeout: 1000 }).toBe(true)
    if ((await pageNow(page).then(String)) === '2') turned = true
  }
  expect(turned).toBe(true)
  await expect.poll(caretInView).toBe(true)
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft')
  await onPage(page, '1')
  await expect.poll(caretInView).toBe(true)
})

test('a book opens on its title page; chapter 1 begins on the next', async ({ page }) => {
  await page.goto('./')
  await page.locator('.start.book').click()
  await expect(page.locator('.book-title')).toBeFocused()
  // Both fields say what they are while empty.
  for (const [field, word] of [
    ['.book-title', 'Untitled'],
    ['.subtitle', 'Subtitle'],
  ] as const) {
    const shown = await page.locator(field).evaluate((el) => {
      const before = getComputedStyle(el, '::before')
      return `${before.content.replace(/"/g, '')}|${before.visibility}`
    })
    expect(shown).toBe(`${word}|visible`)
  }
  await onPage(page, '1')
  await expect(page.locator('.book-title')).toBeInViewport()
  await page.keyboard.type('The Long Winter')
  await page.keyboard.press('Enter')
  // The subtitle, under the title.
  await expect(page.locator('.subtitle')).toBeFocused()
  // Typed and deleted, it says what it is again (browsers leave a <br> behind).
  await page.keyboard.type('a no')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace')
  expect(await page.locator('.subtitle').evaluate((el) => getComputedStyle(el, '::before').content)).toBe('"Subtitle"')
  await page.keyboard.type('a novel in four seasons')
  await page.keyboard.press('Enter')
  await expect(page.locator('.chapter-opening')).toBeFocused()
  await onPage(page, '2')
  // Chapter 1 is on its own page, not under the book's title.
  const [b, c] = await Promise.all([page.locator('.book-title').boundingBox(), page.locator('.chapter-opening').boundingBox()])
  expect(Math.abs(b!.x - c!.x)).toBeGreaterThan(100)
  await page.keyboard.type('Salt on the windows')
  await page.keyboard.press('Enter')
  await page.keyboard.type('The boats came in.')
  // No running head on the title page or the chapter's opening page.
  await expect(page.locator('.running-head')).toHaveCount(0)
  await saved(page, 'The boats came in.')
  await page.locator('.head .home').click()
  // The book lies open in the library, at the page left: its chapter's opening, after the title page.
  await expect(pieceNamed(page, 'The Long Winter')).toContainText('Page 2 of 2')
  await page.reload()
  await page.goto('./#/')
  await pieceNamed(page, 'The Long Winter').click()
  await expect(page.locator('.book-title')).toHaveText('The Long Winter')
  await expect(page.locator('.subtitle')).toHaveText('a novel in four seasons')
  await expect(page.locator('.chapter-opening')).toHaveText('Salt on the windows')
  // Centred across the page, in its upper third (measured on the title page itself, whichever page is in view).
  const placed = await page.evaluate(() => {
    const tp = document.querySelector('.title-page')!.getBoundingClientRect()
    const t = document.querySelector('.book-title')!
    const r = t.getBoundingClientRect()
    return { centred: getComputedStyle(t).textAlign === 'center' && Math.abs(r.width - tp.width) < 2, top: (r.top - tp.top) / tp.height }
  })
  expect(placed.centred).toBe(true)
  expect(placed.top).toBeGreaterThan(0.1)
  expect(placed.top).toBeLessThan(0.4)
})

test('a journal opens on its title page, named there; the first day begins on the next', async ({ page }) => {
  await page.goto('./')
  await page.locator('.start.journal').click()
  // Called "Journal" until named: selected, so typing names it.
  await expect(page.locator('.book-title')).toBeFocused()
  await expect(page.locator('.book-title')).toHaveText('Journal')
  await page.keyboard.type('Dream journal')
  await page.keyboard.press('Enter')
  await expect(page.locator('.subtitle')).toBeFocused()
  await page.keyboard.press('Enter')
  // The day's date is its title, not a field: Return goes on to the text.
  await expect(page.locator('.body')).toBeFocused()
  await onPage(page, '2')
  await page.keyboard.type('I dreamt of the sea.')
  await saved(page, 'I dreamt of the sea.')
  await page.locator('.head .home').click()
  await expect(pieceNamed(page, 'Dream journal')).toBeVisible()
})

test('the folio says the page, and stands aside while the tools bar says it', async ({ page }) => {
  await newEssay(page)
  await page.keyboard.type('Words.')
  await expect(page.locator('.folio')).toHaveText('1')
  await expect(page.getByText('Your tools are here')).toHaveCount(0)
  test.skip(page.viewportSize()!.width >= 700, 'the tools bar is a phone’s')
  await openTools(page)
  await expect(page.locator('.folio')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('.folio')).toHaveText('1')
})

test('§ and the tools: text edge on a phone, the head within the frame on desktop', async ({ page }) => {
  await newEssay(page)
  await page.keyboard.type('Words.')
  const width = page.viewportSize()!.width
  const home = (await page.locator('.head .home span').first().boundingBox())!
  const text = (await page.locator('.pager').boundingBox())!
  if (width < 700) {
    expect(Math.abs(home.x - text.x)).toBeLessThan(3)
    await expect(page.locator('.page-button')).toBeVisible()
    await expect(page.locator('.head-tools')).toBeHidden()
    return
  }
  await expect(page.locator('.page-button')).toBeHidden()
  const tools = page.locator('.head-tools')
  const t = (await tools.boundingBox())!
  const frame = Math.max(0, (width - 2560) / 2)
  expect(Math.abs(home.x - (frame + 20))).toBeLessThan(3)
  // The group ends 20px in, as the path starts, with 6px inside it (the Brilliant frames).
  expect(Math.round(width - (t.x + t.width))).toBe(Math.round(frame + 20))
  // At an iMac 27" (2560 wide) they are at the edges; on anything wider, within the frame.
  for (const w of [2560, 3440]) {
    await page.setViewportSize({ width: w, height: 1200 })
    await page.waitForTimeout(100)
    const h = (await page.locator('.head .home').boundingBox())!
    const b = (await tools.boundingBox())!
    expect(Math.round(b.x + b.width - h.x)).toBe(2560 - 40)
  }
})

test('scrolling never turns the page', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 700, 'desktop wheel')
  await newEssay(page)
  await fill(page, 12)
  for (let i = 0; i < 12; i++) await page.keyboard.press('PageUp')
  await onPage(page, '1')
  const col = (await page.locator('.pager').boundingBox())!
  await page.mouse.move(col.x + col.width / 2, col.y + 200)
  // Down, up and sideways, short and long.
  for (const [dx, dy] of [
    [0, 40],
    [0, 600],
    [0, -300],
    [300, 0],
    [-300, 0],
  ] as const)
    await page.mouse.wheel(dx, dy)
  await page.waitForTimeout(300)
  await onPage(page, '1')
  expect(await page.locator('.pager').evaluate((el) => el.scrollLeft)).toBe(0)
})

test('a click in the margin turns the page, but not beside the text', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 700, 'desktop margins')
  await newEssay(page)
  await fill(page, 12)
  const before = await pageNow(page)
  const col = (await page.locator('.pager').boundingBox())!
  // On the last page: the pointer shows the way back, and nothing on; a click there is
  // swallowed, leaving the caret where it was.
  const turn = () => page.locator('.page-screen').getAttribute('data-turn')
  await page.mouse.move(col.x + col.width + 200, col.y + 200)
  expect(await turn()).toBe('')
  const caret = await page.evaluate(() => getSelection()!.focusOffset)
  await page.mouse.click(col.x + col.width + 200, col.y + 200)
  await onPage(page, String(before))
  await expect(page.locator('.body')).toBeFocused()
  expect(await page.evaluate(() => getSelection()!.focusOffset)).toBe(caret)
  await page.mouse.move(col.x - 200, col.y + 200)
  expect(await turn()).toBe('back')
  // Just beside the text: nothing turns.
  await page.mouse.click(col.x - 30, col.y + 200)
  await onPage(page, String(before))
  // Well into the margin: back a page.
  await page.mouse.click(col.x - 200, col.y + 200)
  await onPage(page, String(before - 1))
  // A drag in the margin is not a click to turn.
  await page.mouse.move(col.x - 200, col.y + 100)
  await page.mouse.down()
  await page.mouse.move(col.x - 150, col.y + 300)
  await page.mouse.up()
  await onPage(page, String(before - 1))
  // Held down, and moved a hair as a hand does, the arrow stays; let go, it is a click.
  await page.mouse.move(col.x - 200, col.y + 200)
  expect(await turn()).toBe('back')
  await page.mouse.down()
  await page.mouse.move(col.x - 201, col.y + 201)
  expect(await turn()).toBe('back')
  await page.mouse.up()
  await onPage(page, String(before - 2))
})

test('a piece opens straight at the place it was left, with no frame of page 1 first', async ({ page }) => {
  await newEssay(page, 'Long one')
  await fill(page, 12)
  // A last line with words: an empty one is not kept, and could be a page of its own.
  await page.keyboard.type('The end.')
  await saved(page, 'The end.')
  const left = await pageNow(page).then(String)
  expect(Number(left)).toBeGreaterThan(1)
  await page.locator('.head .home').click()
  await write(page, 'Essay')
  await expect(page.locator('.title')).toBeFocused()
  await page.keyboard.type('Short one')
  await page.keyboard.press('Enter')
  await page.keyboard.type('A line.')
  await saved(page, 'A line.')
  await page.locator('.head .home').click()
  await expect(page.locator('.page-screen')).toHaveAttribute('aria-hidden', 'true')
  // Every frame from the click on, once the page is in view: the piece and the page shown.
  await page.evaluate(() => {
    const w = window as unknown as { shown: string[] }
    w.shown = []
    const t0 = performance.now()
    const tick = () => {
      if (document.querySelector('.page-screen')?.getAttribute('aria-hidden') === 'false')
        w.shown.push(`${document.querySelector('.title')?.textContent} ${document.querySelector('.folio')?.textContent}`)
      if (performance.now() - t0 < 800) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await pieceNamed(page, 'Long one').click()
  await page.waitForTimeout(900)
  const shown = await page.evaluate(() => (window as unknown as { shown: string[] }).shown)
  expect(shown.length).toBeGreaterThan(0)
  expect(new Set(shown)).toEqual(new Set([`Long one ${left}`]))
})

test('in a window smaller than the smallest phone the page keeps its size, and the window scrolls', async ({ page }) => {
  await newEssay(page)
  await fill(page, 4)
  await page.setViewportSize({ width: 240, height: 280 })
  await expect
    .poll(() =>
      page.evaluate(() => {
        const screen = document.querySelector('.page-screen')!.getBoundingClientRect()
        const column = document.querySelector('.pager')!.getBoundingClientRect()
        const root = document.scrollingElement!
        return {
          screen: [Math.round(screen.width), Math.round(screen.height)],
          column: Math.round(column.width),
          scrolls: root.scrollWidth > root.clientWidth && root.scrollHeight > root.clientHeight,
        }
      }),
    )
    .toEqual({ screen: [320, 658], column: 281, scrolls: true })
  // And the wheel scrolls it.
  await page.mouse.move(100, 150)
  await page.mouse.wheel(0, 200)
  await expect.poll(() => page.evaluate(() => document.scrollingElement!.scrollTop)).toBeGreaterThan(0)
})

test('a desktop window less than 765 tall keeps the page at its least scale, and scrolls', async ({ page }) => {
  await newEssay(page)
  await page.setViewportSize({ width: 1200, height: 500 })
  await expect.poll(() => page.evaluate(() => Math.round(document.querySelector('.page-screen')!.getBoundingClientRect().height))).toBe(765)
})

test('a desktop window made shorter with a piece open is the window opened at that height', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 700, 'on a phone it is the keyboard')
  await newEssay(page)
  await fill(page, 3)
  await page.keyboard.type('The end.')
  await saved(page, 'The end.')
  const stands = () =>
    page.evaluate(() => {
      const box = (s: string) => {
        const { x, y, width, height } = document.querySelector(s)!.getBoundingClientRect()
        return [x, y + scrollY, width, height].map(Math.round)
      }
      const root = document.scrollingElement!
      return { screen: box('.page-screen'), text: box('.pager'), head: box('.head'), window: root.clientHeight, scrolls: root.scrollHeight }
    })
  // The text has the focus, as it has with a keyboard up.
  await expect(page.locator('.body')).toBeFocused()
  await page.setViewportSize({ width: 1440, height: 640 })
  await expect.poll(stands).toMatchObject({ screen: [0, 0, 1440, 765], window: 640, scrolls: 765 })
  await expect(page.locator('.page-screen')).not.toHaveAttribute('data-keyboard')
  await expect(page.locator('.writing-bar')).toHaveCount(0)
  const shortened = await stands()
  await page.reload()
  await expect(page.locator('.body')).toContainText('The end.')
  await expect.poll(stands).toEqual(shortened)
})

test('on desktop the page holds the same words at any window size: only its scale changes', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 700, 'a phone’s page follows the height of its screen')
  await newEssay(page)
  await fill(page, 8)
  await page.keyboard.type('The end.')
  const count = () => page.locator('.page-button').getAttribute('aria-label')
  const first = await count()
  for (const size of [
    { width: 1920, height: 1080 },
    { width: 1280, height: 700 },
  ]) {
    await page.setViewportSize(size)
    await expect.poll(count).toBe(first)
  }
})

test('on a phone the page takes all the height there is, so a shorter screen takes more pages', async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 700, 'a desktop’s page keeps its words')
  await newEssay(page)
  await fill(page, 16)
  const pages = async () => Number((await pageLabel(page))?.match(/of (\d+)/)?.[1])
  const first = await pages()
  // A new width: at the same width a window this much shorter is a keyboard, and the page keeps its height.
  await page.setViewportSize({ width: 375, height: 667 })
  await expect.poll(pages).toBeGreaterThan(first)
})

test('at a normal size nothing scrolls the window, and the library covers the page whole', async ({ page }) => {
  await newEssay(page)
  await fill(page, 2)
  const fits = () =>
    page.evaluate(() => {
      const r = document.scrollingElement!
      return r.scrollHeight <= r.clientHeight && r.scrollWidth <= r.clientWidth
    })
  expect(await fits()).toBe(true)
  await page.locator('.head .home').click()
  await expect(page.locator('.library')).toBeVisible()
  expect(await fits()).toBe(true)
  // Nothing of the page shows through: the library looks the same with the page there and gone. (Checked by
  // pixels: the covered page is inert, so hit-testing skips it.)
  await expect(page.locator('.library')).toHaveCSS('opacity', '1')
  const covering = await page.screenshot({ animations: 'disabled' })
  await page.addStyleTag({ content: '.page-screen { visibility: hidden !important }' })
  expect(covering.equals(await page.screenshot({ animations: 'disabled' })), 'the page shows through the library').toBe(true)
})

test('in a window smaller than the page, the head stands on its strip and the folio scrolls with the page', async ({ page }) => {
  const width = page.viewportSize()!.width
  await page.setViewportSize({ width, height: width < 700 ? 480 : 640 })
  await newEssay(page)
  await fill(page, 3)
  await expect(page.locator('.head')).not.toHaveAttribute('data-scrolled')
  // The folio sits under the text, at the page's foot, not over it at the window's.
  const text = (await page.locator('.pager').boundingBox())!
  const folio = (await page.locator('.folio').boundingBox())!
  expect(folio.y).toBeGreaterThanOrEqual(text.y + text.height)
  await page.evaluate(() => window.scrollTo(0, document.scrollingElement!.scrollHeight))
  await expect(page.locator('.head')).toHaveAttribute('data-scrolled')
  // The library scrolls itself: the window under it does not, so there is one scrollbar, not two.
  await page.locator('.head .home').click()
  await expect(page.locator('.library')).toBeVisible()
  expect(await page.evaluate(() => document.scrollingElement!.scrollHeight <= document.scrollingElement!.clientHeight)).toBe(true)
})

test('a tap below the text puts the caret at its end, ready to type', async ({ page }) => {
  await newEssay(page)
  await page.keyboard.type('A short page.')
  await page.locator('.body').evaluate((el) => (el as HTMLElement).blur())
  const pager = await page.locator('.pager').boundingBox()
  await page.mouse.click(pager!.x + pager!.width / 2, pager!.y + pager!.height - 20)
  await expect(page.locator('.body')).toBeFocused()
  await page.keyboard.type(' More.')
  await expect(page.locator('.body')).toHaveText('A short page. More.')
})

// iOS places and draws the caret only within the text's own box: split across pages, its box is
// page 1's, and on a later page a tap moved no caret and the caret was not drawn.
test('on every page the text is one box that covers the page shown', async ({ page }) => {
  await newEssay(page)
  await fill(page, 8)
  const total = Number((await pageLabel(page))?.match(/of (\d+)/)?.[1])
  expect(total).toBeGreaterThan(1)
  for (let i = 1; i < total; i++) await page.keyboard.press('PageUp')
  for (let n = 1; n <= total; n++) {
    if (n > 1) await page.keyboard.press('PageDown')
    await onPage(page, n)
    const box = await page.evaluate(() => {
      const body = document.querySelector('.body')!
      const r = body.getBoundingClientRect()
      const p = document.querySelector('.pager')!.getBoundingClientRect()
      return { boxes: body.getClientRects().length, covers: r.left <= p.left + 1 && r.right >= p.right - 1 }
    })
    expect(box).toEqual({ boxes: 1, covers: true })
  }
})

test('the drop cap is the first letter of the text, not of the room kept for the title', async ({ page }) => {
  await newEssay(page)
  await page.keyboard.type('Once upon a time.')
  const weight = () =>
    page.evaluate(() => {
      document.documentElement.dataset.dropcap = 'true'
      return getComputedStyle(document.querySelector('.body p')!, '::first-letter').fontWeight
    })
  expect(await weight()).toBe('600')
})

test('on a phone the page follows a window a little shorter, and holds its height for a keyboard', async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 700, 'the keyboard is a phone’s')
  await newEssay(page)
  const scroll = () => page.evaluate(() => document.scrollingElement!.scrollHeight)
  // The home bar's inset taken from the window: with no keyboard the window never scrolls, and the head has no strip.
  await page.setViewportSize({ width: 390, height: 810 })
  await expect.poll(scroll).toBe(810)
  await page.evaluate(() => window.scrollTo(0, 50))
  await expect(page.locator('.head')).not.toHaveAttribute('data-scrolled')
  // A keyboard, coming up over several resizes: the page keeps its height, and scrolls to every line.
  for (const height of [750, 690, 630, 570, 510]) {
    await page.setViewportSize({ width: 390, height })
    await expect.poll(() => page.evaluate(() => document.documentElement.clientHeight)).toBe(height)
  }
  await expect.poll(() => page.evaluate(() => document.querySelector('.page-scroll')!.scrollHeight)).toBeGreaterThanOrEqual(750)
})

/** Where the head, the writing bar and the page button stand, and what scrolls. */
const keyboardUp = (page: Page) =>
  page.evaluate(() => {
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect()
    const root = document.scrollingElement!
    // In an empty paragraph the caret has no box of its own: its paragraph's stands in.
    const sel = getSelection()!
    const at = sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode?.parentElement
    const caret = sel.getRangeAt(0).getClientRects()[0] ?? at?.getBoundingClientRect()
    return {
      screen: Math.round(box('.page-screen').height),
      head: Math.round(box('.head').top),
      bar: Math.round(box('.writing-bar').bottom),
      button: Math.round(box('.page-button').bottom),
      windowScrolls: root.scrollHeight > root.clientHeight,
      // The line being written stands above the writing bar (DESIGN.md, Control).
      caretAboveBar: !!caret && caret.bottom <= box('.writing-bar').top,
    }
  })

test('with the phone keyboard up the bars stand on it, and the page scrolls between them', async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 700, 'the keyboard is a phone’s')
  await newEssay(page)
  // The caret low on the page, where the keyboard comes up.
  await fill(page, 2)
  // A browser that shortens the window for the keyboard.
  await page.setViewportSize({ width: 390, height: 500 })
  await expect(page.locator('.writing-bar')).toBeVisible()
  await expect.poll(() => keyboardUp(page)).toEqual({ screen: 500, head: 0, bar: 488, button: 488, windowScrolls: false, caretAboveBar: true })
  const scroller = page.locator('.page-scroll')
  await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await expect(page.locator('.head')).toHaveAttribute('data-scrolled')
  expect(await keyboardUp(page)).toMatchObject({ head: 0, bar: 488 })
  // Down again, the page stands at its top.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.page-screen')).not.toHaveAttribute('data-keyboard')
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(0)
  await expect(page.locator('.head')).not.toHaveAttribute('data-scrolled')
})

/** With the keyboard up: a page of paragraphs, then one of `long` × PARAGRAPH, and the caret at its end, `at` px from the top or as near as the page goes. */
async function writingLow(page: Page, before: number, long: number, at: number) {
  await newEssay(page)
  for (let i = 0; i < before; i++) {
    await page.keyboard.insertText(PARAGRAPH)
    await page.keyboard.press('Enter')
  }
  await page.keyboard.insertText(Array(long).fill(PARAGRAPH).join(' '))
  await onPage(page, 2)
  await page.setViewportSize({ width: 390, height: 500 })
  await expect(page.locator('.writing-bar')).toBeVisible()
  await expect.poll(() => writtenLine(page).then((l) => l.bar - l.bottom)).toBeGreaterThan(0)
  // Once the page has settled over the keyboard, the writer puts the line where they like it.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  const { top } = await writtenLine(page)
  await page.locator('.page-scroll').evaluate((el, by) => el.scrollBy(0, by), top - at)
}

/** The last letter before the caret, how far the page is slid up, and where the writing bar stands. */
const writtenLine = (page: Page) =>
  page.evaluate(() => {
    const { focusNode, focusOffset } = getSelection()!
    const range = document.createRange()
    range.setStart(focusNode!, focusOffset - 1)
    range.setEnd(focusNode!, focusOffset)
    const { top, bottom } = [...range.getClientRects()].at(-1)!
    return { top, bottom, slid: document.querySelector('.page-scroll')!.scrollTop, bar: document.querySelector('.writing-bar')!.getBoundingClientRect().top }
  })

/** How far the page is slid up in every frame from now on; the answer gives them all. */
async function everyFrame(page: Page): Promise<() => Promise<number[]>> {
  await page.evaluate(() => {
    const slid: number[] = []
    ;(window as unknown as { slid: number[] }).slid = slid
    const look = () => {
      slid.push(document.querySelector('.page-scroll')!.scrollTop)
      requestAnimationFrame(look)
    }
    look()
  })
  return () =>
    page.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      return (window as unknown as { slid: number[] }).slid
    })
}

for (const [paragraph, before, long, at] of [
  ['runs over from the page before, just', 4, 2, 176],
  ['runs over from the page before, many lines in', 4, 5, 230],
  ['starts on the page', 6, 1, 230],
] as const) {
  test(`with the keyboard up, the line being written stays where it is in a paragraph that ${paragraph}`, async ({ page }) => {
    test.skip(page.viewportSize()!.width >= 700, 'the keyboard is a phone’s')
    await writingLow(page, before, long, at)
    const was = await writtenLine(page)
    expect(Math.abs(was.top - at)).toBeLessThan(3)
    const frames = await everyFrame(page)
    await page.keyboard.type('.')
    expect((await writtenLine(page)).top).toBeCloseTo(was.top, 0)
    await page.keyboard.type(' And so it goes on, a line and then one more, under the last one.')
    await page.keyboard.press('Backspace')
    // The words went on to new lines, and the page never moved, not for a frame.
    expect((await writtenLine(page)).top).toBeGreaterThan(was.top + 20)
    expect([...new Set(await frames())]).toEqual([was.slid])
  })
}

test('with the keyboard up, a line that would go under the writing bar slides the page only as far as it needs', async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 700, 'the keyboard is a phone’s')
  await writingLow(page, 4, 5, 380)
  const was = await writtenLine(page)
  for (const word of ' And so it goes on, a line and then one more, under the last one.'.split(/(?= )/)) {
    await page.keyboard.type(word)
    const { bottom, bar } = await writtenLine(page)
    expect(bar - bottom).toBeGreaterThanOrEqual(12)
    expect(bar - bottom).toBeLessThan(60)
  }
  expect((await writtenLine(page)).slid).toBeGreaterThan(was.slid)
})

test('a writer who scrolled away to read comes back to the line by typing', async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 700, 'the keyboard is a phone’s')
  await writingLow(page, 4, 5, 380)
  const scroller = page.locator('.page-scroll')
  await scroller.evaluate((el) => el.scrollTo(0, 0))
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  // Reading, they are left alone.
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(0)
  await page.keyboard.type('.')
  await expect.poll(() => writtenLine(page).then((l) => l.bottom <= l.bar && l.top >= 64)).toBe(true)
})

test.describe('on an Android phone', () => {
  // The editor goes by this: there it hears of Backspace a moment late.
  test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Mobile Safari/537.36' })

  test('the line being written stays where it is as words are composed and taken back', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium' || page.viewportSize()!.width >= 700, 'only Chromium lets a test compose, and the keyboard is a phone’s')
    await writingLow(page, 4, 5, 230)
    const was = await writtenLine(page)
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
    expect([...new Set(await frames())]).toEqual([was.slid])
  })
})

// A phone that claims a mouse it does not have, a tablet with one: the browser may say so for its main pointer, or
// for every pointer, and only the touch points tell of the screen.
for (const [says, coarse, touchPoints] of [
  ['its main pointer is a mouse', ['(any-pointer: coarse)'], 0],
  ['it has only a mouse, on a screen with touch points', [], 5],
] as const) {
  test(`the keyboard is noticed where the browser says ${says}`, async ({ page }) => {
    test.skip(page.viewportSize()!.width >= 700, 'the keyboard is a phone’s')
    await page.addInitScript(
      ({ coarse, touchPoints }) => {
        const real = window.matchMedia.bind(window)
        window.matchMedia = (query) => {
          if (/pointer: coarse/.test(query)) return real((coarse as readonly string[]).includes(query) ? 'all' : 'not all')
          return real(/pointer: fine/.test(query) ? 'all' : query)
        }
        Object.defineProperty(navigator, 'maxTouchPoints', { get: () => touchPoints })
      },
      { coarse, touchPoints },
    )
    await newEssay(page)
    await fill(page, 2)
    await page.setViewportSize({ width: 390, height: 500 })
    await expect(page.locator('.page-screen')).toHaveAttribute('data-keyboard')
    await expect.poll(() => keyboardUp(page)).toMatchObject({ screen: 500, head: 0, bar: 488, button: 488, caretAboveBar: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('.page-screen')).not.toHaveAttribute('data-keyboard')
    await expect(page.locator('.writing-bar')).toHaveCount(0)
  })
}

test('in a title field the writing bar keeps undo, redo and hide keyboard, and undo stays in that field', async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 700, 'the keyboard is a phone’s')
  await page.goto('./')
  await page.locator('.start.book').click()
  await expect(page.locator('.book-title')).toBeFocused()
  await page.keyboard.type('The Long Winter')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Salt')
  await page.keyboard.press('Enter')
  await expect(page.locator('.body')).toBeFocused()
  await page.keyboard.type('The first words.')
  await saved(page, 'The first words.')
  await page.setViewportSize({ width: 390, height: 500 })
  const bar = page.locator('.writing-bar')
  await expect(bar.getByRole('button', { name: 'Bold' })).toBeVisible()

  for (const [field, words] of [
    ['.subtitle', 'A winter'],
    ['.book-title', ' again'],
  ] as const) {
    await page.locator(field).focus()
    await expect(bar.getByRole('button', { name: 'Undo' })).toBeVisible()
    await expect(bar.getByRole('button', { name: 'Redo' })).toBeVisible()
    await expect(bar.getByRole('button', { name: 'Hide keyboard' })).toBeVisible()
    for (const name of ['Bold', 'Italic', 'Pull quote']) await expect(bar.getByRole('button', { name })).toHaveCount(0)

    const before = await page.locator(field).textContent()
    await page.evaluate((el) => {
      const s = getSelection()!
      s.selectAllChildren(document.querySelector(el)!)
      s.collapseToEnd()
    }, field)
    await page.keyboard.type(words)
    await expect(page.locator(field)).toHaveText(`${before}${words}`)
    await bar.getByRole('button', { name: 'Undo' }).click()
    await expect(page.locator(field)).toHaveText(before!)
    await bar.getByRole('button', { name: 'Redo' }).click()
    await expect(page.locator(field)).toHaveText(`${before}${words}`)
    // Past the field's first step, nothing else moves: the text stays, and so does the focus.
    for (let i = 0; i < 4; i++) await bar.getByRole('button', { name: 'Undo' }).click()
    await expect(page.locator('.body')).toHaveText('The first words.')
    await expect(page.locator(field)).toBeFocused()
  }

  // What an undo leaves is what is stored.
  const stored = () =>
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
  await page.locator('.book-title').focus()
  await page.keyboard.type('Snow')
  await expect.poll(stored, { timeout: 15000 }).toEqual(['Snow'])
  await bar.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(stored, { timeout: 15000 }).toEqual([''])
  await bar.getByRole('button', { name: 'Redo' }).click()
  await expect.poll(stored, { timeout: 15000 }).toEqual(['Snow'])

  // The bar goes with the keyboard's field.
  await bar.getByRole('button', { name: 'Hide keyboard' }).click()
  await expect(page.locator('.book-title')).not.toBeFocused()
  await expect(bar).toHaveCount(0)
})

test('installed on iPhone, the keyboard leaves the window as it is: the bars stand on it with nothing following the scroll', async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 700, 'the keyboard is a phone’s')
  // iOS shortens only the part of the window on view, and slides it to show the caret: a stand-in for it.
  await page.addInitScript(() => {
    const vv = Object.assign(new EventTarget(), { width: 390, height: 844, offsetTop: 0, offsetLeft: 0, scale: 1 })
    Object.defineProperty(window, 'visualViewport', { value: vv })
    const w = window as unknown as { vv: typeof vv; slidBack: number }
    w.vv = vv
    w.slidBack = 0
    const scrollTo = window.scrollTo.bind(window)
    window.scrollTo = ((...a: [number, number]) => {
      w.slidBack++
      vv.offsetTop = 0
      scrollTo(...a)
    }) as typeof window.scrollTo
  })
  await newEssay(page)
  await fill(page, 2)
  await page.evaluate(() => {
    const { vv } = window as unknown as { vv: EventTarget & { height: number } }
    vv.height = 544
    vv.dispatchEvent(new Event('resize'))
  })
  await expect(page.locator('.writing-bar')).toBeVisible()
  await expect.poll(() => keyboardUp(page)).toEqual({ screen: 544, head: 0, bar: 532, button: 532, windowScrolls: false, caretAboveBar: true })
  // Scrolling the page moves nothing in script: no style is written to the head or the bars.
  const writes = await page.evaluate(async () => {
    let n = 0
    const seen = new MutationObserver((records) => {
      n += records.length
    })
    for (const s of ['.head', '.writing-bar', '.foot']) seen.observe(document.querySelector(s)!, { attributeFilter: ['style'] })
    const scroller = document.querySelector('.page-scroll')!
    const { vv } = window as unknown as { vv: EventTarget }
    for (let y = 0; y < 300; y += 10) {
      scroller.scrollTop = y
      vv.dispatchEvent(new Event('scroll'))
      await new Promise(requestAnimationFrame)
    }
    seen.disconnect()
    return n
  })
  expect(writes).toBe(0)
  // iOS sliding the view to the caret is slid back.
  await page.evaluate(() => {
    const { vv } = window as unknown as { vv: EventTarget & { offsetTop: number } }
    vv.offsetTop = 200
    vv.dispatchEvent(new Event('scroll'))
  })
  const slidBack = () => page.evaluate(() => (window as unknown as { slidBack: number }).slidBack)
  expect(await slidBack()).toBeGreaterThan(0)
  // Going down with the view left slid, it is slid back once, and the head is at the top.
  const before = await slidBack()
  await page.evaluate(() => {
    const { vv } = window as unknown as { vv: EventTarget & { offsetTop: number; height: number } }
    vv.offsetTop = 200
    vv.height = 844
    vv.dispatchEvent(new Event('resize'))
  })
  await expect(page.locator('.page-screen')).not.toHaveAttribute('data-keyboard')
  expect(await slidBack()).toBe(before + 1)
  expect(Math.round((await page.locator('.head').boundingBox())!.y)).toBe(0)
})

test('a journal opened again lands on today, not its title page', async ({ page }) => {
  await page.goto('./')
  await page.locator('.start.journal').click()
  await expect(page.locator('.book-title')).toBeFocused()
  await page.keyboard.type('Thoughts')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('A first line.')
  await saved(page, 'A first line.')
  await page.locator('.head .home').click()
  await pieceNamed(page, 'Thoughts').click()
  await expect(page.locator('.body')).toContainText('A first line.')
  await onPage(page, '2')
  // From a reload too, read rather than written.
  await page.reload()
  await onPage(page, '2')
  await page.locator('.head .home').click()
  await pieceNamed(page, 'Thoughts').click()
  await onPage(page, '2')
  // Turned back to the title page and left there, it still opens on today.
  await page.locator('.body').blur()
  await page.evaluate(() => document.fonts.ready.then(() => new Promise(requestAnimationFrame)))
  await page.keyboard.press('PageUp')
  await onPage(page, '1')
  await page.locator('.head .home').click()
  await pieceNamed(page, 'Thoughts').click()
  await onPage(page, '2')
  // And after a reload, its place kept at the day's very start.
  await page.keyboard.press('PageUp')
  await onPage(page, '1')
  await page.reload()
  await onPage(page, '2')
})

// The editor counts clicks more slowly than a phone counts taps: a tap and then a double tap was a
// triple click to it, and took the whole paragraph. What taps select is the phone's to say.
test('taps close together never make the editor select the whole paragraph', async ({ page }) => {
  test.skip(!test.info().project.name.endsWith('phone'), 'touch only')
  await newEssay(page)
  await fill(page, 2)
  const line = (await page.locator('.body p').first().boundingBox())!
  const selected = await page.evaluate(() => {
    const seen: string[] = []
    document.addEventListener('selectionchange', () => seen.push(getSelection()!.toString()))
    Object.assign(window, { seen })
    return document.querySelector('.body p')!.textContent!
  })
  for (let i = 0; i < 3; i++) await page.touchscreen.tap(line.x + 60, line.y + 10)
  await expect.poll(() => page.evaluate(() => (window as unknown as { seen: string[] }).seen.length)).toBeGreaterThan(0)
  await page.waitForTimeout(100)
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).not.toContain(selected)
})
