import { type Download, expect, type Locator, type Page } from '@playwright/test'

// The machine running the tests: the keys and the browsers differ by system.
declare const process: { platform: string }
const mac = process.platform === 'darwin'

/** To the start or end of the text, as the system has it: ⌘ and an arrow on a Mac, Ctrl and Home or End elsewhere (there Ctrl and an arrow move by paragraph). */
export const TO_START: string = mac ? 'Meta+ArrowUp' : 'Control+Home'
export const TO_END: string = mac ? 'Meta+ArrowDown' : 'Control+End'

/** The name a download is saved under. WebKit on Linux gives its spaces as underscores; Safari keeps the name the app gave. */
export function savedName(download: Download): string {
  const name = download.suggestedFilename()
  const webkit = download.page().context().browser()?.browserType().name() === 'webkit'
  return webkit && process.platform === 'linux' ? name.replaceAll('_', ' ') : name
}

/**
 * Puts the caret at the end of the text, and waits until it stays there: just given the focus, the editor puts its own
 * caret back a moment later, over one it has not heard of. (End scrolls instead on macOS WebKit.)
 */
export async function caretToEnd(page: Page): Promise<void> {
  await page.locator('.body').focus()
  await expect(async () => {
    const stays = await page.evaluate(async () => {
      const body = document.querySelector('.body')!
      const range = document.createRange()
      range.selectNodeContents(body.lastElementChild!)
      range.collapse(false)
      const s = getSelection()!
      s.removeAllRanges()
      s.addRange(range)
      // Reported at once, so the editor reads it now.
      document.dispatchEvent(new Event('selectionchange'))
      await new Promise((done) => setTimeout(done, 60))
      const now = getSelection()!
      if (!now.focusNode || !body.contains(now.focusNode)) return false
      const after = document.createRange()
      after.setStart(now.focusNode, now.focusOffset)
      after.setEnd(body, body.childNodes.length)
      return after.toString() === ''
    })
    expect(stays).toBe(true)
  }).toPass({ timeout: 5000, intervals: [0] })
}

/**
 * Presses the text, at its last paragraph. Not `.body` itself: it is laid out in columns, a page each, and in WebKit
 * Playwright finds no point to press on it, though a press there works.
 */
export async function pressText(page: Page): Promise<void> {
  await page.locator('.body > p').last().click()
}

/** Waits until the words are in a stored working copy: the save landed, however busy the machine is. */
export async function saved(page: Page, words: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          (words) =>
            new Promise<boolean>((done) => {
              const open = indexedDB.open('elbowpatch')
              open.onerror = () => done(false)
              open.onsuccess = () => {
                const db = open.result
                try {
                  const all = db.transaction('working').objectStore('working').getAll()
                  all.onsuccess = () => {
                    db.close()
                    done((all.result as { content: string }[]).some((w) => w.content.includes(words)))
                  }
                  all.onerror = () => done(false)
                } catch {
                  db.close()
                  done(false)
                }
              }
            }),
          words,
        ),
      { timeout: 15000 },
    )
    .toBe(true)
}

/** A size in pixels an element's style comes to. Firefox rounds to 1/64px and WebKit adds a millionth, so it is right within 0.02px. */
export async function expectPx(what: Locator, property: 'fontSize' | 'lineHeight', px: number): Promise<void> {
  await expect
    .poll(async () => Math.abs(Number.parseFloat(await what.evaluate((el, of) => getComputedStyle(el)[of], property)) - px), `${property}: ${px}px`)
    .toBeLessThan(0.02)
}

/** The key that goes to the next control. On macOS, WebKit's Tab skips buttons unless Option is held, as Safari's does. */
export const tab = (browserName: string): string => (browserName === 'webkit' ? 'Alt+Tab' : 'Tab')

/** The library, over the page. */
export const library = (page: Page): Locator => page.locator('.library')

