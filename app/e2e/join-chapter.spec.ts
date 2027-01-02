import { expect, type Page, test } from '@playwright/test'
import { caretToEnd, openTools, pieceNamed, saved } from './helpers'

// Backspace at the very start of a chapter's text joins it to the chapter before (#207).
const onDesktop = (page: Page) => page.viewportSize()!.width >= 700

const THREE = '# One\n\nFirst chapter.\n\n# Two\n\n> Salt on the *windows*.\n\nSecond, and **last**.\n\n# Three\n\nThird.\n'
const TWO = '> Salt on the *windows*.\n\nSecond, and **last**.'
const SAID = 'Joined to the chapter before.'

async function importBook(page: Page, markdown = THREE) {
  await page.goto('./#/settings/export')
  await page.locator('input[type=file]').evaluate((el: HTMLInputElement, text) => {
    const files = new DataTransfer()
    files.items.add(new File([text], 'harbour.md', { type: 'text/markdown' }))
    el.files = files.files
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }, markdown)
  await page.getByRole('dialog', { name: 'Import' }).getByRole('button', { name: 'Import' }).click()
  await expect(page.getByText('1 piece added.')).toBeVisible()
  await page.goto('./#/')
  await pieceNamed(page, 'harbour').click()
  await expect(page.locator('.book-title')).toHaveText('harbour')
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
}

const contents = (page: Page) => (onDesktop(page) ? page.getByRole('navigation', { name: 'Contents' }) : page.getByRole('dialog', { name: 'Contents' }))
const rows = (page: Page) => contents(page).locator('.contents-row')
const machine = (page: Page) => page.locator('.time-machine')
const tape = (page: Page) => machine(page).getByRole('slider', { name: 'Moment' })

async function openContents(page: Page) {
  if (onDesktop(page) || (await contents(page).isVisible())) return expect(contents(page)).toBeVisible()
  if (await page.locator('.page-button').isVisible()) await page.locator('.page-button').click()
  await page.locator('.tools .count').click()
  await expect(contents(page)).toBeVisible()
}

async function goTo(page: Page, name: string) {
  await openContents(page)
  await rows(page).filter({ hasText: name }).click()
  await expect(page.locator('.title')).toHaveText(name === 'Untitled' ? '' : name)
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
}

interface Stored {
  chapters: { title: string; text: string }[]
  /** Every outline's chapters, oldest first. */
  outlines: string[][]
  /** How each chapter that is not in the book left it, by its title when it did. */
  left: string[]
  versions: string[]
}

/** The book as stored, read straight from the database. */
const stored = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Stored>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction(['pieces', 'working', 'versions', 'outlines'])
          const pieces = tx.objectStore('pieces').getAll()
          const working = tx.objectStore('working').getAll()
          const versions = tx.objectStore('versions').getAll()
          const outlines = tx.objectStore('outlines').getAll()
          tx.oncomplete = () => {
            db.close()
            const piece = pieces.result.find((p: { kind: string }) => p.kind === 'book') as {
              sections: { sectionId: string; title: string }[]
              left?: Record<string, { how: string }>
            }
            const text = (id: string) => (working.result as { sectionId: string; content: string }[]).find((w) => w.sectionId === id)?.content ?? ''
            done({
              chapters: piece.sections.map((s) => ({ title: s.title, text: text(s.sectionId) })),
              outlines: (outlines.result as { seq: number; sections: { title: string }[] }[])
                .sort((a, b) => a.seq - b.seq)
                .map((o) => o.sections.map((s) => s.title)),
              left: Object.values(piece.left ?? {}).map((l) => l.how),
              versions: (versions.result as { content: string }[]).map((v) => v.content),
            })
          }
        }
      }),
  )

const chapters = (page: Page) => expect.poll(async () => (await stored(page)).chapters, { timeout: 15000 })

/**
 * The caret at the very start of the text, as a tap or Home would put it, or `chars` into its first words. Tried until
 * it stays: the editor, just given the focus or just typed in, can put its own caret back a moment later.
 */
