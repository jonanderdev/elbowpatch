import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { caretToEnd, library, pieceNamed, saved, write } from './helpers'
import { seedBook, seedEssay } from './seeded'

// The ways words could be lost before docs/decisions/0020, on the built app, by their numbers in
// src/ui/app/lateSaves.test.ts. Each is an ordinary test of what that record says.
//
// A save hangs before its transaction starts: the connection has dropped, and opening the database again takes for
// ever. The window waits for that with everything it asks after, its next tries too. `alone`: the browser also says the
// connection is gone, so what is asked after the save goes through another, and only the save hangs.

const START = 'Salt on the windows.'

interface Late {
  /** The save of these words hangs: with all that follow, or alone. */
  drop?: { what: 'all' | 'alone'; words: string } | undefined
  /** Every transaction is refused. */
  broken?: boolean
  hung?: IDBOpenDBRequest
}
type WithLate = Window & { late: Late }

/**
 * Every window here can have a save hang. It is told by its words, which are put aside before the database is asked:
 * nothing else a window does meanwhile hangs in its place, such as settling what others put aside.
 */
test.beforeEach(({ context }) =>
  context.addInitScript(() => {
    window.requestIdleCallback = () => 0
    const late: Late = {}
    ;(window as unknown as WithLate).late = late
    const { transaction } = IDBDatabase.prototype
    const { open } = IDBFactory.prototype
    IDBDatabase.prototype.transaction = function (...args) {
      if (late.broken) throw new DOMException('The disk is full.', 'QuotaExceededError')
      const { drop } = late
      const saves = (words: string): boolean =>
        Object.keys(localStorage).some((key) => key.startsWith('elbowpatch.unsaved.') && localStorage.getItem(key)!.includes(words))
      if (!drop || !saves(drop.words)) return transaction.apply(this, args)
      late.drop = undefined
      IDBFactory.prototype.open = function (...name) {
        IDBFactory.prototype.open = open
        const request = open.apply(this, name)
        // It has opened, and does not say so until it is let go.
        request.addEventListener('success', (e) => e.isTrusted && e.stopImmediatePropagation())
        late.hung = request
        return request
      }
      if (drop.what === 'alone') setTimeout(() => this.dispatchEvent(new Event('close')))
      throw new DOMException('The connection is gone.', 'InvalidStateError')
    }
  }),
)

/** Types, and the save of it hangs. */
async function typeAndHang(page: Page, words: string, what: 'all' | 'alone' = 'all'): Promise<void> {
  await page.evaluate(
    (drop) => {
      ;(window as unknown as WithLate).late.drop = drop
    },
    { what, words },
  )
  await page.keyboard.type(words)
  await page.waitForFunction(() => (window as unknown as WithLate).late.hung !== undefined)
  // Past the longest any save waits: none but the one that hangs would store them.
  await page.waitForTimeout(1500)
  expect(await text(page)).not.toContain(words)
}
const end = (how: 'success' | 'error') => (page: Page) =>
  page.evaluate((how) => void (window as unknown as WithLate).late.hung!.dispatchEvent(new Event(how)), how)
const land = end('success')
const refuse = end('error')
/** Refused, as is all this window asks from then on. */
async function refuseForGood(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as WithLate).late.broken = true
  })
  await refuse(page)
}

/** All the app has of the section written in: its text, its moments, and what is put aside. */
const everywhere = (page: Page): Promise<{ text: string; moments: string[]; kept: string[]; aside: string[] }> =>
  page.evaluate(
    () =>
      new Promise((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const tx = open.result.transaction(['working', 'versions'])
          const working = tx.objectStore('working').getAll()
          const versions = tx.objectStore('versions').getAll()
          tx.oncomplete = () => {
            open.result.close()
            const here = (all: { sectionId: string; content: string; kept?: boolean }[]) => all.filter((w) => w.sectionId === 'ch0').map((w) => w.content)
            const aside = Object.keys(localStorage)
              .filter((key) => key.startsWith('elbowpatch.unsaved.'))
              .map((key) => localStorage.getItem(key)!)
            const kept = here(versions.result.filter((v: { kept?: boolean }) => v.kept))
            done({ text: here(working.result)[0]!, moments: here(versions.result), kept, aside })
          }
        }
      }),
  )
const text = async (page: Page): Promise<string> => (await everywhere(page)).text

