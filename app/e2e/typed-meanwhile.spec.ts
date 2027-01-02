import { expect, type Page, test } from '@playwright/test'
import { caretToEnd, saved } from './helpers'
import { seedBook } from './seeded'

// Letters typed while a chapter is split or joined are kept, and stand where the caret lands (#212). The split or join
// waits on three things in turn: the page's own save, words another page put aside, and the last storage step. Each
// is held here, and then let go or refused.
const onDesktop = (page: Page) => page.viewportSize()!.width >= 700

type Step = 'save' | 'waiting' | 'last'

interface Gate {
  /** The next thing the app asks of storage at this step hangs, with all that follow. */
  hold?: Step | undefined
  hung?: IDBOpenDBRequest | undefined
  /** The browser has opened it: only then can it be let go, or the app would be answered with nothing. */
  opened?: boolean
}
type WithGate = Window & { gate: Gate }

/**
 * Storage hangs before a transaction starts, as when the connection has dropped and opening it again takes for ever.
 * Which step the app is at is told by what is put aside: words another page left, then this page's own, then nothing.
 */
test.beforeEach(({ context }) =>
  context.addInitScript(() => {
    const gate: Gate = {}
    ;(window as unknown as WithGate).gate = gate
    const { transaction } = IDBDatabase.prototype
    const { open } = IDBFactory.prototype
    const step = (): Step => {
      const aside = Object.keys(localStorage).filter((key) => key.startsWith('elbowpatch.unsaved.'))
      if (aside.some((key) => key.endsWith('.gone'))) return 'waiting'
      return aside.length > 0 ? 'save' : 'last'
    }
    IDBDatabase.prototype.transaction = function (...args) {
      if (gate.hold !== step()) return transaction.apply(this, args)
      gate.hold = undefined
      IDBFactory.prototype.open = function (...name) {
        IDBFactory.prototype.open = open
        const request = open.apply(this, name)
        // It has opened, and does not say so until it is let go.
        request.addEventListener('success', (e) => {
          if (!e.isTrusted) return
          e.stopImmediatePropagation()
          gate.opened = true
        })
        gate.hung = request
        return request
      }
      throw new DOMException('The connection is gone.', 'InvalidStateError')
    }
  }),
)

const hold = (page: Page, step: Step) =>
  page.evaluate((step) => {
    ;(window as unknown as WithGate).gate.hold = step
  }, step)
const hangs = (page: Page) => page.waitForFunction(() => (window as unknown as WithGate).gate.opened === true)
const end = (how: 'success' | 'error') => (page: Page) =>
  page.evaluate((how) => {
    const { gate } = window as unknown as WithGate
    const hung = gate.hung!
    gate.hung = undefined
    hung.dispatchEvent(new Event(how))
  }, how)
const land = end('success')
const refuse = end('error')

const CHAPTERS = [
  { title: 'One', text: 'First chapter.' },
  { title: 'Two', text: 'Second para.\n\nThird para.' },
]

async function openBook(page: Page) {
  await seedBook(page, { chapters: CHAPTERS, place: { chapter: 1, paragraph: 0 } })
  await page.goto('./#/p/book')
  await expect(page.locator('.title')).toHaveText('Two')
  await expect(page.locator('.body')).toHaveAttribute('contenteditable', 'true')
  if (onDesktop(page)) return
  // On a phone, the keyboard up: the page's height falls, and the writing bar stands.
  await page.locator('.body').focus()
  await page.setViewportSize({ width: 390, height: 500 })
  await expect(page.locator('.writing-bar')).toBeVisible()
}

/** Words for a chapter that a window long gone put aside, written from a text that is not the stored one. */
const leftAside = (page: Page, sectionId: string): Promise<void> =>
  page.evaluate(
    (sectionId) =>
      new Promise<void>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const found = open.result.transaction('pieces').objectStore('pieces').get('book')
          found.onsuccess = () => {
            open.result.close()
            const entry = { piece: found.result, pieceId: 'book', sectionId, name: 'x.md', markdown: 'Left by another page.', title: null, titles: {} }
            localStorage.setItem(
              `elbowpatch.unsaved.${sectionId}.gone`,
              JSON.stringify({ ...entry, from: [{ print: 'another' }], at: Date.now(), page: 'gone' }),
            )
            done()
          }
        }
      }),
    sectionId,
  )