async function caretAtStart(page: Page, chars = 0) {
  await page.locator('.body').focus()
  await expect(async () => {
    const stays = await page.evaluate(async (chars) => {
      const body = document.querySelector('.body')!
      const first = document.createTreeWalker(body, NodeFilter.SHOW_TEXT).nextNode() ?? body.firstElementChild!
      getSelection()!.setBaseAndExtent(first, chars, first, chars)
      // Reported at once, so the editor reads it now.
      document.dispatchEvent(new Event('selectionchange'))
      await new Promise((done) => setTimeout(done, 60))
      const now = getSelection()!
      if (!now.isCollapsed || !now.focusNode || !body.contains(now.focusNode)) return false
      const before = document.createRange()
      before.setStart(body, 0)
      before.setEnd(now.focusNode, now.focusOffset)
      return before.toString().length === chars
    }, chars)
    expect(stays).toBe(true)
  }).toPass({ timeout: 5000, intervals: [0] })
}

/** Which position the caret is at in its paragraph, and that paragraph's words. */
const caret = (page: Page) =>
  page.evaluate(() => {
    const s = getSelection()!
    const range = document.createRange()
    const node = s.anchorNode!
    const block = (node instanceof Element ? node : node.parentElement!).closest('p, blockquote')!
    range.selectNodeContents(block)
    range.setEnd(node, s.anchorOffset)
    return { before: range.toString(), text: block.textContent }
  })

/**
 * Backspace going down in the text where nothing can be edited, as the page hears it. Not a real press: with no field
 * to take it, the test WebKit goes back a page, and what is checked would be that, not whether anything joined.
 */
