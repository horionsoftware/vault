import { expect, type Page } from '@playwright/test'
import encode from 'qr'

import type { Left } from '../../../src/screens/host'
import { choose, exchange, field, fill, lockWithPasskey, names, open, PASSWORD, press, search, stand, test, title, unlock } from '../hands'
import { LOGINS } from '../logins'
import { again, calls, dialog, kept, section, toast } from './rows'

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

/** A picture of a page with these QR codes on it, each with so many pixels `by` cell. */
const show = (page: Page, [width, height]: [number, number], ...codes: { text: string, x: number, y: number, by: number }[]) =>
  page.evaluate(({ width, height, codes }) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height })
    const pen = canvas.getContext('2d')!
    pen.fillStyle = '#fff'
    pen.fillRect(0, 0, width, height)
    pen.fillStyle = '#000'
    for (const { cells, x, y, by } of codes) cells.forEach((row, down) => row.forEach((isDark, across) => isDark && pen.fillRect(x + across * by, y + down * by, by, by)))
    standIn.shows = canvas.toDataURL()
  }, { width, height, codes: codes.map(({ text, ...at }) => ({ ...at, cells: encode(text, 'raw', { border: 4 }) })) })

test('a QR code on the page gives the key for verification codes, wherever it is, and no other one does', async ({ page }) => {
  const key = 'otpauth://totp/Shop:ada?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Shop'
  const app = { text: 'https://shop.example/app', x: 4300, y: 2500, by: 4 }
  await stand(page, '/?popup', { shop: LOGINS.shop! })
  await section(page, 'All items').getByRole('button', SHOP).click()
  await press(page, 'Edit')
  const scan = async (said: string) => {
    await press(page, 'Scan QR code')
    await expect(toast(page)).toHaveText(said)
  }
  await scan('Open Vault with its button to scan')
  await show(page, [1280, 800], { text: 'otpauth://totp/Shop?secret=1890', x: 100, y: 100, by: 4 }, { text: 'otpauth://hotp/Shop?secret=GEZDGNBV&counter=1', x: 600, y: 100, by: 4 })
  await scan('No QR code found')
  await expect(field(page, 'Authenticator key')).toHaveValue(LOGINS.shop!.code as string)
  // a window on a large screen
  await show(page, [5120, 2880], app, { text: key, x: 4700, y: 2500, by: 4 })
  await page.evaluate(() => {
    const { shows } = standIn
    standIn.shows = new Promise((done) => setTimeout(() => done(shows), 500))
  })
  await press(page, 'Scan QR code')
  await fill(page, 'Username', 'eve')
  await expect(toast(page)).toHaveText('Authenticator key replaced')
  await expect(field(page, 'Authenticator key')).toHaveValue(key)
  await press(page, 'Save')
  await expect.poll(async () => (await kept(page)).shop).toMatchObject({ code: key, username: 'eve' })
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

test('the next vault knows nothing of what somebody looked for in the one before', async ({ page }) => {
  await stand(page, '/?popup')
  await choose(page, 'Type', 'Login')
  await search(page).fill('ban')
  await expect(names(page)).toHaveText(['Bank'])
  await page.evaluate(() => {
    standIn.wait = new Promise(() => {})
    return standIn.vault.signIn(async () => {})
  })
  await open(page, 'Settings', 'Account security')
  await press(page, 'Remove from this device')
  await press(page, 'Remove')
  await expect(dialog(page)).toContainText('Signing out of FKN')
  await page.evaluate(() => standIn.tell())
  await expect(page.getByRole('button', { name: 'Create a vault' })).toBeAttached()
  await isLeftAt(page, '') // a press beside the popup closes it, also while it signs out
  await stand(page, '/?popup', { note: { name: 'Door', type: 'note' } })
  await expect(names(page).first()).toHaveText('Door')
  await expect(search(page)).toHaveValue('')
})

test('whoever removes a damaged copy in the popup can read there that they are still signed in to FKN', async ({ page }) => {
  await stand(page, '/?popup')
  await page.evaluate(() => standIn.vault.signIn(async () => {}))
  await exchange(page, 'damaged')
  await page.evaluate(() => standIn.tell())
  await press(page, 'Remove from this device')
  await press(page, 'Remove')
  await expect(toast(page)).toHaveText('Still signed in to FKN')
  await expect(page.getByRole('button', { name: 'Open my vault' })).toBeVisible()
  expect(await calls(page), 'nothing closes the popup').toEqual([])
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
  await expect(page.getByRole('link'), 'the tab had it beside Agree').toHaveCount(0)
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