/** A piece in the library, by its title, closed or lying open; pressed, it opens at the writer's place. */
export const pieceNamed = (page: Page, title: string): Locator =>
  page
    .locator('.closed-piece, .open-piece')
    .filter({ has: page.locator('.object-title, .open-name, .open-book-title, .open-essay .open-title', { hasText: title }) })

/** The words on an essay's sheets in the library: its first lines closed, its first page lying open. */
export const firstLines = (page: Page, title: string): Locator => pieceNamed(page, title).locator('.first-lines, .open-essay .open-text')

/** Starts the app again with no piece opened last on this device, so that every piece stands closed. */
export async function allClosed(page: Page): Promise<void> {
  await expect(pieces(page).first()).toBeVisible()
  await page.evaluate(() => localStorage.removeItem('elbowpatch.last'))
  await page.reload()
  await expect(page.locator('.closed-piece').first()).toBeVisible()
}

/** Every piece the library shows, the one lying open and the closed ones. */
export const pieces = (page: Page): Locator => page.locator('.open-piece, .closed-piece')

/** The piece written in last: the one that lies open, else the first of the closed ones. */
export const lastPiece = (page: Page): Locator => pieces(page).first()

/** Starts a new piece of this kind: from its start object in an empty library, else from Write, a bar on a phone and a menu from the head on desktop. */
export async function write(page: Page, kind: 'Book' | 'Journal' | 'Essay'): Promise<void> {
  const start = page.locator(`.start.${kind.toLowerCase()}`)
  const word = page.getByRole('button', { name: 'Write', exact: true })
  let started = false
  // Opened by its address, the library shows as it was until it has read its pieces again, so a start object can go before it is pressed.
  await expect(async () => {
    await expect(start.or(word).first()).toBeVisible()
    started = await start.isVisible()
    await (started ? start : word).click({ timeout: 1000 })
  }).toPass()
  if (started) return
  await page
    .getByRole('button', { name: kind, exact: true })
    .or(page.getByRole('menuitem', { name: kind, exact: true }))
    .click()
}

/** Opens the tools: the page button on a phone; on desktop they are already in the head. */
export async function openTools(page: Page): Promise<void> {
  if (await page.locator('.page-button').isVisible()) await page.locator('.page-button').click()
}

/** The pages the open book says it has, once they are all known: in Contents on a phone; on desktop, where the rail lists the chapters alone, in what the head says to a screen reader. */
export async function bookPages(page: Page): Promise<number | undefined> {
  const said =
    page.viewportSize()!.width >= 700 ? page.locator('.page-screen:not(.time-machine) .head-tools .count .visually-hidden') : page.locator('.contents-pages')
  const text = (await said.count()) ? await said.innerText() : ''
  const pages = text.match(/(?:of )?([\d.]+) pages?|of ([\d.]+)/)
  return pages ? Number((pages[1] ?? pages[2]!).replaceAll('.', '')) : undefined
}

/** A sheet of the open book or journal in the library. */
export const sheet = (page: Page, side: 'left' | 'right'): Locator => page.locator(`.open-book .open-sheet.${side}`)

/** The words of the text a sheet shows, in order, and whether every line of them stands whole on it. */
export async function shown(page: Page, side: 'left' | 'right'): Promise<{ words: string[]; whole: boolean }> {
  return sheet(page, side).evaluate((el) => {
    const box = el.getBoundingClientRect()
    const words: string[] = []
    let whole = true
    const walker = document.createTreeWalker(el.closest('.open-book')!, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.parentElement!.closest('.open-text')) continue
      const range = document.createRange()
      for (const match of node.textContent!.matchAll(/\S+/g)) {
        range.setStart(node, match.index)
        range.setEnd(node, match.index + match[0].length)
        const r = range.getBoundingClientRect()
        const across = r.left + r.width / 2
        const down = r.top + r.height / 2
        // What the sheet shows is what its text's window does not clip.
        const clip = node.parentElement!.closest('.open-spread, .open-words')!.getBoundingClientRect()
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
