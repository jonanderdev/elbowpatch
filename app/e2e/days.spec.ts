import { expect, type Page, test } from '@playwright/test'
import { caretToEnd, pieceNamed, pressText, saved, tab } from './helpers'

// Friday 30 October 2026: fixed, so the month and its days are the ones drawn.
const NOW = new Date(2026, 9, 30, 10, 0)

const LONG = Array.from(
  { length: 40 },
  (_, i) => `Paragraph ${i} of a long day, with enough words in it to fill a good part of a line or two on the page.`,
).join('\n\n')

/** Written days, by date. */
const DAYS: Record<string, string> = {
  '2026-09-12': 'A day in September.',
  '2026-10-22': 'Rain on the skylight.',
  '2026-10-26': LONG,
  '2026-10-29': 'The bakery again today.',
}

const phone = (page: Page): boolean => page.viewportSize()!.width < 700
const phoneOnly = (page: Page): void => test.skip(!phone(page), 'the month sheet is a phone’s')
const desktopOnly = (page: Page): void => test.skip(phone(page), 'the rail is desktop’s')

const count = (text: string): number => text.split(/\s+/).filter(Boolean).length

/** Stores a journal with these days, as earlier sessions left it, and opens it. */
async function openJournal(page: Page, days: Record<string, string> = DAYS): Promise<void> {
  await page.clock.setFixedTime(NOW)
  await page.goto('./')
  await expect(page.locator('.start.journal')).toBeVisible()
  const sections = Object.keys(days).map((title, i) => ({ sectionId: `day-${i}`, title }))
  const piece = {
    id: 'journal',
    kind: 'journal',
    lang: 'en',
    createdAt: NOW.getTime() - 1000,
    updatedAt: NOW.getTime() - 1000,
    title: 'Journal',
    sections,
    words: Object.fromEntries(sections.map((s) => [s.sectionId, count(days[s.title]!)])),
    outlineId: null,
  }
  const working = sections.map((s) => ({
    sectionId: s.sectionId,
    pieceId: piece.id,
    content: days[s.title]!,
    baseVersionId: null,
    updatedAt: NOW.getTime() - 1000,
  }))
  await page.evaluate(
    ({ piece, working }) =>
      new Promise<void>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction(['pieces', 'working'], 'readwrite')
          tx.objectStore('pieces').put(piece)
          for (const w of working) tx.objectStore('working').put(w)
          tx.oncomplete = () => {
            db.close()
            done()
          }
        }
      }),
    { piece, working },
  )
  await page.reload()
  await pieceNamed(page, 'Journal').click()
  await expect(page.locator('.title')).toHaveText('Friday 30 October')
  // Nothing can be typed until this window is the one writing: the page opens read only, for a moment.
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
}

/** The sections stored, by date. */
const storedDays = (page: Page): Promise<string[]> =>
  page.evaluate(
    () =>
      new Promise<string[]>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const db = open.result
          const all = db.transaction('pieces').objectStore('pieces').getAll()
          all.onsuccess = () => {
            db.close()
            done(all.result[0].sections.map((s: { title: string }) => s.title))
          }
        }
      }),
  )

/** The journal's name, as stored. */
const storedTitle = (page: Page): Promise<string | undefined> =>
  page.evaluate(
    () =>
      new Promise<string | undefined>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const db = open.result
          const all = db.transaction('pieces').objectStore('pieces').getAll()
          all.onsuccess = () => {
            db.close()
            done(all.result[0]?.title)
          }
        }
      }),
  )

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Days' })
const rail = (page: Page) => page.getByRole('navigation', { name: 'Days' })
const day = (page: Page, name: string) => sheet(page).getByRole('button', { name, exact: true })

/** Opens the month from the count in the tools bar. */
async function openMonth(page: Page): Promise<void> {
  await page.locator('.page-button').click()
  await page.locator('.tools button.count').click()
  await expect(sheet(page)).toBeVisible()
}

/** Goes to a day by whichever way this screen has. */
async function goTo(page: Page, row: RegExp, cell: string): Promise<void> {
  if (phone(page)) {
    await openMonth(page)
    await day(page, cell).click()
  } else await rail(page).getByRole('button', { name: row }).click()
}

