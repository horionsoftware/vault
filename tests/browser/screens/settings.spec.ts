import { readFile } from 'node:fs/promises'

import { expect, type Page } from '@playwright/test'

import type { Bitwarden } from '../../../src/screens/host'
import type { Fields } from '../../../src/vault/items'
import { choose, field, fill, names, open, PASSWORD, press, stand, test, title } from '../hands'
import { LOGINS } from '../logins'
import { OTHERS } from '../others'
import { answer, calls, dialog, kept, namesIn, pick, section, tick, toast } from './rows'

test.use({ baseURL: 'http://localhost:4570', viewport: { width: 390, height: 844 } })

const { bank, cinema, shop, seller } = LOGINS
/** What this browser keeps of the choices, for the extension and for the website. */
const written = (page: Page): Promise<Record<string, unknown>> => page.evaluate(() => chrome.storage.local.get())
const writtenBySite = (page: Page): Promise<Record<string, unknown>> => page.evaluate(() => JSON.parse(localStorage.getItem('settings') ?? '{}'))

const LOCK = { 'After 1 minute': 1, 'After 5 minutes': 5, 'After 15 minutes': 15, 'After 30 minutes': 30, 'After 1 hour': 60, 'After 4 hours': 240 }
const RULE = { 'Base domain': 'domain', Host: 'host', 'Starts with': 'start', Exact: 'exact', 'Regular expression': 'pattern', Never: 'never' }
const THEME = { System: undefined, Light: 'light', Dark: 'dark' }
/** The pages with choices: what each is called, and what is written for each entry of a list. A tick is `true` or `false`. */
type Choices = Record<string, Record<string, [name: string, entries?: Record<string, unknown>]>>
const EXTENSION: Choices = {
  'Account security': { Lock: ['lockAfter', { ...LOCK, 'When the computer locks': 'computer', 'When the browser closes': 0 }] },
  Autofill: {
    'In the fields of a page': ['menu', { Suggestions: 'menu', 'Suggestions after a press on the icon': 'icon', Nothing: 'nothing' }],
    'Suggest cards': ['cards'],
    'Suggest identities': ['identities'],
    'Show in the right-click menu': ['rightClick'],
    'Copy the verification code after a fill': ['copyCode'],
    'Clear the clipboard': ['clear', { 'After 10 seconds': 10, 'After 20 seconds': 20, 'After 30 seconds': 30, 'After 1 minute': 60, 'After 2 minutes': 120, 'After 5 minutes': 300, Never: 0 }],
    'Default match detection': ['rule', RULE],
  },
  Notifications: { 'Ask to save a new login': ['offers'], 'Ask to update a login': ['updates'], 'Ask to save and use passkeys': ['passkeys'] },
  Appearance: { Theme: ['theme', THEME], 'Website icons': ['icons'], 'Number of suggestions on the button': ['count'] },
}
const WEBSITE: Choices = {
  'Account security': { Lock: ['lockAfter', { ...LOCK, 'When this tab closes': 0 }] },
  Autofill: { 'Default match detection': ['rule', RULE] },
  Appearance: { Theme: ['theme', THEME] },
}

for (const [where, address, pages, read] of [['extension', '/?tab', EXTENSION, written], ['website', '/', WEBSITE, writtenBySite]] as const) {
  test(`every choice counts at once and stays, in the ${where}`, async ({ page }) => {
    await stand(page, address, {})
    await open(page, 'Settings')
    await expect(page.getByRole('main').getByRole('listitem')).toHaveText(['Account security', 'Autofill', ...(where === 'extension' ? ['Notifications'] : []), 'Vault', 'Appearance', 'About'])
    for (const [name, choices] of Object.entries(pages)) {
      await press(page, name)
      await expect(title(page)).toHaveText(name)
      await expect(page.getByRole('combobox')).toHaveCount(Object.values(choices).filter(([, entries]) => entries).length)
      const chosen: [label: string, entry?: string][] = []
      for (const [label, [key, entries]] of Object.entries(choices)) {
        const choice = field(page, label)
        if (!entries) {
          await expect(choice, 'at first').toBeChecked()
          await choice.uncheck()
          await expect.poll(async () => (await read(page))[key], label).toBe(false)
          chosen.push([label])
          continue
        }
        await expect(choice.locator('option')).toHaveText(Object.keys(entries))
        const first = await choice.locator(':checked').textContent()
        const others = Object.keys(entries).filter((entry) => entry !== first)
        for (const entry of [first!, ...others]) {
          await choice.selectOption(entry)
          await expect.poll(async () => (await read(page))[key], `${label}: ${entry}`).toBe(entries[entry])
        }
        chosen.push([label, others.at(-1)])
      }
      await page.reload()
      await press(page, name)
      for (const [label, entry] of chosen) {
        if (entry) await expect(field(page, label).locator(':checked')).toHaveText(entry)
        else await expect(field(page, label), label).not.toBeChecked()
      }
      await press(page, 'Back')
    }
  })
}