/** Whatever became of the words, they are somewhere. */
const has = async (page: Page, words: string): Promise<boolean> => {
  const { text, moments, aside } = await everywhere(page)
  return [text, ...moments, ...aside].some((held) => held.includes(words))
}

async function toWrite(page: Page): Promise<void> {
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true', { timeout: 10_000 })
  await caretToEnd(page)
}

/** The piece in a first window, its writer at the end of the text. */
async function firstWindow(page: Page, kind: 'essay' | 'book' = 'essay'): Promise<void> {
  if (kind === 'essay') await seedEssay(page, 'The harbour', START)
  else
    await seedBook(page, {
      chapters: [
        { title: 'One', text: START },
        { title: 'Two', text: 'The ferry at seven.' },
      ],
      place: { chapter: 0, paragraph: 0 },
    })
  await page.goto('./#/p/book')
  await expect(page.locator('.body')).toContainText(START)
  await toWrite(page)
}

/**
 * Another window takes the piece from one that does not answer, and writes in it. It opens on what it `finds`: the
 * first one's last words, for that window lets go of them as it loses the piece (0020).
 */
async function secondWindow(context: BrowserContext, finds: string, words: string): Promise<Page> {
  const page = await context.newPage()
  // The browser tells the first that it lost the piece, and answers this one's question of which pages are still open, in
  // no fixed order. Here the first hears it first. The other order, as with one asleep, is in windows.spec.ts.
  await page.addInitScript(() => {
    const { query } = LockManager.prototype
    LockManager.prototype.query = async function () {
      await new Promise((heard) => setTimeout(heard, 500))
      return query.call(this)
    }
  })
  await page.goto('./#/p/book')
  await page.getByRole('button', { name: 'Write here' }).click()
  await toWrite(page)
  await expect(page.locator('.body')).toHaveText(finds)
  await page.keyboard.type(words)
  await saved(page, words)
  return page
}

test('1. a save that lands late does not go over what another window wrote', async ({ page, context }) => {
  await firstWindow(page)
  await typeAndHang(page, ' From the first.')
  const second = await secondWindow(context, `${START} From the first.`, ' From the second.')
  await land(page)
  await page.waitForTimeout(1000)
  // Launched again, each window finds the second one's words, and the first one's are a moment kept for good.
  await second.reload()
  await expect(second.locator('.body')).toHaveText(`${START} From the first. From the second.`)
  await page.reload()
  await expect(page.locator('.body')).toHaveText(`${START} From the first. From the second.`)
  expect((await everywhere(second)).kept).toEqual([`${START} From the first.`])
})

test('2. a closed page’s save that lands late does not go over what was written since in the same window', async ({ page }) => {
  await firstWindow(page)
  await typeAndHang(page, ' Before leaving.', 'alone')
  await page.locator('.head .home').click()
  await expect(library(page)).toBeVisible()
  await write(page, 'Essay')
  await expect(page.locator('.title')).toBeFocused()
  await page.locator('.head .home').click()
  await pieceNamed(page, 'The harbour').click()
  await expect(page.locator('.body')).toContainText('Before leaving.')
  await toWrite(page)
  await page.keyboard.type(' Written since.')
  await expect(page.locator('.body')).toHaveText(`${START} Before leaving. Written since.`)
  await saved(page, 'Written since.')
  await land(page)
  await page.waitForTimeout(1000)
  await page.reload()
  await expect(page.locator('.body')).toHaveText(`${START} Before leaving. Written since.`)
  expect((await everywhere(page)).kept).toEqual([`${START} Before leaving.`])
})

test('3. words typed while a save hangs are kept when another window takes the piece and the save fails', async ({ page, context }) => {
  test.slow()
  await firstWindow(page)
  await typeAndHang(page, ' The first words.')
  await page.keyboard.type(' The words after.')
  const second = await secondWindow(context, `${START} The first words. The words after.`, ' From the second.')
  await refuse(page)
  // It tries again after 5 seconds, and a second later that is done.
  await page.waitForTimeout(8000)
  await page.close()
  expect(await has(second, 'The first words.')).toBe(true)
  expect(await has(second, 'The words after.')).toBe(true)
  // The window that holds the piece settles them: a moment kept for good, beside what it wrote.
  await expect.poll(async () => (await everywhere(second)).kept, { timeout: 20_000 }).toContain(`${START} The first words. The words after.`)
  expect(await text(second)).toBe(`${START} The first words. The words after. From the second.`)
  expect((await everywhere(second)).aside).toEqual([])
})

