import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { caretToEnd, openTools, saved, savedName } from './helpers'
import { seedBook } from './seeded'

test('a second window opens the piece read-only, and Write here hands it over', async ({ page, context }) => {
  await page.goto('./')
  await page.locator('.start.essay').click()
  await expect(page.locator('.title')).toBeFocused()
  await page.keyboard.type('Two windows')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Written in the first.')
  await saved(page, 'Written in the first.')

  const second = await context.newPage()
  await second.goto(page.url())
  await expect(second.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
  await expect(second.locator('.body')).toHaveAttribute('contenteditable', 'false')

  // Words typed a moment before the other window takes over are not lost.
  await page.keyboard.type(' Last words here.')
  await second.getByRole('button', { name: 'Write here' }).click()
  // The first window saved before letting go; the second starts from it.
  await expect(second.locator('.body')).toContainText('Written in the first. Last words here.')
  await expect(second.locator('.body')).toHaveAttribute('contenteditable', 'true')
  await expect(page.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'false')

  await caretToEnd(second)
  await second.keyboard.type(' And in the second.')
  await saved(second, 'And in the second.')
  await second.reload()
  await expect(second.locator('.body')).toContainText('Last words here. And in the second.')
})

const machine = (page: Page) => page.locator('.time-machine')
const bringBack = (page: Page) => machine(page).getByRole('button', { name: 'Bring essay back' })

async function lookBack(page: Page): Promise<void> {
  await openTools(page)
  await page.getByRole('button', { name: 'Time Machine' }).click()
  await expect(machine(page)).toBeVisible()
  await expect(machine(page).locator('.moment-name, .moment-note').first()).not.toHaveText('Finding your moments…')
}

/** An essay in the first window with a moment behind it: "Earlier words." then "Later words.". */
async function essayWithAMoment(page: Page): Promise<void> {
  await page.goto('./')
  await page.locator('.start.essay').click()
  await expect(page.locator('.title')).toBeFocused()
  await page.keyboard.type('Two windows')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Earlier words.')
  await saved(page, 'Earlier words.')
  await lookBack(page)
  await machine(page).getByRole('button', { name: 'Back to now' }).click()
  // It fades out over the page for a moment before it is gone.
  await expect(machine(page)).toHaveCount(0)
  await caretToEnd(page)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Later words.')
  await saved(page, 'Later words.')
}

test('another window can look back, but bring back is off and Copy stands alone', async ({ page, context }) => {
  await essayWithAMoment(page)
  const second = await context.newPage()
  await second.goto(page.url())
  await expect(second.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
  await lookBack(second)
  await expect(machine(second).locator('.body')).toContainText('Earlier words.')

  // Standing in secondary, and doing nothing.
  await expect(bringBack(second)).toHaveAttribute('aria-disabled', 'true')
  await bringBack(second).click({ force: true })
  await expect(machine(second)).toBeVisible()
  await expect(machine(second).getByRole('alert')).toHaveCount(0)

  // Selected words offer Copy alone.
  await machine(second)
    .locator('.body')
    .evaluate((body) => {
      const range = document.createRange()
      range.selectNodeContents(body.querySelector('p')!)
      getSelection()!.removeAllRanges()
      getSelection()!.addRange(range)
    })
  await expect(second.getByRole('toolbar', { name: 'Selected words' }).getByRole('button')).toHaveText(['Copy'])

  // Nothing was written: the piece is as the first window left it.
  await second.getByRole('button', { name: 'Back to now' }).click()
  await expect(machine(second)).toHaveCount(0)
  await expect(second.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
  await expect(second.getByRole('button', { name: 'Write here' })).toBeVisible()
  await expect(second.locator('.body')).toContainText('Later words.')
  await second.reload()
  await expect(second.locator('.body')).toContainText('Later words.')

  // Keep a copy leaves the piece alone, and still works.
  await lookBack(second)
  await machine(second).getByRole('button', { name: 'Keep a copy' }).click()
  await expect(machine(second)).toHaveCount(0)
  await expect(second.locator('.line.calm')).toContainText('kept as a new essay')
})

test('losing the piece to another window while looking back turns bring back off', async ({ page, context }) => {
  await essayWithAMoment(page)
  await lookBack(page)
  await expect(bringBack(page)).not.toHaveAttribute('aria-disabled', 'true')

  const second = await context.newPage()
  await second.goto(page.url())
  await second.getByRole('button', { name: 'Write here' }).click()
  await expect(second.locator('.body')).toHaveAttribute('contenteditable', 'true')

  await expect(bringBack(page)).toHaveAttribute('aria-disabled', 'true')
  await bringBack(page).click({ force: true })
  await expect(machine(page)).toBeVisible()
  await page.getByRole('button', { name: 'Back to now' }).click()
  await expect(machine(page)).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Write here' })).toBeVisible()
  await expect(page.locator('.body')).toContainText('Later words.')
})

test('a window that only reads exports the titles as the other window has stored them', async ({ page, context }) => {
  await seedBook(page, {
    subtitle: 'A year',
    chapters: [
      { title: 'Salt', text: 'Salt on the windows.' },
      { title: 'The ferry', text: 'Eleven boats went out.' },
    ],
    place: { chapter: 0, paragraph: 0 },
  })
  await page.goto('./#/p/book')
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
  const second = await context.newPage()
  await second.goto('./#/p/book')
  await expect(second.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()

  await page.locator('.subtitle').fill('Two years')
  await page.locator('.title').fill('The ice')
  await expect.poll(() => subtitleAndFirst(second)).toEqual(['Two years', 'The ice'])

  await openTools(second)
  await second.getByRole('button', { name: 'Export' }).filter({ visible: true }).first().click()
  const coming = second.waitForEvent('download')
  await second.getByRole('button', { name: /Markdown/ }).click()
  const file = await coming
  expect(savedName(file)).toBe('The harbour in winter.md')
  let text = ''
  for await (const chunk of (await file.createReadStream()) as unknown as AsyncIterable<Uint8Array>) text += new TextDecoder().decode(chunk)
  expect(text).toBe('# The harbour in winter\n\n*Two years*\n\n## The ice\n\nSalt on the windows.\n\n## The ferry\n\nEleven boats went out.\n')
})

/** The chapters' titles, as stored. */
const bookTitles = (page: Page): Promise<string[]> =>
  page.evaluate(
    () =>
      new Promise<string[]>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const found = open.result.transaction('pieces').objectStore('pieces').get('book')
          found.onsuccess = () => {
            open.result.close()
            done(found.result.sections.map((s: { title: string }) => s.title))
          }
        }
      }),
  )

/** The book's subtitle and its first chapter's title, as stored. */
const subtitleAndFirst = (page: Page): Promise<string[]> =>
  page.evaluate(
    () =>
      new Promise<string[]>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const found = open.result.transaction('pieces').objectStore('pieces').get('book')
          found.onsuccess = () => {
            open.result.close()
            done([found.result.subtitle, found.result.sections[0].title])
          }
        }
      }),
  )

