import { expect, type Page, test } from '@playwright/test'
import manifest from '../package.json' with { type: 'json' }
import { lastPiece, openTools, pieceNamed, saved, savedName, write } from './helpers'

async function essay(page: Page, title: string, text: string) {
  await page.goto('./#/')
  if (await page.locator('.start.essay').count()) await page.locator('.start.essay').click()
  else {
    await write(page, 'Essay')
  }
  await expect(page.locator('.title')).toBeFocused()
  await page.keyboard.type(title)
  await page.keyboard.press('Enter')
  await page.keyboard.type(text)
  await saved(page, text)
  await page.locator('.head .home').click()
  await expect(pieceNamed(page, title)).toBeVisible()
}

test('export everything, and bring it all back in another browser', async ({ page, browser }) => {
  await essay(page, 'Kept forever', 'First words.')
  await lastPiece(page).click()
  await page.locator('.body p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' More words.')
  await saved(page, 'More words.')
  await page.locator('.head .home').click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: /Export & import/ }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export Everything' }).click()
  const file = await download
  expect(savedName(file)).toMatch(/^Elbowpatch \d{1,2} \w+ \d{4}\.zip$/)
  await expect(page.getByText(/^Everything is in Elbowpatch .*\.zip\.$/)).toBeVisible()
  const path = await file.path()

  // A browser that has never seen this app.
  const other = await browser.newContext()
  const fresh = await other.newPage()
  await fresh.goto('./#/settings/export')
  await fresh.locator('input[type=file]').setInputFiles(path)
  await expect(fresh.getByText('1 piece added.')).toBeVisible()
  // Importing it again adds nothing: never overwrites, never doubles.
  await fresh.locator('input[type=file]').setInputFiles(path)
  await expect(fresh.getByText('0 pieces added. 1 was already here.')).toBeVisible()
  await fresh.goto('./#/')
  await pieceNamed(fresh, 'Kept forever').click()
  await expect(fresh.locator('.title')).toHaveText('Kept forever')
  await expect(fresh.locator('.body')).toContainText('First words. More words.')
  await other.close()
})

test('put away, undo; put away, bring back from Settings', async ({ page }) => {
  await essay(page, 'Going away', 'Still here.')
  await essay(page, 'Staying', 'Other.')
  const row = pieceNamed(page, 'Going away')
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Put away' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Put away for 30 days.' })).toBeVisible()
  await expect(row).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(row).toBeVisible()

  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Put away' }).click()
  await expect(row).toHaveCount(0)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('button', { name: /Put away 1 piece · the next goes in 30 days/ })).toBeVisible()
  await page.getByRole('button', { name: /Put away/ }).click()
  await expect(page.getByText('Essay · put away')).toBeVisible()
  await page.getByRole('button', { name: 'Bring back' }).click()
  await expect(page.getByText('Brought back to the library.')).toBeVisible()
  await expect(page.getByText('Nothing is put away.')).toBeVisible()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Library' }).click()
  await pieceNamed(page, 'Going away').click()
  await expect(page.locator('.body')).toContainText('Still here.')
})

test('a loose .md file comes in with its kind chosen first', async ({ page }) => {
  await page.goto('./#/settings/export')
  await page.locator('input[type=file]').setInputFiles(['e2e/fixtures/winter.md', 'e2e/fixtures/walk.md'])
  const sheet = page.getByRole('dialog', { name: 'Import' })
  await expect(sheet).toContainText('2 files')
  await expect(sheet.getByRole('radiogroup', { name: 'Kind of winter' }).getByRole('radio', { name: 'Book' })).toHaveAttribute('aria-checked', 'true')
  await expect(sheet.getByRole('radiogroup', { name: 'Kind of winter' }).getByRole('radio', { name: 'Journal' })).toHaveCount(0)
  await expect(sheet.getByRole('radiogroup', { name: 'Kind of On walking' }).getByRole('radio', { name: 'Essay' })).toHaveAttribute('aria-checked', 'true')
  await sheet.getByRole('button', { name: 'Import' }).click()
  await expect(page.getByText('2 pieces added.')).toBeVisible()
  await page.goto('./#/')
  await expect(pieceNamed(page, 'winter')).toContainText('2 chapters')
  await pieceNamed(page, 'On walking').click()
  await expect(page.locator('.body em')).toHaveText('short')
})