/** The caret just before `words` in the text, or just after them; `select` selects them. Tried until it stays. */
async function caretAt(page: Page, words: string, where: 'before' | 'after' | 'select' = 'before') {
  await page.locator('.body').focus()
  await expect(async () => {
    const stays = await page.evaluate(
      async ({ words, where }) => {
        const body = document.querySelector('.body')!
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = node.textContent!.indexOf(words)
          if (at < 0) continue
          const from = where === 'after' ? at + words.length : at
          const to = where === 'before' ? at : at + words.length
          getSelection()!.setBaseAndExtent(node, from, node, to)
          // Reported at once, so the editor reads it now.
          document.dispatchEvent(new Event('selectionchange'))
          await new Promise((done) => setTimeout(done, 60))
          const now = getSelection()!
          return now.anchorNode === node && now.anchorOffset === from && now.focusOffset === to
        }
        return false
      },
      { words, where },
    )
    expect(stays).toBe(true)
  }).toPass({ timeout: 5000, intervals: [0] })
}

const chapters = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ title: string; text: string }[]>((done) => {
        const open = indexedDB.open('elbowpatch')
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction(['pieces', 'working'])
          const piece = tx.objectStore('pieces').get('book')
          const working = tx.objectStore('working').getAll()
          tx.oncomplete = () => {
            db.close()
            const text = (id: string) => (working.result as { sectionId: string; content: string }[]).find((w) => w.sectionId === id)?.content ?? ''
            done((piece.result.sections as { sectionId: string; title: string }[]).map((s) => ({ title: s.title, text: text(s.sectionId) })))
          }
        }
      }),
  )
const stored = (page: Page) => expect.poll(() => chapters(page), { timeout: 15000 })

const paragraphs = (page: Page) => page.locator('.body > *')

/** What is typed while it runs: letters and a space, a letter taken back, and for the text a Return. */
async function typeOn(page: Page, into: 'text' | 'title') {
  await page.keyboard.type('On itx')
  await page.keyboard.press('Backspace')
  if (into === 'title') return
  await page.keyboard.press('Enter')
  await page.keyboard.type('Next')
}

interface Way {
  /** Puts the caret where it starts, and starts it. */
  start(page: Page): Promise<void>
  /** Done: what the page shows and the book holds, with the letters in. `typed`: words were typed just before it. */
  done(page: Page, typed: boolean): Promise<void>
  /** Refused: the same, in the chapter that stays. */
  refused(page: Page, typed: boolean): Promise<void>
  /** The chapter words are left aside for. */
  aside: string
  into: 'text' | 'title'
}

const END = 'Third para.'
const TYPED = ' Typed.'
const end2 = (typed: boolean): string => (typed ? END + TYPED : END)