test('the count names the day and opens the month, which says how many days are written', async ({ page }) => {
  phoneOnly(page)
  await openJournal(page)
  await page.locator('.page-button').click()
  await expect(page.locator('.tools button.count')).toHaveText(/^30 Oct\s+·\s+0 words$/)
  await page.locator('.tools button.count').click()
  await expect(sheet(page).locator('.month-title')).toHaveText('October 2026')
  await expect(sheet(page).getByText('3 days written in October')).toBeVisible()
  // Above the tools bar it came from, as drawn.
  const box = (await sheet(page).boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual((await page.locator('.tools').boundingBox())!.y)
  expect(box.width).toBe(366)
})

test('a written day opens with one tap, at its opening page, and the sheet goes', async ({ page }) => {
  phoneOnly(page)
  await openJournal(page)
  await openMonth(page)
  await day(page, '29 October, written').click()
  await expect(page.locator('.title')).toHaveText('Thursday 29 October')
  await expect(page.locator('.body')).toContainText('The bakery again today.')
  await expect(sheet(page)).toHaveCount(0)
})

test('a past day with nothing written opens, and is stored only by its first words, in date order', async ({ page }) => {
  phoneOnly(page)
  await openJournal(page)
  await openMonth(page)
  await day(page, '4 October, nothing written').click()
  await expect(page.locator('.title')).toHaveText('Sunday 4 October')
  // Looked at and left: it never joins.
  await page.keyboard.press('PageDown')
  await expect(page.locator('.title')).toHaveText('Thursday 22 October')
  await expect.poll(() => storedDays(page)).toEqual(Object.keys(DAYS))

  await openMonth(page)
  await day(page, '4 October, nothing written').click()
  await expect(page.locator('.title')).toHaveText('Sunday 4 October')
  await caretToEnd(page)
  await page.keyboard.insertText('Written late.')
  await saved(page, 'Written late.')
  await expect.poll(() => storedDays(page)).toEqual(['2026-09-12', '2026-10-04', '2026-10-22', '2026-10-26', '2026-10-29'])
  await page.keyboard.press('PageUp')
  await expect(page.locator('.title')).toHaveText('Saturday 12 September')
  await page.keyboard.press('PageDown')
  await expect(page.locator('.title')).toHaveText('Sunday 4 October')
  await expect(page.locator('.body')).toHaveText('Written late.')
})

test('in a journal with nothing stored, a past day opens and keeps its first words', async ({ page }) => {
  phoneOnly(page)
  await page.clock.setFixedTime(NOW)
  await page.goto('./')
  await page.locator('.start.journal').click()
  await expect(page.locator('.book-title')).toBeFocused()
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
  await openMonth(page)
  await day(page, '4 October, nothing written').click()
  await expect(page.locator('.title')).toHaveText('Sunday 4 October')
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
  await caretToEnd(page)
  await page.keyboard.insertText('The first words.')
  await saved(page, 'The first words.')
  await expect.poll(() => storedDays(page)).toEqual(['2026-10-04'])
})

test('a new journal named on its title page stores its name, and no day until its first words', async ({ page }) => {
  await page.clock.setFixedTime(NOW)
  await page.goto('./')
  await page.locator('.start.journal').click()
  await expect(page.locator('.book-title')).toBeFocused()
  await page.keyboard.insertText('Dream journal')
  await expect.poll(() => storedTitle(page)).toBe('Dream journal')
  expect(await storedDays(page)).toEqual([])
  await page.keyboard.press('PageDown')
  await expect(page.locator('.title')).toHaveText('Friday 30 October')
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
  await caretToEnd(page)
  await page.keyboard.insertText('The first words.')
  await saved(page, 'The first words.')
  await expect.poll(() => storedDays(page)).toEqual(['2026-10-30'])
})

test('a day before all the others, its journal renamed on its title page, still keeps its first words', async ({ page }) => {
  phoneOnly(page)
  await openJournal(page, { '2026-10-22': 'Rain on the skylight.' })
  await openMonth(page)
  await day(page, '4 October, nothing written').click()
  await expect(page.locator('.title')).toHaveText('Sunday 4 October')
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
  await page.locator('.book-title').focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('Dream journal')
  await expect.poll(() => storedTitle(page)).toBe('Dream journal')
  expect(await storedDays(page)).toEqual(['2026-10-22'])
  await caretToEnd(page)
  await page.keyboard.insertText('Written late.')
  await saved(page, 'Written late.')
  await expect.poll(() => storedDays(page)).toEqual(['2026-10-04', '2026-10-22'])
  await page.reload()
  await expect(page.locator('.title')).toHaveText('Friday 30 October')
  await openMonth(page)
  await day(page, '4 October, written').click()
  await expect(page.locator('.body')).toHaveText('Written late.')
})

test('a letter typed on a new day and taken back, then a pause: what is written next joins the journal', async ({ page }) => {
  await openJournal(page)
  await caretToEnd(page)
  await page.keyboard.type('T')
  await page.keyboard.press('Backspace')
  // Longer than the second a save waits: the day is saved with nothing in it.
  await page.waitForTimeout(1500)
  await page.keyboard.type('Written after a pause.')
  await saved(page, 'Written after a pause.')
  expect(await storedDays(page)).toEqual([...Object.keys(DAYS), '2026-10-30'])
})

/** The journal gets today, 30 October, under an id of its own, from something this window does not hear of. */
async function theirsToday(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction(['pieces', 'working'], 'readwrite')
          const pieces = tx.objectStore('pieces')
          pieces.get('journal').onsuccess = (e) => {
            const piece = (e.target as IDBRequest).result
            pieces.put({ ...piece, sections: [...piece.sections, { sectionId: 'theirs', title: '2026-10-30' }], words: { ...piece.words, theirs: 4 } })
          }
          tx.objectStore('working').put({ sectionId: 'theirs', pieceId: 'journal', content: 'Rain on the quay.', baseVersionId: null, updatedAt: 1 })
          tx.oncomplete = () => {
            db.close()
            done()
          }
        }
      }),
  )
}