test('a put-away piece cannot be reopened with the Back button', async ({ page }) => {
  await essay(page, 'Gone for now', 'Hidden.')
  await essay(page, 'Here', 'Other.')
  await pieceNamed(page, 'Gone for now').click()
  await expect(page.locator('.title')).toHaveText('Gone for now')
  await page.locator('.head .home').click()
  // Another piece is opened after it, so Back passes through both.
  await pieceNamed(page, 'Here').click()
  await page.locator('.head .home').click()
  await pieceNamed(page, 'Gone for now').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Put away' }).click()
  await page.goBack()
  await page.goBack()
  await expect(page.locator('.library')).toBeVisible()
  await expect(page.locator('.title', { hasText: 'Gone for now' })).toHaveCount(0)
})

test('the only piece can be put away, brought back and renamed', async ({ page }) => {
  await essay(page, 'The only one', 'Alone.')
  await lastPiece(page).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Put away' }).click()
  await expect(page.locator('.empty-library')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(pieceNamed(page, 'The only one')).toBeVisible()
  await lastPiece(page).focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await expect(page.getByRole('textbox', { name: 'Title' })).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Renamed alone')
  await page.keyboard.press('Enter')
  await expect(lastPiece(page)).toContainText('Renamed alone')
})

test('the page button is a circle; text settings sit above the tools bar, or under their control on desktop', async ({ page }) => {
  await page.goto('./')
  await page.locator('.start.essay').click()
  await expect(page.locator('.title')).toBeFocused()
  await page.keyboard.type('Shapes')
  await openTools(page)
  await page.getByRole('button', { name: 'Text settings' }).click()
  const sheet = (await page.getByRole('dialog', { name: 'Text settings' }).boundingBox())!
  if (page.viewportSize()!.width < 700) {
    const bar = (await page.getByRole('toolbar', { name: 'Tools' }).boundingBox())!
    expect(sheet.y + sheet.height).toBeLessThanOrEqual(bar.y)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    const button = (await page.locator('.page-button').boundingBox())!
    expect(Math.round(button.width)).toBe(Math.round(button.height))
    return
  }
  const control = page.getByRole('button', { name: 'Text settings' })
  const c = (await control.boundingBox())!
  expect(sheet.y).toBeGreaterThanOrEqual(c.y + c.height)
  expect(Math.round(sheet.x + sheet.width)).toBe(Math.round(c.x + c.width))
  await expect(control).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(control).toBeFocused()
  await expect(control).toHaveAttribute('aria-pressed', 'false')
})

test('no storage warning; a quiet export reminder after 30 days without a copy', async ({ page }) => {
  await essay(page, 'Reminded', 'Words.')
  await expect(page.getByText(/lives only in this browser/)).toHaveCount(0)
  await expect(page.locator('.export-reminder')).toHaveCount(0)
  await page.evaluate(() => localStorage.setItem('elbowpatch.lastExport', String(Date.now() - 40 * 86_400_000)))
  await page.reload()
  await page.goto('./#/')
  const reminder = page.locator('.export-reminder')
  await expect(reminder).toContainText('Last exported 5 weeks ago')
  const download = page.waitForEvent('download')
  await reminder.getByRole('button', { name: 'Export' }).click()
  expect(savedName(await download)).toMatch(/^Elbowpatch .*\.zip$/)
  await expect(page.getByText(/^Everything is in Elbowpatch .*\.zip\.$/)).toBeVisible()
  await expect(reminder).toHaveCount(0)
})

test('Help opens from Settings, and says only what this screen can use', async ({ page }) => {
  await page.goto('./#/settings')
  await page.getByRole('button', { name: /^Help/ }).click()
  await expect(page.getByRole('heading', { name: 'Help', level: 1 })).toBeFocused()
  await expect(page.getByText('In this browser, on this device.')).toBeVisible()
  // The keys are for a keyboard: desktop only.
  const phone = (page.viewportSize()?.width ?? 0) < 700
  await expect(page.getByText('Turn the page')).toBeVisible({ visible: !phone })
  await expect(page.getByText('On an iPhone or iPad')).toHaveCount(0)
  await page.getByRole('link', { name: 'Export & import' }).click()
  await expect(page.getByRole('heading', { name: 'Export & import', level: 1 })).toBeVisible()
})

test("the library's About opens About & privacy, one step inside Settings", async ({ page }) => {
  await page.goto('./#/')
  await page.getByRole('link', { name: 'About', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'About & privacy', level: 1 })).toBeFocused()
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()
  await page.goBack()
  await page.getByRole('button', { name: 'Library' }).click()
  await expect(page.getByRole('link', { name: 'About', exact: true })).toBeVisible()
})