const ways: Record<string, Way> = {
  'a join': {
    aside: 'ch0',
    into: 'text',
    async start(page) {
      await caretAt(page, 'Second para.')
      await page.keyboard.press('Backspace')
    },
    async done(page, typed) {
      await expect(page.locator('.title')).toHaveText('One')
      await expect(paragraphs(page)).toHaveText(['First chapter.On it', 'Next', 'Two', 'Second para.', end2(typed)])
      await expect(page.locator('.body')).toBeFocused()
      // What is typed next goes on from them.
      await page.keyboard.type('!')
      await expect(paragraphs(page).nth(1)).toHaveText('Next!')
      await stored(page).toEqual([{ title: 'One', text: `First chapter.On it\n\nNext!\n\nTwo\n\nSecond para.\n\n${end2(typed)}` }])
    },
    async refused(page, typed) {
      await expect(paragraphs(page)).toHaveText(['On it', 'NextSecond para.', end2(typed)])
      await expect(page.locator('.title')).toHaveText('Two')
      await expect(page.locator('.body')).toBeFocused()
      await page.keyboard.type('!')
      await expect(paragraphs(page).nth(1)).toHaveText('Next!Second para.')
      await stored(page).toEqual([CHAPTERS[0], { title: 'Two', text: `On it\n\nNext!Second para.\n\n${end2(typed)}` }])
    },
  },
  'a split with §': {
    aside: 'ch1',
    into: 'title',
    async start(page) {
      // § wherever this screen has it: the selection menu on desktop, the writing bar on a phone.
      if (onDesktop(page)) {
        await caretAt(page, 'Third', 'select')
        await page.locator('.selection-menu').getByRole('button', { name: 'Start chapter here' }).click()
      } else {
        await caretAt(page, 'Third')
        await page.locator('.writing-bar').getByRole('button', { name: 'New chapter' }).click()
      }
    },
    async done(page, typed) {
      await expect(page.locator('.title')).toHaveText('On it')
      await expect(page.locator('.title')).toBeFocused()
      await expect(paragraphs(page)).toHaveText([end2(typed)])
      await page.keyboard.type('!')
      await expect(page.locator('.title')).toHaveText('On it!')
      await stored(page).toEqual([CHAPTERS[0], { title: 'Two', text: 'Second para.' }, { title: 'On it!', text: end2(typed) }])
    },
    async refused(page, typed) {
      // At the point the chapter would have started, and no word selected there goes.
      await expect(paragraphs(page)).toHaveText(['Second para.', `On it${end2(typed)}`])
      await expect(page.locator('.title')).toHaveText('Two')
      await expect(page.locator('.body')).toBeFocused()
      await page.keyboard.type('!')
      await expect(paragraphs(page).nth(1)).toHaveText(`On it!${end2(typed)}`)
      await stored(page).toEqual([CHAPTERS[0], { title: 'Two', text: `Second para.\n\nOn it!${end2(typed)}` }])
    },
  },
  'a split with #': {
    aside: 'ch1',
    into: 'title',
    async start(page) {
      await caretAt(page, 'Second para.', 'after')
      await page.keyboard.press('Enter')
      await page.keyboard.type('# ')
    },
    async done(page, typed) {
      await expect(page.locator('.title')).toHaveText('On it')
      await expect(page.locator('.title')).toBeFocused()
      await expect(paragraphs(page)).toHaveText([end2(typed)])
      await page.keyboard.type('!')
      await expect(page.locator('.title')).toHaveText('On it!')
      await stored(page).toEqual([CHAPTERS[0], { title: 'Two', text: 'Second para.' }, { title: 'On it!', text: end2(typed) }])
    },
    async refused(page, typed) {
      await expect(paragraphs(page)).toHaveText(['Second para.', '# On it', end2(typed)])
      await expect(page.locator('.title')).toHaveText('Two')
      await expect(page.locator('.body')).toBeFocused()
      await page.keyboard.type('!')
      await expect(paragraphs(page).nth(1)).toHaveText('# On it!')
      await stored(page).toEqual([CHAPTERS[0], { title: 'Two', text: `Second para.\n\n\\# On it!\n\n${end2(typed)}` }])
    },
  },
}

for (const [name, way] of Object.entries(ways)) {
  for (const step of ['save', 'waiting', 'last'] as const) {
    test.describe(`letters typed during ${name}, held at ${step === 'save' ? 'the save' : step === 'waiting' ? 'the words waiting' : 'the last storage step'}`, () => {
      /** Up to where storage hangs, with the letters typed behind it. */
      async function upTo(page: Page) {
        await openBook(page)
        if (step === 'waiting') await leftAside(page, way.aside)
        if (step === 'save') {
          // Not stored yet: it stores them first.
          await caretToEnd(page)
          await page.keyboard.type(TYPED)
        }
        await hold(page, step)
        await way.start(page)
        await typeOn(page, way.into)
        await hangs(page)
        // The text itself has taken no change.
        await expect(page.locator('.title')).toHaveText('Two')
        await expect(page.locator('.body')).not.toContainText('On it')
      }

      test('are kept where the caret lands', async ({ page }) => {
        await upTo(page)
        await land(page)
        await way.done(page, step === 'save')
      })

      test('are kept where the caret was, when it is refused', async ({ page }) => {
        await upTo(page)
        await refuse(page)
        await way.refused(page, step === 'save')
      })
    })
  }
}

test('typing # The ferry without a pause gives the title The ferry, and Return goes on to the text', async ({ page }) => {
  await openBook(page)
  await caretAt(page, 'Second para.', 'after')
  await page.keyboard.press('Enter')
  await page.keyboard.type('# The ferry')
  await page.keyboard.press('Enter')
  await page.keyboard.type('At seven. ')
  await expect(page.locator('.title')).toHaveText('The ferry')
  await expect(paragraphs(page)).toHaveText(['At seven. Third para.'])
  await stored(page).toEqual([CHAPTERS[0], { title: 'Two', text: 'Second para.' }, { title: 'The ferry', text: 'At seven. Third para.' }])
})

test('a title the # line gave comes first, and the letters after it', async ({ page }) => {
  await openBook(page)
  await caretAt(page, 'Third para.')
  await hold(page, 'last')
  // The line's own words are there as `# ` is typed: they are the title.
  await page.keyboard.type('#')
  await page.keyboard.type(' ')
  await page.keyboard.type('!')
  await hangs(page)
  await land(page)
  await expect(page.locator('.title')).toHaveText('Third para.!')
  await expect(page.locator('.title')).toBeFocused()
})