test('a day the journal has got under another id since the page opened: the page is that day, listed once, and what was there is kept', async ({ page }) => {
  await openJournal(page)
  await theirsToday(page)
  await pressText(page)
  await page.keyboard.type('Fog, and no')
  await saved(page, 'Fog, and no')
  await expect(page.getByText('Other words from this day are kept in the Time Machine.')).toBeVisible()
  // The page is the same one: the caret is where it was.
  await page.keyboard.type(' ferry.')
  await saved(page, 'Fog, and no ferry.')
  await expect(page.locator('.body')).toHaveText('Fog, and no ferry.')
  await expect(page.locator('.title')).toHaveText('Friday 30 October')
  expect(await storedDays(page)).toEqual([...Object.keys(DAYS), '2026-10-30'])
  if (!phone(page)) {
    await expect(rail(page).getByRole('button', { name: /^Today/ })).toHaveCount(1)
    await expect(rail(page).locator('[aria-current="true"]')).toHaveCount(1)
  }
  // The Time Machine opens on that day, at the newest moment that differs from now: the other words.
  await page.keyboard.press('ControlOrMeta+Alt+z')
  await expect(page.locator('.time-machine .body')).toHaveText('Rain on the quay.')
})

test('the Time Machine opened before the first save of such a day looks back at the day listed', async ({ page }) => {
  await openJournal(page)
  await theirsToday(page)
  await pressText(page)
  await page.keyboard.type('Fog.')
  await page.keyboard.press('ControlOrMeta+Alt+z')
  await expect(page.locator('.time-machine .body')).toHaveText('Rain on the quay.')
  await page.keyboard.press('Escape')
  await expect(page.locator('.time-machine')).toHaveCount(0)
  await expect(page.locator('.page-screen .body')).toHaveText('Fog.')
})

test('today written in another window opens from Days in one that only reads, from its own empty today', async ({ page, context }) => {
  await openJournal(page)
  const second = await context.newPage()
  await second.clock.setFixedTime(NOW)
  await second.goto(page.url())
  await expect(second.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
  await expect(second.locator('.title')).toHaveText('Friday 30 October')

  await pressText(page)
  await page.keyboard.type('Rain on the quay.')
  await saved(page, 'Rain on the quay.')

  if (phone(second)) {
    await openMonth(second)
    await expect(day(second, '30 October, today, written')).toHaveAttribute('aria-current', 'true')
    await day(second, '30 October, today, written').click()
  } else {
    // Closed and opened again, Days reads the journal anew.
    const toggle = second.getByRole('button', { name: 'Days', exact: true })
    await toggle.click()
    await toggle.click()
    const today = rail(second).getByRole('button', { name: /^Today/ })
    await expect(today).toHaveCount(1)
    await expect(today).toContainText('4')
    await expect(today).toHaveAttribute('aria-current', 'true')
    await today.click()
  }
  await expect(second.locator('.body')).toHaveText('Rain on the quay.')
  await expect(second.locator('.body')).toHaveAttribute('contenteditable', 'false')
})

for (const [which, days] of [
  ['one of its days', DAYS],
  ['its only day', {}],
] as const)
  test(`with nothing earlier, the Time Machine still knows today, written in another window, is ${which}`, async ({ page, context }) => {
    await openJournal(page, days)
    const second = await context.newPage()
    await second.clock.setFixedTime(NOW)
    await second.goto(page.url())
    await expect(second.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
    await pressText(page)
    await page.keyboard.type('Rain on the quay.')
    await saved(page, 'Rain on the quay.')

    await second.keyboard.press('ControlOrMeta+Alt+z')
    const machine = second.locator('.time-machine')
    await expect(machine).toHaveAttribute('data-nothing', 'true')
    await expect(machine.locator('.title')).toHaveText('Friday 30 October')
    await expect(machine.locator('.flow[data-title-page]')).toHaveCount(which === 'its only day' ? 1 : 0)
    if (phone(second)) {
      await machine.locator('.running-control').click()
      await expect(day(second, '30 October, written')).toHaveAttribute('aria-current', 'true')
    } else await expect(machine.getByRole('navigation', { name: 'Days' }).locator('[aria-current="true"]')).toContainText('Friday 30')
    await expect(second.getByText('undefined')).toHaveCount(0)
  })

test('days still to come cannot be opened; today can', async ({ page }) => {
  phoneOnly(page)
  await openJournal(page)
  await openMonth(page)
  await expect(day(page, '31 October, still to come')).toBeDisabled()
  await day(page, '29 October, written').click()
  await expect(page.locator('.title')).toHaveText('Thursday 29 October')
  await openMonth(page)
  await day(page, '30 October, today').click()
  await expect(page.locator('.title')).toHaveText('Friday 30 October')
})

test('the arrows move between months, and the count follows', async ({ page }) => {
  phoneOnly(page)
  await openJournal(page)
  await openMonth(page)
  await sheet(page).getByRole('button', { name: 'September 2026' }).click()
  await expect(sheet(page).locator('.month-title')).toHaveText('September 2026')
  await expect(sheet(page).getByText('1 day written in September')).toBeVisible()
  await sheet(page).getByRole('button', { name: 'August 2026' }).click()
  await expect(sheet(page).getByText('No days written in August')).toBeVisible()
  await sheet(page).getByRole('button', { name: 'September 2026' }).click()
  await day(page, '12 September, written').click()
  await expect(page.locator('.title')).toHaveText('Saturday 12 September')
})

test('a day’s first page names the journal in the head, and opens the month from it', async ({ page }) => {
  phoneOnly(page)
  await openJournal(page)
  // Today, on its one page: the date is on the page, so the head names the journal.
  await expect(page.locator('.title')).toHaveText('Friday 30 October')
  const head = page.getByRole('button', { name: 'Journal. Days' })
  await expect(head).toBeVisible()
  await expect(head.locator('.icon')).toBeVisible()
  await head.click()
  await expect(sheet(page)).toBeVisible()
  await expect(head).toHaveAttribute('aria-expanded', 'true')
  expect((await sheet(page).boundingBox())!.y).toBe(56)
  await day(page, '26 October, written').click()
  await expect(page.locator('.title')).toHaveText('Monday 26 October')
  await expect(head).toBeVisible()
})

test('the journal’s title page has no head', async ({ page }) => {
  phoneOnly(page)
  await openJournal(page)
  await openMonth(page)
  await sheet(page).getByRole('button', { name: 'September 2026' }).click()
  await day(page, '12 September, written').click()
  await expect(page.locator('.title')).toHaveText('Saturday 12 September')
  await page.keyboard.press('PageUp')
  await expect(page.locator('.book-title')).toBeInViewport()
  await expect(page.locator('.running-control')).toHaveCount(0)
})

test('a key pressed the moment another day opens turns that day’s page, not the one left', async ({ page }) => {
  phoneOnly(page)
  await openJournal(page)
  await openMonth(page)
  await sheet(page).getByRole('button', { name: 'September 2026' }).click()
  await page.evaluate(() => {
    const opened = new MutationObserver(() => {
      if (document.querySelector('.title')?.textContent !== 'Saturday 12 September') return
      opened.disconnect()
      // The soonest a real key could come: a task of its own.
      setTimeout(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true, cancelable: true })))
    })
    opened.observe(document.body, { childList: true, subtree: true })
  })
  await day(page, '12 September, written').click()
  await expect(page.locator('.book-title')).toBeInViewport()
  await page.waitForTimeout(300)
  await expect(page.locator('.title')).toHaveText('Saturday 12 September')
})