test('About & privacy opens at its top, however far down the list was', async ({ page }) => {
  // A window so short that the list itself scrolls: Settings stays open from one area to the next.
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 0, height: 240 })
  await page.goto('./#/settings')
  const view = page.locator('.settings')
  await view.evaluate((settings) => settings.scrollTo(0, settings.scrollHeight))
  const row = page.getByRole('button', { name: /^About & privacy/ })
  await row.scrollIntoViewIfNeeded()
  expect(await view.evaluate((settings) => settings.scrollTop)).toBeGreaterThan(0)
  await row.click()
  await expect(page.getByRole('heading', { name: 'About & privacy', level: 1 })).toBeFocused()
  expect(await view.evaluate((settings) => settings.scrollTop)).toBe(0)
})

test('About & privacy says what it promises, and only what is true here', async ({ page }) => {
  await page.goto('./#/settings/about')
  await expect(page.getByText('A quiet place to write journals, essays and books, for people who want to do the writing themselves.')).toBeVisible()
  for (const heading of ['Your writing', 'Privacy', 'No warranty', 'The project']) {
    await expect(page.getByRole('heading', { name: heading, level: 2 })).toBeVisible()
  }
  await expect(page.getByText('It stays on this device.', { exact: true })).toBeVisible()
  await expect(page.getByText('No cookies, no fingerprinting, no tracking in the editor.', { exact: true })).toBeVisible()
  await expect(page.getByText('Open source under the MIT License. The main copy runs on a best-effort basis, and anyone can host their own.')).toBeVisible()
  await expect(page.getByText('Set in Literata by TypeTogether and EB Garamond by Georg Duffner, both under the SIL Open Font License.')).toBeVisible()
  // Neither is true yet: nothing can be connected, and nothing counts visits.
  await expect(page.getByText('a place you connect')).toHaveCount(0)
  await expect(page.getByText('Visits to this site are counted')).toHaveCount(0)
  await expect(page.getByText('Elbowpatch is provided as-is, with no warranty. Export what matters:')).toBeVisible()
  await page.getByRole('link', { name: 'Export & import' }).click()
  await expect(page.getByRole('heading', { name: 'Export & import', level: 1 })).toBeVisible()
})

test('Settings shows the version in full, and About & privacy shows the same', async ({ page }) => {
  await page.goto('./#/settings')
  await expect(page.locator('.row-title')).toHaveText(['Export & import', 'Put away', 'About & privacy', 'Help'])
  const row = page.getByRole('button', { name: /^About & privacy/ })
  await expect(row.locator('.row-meta')).toHaveText(`Version ${manifest.version}`)
  await row.click()
  await expect(page.getByRole('heading', { name: 'About & privacy', level: 1 })).toBeFocused()
  await expect(page.getByText('Version', { exact: true }).locator('+ dd')).toHaveText(manifest.version)
})

test("Source in About & privacy opens the library's address in a new tab", async ({ page }) => {
  await page.goto('./#/')
  const address = await page.getByRole('link', { name: 'Source', exact: true }).getAttribute('href')
  expect(address).toBe('https://github.com/jonanderdev/elbowpatch')
  await page.goto('./#/settings/about')
  const source = page.getByRole('link', { name: 'GitHub' })
  await expect(source).toHaveAttribute('href', address ?? '')
  await expect(source).toHaveAttribute('target', '_blank')
  await expect(source).toHaveAttribute('rel', /\bnoopener\b/)
})