test('the theme is that of the person, and else that of the system', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await stand(page, '/', {})
  await open(page, 'Settings', 'Appearance')
  const ground = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)
  const [light, dark] = ['rgb(255, 255, 255)', 'rgb(18, 20, 23)']
  expect(await ground()).toBe(dark)
  await field(page, 'Theme').selectOption('Light')
  await expect.poll(ground).toBe(light)
  await page.emulateMedia({ colorScheme: 'light' })
  await field(page, 'Theme').selectOption('Dark')
  await expect.poll(ground).toBe(dark)
  await field(page, 'Theme').selectOption('System')
  await expect.poll(ground).toBe(light)
})

test('websites can be left out, by their address in any form', async ({ page }) => {
  await stand(page, '/?tab', {})
  for (const [name, key, kept] of [['Autofill', 'blocked', ['bank.example', 'shop.example']], ['Notifications', 'never', ['https://bank.example', 'http://shop.example']]] as const) {
    await open(page, 'Settings', name)
    const sites = page.locator('.part').getByRole('listitem')
    for (const wrong of ['', 'no website']) {
      await fill(page, 'Website', wrong)
      await press(page, 'Add')
      await expect(page.getByRole('alert')).toHaveText('Not a website')
    }
    for (const typed of ['bank.example', 'https://bank.example/login', 'http://shop.example/']) {
      await fill(page, 'Website', typed)
      await field(page, 'Website').press('Enter')
      await expect(field(page, 'Website'), 'ready for the next one').toHaveValue('')
    }
    const shown = kept.map((site) => site.replace('https://', ''))
    await expect(sites).toHaveText(shown)
    expect((await written(page))[key]).toEqual(kept)
    await press(page, `Remove, ${kept[0]}`)
    await expect(sites).toHaveText(shown.slice(1))
    await expect.poll(async () => (await written(page))[key]).toEqual(kept.slice(1))
    await page.reload()
    await press(page, name)
    await expect(sites).toHaveText(shown.slice(1))
    await press(page, 'Back')
  }
})

test('a button that is pressed twice goes one step back', async ({ page }) => {
  await stand(page, '/?tab', {})
  await open(page, 'Settings', 'Account security', 'Main password')
  await page.getByRole('button', { name: 'Back', exact: true }).evaluate((button: HTMLElement) => {
    button.click()
    button.click()
  })
  await expect(title(page)).toHaveText('Account security')
  await press(page, 'Back')
  await expect(title(page)).toHaveText('Settings')
})

test('a step back that was one of a frame in the page holds up no other', async ({ page }) => {
  await stand(page, '/?tab', {})
  await open(page, 'Settings', 'Account security')
  await page.evaluate(async () => {
    const frame = document.createElement('iframe')
    frame.srcdoc = '<p>'
    const loaded = new Promise((done) => frame.addEventListener('load', done))
    document.body.append(frame)
    await loaded
    frame.contentWindow!.history.pushState(1, '')
  })
  await expect(async () => {
    await press(page, 'Back')
    await expect(title(page)).toHaveText('Settings', { timeout: 300 })
  }).toPass({ timeout: 5000 })
})

test('the shortcut is changed in the browser', async ({ page }) => {
  await stand(page, '/?tab', {})
  await open(page, 'Settings', 'Autofill')
  await expect(page.locator('.value')).toHaveText('Keyboard shortcutCtrl+Shift+LChange')
  await press(page, 'Change')
  await expect.poll(() => calls(page)).toEqual([['change']])
})

