import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { caretToEnd, library, pieceNamed, saved, write } from './helpers'
import { seedBook, seedEssay } from './seeded'

// The known ways to lose words (docs/decisions/0010, Known limits), on the built app, by their numbers in
// src/ui/app/lateSaves.test.ts. Cases 1, 2, 3, 5 and 8 are fixed, and are ordinary tests of what docs/decisions/0020
// says. Case 9 plays what happens today, then `test.fail()`, then what should be so: what comes before must hold,
// and the test goes red once the case is fixed.
//
// A save hangs before its transaction starts: the connection has dropped, and opening the database again takes for
// ever. The window waits for that with everything it asks after, its next tries too. `alone`: the browser also says the
// connection is gone, so what is asked after the save goes through another, and only the save hangs.

test.skip(({ browserName }) => browserName !== 'chromium', 'the connection is dropped by hand, and tried in Chromium alone')

const START = 'Salt on the windows.'

interface Late {
  /** The next transaction hangs: with all that follow, or alone. */
  drop?: 'all' | 'alone' | undefined
  /** Every transaction is refused. */
  broken?: boolean
  hung?: IDBOpenDBRequest
}
type WithLate = Window & { late: Late }

/** Every window here can have a save hang, and does nothing of its own when idle, so the next transaction is the save. */
test.beforeEach(({ context }) =>
  context.addInitScript(() => {
    window.requestIdleCallback = () => 0
    const late: Late = {}
    ;(window as unknown as WithLate).late = late
    const { transaction } = IDBDatabase.prototype
    const { open } = IDBFactory.prototype
    IDBDatabase.prototype.transaction = function (...args) {
      if (late.broken) throw new DOMException('The disk is full.', 'QuotaExceededError')
      if (!late.drop) return transaction.apply(this, args)
      const { drop } = late
      late.drop = undefined
      IDBFactory.prototype.open = function (...name) {
        IDBFactory.prototype.open = open
        const request = open.apply(this, name)
        // It has opened, and does not say so until it is let go.
        request.addEventListener('success', (e) => e.isTrusted && e.stopImmediatePropagation())
        late.hung = request
        return request
      }
      if (drop === 'alone') setTimeout(() => this.dispatchEvent(new Event('close')))
      throw new DOMException('The connection is gone.', 'InvalidStateError')
    }
  }),
)

/** Types, and the save of it hangs. */
async function typeAndHang(page: Page, words: string, what: 'all' | 'alone' = 'all'): Promise<void> {
  await page.evaluate((what) => {
    ;(window as unknown as WithLate).late.drop = what
  }, what)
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

/** Another window takes the piece from one that does not answer, and writes in it. */
async function secondWindow(context: BrowserContext, words: string): Promise<Page> {
  const page = await context.newPage()
  await page.goto('./#/p/book')
  await page.getByRole('button', { name: 'Write here' }).click()
  await toWrite(page)
  await expect(page.locator('.body')).toHaveText(START)
  await page.keyboard.type(words)
  await saved(page, words)
  return page
}

test('1. a save that lands late does not go over what another window wrote', async ({ page, context }) => {
  await firstWindow(page)
  await typeAndHang(page, ' From the first.')
  const second = await secondWindow(context, ' From the second.')
  await land(page)
  await page.waitForTimeout(1000)
  // Launched again, each window finds the second one's words, and the first one's are a moment kept for good.
  await second.reload()
  await expect(second.locator('.body')).toHaveText(`${START} From the second.`)
  await page.reload()
  await expect(page.locator('.body')).toHaveText(`${START} From the second.`)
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
  const second = await secondWindow(context, ' From the second.')
  await refuse(page)
  // It tries again after 5 seconds, and a second later that is done.
  await page.waitForTimeout(8000)
  await page.close()
  expect(await has(second, 'The first words.')).toBe(true)
  expect(await has(second, 'The words after.')).toBe(true)
  // The window that holds the piece settles them: a moment kept for good, beside what it wrote.
  await expect.poll(async () => (await everywhere(second)).kept, { timeout: 20_000 }).toContain(`${START} The first words. The words after.`)
  expect(await text(second)).toBe(`${START} From the second.`)
  expect((await everywhere(second)).aside).toEqual([])
})

test.describe('5. words waiting for Save a copy are kept when the writer types in that section', () => {
  /** " Waiting." is put aside, older than what the second window wrote, by a window that could store nothing more. */
  async function wordsWait(page: Page, context: BrowserContext, kind?: 'book'): Promise<Page> {
    test.slow()
    await firstWindow(page, kind)
    await typeAndHang(page, ' Waiting.')
    const second = await secondWindow(context, ' From the second.')
    await refuseForGood(page)
    await page.waitForTimeout(8000)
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
      ;(window as unknown as WithLate).late.drop = 'alone'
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

test('9. a save that hangs for a minute is said on the page', async ({ page }) => {
  await page.clock.install()
  await firstWindow(page)
  await typeAndHang(page, ' Not stored.')
  await page.clock.runFor(60_000)
  expect(await text(page)).not.toContain('Not stored.')

  test.fail()
  await expect(page.getByRole('alert')).toContainText("Can't save right now")
})