test('in Safari on an iPhone, Show me how lands on the Home Screen steps', async ({ browser }) => {
  const iphone = await browser.newContext({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    viewport: { width: 390, height: 844 },
  })
  const phone = await iphone.newPage()
  await phone.goto('./#/')
  await expect(phone.getByText('Write from your Home Screen and your words stay.')).toBeVisible()
  await phone.getByRole('link', { name: 'Show me how' }).click()
  await expect(phone.getByRole('heading', { name: 'On your Home Screen', level: 1 })).toBeVisible()
  await expect(phone.getByRole('listitem')).toHaveCount(4)
  await phone.getByRole('button', { name: 'Help' }).click()
  await expect(phone.getByText('On an iPhone or iPad')).toBeVisible()
  await expect(phone.getByText('Turn the page')).toBeHidden()
  await iphone.close()
})

test('on a phone, the scroll mark shows while a long list moves, and not when the app scrolls it', async ({ browser, browserName }) => {
  test.skip(browserName === 'firefox', 'Firefox has no mobile emulation.')
  const touch = await browser.newContext({ viewport: { width: 390, height: 500 }, hasTouch: true, isMobile: true })
  const phone = await touch.newPage()
  await phone.goto('./#/settings/about')
  const list = phone.locator('.settings')
  const mark = phone.locator('.scroll-mark-list')
  await expect(phone.getByRole('heading', { name: 'About & privacy', level: 1 })).toBeVisible()
  await expect(mark).toHaveCSS('opacity', '0')
  // The app's own scroll, as when an area opens at its top: no finger, no mark.
  await list.evaluate((el) => el.scrollTo(0, 80))
  await expect(list).toHaveJSProperty('scrollTop', 80)
  await expect(mark).not.toHaveAttribute('data-moving')
  // A finger moves the list: the mark shows, at the screen's edge, and goes when the list stops.
  await list.evaluate((el) => {
    el.dispatchEvent(new Event('touchmove'))
    el.scrollTo(0, 200)
  })
  await expect(mark).toHaveAttribute('data-moving')
  await expect(mark).toHaveCSS('opacity', '1')
  const box = (await mark.boundingBox())!
  expect(box.x + box.width).toBeCloseTo(390 - 10.5, 0)
  expect(box.y + box.height / 2).toBeCloseTo(250, 0)
  // The thumb has moved down the track with the scroll.
  const thumb = await mark.evaluate((el) => new DOMMatrix(getComputedStyle(el, '::before').transform).m42)
  expect(thumb).toBeGreaterThan(0)
  await expect(mark).not.toHaveAttribute('data-moving')
  // The library has it too, in the same place.
  await phone.setViewportSize({ width: 390, height: 300 })
  await phone.goto('./#/')
  const library = phone.locator('.library')
  await expect(library).toBeVisible()
  // The mark listens once the screen has painted, so the finger moves until it is heard.
  await expect(async () => {
    await library.evaluate((el) => {
      el.dispatchEvent(new Event('touchmove'))
      el.scrollTo(0, el.scrollTop === 40 ? 20 : 40)
    })
    await expect(library.locator('.scroll-mark-list')).toHaveCSS('opacity', '1', { timeout: 300 })
  }).toPass()
  await touch.close()
})

test('a narrow window that is not a touch screen keeps its own scrollbar', async ({ browser }) => {
  const narrow = await browser.newContext({ viewport: { width: 390, height: 500 }, hasTouch: false })
  const window = await narrow.newPage()
  await window.goto('./#/settings/about')
  await expect(window.getByRole('heading', { name: 'About & privacy', level: 1 })).toBeVisible()
  await expect(window.locator('.scroll-mark-list')).toBeHidden()
  await narrow.close()
})