test.describe('5. words waiting for Save a copy are kept when the writer types in that section', () => {
  /** " Waiting." is put aside, older than what the second window wrote, by a window that could store nothing more. It waits for the next round of settling. */
  async function wordsWait(page: Page, context: BrowserContext, kind?: 'book'): Promise<Page> {
    test.slow()
    await firstWindow(page, kind)
    await typeAndHang(page, ' Waiting.')
    const second = await secondWindow(context, `${START} Waiting.`, ' From the second.')
    await refuseForGood(page)
    await page.close()
    expect(await has(second, 'Waiting.')).toBe(true)
    return second
  }

  test('and hides the tab', async ({ page, context }) => {
    const second = await wordsWait(page, context)
    await second.keyboard.type(' And more.')
    await second.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await saved(second, 'And more.')
    await second.waitForTimeout(1000)

    expect(await has(second, 'Waiting.')).toBe(true)
    await expect.poll(async () => (await everywhere(second)).kept, { timeout: 20_000 }).toContain(`${START} Waiting.`)
  })

  test('and goes to another chapter at once', async ({ page, context }) => {
    const second = await wordsWait(page, context, 'book')
    // Contents is a rail on desktop and a sheet on a phone, which takes longer to reach: a page turned past the end is as quick on both.
    await second.keyboard.type(' And more.')
    await second.keyboard.press('PageDown')
    await expect(second.locator('.body')).toContainText('The ferry at seven.')
    await saved(second, 'And more.')
    await second.waitForTimeout(1000)

    expect(await has(second, 'Waiting.')).toBe(true)
    await expect.poll(async () => (await everywhere(second)).kept, { timeout: 20_000 }).toContain(`${START} Waiting.`)
  })

  test('and goes to another piece during a slow save', async ({ page, context }) => {
    const second = await wordsWait(page, context)
    await typeAndHang(second, ' And more.', 'alone')
    await second.locator('.head .home').click()
    await expect(library(second)).toBeVisible()
    await write(second, 'Essay')
    await expect(second.locator('.title')).toBeFocused()
    await land(second)
    await saved(second, 'And more.')
    await second.waitForTimeout(1000)

    expect(await has(second, 'Waiting.')).toBe(true)
    await expect.poll(async () => (await everywhere(second)).kept, { timeout: 20_000 }).toContain(`${START} Waiting.`)
  })
})

for (const [how, end] of [
  ['lands late', land],
  ['fails late', refuse],
] as const)
  test(`8. an older name typed on a page since closed, whose save ${how}, does not go over a newer one from the library`, async ({ page }) => {
    await firstWindow(page)
    await page.locator('.title').click()
    await page.keyboard.press('ControlOrMeta+a')
    // Leaving the text saves by itself: that is done before the save that hangs.
    await page.waitForTimeout(1500)
    await page.evaluate(() => {
      ;(window as unknown as WithLate).late.drop = { what: 'alone', words: 'Older name' }
    })
    await page.keyboard.type('Older name')
    await page.waitForFunction(() => (window as unknown as WithLate).late.hung !== undefined)
    await page.locator('.head .home').click()
    await expect(library(page)).toBeVisible()
    // Another piece opens, so the page is closed, with its save still under way.
    await write(page, 'Essay')
    await expect(page.locator('.title')).toBeFocused()
    await page.locator('.head .home').click()
    await pieceNamed(page, 'The harbour').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Rename', exact: true }).click()
    await expect(page.getByRole('textbox', { name: 'Title' })).toBeFocused()
    await page.keyboard.type('Newer name')
    await page.keyboard.press('Enter')
    await expect(pieceNamed(page, 'Newer name')).toBeVisible()
    await end(page)
    await page.waitForTimeout(1000)
    await page.reload()
    await expect(pieceNamed(page, 'Newer name')).toBeVisible()
    await expect(pieceNamed(page, 'Older name')).toHaveCount(0)
  })