test('the Time Machine’s key pressed the moment another day opens looks back at that day, not the one left', async ({ page }) => {
  desktopOnly(page)
  await openJournal(page)
  await page.evaluate(() => {
    const opened = new MutationObserver(() => {
      if (!document.querySelector('.title')?.textContent?.startsWith('Monday 26')) return
      opened.disconnect()
      const init = { key: 'z', code: 'KeyZ', altKey: true, ctrlKey: true, bubbles: true, cancelable: true }
      setTimeout(() => window.dispatchEvent(new KeyboardEvent('keydown', init)))
    })
    opened.observe(document.body, { childList: true, subtree: true })
    const seen: string[] = []
    Object.assign(window, { seen })
    new MutationObserver(() => {
      const title = document.querySelector('.time-machine .title')?.textContent
      if (title && seen.at(-1) !== title) seen.push(title)
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  await page
    .locator('.contents-rail')
    .getByRole('button', { name: /Monday 26/ })
    .click()
  await expect(page.locator('.time-machine .title')).toHaveText('Monday 26 October')
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual(['Monday 26 October'])
})

test('from a day’s second page the running head names the day and drops the month under the head', async ({ page }) => {
  phoneOnly(page)
  await openJournal(page)
  await openMonth(page)
  await day(page, '26 October, written').click()
  await expect(page.locator('.title')).toHaveText('Monday 26 October')
  await page.keyboard.press('PageDown')
  const head = page.getByRole('button', { name: 'Monday 26 October. Days' })
  await head.click()
  await expect(sheet(page)).toBeVisible()
  await expect(head).toHaveAttribute('aria-expanded', 'true')
  expect((await sheet(page).boundingBox())!.y).toBe(56)
  await sheet(page).getByRole('button', { name: 'Done' }).click()
  await expect(sheet(page)).toHaveCount(0)

  // Under the head whatever else is open: it stands by what opened it.
  await page.locator('.page-button').click()
  await head.click()
  await expect(sheet(page)).toBeVisible()
  expect((await sheet(page).boundingBox())!.y).toBe(56)
})

test('with the keyboard up the running head carries the day once its date has slid away, and opens Days', async ({ page }) => {
  phoneOnly(page)
  await openJournal(page, { ...DAYS, '2026-10-30': LONG.slice(0, 500) })
  await caretToEnd(page)
  const named = (name: string) => page.getByRole('button', { name: `${name}. Days` })
  await expect(named('Journal')).toBeVisible()
  await page.setViewportSize({ width: 390, height: 400 })
  await expect(page.locator('.writing-bar')).toBeVisible()
  // The page slides to the caret by itself as the keyboard comes up: a scroll before that would be undone.
  await expect(named('Friday 30 October')).toBeVisible()
  const scroller = page.locator('.page-scroll')
  await scroller.evaluate((el) => el.scrollTo(0, 0))
  await expect(named('Journal')).toBeVisible()
  await scroller.evaluate((el) => el.scrollTo(0, 200))
  await expect(named('Friday 30 October')).toBeVisible()

  await named('Friday 30 October').click()
  await expect(sheet(page)).toBeVisible()
  await expect(page.locator('.body')).toBeFocused()
  await sheet(page).getByRole('button', { name: 'Done' }).click()
  await expect(sheet(page)).toHaveCount(0)
  await expect(page.locator('.body')).toBeFocused()

  await scroller.evaluate((el) => el.scrollTo(0, 0))
  await expect(named('Journal')).toBeVisible()
})

test('the running head’s arrow points down when Days is closed, up while it is open, and tapped again it closes', async ({ page }) => {
  phoneOnly(page)
  await openJournal(page)
  await openMonth(page)
  await day(page, '26 October, written').click()
  await expect(page.locator('.title')).toHaveText('Monday 26 October')
  await page.keyboard.press('PageDown')
  const head = page.getByRole('button', { name: 'Monday 26 October. Days' })
  await expect(head).toBeVisible()
  const arrow = () => head.locator('.icon').evaluate((el) => (getComputedStyle(el).transform === 'none' ? 'down' : 'up'))
  expect(await arrow()).toBe('down')
  await head.click()
  await expect(sheet(page)).toBeVisible()
  expect(await arrow()).toBe('up')
  await head.click()
  await expect(sheet(page)).toHaveCount(0)
  expect(await arrow()).toBe('down')
})

test('the month reaches every day by keyboard, and Escape gives the focus back', async ({ page, browserName }) => {
  phoneOnly(page)
  await openJournal(page)
  await page.locator('.page-button').click()
  // The bar takes the focus as it opens, a moment after it shows.
  await expect(page.locator('.tools').getByRole('button', { name: 'Export' })).toBeFocused()
  await page.locator('.tools button.count').focus()
  await page.keyboard.press('Enter')
  await expect(day(page, '30 October, today')).toBeFocused()
  await page.keyboard.press(`Shift+${tab(browserName)}`)
  await expect(day(page, '29 October, written')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0)
  await expect(page.locator('.tools button.count')).toBeFocused()
})

test('a journal’s head has the tools alone: its words stand at the day’s foot', async ({ page }) => {
  desktopOnly(page)
  await openJournal(page)
  const tools = page.locator('.head-tools')
  await expect(tools.getByRole('button')).toHaveCount(4)
  await expect(tools.locator('.count, .bar-separator')).toHaveCount(0)
  await expect(tools).toHaveText('Aa')
  await expect(page.locator('.day-words')).toHaveText('0 words')
})

test('the rail lists the days under their months, Today first, the open day marked', async ({ page }) => {
  desktopOnly(page)
  await openJournal(page)
  await expect(rail(page).locator('.rail-line')).toHaveText('4 days · 3 in October')
  await expect(rail(page).locator('.days-month-name')).toHaveText(['October', 'September'])
  await expect(rail(page).locator('.contents-title')).toHaveText(['Today, Friday 30', 'Thursday 29', 'Monday 26', 'Thursday 22', 'Saturday 12'])
  const today = rail(page).locator('.contents-row').first()
  await expect(today.locator('.contents-page')).toHaveText('nothing yet')
  await expect(today).toHaveAttribute('aria-current', 'true')
  await expect(today).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  // On the name's own line: the days' line, the month and the names all start 40px in, the rows with no space between them.
  for (const words of [rail(page).locator('.days-month-name').first(), today.locator('.contents-title')]) {
    expect(await words.evaluate((el) => el.getBoundingClientRect().x + Number.parseFloat(getComputedStyle(el).paddingLeft))).toBe(40)
  }
  const first = (await today.boundingBox())!
  const second = (await rail(page).locator('.contents-row').nth(1).boundingBox())!
  expect([first.y, first.height, second.y]).toEqual([134, 36, 170])
  await expect(rail(page).locator('.contents-row').nth(1).locator('.contents-page')).toHaveText('4')
})

test('a day chosen in the rail opens, takes the line under its name, and its month is the one counted', async ({ page }) => {
  desktopOnly(page)
  await openJournal(page)
  await rail(page)
    .getByRole('button', { name: /^Saturday 12 September/ })
    .click()
  await expect(page.locator('.title')).toHaveText('Saturday 12 September')
  await expect(rail(page).locator('[aria-current="true"]')).toContainText('Saturday 12')
  await expect(rail(page).locator('.rail-line')).toHaveText('4 days · 1 in September')
})

test('a day from another year says its year over the rail’s month', async ({ page }) => {
  desktopOnly(page)
  await openJournal(page, { '2025-12-24': 'An old day.' })
  await rail(page)
    .getByRole('button', { name: /^Wednesday 24 December/ })
    .click()
  await expect(page.locator('.title')).toContainText('24 December')
  await expect(rail(page).locator('.days-month-name')).toHaveText(['October', 'December 2025'])
})

test('the rail folds as a book’s does, and gives way to the keyboard', async ({ page, browserName }) => {
  desktopOnly(page)
  await openJournal(page)
  const toggle = page.locator('.head').getByRole('button', { name: 'Days', exact: true })
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await toggle.focus()
  await page.keyboard.press(tab(browserName))
  await expect(rail(page).locator('.contents-row').first()).toBeFocused()
  await page.keyboard.press(tab(browserName))
  await page.keyboard.press('Enter')
  await expect(page.locator('.title')).toHaveText('Thursday 29 October')
  await toggle.click()
  await expect(rail(page)).toBeHidden()
})

test('beside a journal the rail draws no edge and moves nothing: the margin rule is the one line', async ({ page }) => {
  desktopOnly(page)
  await openJournal(page)
  await expect(rail(page)).toHaveCSS('border-right-width', '0px')
  const gap = await page.evaluate(() => {
    const screen = document.querySelector('.page-screen')!
    const rule = Number.parseFloat(getComputedStyle(screen, '::before').left)
    const side = Number.parseFloat(getComputedStyle(screen).getPropertyValue('--side'))
    const k = Number.parseFloat(getComputedStyle(screen).getPropertyValue('--k') || '1')
    return (side - rule) / k
  })
  expect(gap).toBeCloseTo(28, 0)
  const pager = page.locator('.pager')
  const open = (await pager.boundingBox())!.x
  await page.getByRole('button', { name: 'Days', exact: true }).click()
  await expect(rail(page)).toBeHidden()
  expect((await pager.boundingBox())!.x).toBeCloseTo(open, 0)
})

test('turning past a day’s last page goes to the next day, and back to the day’s last page', async ({ page }) => {
  await openJournal(page)
  await goTo(page, /^Monday 26 October/, '26 October, written')
  await expect(page.locator('.title')).toHaveText('Monday 26 October')
  // Through the long day to the next one written.
  await expect(async () => {
    await page.keyboard.press('PageDown')
    await expect(page.locator('.body')).toContainText('The bakery again today.', { timeout: 300 })
  }).toPass({ timeout: 15000 })
  await expect(page.locator('.title')).toHaveText('Thursday 29 October')
  await page.keyboard.press('PageUp')
  await expect(page.locator('.body')).toContainText('Paragraph 39')
  await expect(page.locator('.title')).toHaveText('Monday 26 October')
})

test('turning crosses from today to the last day written and back, and stops at the journal’s ends', async ({ page }) => {
  await openJournal(page, { '2026-10-28': 'First day.', '2026-10-29': 'Second day.' })
  await page.keyboard.press('PageDown')
  await expect(page.locator('.title')).toHaveText('Friday 30 October')
  await page.keyboard.press('PageUp')
  await expect(page.locator('.title')).toHaveText('Thursday 29 October')
  await page.keyboard.press('PageUp')
  await expect(page.locator('.title')).toHaveText('Wednesday 28 October')
  await page.keyboard.press('PageDown')
  await expect(page.locator('.title')).toHaveText('Thursday 29 October')
  await page.keyboard.press('PageDown')
  await expect(page.locator('.title')).toHaveText('Friday 30 October')
  // Today is the end: a turn on goes nowhere.
  await page.keyboard.press('PageDown')
  await page.keyboard.press('PageUp')
  await expect(page.locator('.title')).toHaveText('Thursday 29 October')
})

test('turning back from the first day reaches the title page, and goes no further', async ({ page }) => {
  await openJournal(page, { '2026-10-28': 'First day.' })
  await page.keyboard.press('PageUp')
  await expect(page.locator('.title')).toHaveText('Wednesday 28 October')
  // Again until it holds: the page settles once the fonts are in, and a turn in that instant is taken back.
  await expect(async () => {
    await page.keyboard.press('PageUp')
    await expect(page.locator('.book-title')).toBeInViewport({ timeout: 300 })
  }).toPass({ timeout: 5000 })
  await page.keyboard.press('PageUp')
  await expect(page.locator('.title')).toHaveText('Wednesday 28 October')
  await page.keyboard.press('PageDown')
  await page.keyboard.press('PageDown')
  await expect(page.locator('.title')).toHaveText('Friday 30 October')
})

test('a new day is stored only by its first words: looked at and left, it never joins', async ({ page }) => {
  await openJournal(page)
  await page.keyboard.press('PageUp')
  await expect(page.locator('.title')).toHaveText('Thursday 29 October')
  await page.keyboard.press('PageDown')
  await expect(page.locator('.title')).toHaveText('Friday 30 October')
  await page.keyboard.press('PageUp')
  await expect(page.locator('.title')).toHaveText('Thursday 29 October')
  await expect.poll(() => storedDays(page)).toEqual(Object.keys(DAYS))
})

test('today’s words are safe when the writer goes straight to another day, and there on the way back', async ({ page }) => {
  await openJournal(page)
  await caretToEnd(page)
  await page.keyboard.insertText('Words for today.')
  await page.keyboard.press('PageUp')
  await expect(page.locator('.title')).toHaveText('Thursday 29 October')
  await saved(page, 'Words for today.')
  await expect.poll(() => storedDays(page)).toContain('2026-10-30')
  await page.keyboard.press('PageDown')
  await expect(page.locator('.title')).toHaveText('Friday 30 October')
  await expect(page.locator('.body')).toHaveText('Words for today.')
})

test('words added to an earlier day stay on that day', async ({ page }) => {
  await openJournal(page)
  await goTo(page, /^Thursday 29 October/, '29 October, written')
  await expect(page.locator('.title')).toHaveText('Thursday 29 October')
  await caretToEnd(page)
  await page.keyboard.insertText(' Added later.')
  await saved(page, 'Added later.')
  await page.keyboard.press('PageDown')
  await expect(page.locator('.title')).toHaveText('Friday 30 October')
  await expect(page.locator('.body')).toHaveText('')
  await page.keyboard.press('PageUp')
  await expect(page.locator('.body')).toContainText('Added later.')
  await expect.poll(() => storedDays(page)).toEqual(Object.keys(DAYS))
})

test('left on an earlier day, the journal still opens on today, from the library and from a new launch', async ({ page }) => {
  await openJournal(page)
  await goTo(page, /^Thursday 29 October/, '29 October, written')
  await expect(page.locator('.title')).toHaveText('Thursday 29 October')
  await page.getByRole('button', { name: 'Library' }).click()
  await pieceNamed(page, 'Journal').click()
  await expect(page.locator('.title')).toHaveText('Friday 30 October')

  await goTo(page, /^Thursday 29 October/, '29 October, written')
  await expect(page.locator('.title')).toHaveText('Thursday 29 October')
  await page.reload()
  await expect(page.locator('.title')).toHaveText('Friday 30 October')
})

test('the Time Machine opens a day with its page where it stood', async ({ page }) => {
  desktopOnly(page)
  await openJournal(page)
  const before = (await page.locator('.pager').boundingBox())!
  await page.getByRole('button', { name: 'Time Machine' }).click()
  const pager = page.locator('.time-machine .pager')
  await expect(pager).toBeVisible()
  await expect.poll(async () => (await pager.boundingBox())!.x).toBeCloseTo(before.x, 1)
  // The date and the bar stand on the window's middle, though the text stands a little right of it for the margin rule.
  // The bar with the moments in it: until they are read, another stands there.
  for (const what of ['.running-head', '.moment-bar:not([data-loading])']) {
    const of = page.locator(`.time-machine ${what}`)
    await expect(of).toBeVisible()
    const box = (await of.boundingBox())!
    expect(box.x + box.width / 2).toBeCloseTo(1440 / 2, 0)
  }
})

// ——— A day from another year (DESIGN.md, The journal) ———

/** The date over the day, as it is seen and read out: the year is drawn beside the title's own words. */
const date = (page: Page, name: string) => page.locator('.page-screen:not(.time-machine)').getByRole('heading', { name, exact: true })

async function large(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('elbowpatch.settings', JSON.stringify({ size: 'l' })))
}

/** Goes back a day at a time, by its first page, until this one is open. */
async function backTo(page: Page, title: string): Promise<void> {
  await expect(async () => {
    if ((await page.locator('.title').textContent()) !== title) await page.keyboard.press('PageUp')
    await expect(page.locator('.title')).toHaveText(title, { timeout: 300 })
  }).toPass({ timeout: 15000 })
}

/** Puts the caret before these words, as a click there does. */
async function caretBefore(page: Page, words: string): Promise<void> {
  await page.locator('.body').focus()
  await expect(async () => {
    await page.evaluate((words) => {
      const p = [...document.querySelectorAll('.body > p')].find((p) => p.textContent!.startsWith(words))!
      getSelection()!.collapse(p.firstChild, 0)
      document.dispatchEvent(new Event('selectionchange'))
    }, words)
    await page.waitForTimeout(60)
    expect(await page.evaluate(() => getSelection()!.focusNode?.textContent)).toContain(words)
  }).toPass({ timeout: 5000 })
}

/** The paragraphs with a line on the page in view, by number, and how far the text's first line stands under the date's last. */
const inView = (page: Page): Promise<{ paragraphs: number[]; clear: number }> =>
  page.evaluate(() => {
    const box = document.querySelector('.page-screen:not(.time-machine) .pager')!.getBoundingClientRect()
    const all = [...document.querySelectorAll('.page-screen:not(.time-machine) .body > p')]
    const paragraphs = all.flatMap((p, i) => ([...p.getClientRects()].some((r) => r.left < box.right - 1 && r.right > box.left + 1) ? [i] : []))
    const title = document.querySelector('.page-screen:not(.time-machine) .title')!.getBoundingClientRect()
    return { paragraphs, clear: all[0]!.getClientRects()[0]!.top - title.bottom }
  })

test('on desktop a day from another year carries its year, in its title and its running head; on a phone it does not', async ({ page }) => {
  await openJournal(page, { '2025-10-26': LONG, '2026-10-29': 'The bakery again today.' })
  await expect(date(page, 'Friday 30 October')).toBeVisible()
  await backTo(page, 'Thursday 29 October')
  await expect(date(page, 'Thursday 29 October')).toBeVisible()
  await backTo(page, 'Sunday 26 October')
  await expect(date(page, phone(page) ? 'Sunday 26 October' : 'Sunday 26 October 2025')).toHaveCount(1)
  // Turned back to, it stands at its last page.
  if (phone(page)) await expect(page.getByRole('button', { name: 'Sunday 26 October. Days' })).toBeVisible()
  else await expect(page.locator('.running-head')).toHaveText('Sunday 26 October 2025')
})

test('the longest date at the large text size takes a second line, and the text stands clear of it', async ({ page }) => {
  desktopOnly(page)
  await large(page)
  await openJournal(page, { '2025-09-24': LONG })
  await rail(page)
    .getByRole('button', { name: /^Wednesday 24 September/ })
    .click()
  await expect(date(page, 'Wednesday 24 September 2025')).toBeVisible()
  const lines = await page.locator('.title').evaluate((el) => {
    const style = getComputedStyle(el)
    return Math.round((el.clientHeight - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom)) / Number.parseFloat(style.lineHeight))
  })
  expect(lines).toBe(2)
  expect((await inView(page)).clear).toBeGreaterThan(10)
})

test('from desktop to a phone’s width and back at the large text size, the caret stays in view and the day stands clear of its date', async ({ page }) => {
  desktopOnly(page)
  await large(page)
  await openJournal(page, { '2025-09-24': LONG })
  await rail(page)
    .getByRole('button', { name: /^Wednesday 24 September/ })
    .click()
  await expect(date(page, 'Wednesday 24 September 2025')).toBeVisible()
  const text = await page.locator('.body').innerText()
  const pages = async () => page.locator('.body').evaluate((el) => (el as HTMLElement).style.columnCount)
  const before = await pages()
  await caretBefore(page, 'Paragraph 17 ')
  await expect.poll(async () => (await inView(page)).paragraphs).toContain(17)
  for (const [width, height, name] of [
    [390, 844, 'Wednesday 24 September'],
    [1440, 900, 'Wednesday 24 September 2025'],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(date(page, name)).toHaveCount(1)
    await expect.poll(async () => (await inView(page)).paragraphs).toContain(17)
    expect((await inView(page)).clear).toBeGreaterThan(10)
  }
  expect(await pages()).toBe(before)
  expect(await page.locator('.body').innerText()).toBe(text)
  await page.keyboard.type('Here. ')
  await saved(page, 'Here. Paragraph 17 ')
})

test('the year turning over an open day gives it its year: the caret stays in view, and nothing stored changes', async ({ page }) => {
  desktopOnly(page)
  await large(page)
  await openJournal(page, {})
  await page.clock.setFixedTime(new Date(2026, 11, 30, 10, 0))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.reload()
  await expect(page.locator('.title')).toHaveText('Wednesday 30 December')
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
  await caretToEnd(page)
  await page.keyboard.insertText(LONG)
  await saved(page, 'Paragraph 39 ')
  // To the last paragraph that starts on the first page: a taller date pushes it onto the next.
  await page.keyboard.press('PageUp')
  await expect(async () => {
    await page.keyboard.press('PageUp')
    await expect(page.locator('.title')).toBeInViewport({ timeout: 300 })
  }).toPass({ timeout: 15000 })
  await expect(date(page, 'Wednesday 30 December')).toBeVisible()
  const { paragraphs, clear } = await inView(page)
  const last = paragraphs.at(-1)!
  await caretBefore(page, `Paragraph ${last} `)
  const text = await page.locator('.body').innerText()

  await page.clock.setFixedTime(new Date(2027, 0, 1, 0, 0, 5))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(date(page, 'Wednesday 30 December 2026')).toHaveCount(1)
  expect((await inView(page)).clear).toBeCloseTo(clear, 0)
  await expect.poll(async () => (await inView(page)).paragraphs).toContain(last)
  expect(await page.locator('.body').innerText()).toBe(text)
  await page.keyboard.type('Here. ')
  await saved(page, `Here. Paragraph ${last} `)
  expect(await storedDays(page)).toEqual(['2026-12-30'])
})

test('the year turning while the Time Machine stands over the page: back from it, the caret is in view', async ({ page }) => {
  desktopOnly(page)
  await large(page)
  await openJournal(page, { '2026-09-30': LONG })
  await rail(page)
    .getByRole('button', { name: /^Wednesday 30 September/ })
    .click()
  await expect(date(page, 'Wednesday 30 September')).toBeVisible()
  await expect(page.locator('.body')).toBeFocused()
  const last = (await inView(page)).paragraphs.at(-1)!
  await caretBefore(page, `Paragraph ${last} `)
  await page.keyboard.press('ControlOrMeta+Alt+z')
  await expect(page.locator('.time-machine')).toBeVisible()
  await page.clock.setFixedTime(new Date(2027, 0, 1, 0, 0, 5))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('.page-screen:not(.time-machine) .title')).toHaveAttribute('data-year', '2026')
  await page.keyboard.press('Escape')
  await expect(page.locator('.time-machine')).toHaveCount(0)
  await expect(date(page, 'Wednesday 30 September 2026')).toHaveCount(1)
  await expect.poll(async () => (await inView(page)).paragraphs).toContain(last)
})

test('the year is only drawn: the file has it once, the day is stored by its date, and the Time Machine shows the date alone', async ({ page }) => {
  desktopOnly(page)
  await openJournal(page, { '2025-10-26': 'Rain on the skylight.' })
  await rail(page)
    .getByRole('button', { name: /^Sunday 26 October/ })
    .click()
  await expect(date(page, 'Sunday 26 October 2025')).toBeVisible()
  await page.locator('.head-tools').getByRole('button', { name: 'Export' }).click()
  const coming = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Markdown/ }).click()
  let text = ''
  for await (const chunk of (await (await coming).createReadStream()) as unknown as AsyncIterable<Uint8Array>) text += new TextDecoder().decode(chunk)
  expect(text).toContain('## Sunday 26 October 2025\n')
  expect(text.match(/2025/g)).toHaveLength(1)
  await caretToEnd(page)
  await page.keyboard.insertText(' More.')
  await saved(page, 'More.')
  expect(await storedDays(page)).toEqual(['2025-10-26'])
  await page.keyboard.press('ControlOrMeta+Alt+z')
  const machine = page.locator('.time-machine')
  await expect(machine.getByRole('heading', { name: 'Sunday 26 October', exact: true })).toHaveCount(1)
  await expect(machine.locator('.running-head')).toHaveText('Sunday 26 October')
})