test('what an area says is set in the text’s own weight, as on the page', async ({ page }) => {
  for (const [area, text] of [
    ['about', 'A quiet place to write journals'],
    ['about', 'It stays on this device.'],
    ['put-away', 'Nothing is put away.'],
    ['help/home-screen', 'In Safari, tap Share'],
  ] as const) {
    await page.goto(`./#/settings/${area}`)
    await expect(page.getByText(text)).toHaveCSS('font-weight', '360')
  }
})

test.describe('on desktop, an open area has the others beside it in the rail', () => {
  const desktopOnly = (page: Page) => test.skip(page.viewportSize()!.width < 700, 'the rail is on desktop')
  const rail = (page: Page) => page.getByRole('navigation', { name: 'Areas' })
  const toggle = (page: Page) => page.getByRole('button', { name: 'Areas' })
  const area = (page: Page, name: string) => rail(page).getByRole('button', { name, exact: true })
  const title = (page: Page, name: string) => page.getByRole('heading', { name, level: 1 })
  const view = (page: Page) => page.locator('.settings')

  test('it lists the areas there are, with the open one marked, at the measures of a book’s rail', async ({ page }) => {
    desktopOnly(page)
    await page.goto('./#/settings/put-away')
    await expect(rail(page).getByRole('button')).toHaveText(['Export & import', 'Put away', 'About & privacy', 'Help'])
    await expect(rail(page).locator('[aria-current]')).toHaveText(['Put away'])
    const rows = await rail(page)
      .getByRole('button')
      .evaluateAll((all) => all.map((row) => row.getBoundingClientRect().toJSON()))
    expect(rows.map((r) => [r.x, r.y, r.width, r.height])).toEqual([0, 1, 2, 3].map((n) => [20, 76 + 36 * n, 296, 36]))
    // The name stands under the word Library, and the open one's is in the title colour.
    const name = area(page, 'Put away').getByText('Put away')
    expect((await name.boundingBox())!.x).toBe(40)
    expect((await page.locator('.home-word').filter({ visible: true }).boundingBox())!.x).toBeCloseTo(40, 0)
    expect((await page.locator('.settings-head .home').boundingBox())!.x).toBe(20)
    await expect(area(page, 'Put away')).toHaveCSS('color', 'rgb(31, 31, 31)')
    await expect(area(page, 'Help')).toHaveCSS('color', 'rgb(103, 103, 103)')
    await expect(page.getByRole('navigation', { name: 'Path' })).toHaveText(/§\s*Library\s*\/\s*Settings/)
  })

  test('folding it moves nothing: the area stays centred on the window, its title 76px from the top', async ({ page }) => {
    desktopOnly(page)
    await page.goto('./#/settings/about')
    const place = () => title(page, 'About & privacy').boundingBox()
    const open = (await place())!
    expect(open.x + open.width / 2).toBe(1440 / 2)
    expect(open.y).toBe(76)
    await toggle(page).click()
    await expect(rail(page)).toBeHidden()
    expect(await place()).toEqual(open)
    await toggle(page).click()
    await expect(rail(page)).toBeVisible()
    expect(await place()).toEqual(open)
  })

  test('folded here is folded on a journal’s page, and the other way round', async ({ page }) => {
    desktopOnly(page)
    await page.goto('./#/settings/help')
    await toggle(page).click()
    await expect(rail(page)).toBeHidden()
    await page.reload()
    await expect(title(page, 'Help')).toBeVisible()
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')
    await page.goto('./#/')
    await page.locator('.start.journal').click()
    const days = page.getByRole('button', { name: 'Days' })
    await expect(days).toHaveAttribute('aria-expanded', 'false')
    await days.click()
    await expect(days).toHaveAttribute('aria-expanded', 'true')
    await page.goto('./#/settings/help')
    await expect(rail(page)).toBeVisible()
  })

  test('Settings itself keeps its list, centred, with no rail and no toggle', async ({ page }) => {
    desktopOnly(page)
    await page.goto('./#/settings')
    const box = (await title(page, 'Settings').boundingBox())!
    expect(box.x + box.width / 2).toBe(1440 / 2)
    expect(box.y).toBe(76)
    await expect(page.locator('.row-title')).toHaveCount(4)
    await expect(rail(page)).toHaveCount(0)
    await expect(toggle(page)).toHaveCount(0)
  })

  test('choosing an area opens it at its top, with the focus on its title, the open one included', async ({ page }) => {
    desktopOnly(page)
    await page.setViewportSize({ width: 1440, height: 400 })
    await page.goto('./#/settings/about')
    await expect(title(page, 'About & privacy')).toBeFocused()
    for (const name of ['Help', 'Help', 'About & privacy']) {
      await view(page).evaluate((el) => el.scrollTo(0, 150))
      await area(page, name).focus()
      await page.keyboard.press('Enter')
      await expect(title(page, name)).toBeFocused()
      await expect(view(page)).toHaveJSProperty('scrollTop', 0)
      await expect(rail(page).locator('[aria-current]')).toHaveText([name])
    }
  })

  test('Escape in it gives the focus back to the toggle, then goes to Settings, then to the library', async ({ page }) => {
    desktopOnly(page)
    await page.goto('./#/settings/help')
    await area(page, 'Put away').focus()
    await page.keyboard.press('Escape')
    await expect(toggle(page)).toBeFocused()
    await expect(rail(page)).toBeVisible()
    await expect(title(page, 'Help')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(title(page, 'Settings')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('.library')).toBeVisible()
  })

  test('with no room beside the column it starts folded, and opens over it until an area is chosen or Escape', async ({ page }) => {
    desktopOnly(page)
    await page.setViewportSize({ width: 1215, height: 800 })
    await page.goto('./#/settings/help')
    await expect(title(page, 'Help')).toBeVisible()
    await expect(rail(page)).toBeHidden()
    const before = await title(page, 'Help').boundingBox()
    await toggle(page).click()
    await expect(rail(page)).toBeVisible()
    expect(await title(page, 'Help').boundingBox()).toEqual(before)
    await area(page, 'Put away').click()
    await expect(title(page, 'Put away')).toBeFocused()
    await expect(rail(page)).toBeHidden()
    await toggle(page).click()
    await area(page, 'Help').focus()
    await page.keyboard.press('Escape')
    await expect(toggle(page)).toBeFocused()
    await expect(rail(page)).toBeHidden()
    // One pixel wider there is room, and it is as the writer left it.
    await page.setViewportSize({ width: 1216, height: 800 })
    await expect(rail(page)).toBeVisible()
  })

  test('opened over the column with the pointer, Escape closes it first, and only the next one goes to Settings', async ({ page }) => {
    desktopOnly(page)
    await page.setViewportSize({ width: 1000, height: 800 })
    await page.goto('./#/settings/help')
    await expect(title(page, 'Help')).toBeFocused()
    await toggle(page).click()
    await expect(rail(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(rail(page)).toBeHidden()
    await expect(title(page, 'Help')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(title(page, 'Settings')).toBeFocused()
  })

  test('On your Home Screen is inside Help: Help is marked, and the path goes back to it', async ({ page }) => {
    desktopOnly(page)
    await page.goto('./#/settings/help/home-screen')
    await expect(rail(page).locator('[aria-current]')).toHaveText(['Help'])
    await page.getByRole('navigation', { name: 'Path' }).getByRole('button', { name: 'Help' }).click()
    await expect(title(page, 'Help')).toBeFocused()
  })

  for (const width of [1440, 800])
    test(`a line said at the foot stands clear of the rail, in a window ${width} wide`, async ({ page }) => {
      desktopOnly(page)
      await essay(page, 'Going away', 'Still here.')
      await lastPiece(page).click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Put away' }).click()
      await expect(page.locator('.empty-library')).toBeVisible()
      await page.setViewportSize({ width, height: 900 })
      await page.goto('./#/settings/put-away')
      await page.getByRole('button', { name: 'Bring back' }).click()
      const line = page.getByRole('status').filter({ hasText: 'Brought back to the library.' })
      const box = (await line.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(336)
      expect(box.x + box.width).toBeLessThanOrEqual(width)
    })
})

test('no letter of an area’s name is cut at its foot', async ({ page }) => {
  await page.goto('./#/settings')
  const list = page.locator('.settings')
  await expect(page.locator('#launch')).toBeHidden()
  await expect(page.locator('.row-title').first()).toBeVisible()
  const drawn = async () => (await list.screenshot({ animations: 'disabled' })).toString('base64')
  const asItIs = await drawn()
  // Drawn whole, with nothing to cut it, it looks the same.
  await page.addStyleTag({ content: '.row-title { overflow: visible !important }' })
  expect((await drawn()) === asItIs).toBe(true)
})

test.describe('Export & import says what it is doing while it works', () => {
  // The service worker would answer for the file the zip code is in, and it could not be held.
  test.use({ serviceWorkers: 'block' })

  /** Holds back the code that makes the zip until the test lets it through, or fails it. */
  async function heldZip(page: Page) {
    let release!: (ok: boolean) => void
    const held = new Promise<boolean>((done) => {
      release = done
    })
    await page.route('**/assets/browser-*.js', async (route) => ((await held) ? route.continue() : route.abort()))
    return release
  }

  /** Holds back reading a chosen file until the test lets it through, or fails it. */
  async function heldRead(page: Page) {
    await page.evaluate(() => {
      const held = new Promise<boolean>((done) => Object.assign(window, { release: done }))
      const read = Blob.prototype.arrayBuffer
      Blob.prototype.arrayBuffer = async function () {
        if (!(await held)) throw new Error('unreadable')
        return read.call(this)
      }
    })
    return (ok: boolean) => page.evaluate((ok) => (window as unknown as { release(ok: boolean): void }).release(ok), ok)
  }

  /** Where everything on the area stands, but the status lines themselves. */
  const places = (page: Page) =>
    page.locator('.settings-lead, .area-name, .area-action, .settings-note').evaluateAll((els) => els.map((el) => JSON.stringify(el.getBoundingClientRect())))

  async function open(page: Page) {
    await page.goto('./#/settings/export')
    // The size of the storage comes a moment after the area does.
    await expect(page.locator('.area-status').first()).toHaveText(/B · never exported yet$/)
    await page.evaluate(() => document.fonts.ready)
  }

  const working = async (page: Page, text: string) => {
    await expect(page.getByRole('status')).toHaveText(text)
    await expect(page.getByRole('button', { name: 'Export Everything' })).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Import Files' })).toBeDisabled()
  }

  for (const ok of [true, false]) {
    test(`an export that ${ok ? 'is done' : 'fails'}`, async ({ page }) => {
      const release = await heldZip(page)
      await open(page)
      const before = await places(page)
      await page.getByRole('button', { name: 'Export Everything' }).click()
      await working(page, 'Putting everything in one file…')
      expect(await places(page)).toEqual(before)
      release(ok)
      await expect(page.getByRole('status')).toHaveText(
        ok ? /^Everything is in Elbowpatch .*\.zip\.$/ : "Couldn't export just now. Nothing has changed; try again.",
      )
      await expect(page.getByText('Putting everything in one file…')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Export Everything' })).toBeEnabled()
    })

    test(`an import that ${ok ? 'is done' : 'fails'}`, async ({ page }) => {
      await open(page)
      const release = await heldRead(page)
      const before = await places(page)
      await page.locator('input[type=file]').setInputFiles('e2e/fixtures/walk.md')
      await working(page, 'Reading your files…')
      expect(await places(page)).toEqual(before)
      await release(ok)
      if (ok) await expect(page.getByRole('dialog', { name: 'Import' })).toBeVisible()
      else await expect(page.getByRole('status')).toHaveText('walk.md could not be read. Nothing from it was added.')
      await expect(page.getByText('Reading your files…')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Import Files' })).toBeEnabled()
    })
  }

  test('the note says how to export one piece, as this screen does it', async ({ page }) => {
    await page.goto('./#/settings/export')
    const how = page.viewportSize()!.width < 700 ? 'press and hold' : 'right-click'
    await expect(page.locator('.settings-note')).toHaveText(`To export one piece, use the export button on its page, or ${how} it in the library.`)
  })
})