test('letters typed as the new page opens are neither lost, doubled nor out of order', async ({ page }) => {
  await openBook(page)
  await caretAt(page, 'Second para.')
  await page.keyboard.press('Backspace')
  const typed = 'abcdefghijklmnopqrstuvwxyz0123456789'
  await page.keyboard.type(typed, { delay: 5 })
  await expect(page.locator('.title')).toHaveText('One')
  await expect(paragraphs(page).first()).toHaveText(`First chapter.${typed}`)
})

test('after undoing a split, they stand at the join', async ({ page }) => {
  await openBook(page)
  await way('a split with §').start(page)
  await expect(page.locator('.title')).toBeFocused()
  await expect(page.locator('.title')).toHaveText('')
  await stored(page).toHaveLength(3)
  await hold(page, 'last')
  await page.keyboard.press('ControlOrMeta+z')
  await typeOn(page, 'text')
  await hangs(page)
  await land(page)
  await expect(page.locator('.title')).toHaveText('Two')
  await expect(paragraphs(page)).toHaveText(['Second para.On it', 'Next', 'Third para.'])
  await expect(page.locator('.body')).toBeFocused()
  await stored(page).toEqual([CHAPTERS[0], { title: 'Two', text: 'Second para.On it\n\nNext\n\nThird para.' }])
})

test('when undoing a split is refused, they stand in the title, where the caret was', async ({ page }) => {
  await openBook(page)
  await way('a split with §').start(page)
  await expect(page.locator('.title')).toBeFocused()
  await stored(page).toHaveLength(3)
  await hold(page, 'last')
  await page.keyboard.press('ControlOrMeta+z')
  await typeOn(page, 'title')
  await hangs(page)
  await refuse(page)
  await expect(page.locator('.title')).toHaveText('On it')
  await expect(page.locator('.title')).toBeFocused()
  await stored(page).toEqual([CHAPTERS[0], { title: 'Two', text: 'Second para.' }, { title: 'On it', text: 'Third para.' }])
})

test('undo takes them back first, as typing in the place they stand', async ({ page }) => {
  await openBook(page)
  await hold(page, 'last')
  await way('a join').start(page)
  await page.keyboard.type('On it')
  await hangs(page)
  await land(page)
  await expect(paragraphs(page).first()).toHaveText('First chapter.On it')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(paragraphs(page)).toHaveText(['First chapter.', 'Two', 'Second para.', 'Third para.'])
  await expect(page.locator('.title')).toHaveText('One')
  await stored(page).toEqual([{ title: 'One', text: 'First chapter.\n\nTwo\n\nSecond para.\n\nThird para.' }])
})

test('a shortcut pressed meanwhile does nothing, and no pasted word goes in', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'the test WebKit gives a page no clipboard to read')
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {})
  await openBook(page)
  await page.evaluate(() => navigator.clipboard.writeText('Pasted.'))
  await hold(page, 'last')
  await way('a join').start(page)
  await page.keyboard.press('ControlOrMeta+b')
  await page.keyboard.press('ControlOrMeta+v')
  await page.keyboard.type('On')
  await hangs(page)
  await land(page)
  await expect(paragraphs(page)).toHaveText(['First chapter.On', 'Two', 'Second para.', 'Third para.'])
  await expect(page.locator('.body strong')).toHaveCount(0)
})

test('a keyboard that composes words, or sends no key events, has its letters kept too, however long it takes', async ({ page }) => {
  await openBook(page)
  await hold(page, 'last')
  await way('a join').start(page)
  await hangs(page)
  // No key goes down: the words arrive whole, as from a keyboard that composes them or from dictation.
  await page.keyboard.insertText('かな')
  // Longer than the keyboard was held up before.
  await page.waitForTimeout(2000)
  await page.keyboard.insertText(' on')
  // A field still has the focus, so a phone's keyboard is still up.
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('TEXTAREA')
  await land(page)
  await expect(paragraphs(page).first()).toHaveText('First chapter.かな on')
  await expect(page.locator('.body')).toBeFocused()
  if (!onDesktop(page)) await expect(page.locator('.writing-bar')).toBeVisible()
  await saved(page, 'First chapter.かな on')
})

function way(name: keyof typeof ways): Way {
  return ways[name]!
}