test.describe('the first window stays open, and lets go of words it could not store as the second takes the piece', () => {
  /** The first window's storage refuses everything from now on, and only there. */
  const refuses = (page: Page): Promise<void> =>
    page.evaluate(() => {
      IDBDatabase.prototype.transaction = () => {
        throw new DOMException('The disk is full.', 'QuotaExceededError')
      }
    })
  /** What waits outside the database, in any window. */
  const aside = (page: Page): Promise<number> => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('elbowpatch.unsaved.')).length)
  const chapters = (page: Page): Promise<string[]> =>
    page.evaluate(
      () =>
        new Promise<string[]>((done) => {
          const open = indexedDB.open('elbowpatch')
          open.onsuccess = () => {
            const tx = open.result.transaction(['pieces', 'working'])
            const piece = tx.objectStore('pieces').get('book')
            const working = tx.objectStore('working').getAll()
            tx.oncomplete = () => {
              open.result.close()
              const texts = new Map((working.result as { sectionId: string; content: string }[]).map((w) => [w.sectionId, w.content]))
              done((piece.result.sections as { sectionId: string }[]).map((s) => texts.get(s.sectionId) ?? ''))
            }
          }
        }),
    )

  /** The caret where the words after it start with these. */
  const caretBefore = (page: Page, words: string): Promise<void> =>
    page.evaluate((words) => {
      const text = document.querySelector('.body')!.lastElementChild!.firstChild!
      getSelection()!.collapse(text, text.textContent!.indexOf(words))
      // Reported at once, so the editor reads it now.
      document.dispatchEvent(new Event('selectionchange'))
    }, words)

  test('the second stores them, then splits that chapter and rejoins it', async ({ page, context }) => {
    await seedBook(page, {
      chapters: [
        { title: 'Salt', text: 'Salt on the windows.' },
        { title: 'The ferry', text: 'Eleven boats went out.' },
      ],
      place: { chapter: 0, paragraph: 0 },
    })
    await page.goto('./#/p/book')
    await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
    const second = await context.newPage()
    await second.goto('./#/p/book')
    await expect(second.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()

    await refuses(page)
    await caretToEnd(page)
    await page.keyboard.type(' From the first.')
    await expect(page.getByRole('alert')).toContainText("Can't save right now", { timeout: 10_000 })
    expect(await aside(page)).toBe(1)

    await second.getByRole('button', { name: 'Write here' }).click()
    await expect(second.locator('.body')).toHaveAttribute('contenteditable', 'true')
    // The first window is open still, and only reads.
    await expect(page.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
    await expect(page.locator('.body')).toHaveText('Salt on the windows. From the first.')
    // Within one round of settling, whichever window's page they started.
    await expect.poll(() => chapters(second), { timeout: 15_000 }).toEqual(['Salt on the windows. From the first.', 'Eleven boats went out.'])
    await expect.poll(() => aside(second), { timeout: 15_000 }).toBe(0)
    await second.reload()
    await expect(second.locator('.body')).toHaveText('Salt on the windows. From the first.')
    await expect(second.locator('.body')).toHaveAttribute('contenteditable', 'true')

    // Split: the words after the point go along into a new chapter.
    await caretToEnd(second)
    await caretBefore(second, 'From the first.')
    await second.keyboard.press('Enter')
    await second.keyboard.type('# ')
    await expect(second.locator('.title')).toHaveText('From the first.')
    await expect.poll(async () => (await chapters(second)).length).toBe(3)

    // And back onto the one before.
    await second.keyboard.press('ControlOrMeta+z')
    await expect.poll(async () => (await chapters(second)).length).toBe(2)
    await expect(second.locator('.body')).toContainText('From the first.')
    expect(await aside(second)).toBe(0)
  })

  test('asleep then, it lets go as it wakes: the second splits its chapter still, with nothing typed and not opened again', async ({
    page,
    context,
    isMobile,
  }) => {
    await seedBook(page, { chapters: [{ title: 'Salt', text: 'Salt on the windows.' }], place: { chapter: 0, paragraph: 0 } })
    await page.goto('./#/p/book')
    await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
    const second = await context.newPage()
    await second.goto('./#/p/book')
    await expect(second.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
    await refuses(page)
    await caretToEnd(page)
    await page.keyboard.type(' From the first.')
    await expect(page.getByRole('alert')).toContainText("Can't save right now", { timeout: 10_000 })

    // Asleep: it answers nothing until it wakes, so the piece is taken from it.
    const wakes = page.evaluate(() => {
      for (const until = Date.now() + 7000; Date.now() < until; );
    })
    await second.getByRole('button', { name: 'Write here' }).click()
    await expect(second.locator('.body')).toHaveAttribute('contenteditable', 'true')
    await expect(second.locator('.body')).toHaveText('Salt on the windows.')
    await wakes
    await expect.poll(() => chapters(second), { timeout: 15_000 }).toEqual(['Salt on the windows. From the first.'])
    await expect(second.locator('.body')).toHaveText('Salt on the windows.')

    await second.locator('.body').focus()
    await caretBefore(second, 'the windows.')
    // On a desktop it stands in the menu over selected words, and splits where they begin.
    if (!isMobile) await second.keyboard.press('Shift+ArrowRight')
    await second
      .getByRole('button', { name: isMobile ? 'New chapter' : 'Start chapter here', exact: true })
      .last()
      .click()
    await expect(second.locator('.body')).toHaveText('the windows.')
    await expect(second.getByRole('alert')).toHaveCount(0)
    expect(await chapters(second)).toEqual(['Salt on ', 'the windows.'])
  })

  /** Contents, as it stands or opened. */
  async function openContents(page: Page) {
    const desktop = page.viewportSize()!.width >= 700
    const contents = desktop ? page.getByRole('navigation', { name: 'Contents' }) : page.getByRole('dialog', { name: 'Contents' })
    if (!desktop && !(await contents.isVisible())) {
      if (await page.locator('.page-button').isVisible()) await page.locator('.page-button').click()
      await page.locator('.tools .count').click()
    }
    await expect(contents).toBeVisible()
    return { contents, remove: contents.getByRole('button', { name: 'Remove chapter' }) }
  }
  const line = (page: Page) => page.locator('.line.calm')
  const KEPT = 'Other words from this chapter are kept in the Time Machine.'

  /** A blank chapter open in the second window, which writes, over words the first one's waking had stored there. */
  async function blankOverWords(page: Page, context: BrowserContext): Promise<Page> {
    await seedBook(page, {
      chapters: [
        { title: 'Salt', text: 'Salt on the windows.' },
        { title: '', text: '' },
      ],
      place: { chapter: 1, paragraph: 0 },
    })
    await page.goto('./#/p/book')
    await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
    const second = await context.newPage()
    await second.goto('./#/p/book')
    await expect(second.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
    await refuses(page)
    await page.locator('.body').focus()
    await page.keyboard.type('From the first.')
    await expect(page.getByRole('alert')).toContainText("Can't save right now", { timeout: 10_000 })
    const wakes = page.evaluate(() => {
      for (const until = Date.now() + 7000; Date.now() < until; );
    })
    await second.getByRole('button', { name: 'Write here' }).click()
    await expect(second.locator('.body')).toHaveAttribute('contenteditable', 'true')
    await expect(second.locator('.body')).toHaveText('')
    await wakes
    await expect.poll(() => chapters(second), { timeout: 15_000 }).toEqual(['Salt on the windows.', 'From the first.'])
    return second
  }

  test('asleep then, with words for a blank chapter: the second cannot remove it once they are stored, and finds them as it opens it again', async ({
    page,
    context,
  }) => {
    const second = await blankOverWords(page, context)
    await (await openContents(second)).remove.click()
    await second.waitForTimeout(2500)
    expect(await chapters(second)).toEqual(['Salt on the windows.', 'From the first.'])
    await expect(second.getByRole('alert')).toHaveCount(0)

    // Another chapter, and back: they are there.
    await (await openContents(second)).contents.locator('.contents-row').filter({ hasText: 'Salt' }).click()
    await expect(second.locator('.title')).toHaveText('Salt')
    await (await openContents(second)).contents.locator('.contents-row').nth(1).click()
    await expect(second.locator('.body')).toHaveText('From the first.')
  })

  for (const pause of [0, 1500])
    test(`and with a letter typed and deleted there, ${pause ? 'a pause,' : 'at once'} and Contents opened: it stays until the page has said that other words are kept`, async ({
      page,
      context,
    }) => {
      test.slow()
      const second = await blankOverWords(page, context)
      await second.locator('.body').focus()
      await second.keyboard.type('x')
      await second.keyboard.press('Backspace')
      await second.waitForTimeout(pause)
      const { contents, remove } = await openContents(second)
      // Pressed twice, wherever it is still offered.
      for (let i = 0; i < 2; i++) {
        await remove.click({ timeout: 500 }).catch(() => {})
        await second.waitForTimeout(800)
      }
      expect(await chapters(second)).toEqual(['Salt on the windows.', ''])
      await expect(remove).toHaveCount(0)

      // On a phone the line waits behind Contents, and the chapter with it, however long that is.
      if (second.viewportSize()!.width < 700) {
        await second.waitForTimeout(5000)
        await expect(remove).toHaveCount(0)
        await contents.getByRole('button', { name: 'Done' }).click()
        await expect(contents).toBeHidden()
        if (await second.locator('.tools').isVisible()) await second.keyboard.press('Escape')
      }
      await expect(line(second)).toHaveText(KEPT)
      await expect(line(second)).toHaveCount(0, { timeout: 8000 })
      await (await openContents(second)).remove.click()
      await expect.poll(() => chapters(second)).toEqual(['Salt on the windows.'])
    })

  test('a chapter just split, with other words stored under it, goes back only once the page has said that they are kept', async ({ page, isMobile }) => {
    await seedBook(page, { chapters: [{ title: 'Salt', text: 'Salt on the windows.' }], place: { chapter: 0, paragraph: 0 } })
    await page.goto('./#/p/book')
    await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
    await page.locator('.body').focus()
    await caretBefore(page, 'the windows.')
    if (!isMobile) await page.keyboard.press('Shift+ArrowRight')
    await page
      .getByRole('button', { name: isMobile ? 'New chapter' : 'Start chapter here', exact: true })
      .last()
      .click()
    await expect(page.locator('.body')).toHaveText('the windows.')
    // As a round of settling stores another window's words: the page is not told.
    await page.evaluate(
      () =>
        new Promise<void>((done) => {
          const open = indexedDB.open('elbowpatch')
          open.onsuccess = () => {
            const tx = open.result.transaction('working', 'readwrite')
            const all = tx.objectStore('working').getAll()
            all.onsuccess = () => {
              const its = all.result.find((w: { content: string }) => w.content === 'the windows.')
              tx.objectStore('working').put({ ...its, content: 'From the first.' })
            }
            tx.oncomplete = () => {
              open.result.close()
              done()
            }
          }
        }),
    )
    const undo = () => page.keyboard.press('ControlOrMeta+z')

    // With nothing typed they stay its text, and nothing is said: no save failed.
    await page.locator('.body').focus()
    await undo()
    await page.waitForTimeout(1000)
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(await chapters(page)).toEqual(['Salt on ', 'From the first.'])

    // With something typed and undone, they are kept, and the page has yet to say so.
    await page.keyboard.type('x')
    await expect.poll(() => chapters(page)).toEqual(['Salt on ', 'xthe windows.'])
    for (let i = 0; i < 3; i++) {
      await undo()
      await page.waitForTimeout(400)
    }
    await expect(page.locator('.body')).toHaveText('the windows.')
    expect(await chapters(page)).toHaveLength(2)
    await expect(line(page)).toHaveText(KEPT)
    await expect(line(page)).toHaveCount(0, { timeout: 8000 })
    await undo()
    await expect.poll(() => chapters(page)).toEqual(['Salt on the windows.'])
  })
})

test('a chapter removed comes back where it was as late words arrive for it from another window, and the page says so', async ({ page, context }) => {
  // Without window locks both windows write (0010), so one can type in a chapter the other has just removed.
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'locks', { value: undefined }))
  await seedBook(page, {
    chapters: [
      { title: 'Salt', text: 'Salt on the windows.' },
      { title: '', text: '' },
      { title: 'Winter', text: 'The ice came early.' },
    ],
    place: { chapter: 1, paragraph: 0 },
  })
  await page.goto('./#/p/book')
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
  const second = await context.newPage()
  await second.goto('./#/p/book')
  await expect(second.locator('.body')).toHaveAttribute('contenteditable', 'true')
  const phone = second.viewportSize()!.width < 700
  const contents = phone ? second.getByRole('dialog', { name: 'Contents' }) : second.getByRole('navigation', { name: 'Contents' })
  const openContents = async () => {
    if (phone) await second.locator('.running-control').click()
    await expect(contents).toBeVisible()
  }
  await openContents()
  await contents.getByRole('button', { name: 'Remove chapter' }).click()
  await expect(second.locator('.title')).toHaveText('Salt')
  await expect.poll(() => bookTitles(second)).toEqual(['Salt', 'Winter'])

  await caretToEnd(page)
  await page.keyboard.type('Late words.')
  await expect(second.locator('.line.calm')).toHaveText("A chapter you removed is back. It had words that weren't saved yet.", { timeout: 15_000 })
  await expect(second.locator('.body')).toHaveText('Salt on the windows.')
  expect(await bookTitles(second)).toEqual(['Salt', '', 'Winter'])
  await openContents()
  await expect(contents.locator('.contents-row')).toHaveCount(3)
  await contents.locator('.contents-row').nth(1).click()
  await expect(second.locator('.body')).toHaveText('Late words.')
})