test.describe('9. a save that hangs is said after 5 seconds', () => {
  const said = (page: Page) => page.getByRole('alert')
  const LINE = "Can't save right now. Your words are still here."

  /** Presses *Save a copy* while storage hangs, with the page's clock held. */
  async function copyWhileHung(page: Page): Promise<{ name: string; text: string }> {
    const coming = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Save a copy' }).click()
    await page.clock.runFor(3000)
    const file = await coming
    const chunks: Uint8Array[] = []
    for await (const chunk of (await file.createReadStream()) as unknown as AsyncIterable<Uint8Array>) chunks.push(chunk)
    const decoder = new TextDecoder()
    return { name: file.suggestedFilename(), text: chunks.map((c) => decoder.decode(c, { stream: true })).join('') + decoder.decode() }
  }

  test('and a copy of a book saved while it hangs holds the open chapter, with the names typed there, and is called so', async ({ page }) => {
    await page.clock.install()
    await firstWindow(page, 'book')
    await typeAndHang(page, ' Not stored.')
    await page.clock.runFor(6000)
    await expect(said(page)).toContainText(LINE)
    const type = (label: string, words: string) => page.getByLabel(label, { exact: true }).fill(words)
    await type('Book title', 'The ice')
    await type('Subtitle', 'A year')
    await type('Title', 'Salt')
    expect(await copyWhileHung(page)).toEqual({ name: 'The ice, Salt.md', text: `# The ice\n\n*A year*\n\n## Salt\n\n${START} Not stored.\n` })
    await land(page)
    await saved(page, 'Not stored.')
    await page.clock.runFor(2000)
    await expect(said(page)).toHaveCount(0)
  })

  test('on the page, for as long as it hangs, and the line goes once the newest words are stored', async ({ page }) => {
    await page.clock.install()
    await firstWindow(page)
    await typeAndHang(page, ' Not stored.')
    await expect(said(page)).toHaveCount(0)
    await page.clock.runFor(6000)
    await expect(said(page)).toContainText(LINE)
    await expect(page.getByRole('button', { name: 'Save a copy' })).toBeVisible()
    // Pressed while everything hangs, it gives the words as the page holds them.
    expect(await copyWhileHung(page)).toEqual({ name: 'The harbour.md', text: `# The harbour\n\n${START} Not stored.\n` })
    // The writer goes back to the text and on, and every try hangs with the first.
    await caretToEnd(page)
    await page.keyboard.type(' And on.')
    await page.clock.runFor(60_000)
    await expect(said(page)).toContainText(LINE)
    expect(await text(page)).not.toContain('Not stored.')
    await expect(page.locator('.body')).toHaveText(`${START} Not stored. And on.`)
    // All of them land, in their order.
    await land(page)
    await saved(page, 'And on.')
    await expect(said(page)).toHaveCount(0)
    await page.clock.runFor(20_000)
    await expect(said(page)).toHaveCount(0)
    const { text: now, kept, aside } = await everywhere(page)
    expect({ now, kept, aside }).toEqual({ now: `${START} Not stored. And on.`, kept: [], aside: [] })
  })

  test('and the page tries again without waiting for it; landing at last, it changes nothing', async ({ page }) => {
    test.slow()
    await firstWindow(page)
    await typeAndHang(page, ' First.', 'alone')
    await expect(said(page)).toContainText(LINE, { timeout: 10_000 })
    await expect(said(page)).toHaveCount(0, { timeout: 10_000 })
    expect(await text(page)).toBe(`${START} First.`)
    await page.keyboard.type(' And on.')
    await saved(page, 'And on.')
    const before = await everywhere(page)
    await land(page)
    await page.waitForTimeout(1000)
    const after = await everywhere(page)
    expect(after.text).toBe(`${START} First. And on.`)
    expect(after.kept).toEqual([])
    expect(after.moments.filter((m) => !before.moments.includes(m) && m !== after.text)).toEqual([])
    await expect(said(page)).toHaveCount(0)
  })

  test('in the library, for the words of a page closed meanwhile', async ({ page }) => {
    test.slow()
    await firstWindow(page)
    await typeAndHang(page, ' Before leaving.')
    await page.locator('.head .home').click()
    await expect(library(page)).toBeVisible()
    await expect(said(page)).toHaveCount(0)
    await expect(said(page)).toContainText(LINE, { timeout: 10_000 })
    await land(page)
    await expect(said(page)).toHaveCount(0, { timeout: 10_000 })
    const { text: now, kept, aside } = await everywhere(page)
    expect({ now, kept, aside }).toEqual({ now: `${START} Before leaving.`, kept: [], aside: [] })
  })
})