const SAVING = "Turn off Chrome's password saving"
test("the browser's own password saving goes off and comes back", async ({ page }) => {
  await stand(page, '/?tab', {})
  await open(page, 'Settings', 'Autofill')
  const steps = () => page.evaluate(() => standIn.steps)
  await expect(field(page, SAVING)).not.toBeChecked()
  await field(page, SAVING).click()
  await expect(field(page, SAVING)).toBeChecked()
  expect(await steps()).toEqual(['Pin Vault'])
  await press(page, 'Back')
  await press(page, 'Autofill')
  await expect(field(page, SAVING), 'as the browser says it').toBeChecked()
  await field(page, SAVING).click()
  await expect(field(page, SAVING)).not.toBeChecked()
  expect(await steps()).toEqual([SAVING, 'Pin Vault'])
})

test('about says which version it is, and leads to the page about privacy and to the source', async ({ page }) => {
  const { version } = JSON.parse(await readFile('package.json', 'utf8'))
  await stand(page, '/', {})
  await open(page, 'Settings', 'About')
  await expect(page.locator('.card')).toHaveText(`Version${version}`)
  await expect(page.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', 'https://vault.fkn.app/privacy/')
  await expect(page.getByRole('link', { name: 'Privacy' }), 'a line like all others').toHaveCSS('text-decoration-line', 'none')
  await expect(page.getByRole('link', { name: 'Source code' })).toHaveAttribute('href', 'https://github.com/horionsoftware/vault')
})

test.describe('beside a web page', () => {
  test.skip(({ browserName }) => browserName === 'webkit', 'Safari has no extension of ours')

  test("the browser's own password saving goes off in the tab, since the browser asks for that, and comes back in the popup", async ({ page }) => {
    await stand(page, '/?popup', {})
    await open(page, 'Settings', 'Autofill')
    await field(page, SAVING).click()
    await expect.poll(() => calls(page)).toEqual([['openTab', '#settings/autofill']])
    await page.evaluate(() => void standIn.steps.shift())
    await press(page, 'Back')
    await press(page, 'Autofill')
    await expect(field(page, SAVING)).toBeChecked()
    await field(page, SAVING).click()
    await expect(field(page, SAVING)).not.toBeChecked()
    expect(await calls(page)).toHaveLength(1)
  })

  test('the choices say what is suggested for a page', async ({ page }) => {
    await stand(page, '/?popup', { shop: shop!, seller: seller!, card: OTHERS.card!, me: OTHERS.me! })
    const suggested = namesIn(page, 'Autofill suggestions')
    await expect(suggested).toHaveText(['Shop', 'Shop seller', 'Debit card', 'Me'])
    await expect(page.locator('.row img').first(), 'with the icon of its website').toBeVisible()
    const change = async (name: string, turn: () => Promise<unknown>) => {
      await open(page, 'Settings', name)
      await turn()
      await press(page, 'Back')
      await open(page, 'Vault')
    }
    await change('Autofill', () => field(page, 'Suggest cards').uncheck())
    await expect(suggested).toHaveText(['Shop', 'Shop seller', 'Me'])
    await change('Autofill', () => field(page, 'Suggest identities').uncheck())
    await expect(suggested).toHaveText(['Shop', 'Shop seller'])
    await change('Autofill', () => field(page, 'Default match detection').selectOption('Host'))
    await expect(suggested).toHaveText(['Shop'])
    await change('Appearance', () => field(page, 'Website icons').uncheck())
    await expect(page.locator('.row img')).toHaveCount(0)

    await open(page, 'Settings', 'Autofill')
    await fill(page, 'Website', 'shop.example')
    await press(page, 'Add')
    await press(page, 'Back')
    await open(page, 'Vault')
    await expect(section(page, 'Autofill suggestions'), 'nothing of it on a blocked website').toHaveCount(0)
    await press(page, 'More, Shop')
    await expect(page.getByRole('menuitem')).toHaveText(['Favorite', 'Edit', 'Clone', 'Delete'])
  })
})

/** By the round button at the top, from the first screen of a tab. */
const lock = async (page: Page) => {
  await page.getByRole('button', { name: /^Account, / }).click()
  await press(page, 'Lock now')
  await expect(title(page)).toHaveText('Your vault is locked')
}

test('a PIN opens the vault with its last letter', async ({ page }) => {
  await stand(page, '/?tab', { shop: shop! })
  await open(page, 'Settings', 'Account security')
  const choice = tick(page, 'Unlock with a PIN')
  await choice.click()
  await expect(field(page, 'PIN')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(choice, 'nobody made one').not.toBeChecked()
  await choice.click()
  await page.keyboard.type('123')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert')).toHaveText('At least 4 characters')
  await page.keyboard.type('Kiwi 7')
  await page.keyboard.press('Enter')
  await expect(choice).toBeChecked()
  await press(page, 'Back')

  await lock(page)
  await expect(field(page, 'PIN')).toBeFocused()
  await page.keyboard.type('Kiwi ')
  await expect(field(page, 'PIN')).toHaveValue('Kiwi ')
  await page.keyboard.type('7')
  await expect(title(page), 'it goes on where it was').toHaveText('Account')

  await press(page, 'Back')
  await lock(page)
  await press(page, 'Use the main password')
  await expect(field(page, 'Main password')).toBeFocused()
  await press(page, 'Use the PIN')
  await expect(field(page, 'PIN')).toBeFocused()
  await press(page, 'Use the main password')
  await page.keyboard.type(PASSWORD)
  await page.keyboard.press('Enter')
  await expect(title(page)).toHaveText('Account')

  await press(page, 'Account security')
  await expect(choice).toBeChecked()
  await choice.click()
  await expect(choice).not.toBeChecked()
  await press(page, 'Back')
  await press(page, 'Lock now')
  await expect(field(page, 'Main password'), 'there is none any more').toBeFocused()
  await expect(page.getByRole('button', { name: 'Use the PIN' })).toHaveCount(0)
})

test('a wrong PIN is typed over, and after the fifth only the main password is left', async ({ page }) => {
  await stand(page, '/?tab', { shop: shop! })
  await open(page, 'Settings', 'Account security')
  await tick(page, 'Unlock with a PIN').click()
  await page.keyboard.type('2468')
  await page.keyboard.press('Enter')
  await expect(tick(page, 'Unlock with a PIN')).toBeChecked()
  await press(page, 'Back')
  await lock(page)
  for (let times = 1; times < 5; times += 1) {
    await page.keyboard.type('1111')
    await expect(page.getByRole('alert')).toHaveText('Wrong PIN')
    await expect(field(page, 'PIN')).toHaveValue('')
    await expect(field(page, 'PIN')).toBeFocused()
  }
  await page.keyboard.type('1111')
  await expect(toast(page)).toHaveText('Too many wrong PINs')
  await expect(field(page, 'Main password')).toBeFocused()
  await expect(page.getByRole('button', { name: 'Use the PIN' })).toHaveCount(0)
  await page.keyboard.type(PASSWORD)
  await page.keyboard.press('Enter')
  await expect(title(page)).toHaveText('Account')
  await press(page, 'Account security')
  await expect(tick(page, 'Unlock with a PIN')).not.toBeChecked()
})

test('folders are made, get another name and go, and what is in them stays', async ({ page }) => {
  await stand(page, '/?tab', { bank: bank!, cinema: cinema! })
  await open(page, 'Settings', 'Vault', 'Folders')
  await expect(page.getByText('No folders')).toBeVisible()
  const folders = page.locator('.lines').getByRole('listitem')
  const make = async (name: string) => {
    await press(page, 'New')
    await expect(field(page, 'Name')).toBeFocused()
    await fill(page, 'Name', name)
    await answer(page, 'Save')
  }
  await make(' ')
  await expect(page.getByRole('alert')).toHaveText('A folder needs a name')
  await fill(page, 'Name', 'Money')
  await answer(page, 'Save')
  await make('Money')
  await expect(page.getByRole('alert')).toHaveText('This folder is there already')
  await fill(page, 'Name', 'Money/Cards')
  await answer(page, 'Save')
  await expect(folders).toHaveText(['Money', 'Money/Cards'])

  await press(page, 'Back')
  await press(page, 'Back')
  await open(page, 'Vault')
  await choose(page, 'More, Bank', 'Edit')
  await expect(pick(page, 'Folder').locator('option')).toHaveText(['No folder', 'Money', 'Money/Cards'])
  await pick(page, 'Folder').selectOption('Money')
  await press(page, 'Save')
  await choose(page, 'Add', 'Folder')
  await fill(page, 'Name', 'Attic')
  await answer(page, 'Save')

  await open(page, 'Settings', 'Vault', 'Folders')
  await expect(folders).toHaveText(['Attic', 'Money', 'Money/Cards'])
  await press(page, 'Edit, Money')
  await expect(field(page, 'Name')).toHaveValue('Money')
  await fill(page, 'Name', 'Bills')
  await answer(page, 'Save')
  await expect(folders).toHaveText(['Attic', 'Bills', 'Money/Cards'])
  expect((await kept(page)).bank, 'what is in it goes along').toMatchObject({ folder: 'Bills' })

  await press(page, 'Delete, Attic')
  await expect(dialog(page)).toHaveText('Delete Attic?DeleteCancel')
  await answer(page, 'Delete')
  await press(page, 'Delete, Bills')
  await expect(dialog(page)).toContainText('Its items stay, without a folder.')
  await answer(page, 'Cancel')
  await press(page, 'Delete, Bills')
  await answer(page, 'Delete')
  await expect(folders).toHaveText(['Money/Cards'])
  expect(await kept(page)).toEqual({ bank, cinema })
})

test('an export asks for the main password, and an import on another device brings back all of it', async ({ page, browser }) => {
  const before: Fields = { ...bank, folder: 'Money', favourite: true, reprompt: true, 'site https://bank.example': 'exact' }
  // as long as those that Vault makes, which come back as they were
  const idOf = (name: string) => Buffer.from(name.padEnd(8)).toString('hex').slice(0, 16)
  const items = Object.fromEntries(Object.entries({ ...LOGINS, ...OTHERS, bank: before }).map(([name, fields]) => [idOf(name), fields]))
  await stand(page, '/?tab', items)
  await page.evaluate(async () => {
    await standIn.vault.setFolder('Attic')
    standIn.tell()
  })
  await open(page, 'Settings', 'Vault', 'Export')
  await expect(page.getByText('This file is not locked.')).toBeVisible()
  await fill(page, 'Main password', 'not this one')
  await press(page, 'Export')
  await expect(page.getByRole('alert')).toHaveText(/^Wrong password/)
  await fill(page, 'Main password', PASSWORD)
  const [download] = await Promise.all([page.waitForEvent('download'), press(page, 'Export')])
  expect(download.suggestedFilename()).toMatch(/^vault-\d{4}-\d\d-\d\d\.json$/)
  await expect(title(page)).toHaveText('Vault')

  const elsewhere = await browser.newContext({ baseURL: 'http://localhost:4570', viewport: { width: 390, height: 844 } })
  const fresh = await elsewhere.newPage()
  await stand(fresh, '/?tab', {})
  await press(fresh, 'Import from Bitwarden or a browser')
  await fresh.locator('input[type=file]').setInputFiles({ name: 'vault.json', mimeType: 'application/json', buffer: await readFile(await download.path()) })
  await expect(fresh.getByText('17 items')).toBeVisible()
  await press(fresh, 'Import')
  await expect(fresh.getByText('Now delete the file')).toBeVisible()
  await press(fresh, 'Done')
  await expect(names(fresh)).toHaveCount(18)
  const { 'line 1': line, ...known } = before
  const now = await kept(fresh)
  expect(now).toMatchObject({ ...items, [idOf('bank')]: known })
  expect(Object.values(now[idOf('bank')]!), 'a field of its own has another id there').toContainEqual(line)
  expect(await fresh.evaluate(() => standIn.vault.folders())).toEqual(['Attic', 'Money'])
  await elsewhere.close()
})

test('the account page locks at once, syncs at once and takes the vault off this device', async ({ page }) => {
  await stand(page, '/?tab', { shop: shop! })
  const account = page.getByRole('button', { name: /^Account, / })
  const card = page.locator('.card')
  await account.click()
  await expect(card).toHaveText('FKNOnly on this deviceSync')
  await press(page, 'Sync')
  await press(page, 'Sign in to FKN')
  await press(page, 'Sync with Ben')
  await press(page, 'Done')
  await expect(card).toHaveText('FKNSyncedSync now')

  await page.evaluate(() => void (standIn.why = 'silent'))
  await press(page, 'Sync now')
  await expect(card).toHaveText('FKNNot synced yetTry again')
  expect(await toast(page).textContent(), 'nobody says that it was').toBe('')
  await page.evaluate(() => void (standIn.why = undefined))
  await press(page, 'Try again')
  await expect(card).toHaveText('FKNSyncedSync now')

  // another device of the person has something new
  await page.evaluate(async (password) => {
    const other = standIn.computer()
    await other.unlockFrom(standIn.mine.fkn, password)
    await other.set('bakery', { name: 'Bakery', username: 'ada' })
    await other.sync(standIn.mine.fkn)
  }, PASSWORD)
  await press(page, 'Sync now')
  await expect(toast(page)).toHaveText('Synced')
  await press(page, 'Back')
  await expect(names(page)).toHaveText(['Bakery', 'Shop'])

  await account.click()
  await press(page, 'Remove from this device')
  await expect(dialog(page)).toContainText('The vault stays at FKN.')
  await answer(page, 'Remove')
  await expect(page.getByRole('button', { name: 'Agree' }), 'as it was after installing').toBeVisible()
})

/** How a Bitwarden account stands now, or what the next press comes to. */
const stands = (page: Page, now: Bitwarden) => page.evaluate((now) => {
  standIn.bitwarden = now
  standIn.tell()
}, now)
const after = (page: Page, next?: Bitwarden | 'no' | { why: string }) =>
  page.evaluate((next) => void (standIn.next = typeof next === 'object' && 'why' in next ? Object.assign(new Error(), next) : next), next)
const email = 'ada@mail.example'

test('a Bitwarden account is connected with its key, and somebody looks before anything is done', async ({ page }) => {
  await stand(page, '/?tab', LOGINS)
  await open(page, 'Settings', 'Vault', 'Bitwarden')
  await expect(page.getByRole('link', { name: 'View API key in Bitwarden' })).toHaveAttribute('href', 'https://vault.bitwarden.com/#/settings/security/security-keys')
  await pick(page, 'Server').selectOption('bitwarden.eu')
  await expect(page.getByRole('link', { name: 'View API key in Bitwarden' })).toHaveAttribute('href', 'https://vault.bitwarden.eu/#/settings/security/security-keys')
  await fill(page, 'client_id', ' user.1 ')
  await fill(page, 'client_secret', 'key ')
  await fill(page, "Bitwarden's master password", ' seven lamps ')
  for (const [next, says] of [[{ why: 'signed out' }, 'Bitwarden does not know this API key'], [{ why: 'password' }, 'Wrong password'], ['no', 'Firefox has to allow Bitwarden first'], [{ why: 'silent' }, 'Bitwarden was not reached']] as const) {
    await after(page, next)
    await press(page, 'Connect')
    await expect(page.getByRole('alert')).toHaveText(says)
  }
  await after(page, { state: 'asks', email, question: { email, both: 285, here: { made: 0, changed: 0, dropped: 0 }, there: { made: 12, changed: 1, dropped: 3 } } })
  await press(page, 'Connect')
  const card = page.locator('.card')
  await expect(card).toHaveText(`${email}285 items in bothComes into VaultNothingGoes to Bitwarden12 new, 1 changed, 3 to the trashSynchronize`)
  await expect(field(page, 'client_id')).toHaveCount(0)
  expect((await calls(page)).at(-1), 'a main password is what somebody typed').toEqual(['connect', { server: 'bitwarden.eu', client: 'user.1', secret: 'key', password: ' seven lamps ' }])

  await after(page, { state: 'done', email, at: new Date(2026, 11, 22, 14, 5).getTime(), stuck: { bank: 'The notes are too long.' }, apart: 2 })
  await press(page, 'Synchronize')
  await expect(card).toHaveText(`${email}Synced except 1 itemOnly in Bitwarden2 itemsLast synced22 Dec 2026, 14:05Sync now`)
  await press(page, 'Sync now')
  await expect.poll(() => calls(page).then((all) => all.slice(-2))).toEqual([['agree'], ['sync']])
  await expect(page.getByRole('heading', { name: 'Not synced' })).toBeVisible()
  await page.getByRole('main').getByRole('listitem').getByRole('button', { name: 'Bank The notes are too long.' }).click()
  await expect(title(page)).toHaveText('View login')
  await press(page, 'Back')

  await after(page)
  await press(page, 'Disconnect')
  await expect(dialog(page)).toHaveText('Disconnect Bitwarden?Both keep their items.DisconnectCancel')
  await answer(page, 'Disconnect')
  await expect(field(page, 'client_id')).toHaveValue('')
  expect((await calls(page)).at(-1)).toEqual(['drop'])
})

test('a new key or main password of Bitwarden is asked for, or both, and the list says so', async ({ page }) => {
  await stand(page, '/?tab', LOGINS)
  const line = page.locator('.line')
  const [key, main] = ['client_secret', "Bitwarden's master password"] as const
  for (const [state, says, label, other, given] of [
    ['password', 'Bitwarden has another master password', main, key, { password: 'new' }], ['signed out', 'Bitwarden does not know this API key', key, main, { secret: 'new' }],
    ['password', 'Bitwarden has another master password', main, key, { password: 'new', secret: 'as well' }],
  ] as const) {
    await stands(page, { state, email })
    await expect(line).toHaveText(`${says}Look`)
    await press(page, 'Look')
    await expect(page.locator('.card')).toHaveText(`${email}${says}`)
    await expect(page.locator('.screen').last().locator('input, select')).toHaveCount(2)
    await fill(page, label, 'new')
    if ('password' in given && 'secret' in given) await fill(page, other, 'as well')
    await after(page, { state: 'done', email, at: 0, stuck: {}, apart: 0 })
    await press(page, 'Save')
    await expect(page.locator('.card'), 'what is empty stays as it was').toHaveText(new RegExp(`^${email}SyncedLast synced`))
    expect((await calls(page)).at(-1)).toEqual(['connect', given])
    await press(page, 'Back')
    await expect(names(page), 'where they came from').not.toHaveCount(0)
    await expect(line).toHaveCount(0)
  }
  for (const [state, says] of [
    ['newer', 'Update Vault to sync with Bitwarden'], ['kept in', 'Firefox has to allow Bitwarden first'], ['empty', 'This Bitwarden account has no master password'],
  ] as const) {
    await stands(page, { state, email })
    await expect(line).toHaveText(`${says}Look`)
  }
  await stands(page, { state: 'looks', email })
  await expect(line, 'a moment after the vault opens').toHaveCount(0)
  await stands(page, { state: 'silent', email, at: Date.now() - 20 * 3_600_000 })
  await expect(line, 'nobody can do anything about that').toHaveCount(0)
  await stands(page, { state: 'silent', email, at: new Date(2026, 11, 22, 14, 5).getTime() })
  await expect(line, 'until the copy there is an old one').toHaveText(/^Not synced with Bitwarden since 22 Dec( 2026)?Look$/)
  await press(page, 'Look')
  await expect(page.locator('.card')).toHaveText(`${email}Bitwarden was not reachedLast synced22 Dec 2026, 14:05Sync now`)
  await stands(page, { state: 'looks', email })
  await expect(page.locator('.card')).toHaveText(`${email}Syncing`)
  await expect(field(page, 'client_id'), 'an account is set').toHaveCount(0)
})

test('the website has no Bitwarden account, since no website may ask there', async ({ page }) => {
  await stand(page, '/', {})
  await open(page, 'Settings', 'Vault')
  await expect(page.getByRole('main').getByRole('listitem')).toHaveText(['Folders', 'Import', 'Export', 'Save a backup', 'Trash', 'Sync'])
})
