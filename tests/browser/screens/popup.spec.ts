import { expect, type Page } from '@playwright/test'

import type { Left } from '../../../src/screens/host'
import { choose, field, fill, lockWithPasskey, names, open, PASSWORD, press, search, stand, test, title, unlock } from '../hands'
import { LOGINS } from '../logins'
import { again, calls, kept, section, toast } from './rows'

test.use({ baseURL: 'http://localhost:4570', viewport: { width: 480, height: 600 } })
test.skip(({ browserName }) => browserName === 'webkit', 'Safari has no extension of ours')

const SHOP = { name: 'Shop ada', exact: true }
/** It is written a moment after the screen shows, and then the popup can close. */
const isLeftAt = (page: Page, place: string) => expect.poll(() => page.evaluate(async () => (await chrome.storage.session.get<{ left: Left }>()).left.place)).toBe(place)
const suggestion = (page: Page) => section(page, 'Autofill suggestions').getByRole('button', SHOP)

test('a page that is gone or has no field for it is not filled, and the popup says so', async ({ page }) => {
  await stand(page, '/?popup')
  await page.evaluate(() => void (standIn.fills = false))
  await suggestion(page).click()
  await expect(toast(page)).toHaveText('No field for it on this page')
  await section(page, 'All items').getByRole('button', SHOP).click()
  await expect(toast(page)).toBeEmpty()
  await press(page, 'Autofill')
  await expect(toast(page)).toHaveText('No field for it on this page')
  await expect(title(page), 'the person can copy it instead').toHaveText('View login')
})

test('a QR code on the page gives the key for verification codes, and any other text of one does not', async ({ page }) => {
  const [before, key] = [LOGINS.shop!.code as string, 'otpauth://totp/Shop:ada?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Shop']
  await stand(page, '/?popup', { shop: LOGINS.shop! })
  await section(page, 'All items').getByRole('button', SHOP).click()
  await press(page, 'Edit')
  for (const [shows, said] of [[undefined, 'No QR code found'], ['https://shop.example/app', 'No QR code found'], [null, 'Open Vault with its button to scan'], [key, 'Authenticator key added']] as const) {
    await page.evaluate((shows) => void (standIn.shows = shows), shows)
    await press(page, 'Scan QR code')
    await expect(toast(page)).toHaveText(said)
    await expect(field(page, 'Authenticator key')).toHaveValue(shows === key ? key : before)
  }
  await press(page, 'Save')
  await expect.poll(async () => (await kept(page)).shop?.code).toBe(key)
})

test('it goes on where it was left', async ({ page }) => {
  await stand(page, '/?popup', { ...LOGINS, bank: { ...LOGINS.bank, folder: 'Money', reprompt: true } })
  await search(page).fill('ban')
  await choose(page, 'Folder', 'Money')
  await page.goto('/?popup')
  await expect(search(page)).toHaveValue('ban')
  await expect(page.getByRole('button', { name: 'Folder: Money' })).toBeVisible()
  await press(page, 'Folder: Money')
  await search(page).fill('cin')
  await search(page).press('Enter')
  await isLeftAt(page, 'view/cinema')
  await page.goto('/?popup')
  await expect(page.locator('.head')).toContainText('Cinema')
  await press(page, 'Back')
  await expect(names(page)).toHaveText(['Cinema'])
  await open(page, 'Settings', 'Vault', 'Folders')
  await isLeftAt(page, 'folders')
  await page.goto('/?popup')
  await expect(title(page)).toHaveText('Folders')
})

