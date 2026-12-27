import { expect, type Page } from '@playwright/test'

import { add, addKey, begin, field, names, open, press, standInPasskey, test, type Touch, unlock } from '../hands'

const passkey = (page: Page) => page.getByRole('checkbox', { name: 'Unlock with a passkey' })
const said = (page: Page) => page.locator('.toast')
const use = (page: Page) => page.getByRole('button', { name: 'Use a passkey' })
const touch = (page: Page, how: Touch) => page.evaluate((how) => void (globalThis.touch = how), how)

/** A tick shows as soon as somebody presses, so this goes there anew to see what came of it. */
const expectPasskey = async (page: Page, checked: boolean) => {
  await open(page, 'Settings', 'Account security')
  await expect(passkey(page)).toBeChecked({ checked })
}
const turn = async (page: Page, isOn: boolean) => {
  await passkey(page).click()
  await expectPasskey(page, isOn)
}
const beginAtSettings = async (page: Page) => {
  await begin(page)
  await expectPasskey(page, false)
}

test('a passkey opens the vault each time, with the main password beside it, until it is switched off', async ({ page, browserName }) => {
  // one of Chromium's own, and the stand-in where a browser has none for tests
  if (browserName === 'chromium') await addKey(page)
  else await page.addInitScript(standInPasskey, 'fine' as const)
  await beginAtSettings(page)
  await turn(page, true)
  await open(page, 'Vault')
  await add(page, { 'Item name': 'Shop' })
  for (let times = 0; times < 3; times += 1) {
    await page.reload()
    await use(page).click()
    await expect(names(page), 'each answer is good for one time').toHaveText(['Shop'])
  }
  await page.reload()
  await unlock(page)
  await expect(names(page)).toHaveText(['Shop'])
  await expectPasskey(page, true)
  await turn(page, false)
  await page.reload()
  await expect(field(page, 'Main password')).toBeFocused()
  await expect(use(page)).toHaveCount(0)
})

test('whoever says no is where they were, without a word', async ({ page }) => {
  const sayNo = async (press: () => Promise<void>, how: Touch = 'NotAllowedError') => {
    const before = await page.evaluate(() => refused)
    await touch(page, how)
    await press()
    await expect.poll(() => page.evaluate(() => refused)).toBe(before + 1)
    // whatever it says to that shows with the next picture
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    expect((await page.locator('[role=alert], .toast').allInnerTexts()).join('')).toBe('')
    await touch(page, 'fine')
  }
  await page.addInitScript(standInPasskey, 'fine' as const)
  await beginAtSettings(page)
  await sayNo(() => passkey(page).click())
  await expect(passkey(page)).not.toBeChecked()
  await sayNo(() => passkey(page).click(), 'AbortError')
  await expect(passkey(page)).not.toBeChecked()
  await turn(page, true)
  await page.reload()
  // the tab of the extension asks by itself, and may not have the keyboard
  await page.evaluate(() => void (document.hasFocus = () => false))
  await sayNo(() => use(page).click())
  await page.reload()
  await use(page).click()
  await expectPasskey(page, true)
})

test('a passkey that gives no answer is refused, and leaves nothing behind', async ({ page }) => {
  await page.addInitScript(standInPasskey, 'fine' as const)
  await beginAtSettings(page)
  const cannot = 'This passkey cannot open the vault'
  for (const [how, words] of [['without answers', cannot], ['SecurityError', 'Not saved'], ['only made', cannot]] as const) {
    await touch(page, how)
    await passkey(page).click()
    await expect(said(page)).toHaveText(words)
    await expectPasskey(page, false)
    await touch(page, 'fine')
    await turn(page, true)
    await turn(page, false)
  }
  await turn(page, true)
  await press(page, 'Remove from this device')
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByRole('button', { name: 'Create a vault' })).toBeVisible()
  expect(await page.evaluate(() => new Set(forgotten).size), 'each one that opens nothing').toBe(6)
})

test('a security key does not have to store it, but Android does, where no other one gives answers', async ({ page }) => {
  await page.addInitScript(standInPasskey, 'fine' as const)
  await beginAtSettings(page)
  for (const platform of ['Linux x86_64', 'Linux armv81']) {
    await page.evaluate((value) => void Object.defineProperty(navigator, 'platform', { value, configurable: true }), platform)
    await turn(page, true)
    await turn(page, false)
  }
  expect(await page.evaluate(() => stored)).toEqual(['discouraged', 'required'])
})

test('the vault can be locked while the browser still asks', async ({ page }) => {
  await page.addInitScript(standInPasskey, 'late' as const)
  await beginAtSettings(page)
  await passkey(page).click()
  await expect.poll(() => page.evaluate(() => stored.length)).toBe(1)
  await page.getByRole('navigation').getByRole('button', { name: 'Vault' }).click()
  await page.getByRole('button', { name: /^Account, / }).click()
  await press(page, 'Lock now')
  await expect(field(page, 'Main password')).toBeVisible()
})