const backspaceIn = (page: Page, text: string) =>
  page.locator(text).evaluate((el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', bubbles: true, cancelable: true })))

/** A phone's keyboard says nothing of a key being let go: there a pause is what makes a press a new one. */
async function letGo(page: Page) {
  await page.keyboard.up('Backspace')
  if (await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) await page.waitForTimeout(1100)
}

async function lookBack(page: Page) {
  await openTools(page)
  await page.getByRole('button', { name: 'Time Machine' }).click()
  await expect(machine(page)).toBeVisible()
  await expect(machine(page).locator('.moment-name, .moment-note').first()).not.toHaveText('Finding your moments…')
}

test('Backspace at the very start of a chapter’s text puts it onto the end of the one before, the caret at the join, and only a screen reader is told', async ({
  page,
}) => {
  await importBook(page)
  await goTo(page, 'Two')
  await caretAtStart(page)
  await page.keyboard.press('Backspace')

  await expect(page.locator('.title')).toHaveText('One')
  await expect(page.locator('.body')).toBeFocused()
  // Its title first, as a plain paragraph, then its words as they were: the pull quote, the italic and the bold.
  await expect(page.locator('.body > *')).toHaveText(['First chapter.', 'Two', 'Salt on the windows.', 'Second, and last.'])
  await expect(page.locator('.body > blockquote em')).toHaveText('windows')
  await expect(page.locator('.body > p strong')).toHaveText('last')
  await chapters(page).toEqual([
    { title: 'One', text: `First chapter.\n\nTwo\n\n${TWO}` },
    { title: 'Three', text: 'Third.' },
  ])
  expect(await caret(page)).toEqual({ before: 'First chapter.', text: 'First chapter.' })
  expect((await stored(page)).left).toEqual(['joined'])

  await expect(page.locator('.page-screen > [aria-live]')).toHaveText(SAID)
  await expect(page.locator('.line')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)

  // The writer goes on writing there.
  await page.keyboard.type(' And on.')
  await saved(page, 'First chapter. And on.\n\nTwo')
  await page.reload()
  await expect(page.locator('.body > *')).toHaveText(['First chapter. And on.', 'Two', 'Salt on the windows.', 'Second, and last.'])
})

test('on a phone the keyboard stays up through the join', async ({ page }) => {
  test.skip(onDesktop(page), 'a phone’s keyboard')
  await importBook(page)
  await goTo(page, 'Two')
  await page.locator('.body').focus()
  await page.setViewportSize({ width: 390, height: 500 })
  await expect(page.locator('.writing-bar')).toBeVisible()
  await caretAtStart(page)
  await page.keyboard.press('Backspace')
  await expect(page.locator('.title')).toHaveText('One')
  await expect(page.locator('.body')).toBeFocused()
  await expect(page.locator('.writing-bar')).toBeVisible()
  expect((await caret(page)).before).toBe('First chapter.')
})

test('the Time Machine, from any chapter, has the moment from just before, with the chapter removed since', async ({ page }) => {
  await importBook(page)
  await goTo(page, 'Two')
  await caretAtStart(page)
  await page.keyboard.press('Backspace')
  await expect(page.locator('.title')).toHaveText('One')
  await chapters(page).toHaveLength(2)

  for (const [name, words] of [
    ['One', 'First chapter.'],
    ['Three', 'Third.'],
  ] as const) {
    await goTo(page, name)
    await lookBack(page)
    // It opens just before the join: this chapter as it was then, and Two still in the book.
    await expect(machine(page).locator('.body')).toHaveText(words)
    if (!onDesktop(page)) await machine(page).locator('.running-control').click()
    await expect(rows(page)).toHaveText([/^One/, /^Two\s*removed since$/, /^Three/])
    // Backspace joins nothing there: the book as it is now still has the chapter this one would go onto.
    await backspaceIn(page, '.time-machine .body')
    await page.waitForTimeout(300)
    await expect(machine(page)).toBeVisible()
    expect((await stored(page)).chapters.map((c) => c.title)).toEqual(['One', 'Three'])
    await rows(page).nth(1).click()
    await expect(tape(page)).toBeVisible()
    await expect(machine(page).locator('.body > *')).toHaveText(['Salt on the windows.', 'Second, and last.'])
    await expect(machine(page).getByRole('button', { name: 'Bring chapter back' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(machine(page)).toHaveCount(0)
  }
  expect((await stored(page)).chapters.map((c) => c.title)).toEqual(['One', 'Three'])
})

test('holding Backspace stops at the start of the chapter, only a new press joins, and held on it deletes nothing in the chapter before', async ({ page }) => {
  await importBook(page, '# One\n\nFirst chapter.\n\n# Two\n\nSecond.\n')
  await goTo(page, 'Two')
  await caretAtStart(page, 3)
  for (let i = 0; i < 12; i++) await page.keyboard.down('Backspace')
  await expect(page.locator('.body')).toHaveText('ond.')
  await expect(page.locator('.title')).toHaveText('Two')
  await saved(page, 'ond.')
  expect((await stored(page)).chapters.map((c) => c.title)).toEqual(['One', 'Two'])
  await letGo(page)

  // A new press joins. Held on, while the join runs and once the chapter before is open, it deletes nothing.
  for (let i = 0; i < 4; i++) await page.keyboard.down('Backspace')
  await expect(page.locator('.title')).toHaveText('One')
  await expect(page.locator('.body')).toBeFocused()
  for (let i = 0; i < 12; i++) await page.keyboard.down('Backspace')
  await expect(page.locator('.body > *')).toHaveText(['First chapter.', 'Two', 'ond.'])
  await letGo(page)

  // Let go, it is the writer's key again.
  await page.keyboard.press('Backspace')
  await expect(page.locator('.body > *')).toHaveText(['First chapter', 'Two', 'ond.'])
  await chapters(page).toEqual([{ title: 'One', text: 'First chapter\n\nTwo\n\nond.' }])
})

test('Backspace first takes back a formatting rule just applied, and joins nothing', async ({ page }) => {
  await importBook(page, '# One\n\nFirst chapter.\n\n# Two\n\nSecond.\n')
  await goTo(page, 'Two')
  await caretAtStart(page)
  await page.keyboard.type('> ')
  await expect(page.locator('.body > blockquote')).toHaveText('Second.')
  await page.keyboard.press('Backspace')
  await expect(page.locator('.body > p')).toHaveText('> Second.')
  await expect(page.locator('.title')).toHaveText('Two')
  await saved(page, '> Second.')
  expect((await stored(page)).chapters.map((c) => c.title)).toEqual(['One', 'Two'])
})

test('nothing new at the start of the first chapter, in a title, or with words selected', async ({ page }) => {
  await importBook(page)
  const before = await stored(page)
  await caretAtStart(page)
  await page.keyboard.press('Backspace')
  await expect(page.locator('.body')).toHaveText('First chapter.')

  await goTo(page, 'Two')
  await page.locator('.title').focus()
  await page.evaluate(() => {
    const title = document.querySelector('.title')!
    getSelection()!.setBaseAndExtent(title.firstChild!, 0, title.firstChild!, 0)
  })
  await page.keyboard.press('Backspace')
  await expect(page.locator('.title')).toHaveText('Two')
  await expect(page.locator('.title')).toBeFocused()
  expect((await stored(page)).chapters).toEqual(before.chapters)

  // Words selected from the very start: they go, as ever, and the chapter stays.
  await page.locator('.body').focus()
  await page.evaluate(() => {
    const first = document.createTreeWalker(document.querySelector('.body')!, NodeFilter.SHOW_TEXT).nextNode()!
    getSelection()!.setBaseAndExtent(first, 0, first, 5)
    document.dispatchEvent(new Event('selectionchange'))
  })
  await page.keyboard.press('Backspace')
  await expect(page.locator('.body > blockquote')).toHaveText('on the windows.')
  await expect(page.locator('.title')).toHaveText('Two')
  await saved(page, '> on the *windows*.')
  expect((await stored(page)).chapters.map((c) => c.title)).toEqual(['One', 'Two', 'Three'])
})

test('nothing new at the start of an essay', async ({ page }) => {
  await page.goto('./')
  await page.locator('.start.essay').click()
  await expect(page.locator('.title')).toBeFocused()
  await page.keyboard.type('An essay')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Its words.')
  await saved(page, 'Its words.')
  await caretAtStart(page)
  await page.keyboard.press('Backspace')
  await page.keyboard.type('Still ')
  await expect(page.locator('.body')).toHaveText('Still Its words.')
  await expect(page.locator('.title')).toHaveText('An essay')
})

test('nothing new at the start of a day', async ({ page }) => {
  await page.goto('./')
  await page.locator('.start.journal').click()
  await expect(page.locator('.book-title')).toBeFocused()
  await page.locator('.body').focus()
  await page.keyboard.type('Today’s words.')
  await saved(page, 'Today’s words.')
  await caretAtStart(page)
  await page.keyboard.press('Backspace')
  await page.keyboard.type('Still ')
  await expect(page.locator('.body')).toHaveText('Still Today’s words.')
})

test('a window that is not writing joins nothing', async ({ page, context }) => {
  await importBook(page)
  await goTo(page, 'Two')
  const second = await context.newPage()
  await second.goto(page.url())
  await expect(second.getByRole('status').filter({ hasText: 'Open in another window' })).toBeVisible()
  await expect(second.locator('.title')).toHaveText('Two')
  await second.locator('.body > blockquote').click()
  await backspaceIn(second, '.body')
  await second.waitForTimeout(500)
  await expect(second.locator('.title')).toHaveText('Two')
  await expect(second.locator('.body > *')).toHaveText(['Salt on the windows.', 'Second, and last.'])
  expect((await stored(page)).chapters.map((c) => c.title)).toEqual(['One', 'Two', 'Three'])
})

test('an empty chapter joins with nothing added', async ({ page }) => {
  await importBook(page)
  await goTo(page, 'Two')
  await page.locator('.title').focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await page.locator('.body').focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await chapters(page).toEqual([
    { title: 'One', text: 'First chapter.' },
    { title: '', text: '' },
    { title: 'Three', text: 'Third.' },
  ])
  await letGo(page)
  await page.keyboard.press('Backspace')
  await expect(page.locator('.title')).toHaveText('One')
  await expect(page.locator('.body > *')).toHaveText(['First chapter.'])
  await chapters(page).toEqual([
    { title: 'One', text: 'First chapter.' },
    { title: 'Three', text: 'Third.' },
  ])
  expect((await stored(page)).left).toEqual(['joined'])
})

test('a new chapter never stored just opens the chapter before, the caret at its end, and leaves no moment', async ({ page }) => {
  await importBook(page)
  const before = await stored(page)
  await openContents(page)
  await page.getByRole('button', { name: '+ New chapter' }).click()
  await expect(page.locator('.title')).toBeFocused()
  await expect(page.locator('.title')).toHaveText('')
  await page.keyboard.press('Enter')
  await expect(page.locator('.body')).toBeFocused()
  await page.keyboard.press('Backspace')

  await expect(page.locator('.title')).toHaveText('Three')
  await expect(page.locator('.body')).toBeFocused()
  expect(await caret(page)).toEqual({ before: 'Third.', text: 'Third.' })
  await expect(page.locator('.page-screen > [aria-live]')).not.toHaveText(SAID)
  await page.keyboard.type(' More.')
  await saved(page, 'Third. More.')
  const after = await stored(page)
  expect(after.chapters.map((c) => c.title)).toEqual(['One', 'Two', 'Three'])
  // Whatever moments leaving a page takes, none is of a book without a chapter, and nothing left it.
  expect(before.outlines).toEqual([])
  for (const outline of after.outlines) expect(outline).toEqual(['One', 'Two', 'Three'])
  expect(after.left).toEqual([])
  expect(after.versions.sort()).toEqual(['First chapter.', 'Third.', TWO].sort())
})

test('keys typed while it runs take no stored word from either chapter; the keys themselves may be dropped', async ({ page }) => {
  await importBook(page)
  await goTo(page, 'Two')
  await caretToEnd(page)
  await page.keyboard.type(' Typed.')
  await caretAtStart(page)
  // Not stored yet: the join stores it first.
  await page.keyboard.press('Backspace')
  await page.keyboard.type('More')
  await expect(page.locator('.title')).toHaveText('One')
  await expect(page.locator('.body')).toBeFocused()
  await chapters(page).toHaveLength(2)
  const shown = await page.locator('.body > *').allInnerTexts()
  expect(shown.join(' ')).toContain('First chapter.')
  expect(shown.slice(-3)).toEqual(['Two', 'Salt on the windows.', 'Second, and last. Typed.'])

  await caretToEnd(page)
  await page.keyboard.type('!')
  await saved(page, 'Second, and **last**. Typed.!')
  await page.reload()
  await expect(page.locator('.body > *')).toHaveText([...shown.slice(0, -1), 'Second, and last. Typed.!'])
})

test('if the join cannot be stored, everything stays as it was', async ({ page }) => {
  await importBook(page)
  await goTo(page, 'Two')
  const before = await stored(page)
  await page.evaluate(() => {
    ;(window as unknown as { __put: unknown }).__put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('The disk is full.', 'QuotaExceededError')
    }
  })
  await caretAtStart(page)
  await page.keyboard.press('Backspace')
  await expect(page.getByRole('alert')).toContainText("Can't save right now")
  await expect(page.locator('.title')).toHaveText('Two')
  await expect(page.locator('.body > *')).toHaveText(['Salt on the windows.', 'Second, and last.'])
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = (window as unknown as { __put: typeof IDBObjectStore.prototype.put }).__put
  })
  expect((await stored(page)).chapters).toEqual(before.chapters)
})

test.describe('an Android keyboard, which sends no Backspace key', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' })

  /** What the keyboard does send: that words are to go, backward. At the start of the text nothing goes. */
  const backspace = (page: Page) =>
    page
      .locator('.body')
      .evaluate((body) => body.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true })))

  test('joins at the start of the text, and a key held on deletes nothing in the chapter before', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Android’s browser is Chromium.')
    await importBook(page, '# One\n\nFirst chapter.\n\n# Two\n\nSecond.\n')
    await goTo(page, 'Two')
    await caretAtStart(page)
    await backspace(page)
    await expect(page.locator('.title')).toHaveText('One')
    await expect(page.locator('.body')).toBeFocused()
    await chapters(page).toEqual([{ title: 'One', text: 'First chapter.\n\nTwo\n\nSecond.' }])
    // The key goes on repeating: the editor stands a Backspace in for each, and none deletes.
    for (let i = 0; i < 6; i++) {
      await backspace(page)
      await page.waitForTimeout(100)
    }
    await expect(page.locator('.body > *')).toHaveText(['First chapter.', 'Two', 'Second.'])
    // After a pause it is a new press.
    await page.waitForTimeout(1100)
    await backspace(page)
    await expect(page.locator('.body > *')).toHaveText(['First chapter', 'Two', 'Second.'])
  })

  test('held from inside the text, it stops at the start and joins nothing', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Android’s browser is Chromium.')
    await importBook(page, '# One\n\nFirst chapter.\n\n# Two\n\nSecond.\n')
    await goTo(page, 'Two')
    await caretAtStart(page)
    await page.keyboard.type('ab')
    await expect(page.locator('.body')).toHaveText('abSecond.')
    // Words going, as the keyboard's repeat sends them, then the same key still down at the start.
    for (let i = 0; i < 2; i++) await page.keyboard.press('Backspace')
    await expect(page.locator('.body')).toHaveText('Second.')
    for (let i = 0; i < 6; i++) {
      await backspace(page)
      await page.waitForTimeout(100)
    }
    await expect(page.locator('.title')).toHaveText('Two')
    await expect(page.locator('.body')).toHaveText('Second.')
    expect((await stored(page)).chapters.map((c) => c.title)).toEqual(['One', 'Two'])
  })
})