test('an item that asks for the main password asks again after the popup was closed', async ({ page }) => {
  await stand(page, '/?popup', { bank: { ...LOGINS.bank, reprompt: true } })
  await page.getByRole('button', { name: 'Bank 40291177' }).click()
  await again(page).fill(PASSWORD)
  await press(page, 'OK')
  await isLeftAt(page, 'view/bank')
  await page.goto('/?popup')
  await expect(again(page)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(search(page)).toBeVisible()
})

test('an edit goes on after the popup closed, and is saved before it is filled', async ({ page }) => {
  await stand(page, '/?popup')
  await choose(page, 'Add', 'Login')
  await expect(field(page, 'Item name'), 'it is for the page beside it').toHaveValue('shop.example')
  await expect(field(page, 'Website')).toHaveValue('https://shop.example')
  await fill(page, 'Username', 'ada')
  await page.goto('/?popup')
  await expect(title(page)).toHaveText('New login')
  await expect(field(page, 'Username')).toHaveValue('ada')
  await fill(page, 'Password', 'second')

  // the disk is full, and then there is room again
  await page.evaluate(() => {
    const { set } = standIn.vault
    standIn.vault.set = async () => {
      standIn.vault.set = async (...given) => {
        standIn.calls.push(['set'])
        return set(...given)
      }
      throw new Error('no room')
    }
  })
  await press(page, 'Save')
  await expect(page.getByRole('alert')).toHaveText('Not saved')
  await expect(field(page, 'Username')).toHaveValue('ada')
  await press(page, 'Save')
  await expect.poll(() => calls(page), 'a page that waits for a login gets it').toEqual([['set'], ['fill', expect.stringMatching(/^[0-9a-f]{16}$/), { before: '', sure: false }]])
  const login = { type: 'login', name: 'shop.example', username: 'ada', password: 'second', 'site https://shop.example': true }
  expect(Object.values(await kept(page))).toContainEqual(login)
  expect(Object.keys(await kept(page)), 'one new login').toHaveLength(Object.keys(LOGINS).length + 1)
  await expect(title(page), 'also in a window that stays').toHaveText('View login')
  expect(await page.evaluate(() => chrome.storage.session.get()), 'what is saved is no longer edited').toMatchObject({ draft: [] })
})

test('an edit waits also while the vault is locked', async ({ page }) => {
  await stand(page, '/?popup')
  await choose(page, 'Add', 'Login')
  await fill(page, 'Password', 'half of a new one')
  await page.evaluate(() => standIn.vault.lock())
  await page.goto('/?popup')
  await expect(page.locator('body')).not.toContainText('New login')
  await unlock(page)
  await expect(search(page)).toBeVisible()
  await choose(page, 'Add', 'Login')
  await expect(field(page, 'Password')).toHaveValue('half of a new one')
})

test('an unfinished item waits beside the page where it was begun', async ({ page }) => {
  await stand(page, '/?popup')
  await choose(page, 'Add', 'Login')
  await fill(page, 'Password', 'for the shop')
  await page.goBack()
  await isLeftAt(page, '')
  await page.goto('/?popup&page=https://bank.example')
  await choose(page, 'Add', 'Login')
  await expect(field(page, 'Website')).toHaveValue('https://bank.example')
  await expect(field(page, 'Password')).toHaveValue('')
  await press(page, 'Cancel')
  await page.goto('/?popup')
  await choose(page, 'Add', 'Card')
  await expect(field(page, 'Item name'), 'another kind is another item').toHaveValue('')
  await press(page, 'Cancel')
  await choose(page, 'Add', 'Login')
  await expect(field(page, 'Password'), 'that website may have it already').toHaveValue('for the shop')
  expect(await kept(page)).toEqual(LOGINS)
})

test('what the browser would close a popup for opens in the tab', async ({ page }) => {
  await page.goto('/?popup')
  await press(page, 'Create a vault')
  await press(page, 'Open my vault')
  await expect.poll(() => calls(page)).toEqual([['openTab', '#create'], ['openTab', '#open']])
  await stand(page, '/?popup', {})
  await open(page, 'Settings', 'Vault')
  for (const name of ['Import', 'Export', 'Sync']) await press(page, name)
  await press(page, 'Back')
  await press(page, 'Account security')
  await field(page, 'Unlock with a passkey').click()
  await expect.poll(() => calls(page)).toEqual([['openTab', '#import'], ['openTab', '#export'], ['openTab', '#sync'], ['openTab', '#settings/security']])
  await expect(title(page), 'and the popup stays where it is').toHaveText('Account security')

  await lockWithPasskey(page)
  await page.goto('/?popup')
  await press(page, 'Use a passkey')
  await expect.poll(() => calls(page)).toEqual([['openTab', '#passkey']])
})

test('it can go on in a window that stays', async ({ page }) => {
  await stand(page, '/?popup')
  await press(page, 'Open in a window')
  await suggestion(page).hover()
  await section(page, 'All items').getByRole('button', SHOP).click()
  await press(page, 'Open in a window')
  await press(page, 'Edit')
  await press(page, 'Open in a window')
  await expect.poll(() => calls(page)).toEqual([['popOut'], ['popOut'], ['popOut']])
})