test('a chapter that became the first since shows the book’s subtitle in the Time Machine, in a window that only reads', async ({ page, context }) => {
  await seedBook(page, {
    subtitle: 'A year',
    chapters: [
      { title: '', text: '' },
      { title: 'The ferry', text: 'Eleven boats went out.' },
    ],
    place: { chapter: 1, paragraph: 0 },
  })
  await page.goto('./#/p/book')
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
  const second = await context.newPage()
  await second.goto('./#/p/book')
  await expect(second.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
  await expect(second.locator('.subtitle')).toHaveCount(0)

  // Removed in the first window, as it is stored: the second is not told.
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const tx = open.result.transaction(['pieces', 'versions', 'outlines'], 'readwrite')
          const pieces = tx.objectStore('pieces')
          const found = pieces.get('book')
          found.onsuccess = () => pieces.put({ ...found.result, outlineId: null, sections: found.result.sections.slice(1) })
          tx.objectStore('versions').clear()
          tx.objectStore('outlines').clear()
          tx.oncomplete = () => {
            open.result.close()
            done()
          }
        }
      }),
  )
  await openTools(second)
  await second.getByRole('button', { name: 'Time Machine' }).click()
  await expect(machine(second).locator('.book-title')).toHaveText('The harbour in winter')
  await expect(machine(second).locator('.subtitle')).toHaveText('A year')
})
