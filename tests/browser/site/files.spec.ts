import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { expect, type Page } from '@playwright/test'

import { type Bytes, open as openFile, unlockKey } from '../../../src/vault/file'
import type { Fields } from '../../../src/vault/items'
import { computer } from '../../fakes'
import { add, begin, choose, field, fill, names, open, PASSWORD, press, search, test, title, unlock, zip } from '../hands'

test.use({ timezoneId: 'Asia/Tokyo' })

const answer = (page: Page, name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click()
const give = (page: Page, name: string, content: string | Uint8Array) =>
  page.locator('input[type=file]').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content as string) })
/** What the browser saves after a press. */
const saved = async (page: Page, button: string) => {
  const [download] = await Promise.all([page.waitForEvent('download'), press(page, button)])
  return { name: download.suggestedFilename(), content: await readFile(await download.path()) }
}
const openBackup = async (page: Page, content: Uint8Array, password = PASSWORD) => {
  await page.goto('/')
  await press(page, 'Open my vault')
  await give(page, 'my.vault', content)
  await fill(page, 'Main password', password)
  await press(page, 'Open')
}
const example = async (): Promise<{ password: string }> => JSON.parse(await readFile('docs/example.json', 'utf8'))
/** The file of a vault with these items in it. */
const backupOf = async (items: Record<string, Fields>) => {
  const device = computer().window()
  await device.create(PASSWORD)
  await device.add(items)
  return (await device.backup())!
}
/** What stands in the open item, with its labels. */
const values = (page: Page) => page.locator('.value > div').evaluateAll((all) => all.map(({ children }) => [...children].map(({ textContent }) => textContent)))
const row = (page: Page, name: string) => page.locator('details').last().getByRole('button', { name, exact: true })
/** For an item that wants the main password first. */
const sayPassword = async (page: Page) => {
  await page.getByRole('dialog').locator('input').fill(PASSWORD)
  await answer(page, 'OK')
}
/** The rules of the websites in the form. */
const rules = async (page: Page, ...addresses: string[]) => {
  const all: string[] = []
  for (const address of addresses) {
    await press(page, `Match detection, ${address}`)
    all.push(await field(page, 'Match detection').locator('option:checked').innerText())
  }
  return all
}
/** What a device keeps beside the vault's file, as it stands on the disk. */
const memoryOf = (page: Page) =>
  page.evaluate(() => new Promise<number[]>((done) => {
    indexedDB.open('vault').onsuccess = ({ target }) => {
      const kept = (target as IDBOpenDBRequest).result.transaction('kept').objectStore('kept').get('kept')
      kept.onsuccess = () => done([...(kept.result.memory ?? [])])
    }
  }))
const HIDDEN = '••••••••'
const CODE = expect.stringMatching(/^\d{3} \d{3}$/)

type File = { folders: { id: string, name: string }[], items: ({ folderId: string | null } & Record<string, unknown>)[] }
/** With the names of the folders in place of their ids, which are new in every file. */
const plain = ({ folders, items }: File) =>
  ({ folders: folders.map(({ name }) => name), items: items.map((item) => ({ ...item, folderId: folders.find(({ id }) => id === item.folderId)?.name ?? null })) })
const exported = async (page: Page) => {
  await open(page, 'Settings', 'Vault', 'Export')
  await fill(page, 'Main password', PASSWORD)
  return plain(JSON.parse((await saved(page, 'Export')).content.toString()))
}

test('what goes in comes out, and what is no export is refused', async ({ page }) => {
  // the 23rd in Tokyo
  await page.clock.setFixedTime('2026-12-22T20:00:00Z')
  await begin(page)
  const login = { username: '40291177', password: 'wide-Harbor-41!', uris: [{ uri: 'https://bank.example' }] }
  const bitwarden = { encrypted: false, folders: [{ id: 'f1', name: 'Money' }], items: [
    { id: 'b4e3', type: 1, name: 'Bank', folderId: 'f1', login },
    // another program may have any text there
    { id: 'c5/f2 "ü"', type: 2, name: 'Wi-Fi', notes: 'attic', secureNote: { type: 0 } },
  ] }
  await press(page, 'Import from Bitwarden or a browser')
  await expect(page.locator('.screen').last().getByRole('paragraph')).toHaveText([
    'From Bitwarden: Settings > Vault options > Export, as .json. With or without a password.',
    'From a browser or another password manager: its export as .csv.',
  ])
  await page.evaluate(() => {
    // as for a file that was moved or changed since
    const { bytes } = Blob.prototype
    Blob.prototype.bytes = () => {
      Blob.prototype.bytes = bytes
      return Promise.reject(new DOMException('', 'NotReadableError'))
    }
  })
  await give(page, 'gone.csv', 'url,username,password')
  await expect(page.getByRole('alert')).toHaveText('Not a file that Vault can read')
  await give(page, 'locked.json', JSON.stringify({ encrypted: true, encKeyValidation_DO_NOT_EDIT: '2.x', items: [] }))
  await expect(page.getByRole('alert')).toHaveText('This file only opens in Bitwarden. Export it again with a password.')
  for (const [name, first, form] of [['bitwarden.zip', 'data.json', '.json'], ['1password.1pux', 'export.attributes', '.csv']] as const) {
    await give(page, name, zip(first))
    await expect(page.getByRole('alert')).toHaveText(`Export it as ${form}`)
  }
  await give(page, 'notes.txt', 'nothing that anybody exports')
  await expect(page.getByRole('alert')).toHaveText('Not a file that Vault can read')
  await give(page, 'bitwarden.json', JSON.stringify(bitwarden))
  await expect(page.getByText('2 items')).toBeVisible()
  await press(page, 'Import')
  await expect(page.getByText('Now delete the file')).toBeVisible()
  await press(page, 'Done')
  await expect(names(page)).toHaveText(['Bank', 'Wi-Fi'])
  await search(page).fill('money')
  await expect(names(page), 'a folder is found, too').toHaveText(['Bank'])

  await open(page, 'Settings', 'Vault', 'Export')
  await expect(page.getByText('This file is not locked.')).toBeVisible()
  await fill(page, 'Main password', 'not this one')
  await press(page, 'Export')
  await expect(page.getByRole('alert')).toHaveText(/^Wrong password/)
  await fill(page, 'Main password', PASSWORD)
  const file = await saved(page, 'Export')
  expect(file.name, 'the day where the person is').toBe('vault-2026-12-23.json')
  expect(JSON.parse(file.content.toString()).items.map(({ name }: { name: string }) => name)).toEqual(['Bank', 'Wi-Fi'])
  const backup = await saved(page, 'Save a backup')
  expect(backup.name).toBe('vault-2026-12-23.vault')
  expect(backup.content.toString()).not.toContain('Bank')
})

test("the .csv of Bitwarden comes in, and it says before that what is only in the .json", async ({ page }) => {
  const missing = page.getByText('Passkeys, cards and identities are only in the .json')
  await begin(page)
  await press(page, 'Import from Bitwarden or a browser')
  await give(page, 'chrome.csv', 'name,url,username,password\nBank,https://bank.example,ada,wide-Harbor-41!')
  await expect(page.getByText('1 item')).toBeVisible()
  await expect(missing, 'a browser has nothing else').toHaveCount(0)
  await open(page, 'Settings', 'Vault', 'Import')
  await give(page, 'bitwarden.csv', 'folder,favorite,type,name,notes,fields,reprompt,archivedDate,login_uri,login_username,login_password,login_totp\n,,login,Shop,,,0,,https://shop.example,me,pw,')
  await expect(page.getByText('1 item')).toBeVisible()
  await expect(missing).toBeVisible()
  await press(page, 'Import')
  await press(page, 'Done')
  await expect(names(page)).toHaveText(['Shop'])
})

test('a backup opens in a new browser, and brings back what was deleted', async ({ page }) => {
  const backup = await backupOf({ bank: { name: 'Bank' }, wifi: { name: 'Wi-Fi' } })
  await page.goto('/')
  await press(page, 'Open my vault')
  await give(page, 'my.vault', 'no backup')
  await expect(page.getByRole('alert')).toHaveText('Not a file that Vault can read')
  await openBackup(page, backup, 'not this one')
  await expect(page.getByRole('alert'), 'a backup can have the main password before').toHaveText(/^Wrong password\. It was set on \d+ \w{3}$/)
  await fill(page, 'Main password', PASSWORD)
  await press(page, 'Open')
  await expect(names(page)).toHaveText(['Bank', 'Wi-Fi'])

  await choose(page, 'More, Wi-Fi', 'Delete')
  await answer(page, 'Delete')
  await expect(names(page)).toHaveText(['Bank'])
  await open(page, 'Settings', 'Vault', 'Import')
  await give(page, 'my.vault', backup)
  await press(page, 'Import')
  await press(page, 'Done')
  await expect(names(page)).toHaveText(['Bank', 'Wi-Fi'])
  await open(page, 'Settings', 'Vault', 'Import')
  await page.locator('input[type=file]').setInputFiles('docs/example.vault')
  await press(page, 'Import')
  await fill(page, 'Its password', (await example()).password)
  await press(page, 'Import')
  await press(page, 'Done')
  await expect(names(page), 'one of another vault, too').toHaveText(['Wi-Fi', 'Bank', 'Bank', 'Card', 'Library', 'Wi-Fi', 'Wi-Fi'])
})

test('everything in a file of Bitwarden shows in its place, and goes back out', async ({ page }) => {
  const item = (number: number, type: number, name: string, more: object) =>
    ({ id: `0d0d0d0d-0000-4000-8000-00000000000${number}`, type, name, folderId: null, notes: null, favorite: false, reprompt: 0, fields: [], ...more })
  const passkey = { credentialId: 'c1', keyValue: 'made up', rpId: 'shop.example', userName: 'me', counter: '0', creationDate: '2026-06-01T10:00:00.000Z' }
  const pattern = 'https?://[a-z]+\\.shop\\.example/'
  const file = { encrypted: false, folders: [{ id: 'f1', name: 'Empty' }, { id: 'f2', name: 'Work' }, { id: 'f3', name: 'Work/Mail' }], items: [
    item(1, 1, 'Shop', {
      folderId: 'f3',
      favorite: true,
      passwordHistory: [{ lastUsedDate: '2026-06-01T10:00:00.000Z', password: 'the one before' }],
      fields: [
        { name: 'Also', value: null, type: 3, linkedId: 100 },
        { name: 'Customer', value: '1234', type: 0 },
        { name: 'Newsletter', value: 'true', type: 2 },
        { name: 'PIN', value: '9317', type: 1 },
      ],
      login: {
        username: 'me@shop.example',
        password: ' with spaces ',
        totp: 'otpauth://totp/Shop:me?secret=GEZDGNBVGY3TQOJQ&issuer=Shop',
        uris: [{ uri: 'https://pay.shop.example', match: 1 }, { uri: 'https://shop.example', match: null }, { uri: pattern, match: 4 }],
        fido2Credentials: [passkey],
      },
    }),
    item(2, 2, 'Router', { notes: 'below the stairs\nbehind the books', secureNote: { type: 0 } }),
    item(3, 3, 'Card', { folderId: 'f2', card: { cardholderName: 'A Person', brand: 'Visa', number: '4242424242424242', expMonth: '4', expYear: '2030', code: '123' } }),
    item(4, 4, 'Me', { identity: { title: 'Mx', firstName: 'A', lastName: 'Person', address1: 'Some street 1', city: 'Town', postalCode: '12345', email: 'a@mail.example', ssn: '000-00-0000' } }),
    item(5, 5, 'Server', { sshKey: { privateKey: '-----BEGIN\nmade up\n-----END', publicKey: 'ssh-ed25519 AAAA', keyFingerprint: 'SHA256:made/up' } }),
    item(6, 1, 'Bank', { reprompt: 1, login: { username: null, password: 'wide-Harbor-41!', totp: null, uris: [], fido2Credentials: [] } }),
  ] }
  await begin(page)
  await press(page, 'Import from Bitwarden or a browser')
  await give(page, 'bitwarden.json', JSON.stringify(file))
  await expect(page.getByText('6 items')).toBeVisible()
  await press(page, 'Import')
  await press(page, 'Done')
  await expect(names(page)).toHaveText(['Shop', 'Bank', 'Card', 'Me', 'Router', 'Server', 'Shop'])

  await row(page, 'Card Visa, *4242').click()
  await expect.poll(() => values(page)).toEqual([['Cardholder name', 'A Person'], ['Number', HIDDEN], ['Expiration', '04 / 2030'], ['Security code', HIDDEN]])
  await row(page, 'Me A Person').click()
  await expect.poll(() => values(page)).toEqual([['Name', 'Mx A Person'], ['SSN', HIDDEN], ['Email', 'a@mail.example'], ['Address', 'Some street 1\nTown, 12345']])
  await row(page, 'Router').click()
  await expect.poll(() => values(page)).toEqual([['Note', 'below the stairs\nbehind the books']])
  await row(page, 'Server SHA256:made/up').click()
  await expect.poll(() => values(page)).toEqual([['Private key', HIDDEN], ['Public key', 'ssh-ed25519 AAAA'], ['Fingerprint', 'SHA256:made/up']])

  await row(page, 'Shop me@shop.example').click()
  await expect(page.locator('.head')).toHaveText('ShopWork/Mail')
  await expect.poll(() => values(page)).toEqual([
    ['Username', 'me@shop.example'], ['Password', HIDDEN], ['Verification code', CODE],
    ['Website', 'pay.shop.example'], ['Website', 'shop.example'], ['Website', pattern],
    ['Customer', '1234'], ['PIN', HIDDEN],
  ])
  await expect(page.getByText('Created 1 Jun 2026, 19:00'), 'its passkey').toBeVisible()
  await expect(page.getByRole('checkbox', { name: 'Newsletter' })).toBeChecked()
  await expect(page.locator('.part', { hasText: 'Custom fields' })).toContainText('AlsoUsername')
  await press(page, 'Earlier values')
  await expect(page.getByText('Password, 1 Jun 2026, 19:00')).toBeVisible()
  await press(page, 'Back')
  await press(page, 'Edit')
  expect(await rules(page, 'https://pay.shop.example', 'https://shop.example', pattern)).toEqual(['Host', 'Default (Base domain)', 'Regular expression'])
  await press(page, 'Cancel')
  expect(await exported(page)).toEqual(plain(file))
})

test('a vault that an older version wrote opens, and everything has its place', async ({ page }) => {
  await openBackup(page, await readFile('docs/example.vault'), (await example()).password)
  await expect(names(page)).toHaveText(['Wi-Fi', 'Bank', 'Card', 'Library', 'Wi-Fi'])
  await expect(page.locator('summary h2')).toHaveText(['Favorites', 'All items'])
  await row(page, 'Bank someone@example.com').click()
  await expect.poll(() => values(page)).toEqual([['Username', 'someone@example.com'], ['Password', HIDDEN], ['Verification code', CODE], ['Website', 'bank.example']])
  await press(page, 'Earlier values')
  await page.getByRole('button', { name: /^Show, Password/ }).click()
  await expect(page.locator('.code')).toHaveText('first password')
  await page.getByRole('navigation').getByRole('button', { name: 'Money' }).click()
  await expect(names(page)).toHaveText(['Card'])
  await row(page, 'Card').click()
  await expect(title(page)).toHaveText('View note')
  await expect.poll(() => values(page)).toEqual([['Number', HIDDEN], ['Expires', '04/2030']])
  await open(page, 'Settings', 'Vault', 'Trash (1)')
  await expect(page.getByRole('button', { name: 'Restore, Old shop' })).toBeVisible()
})

test('what an import put apart until 28 December 2026 has a place now, and goes out from there', async ({ page }) => {
  const line = (name: string, value: string, hidden = false) => ({ name, value, hidden })
  await openBackup(page, await backupOf({
    card: { name: 'Card', 'line 0 number': line('Number', '4242424242424242', true), bitwarden: { kind: 'card', type: 3 } },
    shop: {
      name: 'Shop',
      username: 'me',
      'site https://shop.example': true,
      'line 1 https://forum.example': line('Website', 'https://forum.example'),
      'line 00 Newsletter': line('Newsletter', 'true'),
      bitwarden: {
        reprompt: 1,
        rules: [{ match: 3, uri: 'https://shop.example' }, { match: 5, uri: 'https://forum.example' }],
        fields: [{ name: 'Newsletter', type: 2 }, { name: 'Also', type: 3, linkedId: 100 }],
      },
    },
  }))
  await row(page, 'Card *4242').click()
  await expect(title(page)).toHaveText('View card')
  await expect.poll(() => values(page)).toEqual([['Number', HIDDEN]])
  await row(page, 'Shop me').click()
  await sayPassword(page)
  await expect.poll(() => values(page)).toEqual([['Username', 'me'], ['Website', 'forum.example'], ['Website', 'shop.example']])
  await expect(page.getByRole('checkbox', { name: 'Newsletter' })).toBeChecked()
  await press(page, 'Edit')
  expect(await rules(page, 'https://forum.example', 'https://shop.example')).toEqual(['Never', 'Exact'])
  await press(page, 'Favorite')
  await press(page, 'Save')
  await expect(title(page)).toHaveText('View login')
  expect((await exported(page)).items).toMatchObject([
    { type: 3, card: { number: '4242424242424242' }, fields: [] },
    {
      type: 1,
      favorite: true,
      reprompt: 1,
      fields: [{ name: 'Also', type: 3, linkedId: 100 }, { name: 'Newsletter', value: 'true', type: 2 }],
      login: { username: 'me', uris: [{ uri: 'https://forum.example', match: 5 }, { uri: 'https://shop.example', match: 3 }] },
    },
  ])
})

test('what was used last and what the generator made stays on this device, locked, and is in no backup', async ({ page, context }) => {
  await context.route('https://shop.example/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Shop</title>' }))
  const untilKept = async (act: () => Promise<unknown>) => {
    const before = await memoryOf(page)
    await act()
    await expect.poll(() => memoryOf(page)).not.toEqual(before)
  }
  await begin(page)
  await add(page, { 'Item name': 'Shop', Website: 'shop.example' })
  await untilKept(() => Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'Open website, Shop' }).click()]))
  await open(page, 'Generator')
  await untilKept(() => page.getByRole('radio', { name: 'Passphrase' }).check())
  await untilKept(() => press(page, 'Copy'))
  const made = await page.locator('output').innerText()

  await page.reload()
  await unlock(page)
  await expect(page.getByRole('radio', { name: 'Passphrase' })).toBeChecked()
  await press(page, 'Generator history')
  await expect(page.locator('.code')).toHaveText(made)
  await open(page, 'Settings', 'Vault')
  const { key, items } = await openFile(new Uint8Array((await saved(page, 'Save a backup')).content), PASSWORD)
  const [[shop, fields]] = Object.entries(items) as [[string, object]]
  expect(Object.keys(fields)).toEqual(['name', 'site https://shop.example', 'type'])
  const memory: Bytes = Uint8Array.from(await memoryOf(page))
  expect(Buffer.from(memory).toString('latin1')).not.toContain(made)
  expect(JSON.parse(Buffer.from(await unlockKey(memory, key)).toString())).toMatchObject({ used: { [shop]: expect.any(Number) }, made: [{ value: made }], choices: { kind: 'words' } })
})

test('a browser writes nothing of an open vault to its disk but the locked file', async ({ playwright, browserName, baseURL }, info) => {
  test.skip(browserName === 'webkit', 'this one has neither a history nor a session to go on with')
  const profile = info.outputPath('profile')
  const context = await playwright[browserName].launchPersistentContext(profile, {
    baseURL,
    // Playwright switches off that Firefox goes on with the last session
    ...(browserName === 'firefox' ?
      { firefoxUserPrefs: { 'media.volume_scale': '0.0', 'browser.startup.page': 3 } } :
      { channel: 'chromium', args: ['--mute-audio'] }),
  })
  const page = await context.newPage()
  await begin(page)
  await press(page, 'Import from Bitwarden or a browser')
  await give(page, 'logins.csv', 'url,username,password,folder\nhttps://clinic.example,ada@mail.example,wide-Harbor-41!,Fern-and-moss-77')
  await press(page, 'Import')
  await press(page, 'Done')
  await row(page, 'clinic.example ada@mail.example').click()
  await press(page, 'Edit')
  const typed = { Username: 'fern_and_moss', Password: 'uV6kTe9sWb3y', Notes: 'Hotline 0800 555 0100' }
  for (const [label, value] of Object.entries(typed)) await fill(page, label, value)
  await press(page, 'Save')
  await press(page, 'Edit')
  await expect(field(page, 'Password')).toHaveValue(typed.Password)
  await press(page, 'Generate, Password')
  const made = await page.locator('output').innerText()
  await press(page, 'Use this password')
  await expect(field(page, 'Password')).toHaveValue(made)
  await expect(field(page, 'Folder').locator('option:checked'), 'and a folder in a list').toHaveText('Fern-and-moss-77')
  await context.close()

  const files = (await readdir(profile, { recursive: true, withFileTypes: true })).filter((one) => one.isFile())
  const written = await Promise.all(files.map((one) => readFile(join(one.parentPath, one.name))))
  const has = (text: string) => written.some((file) => file.includes(text) || file.includes(text, 0, 'utf16le'))
  expect(has(`${baseURL}/#edit`), 'the address is there').toBe(true)
  // whoever has it can try sites and usernames against it
  const id = createHash('sha256').update('["https://clinic.example","ada@mail.example"]').digest('hex').slice(0, 16)
  expect([id, 'clinic.example', 'ada@mail.example', 'wide-Harbor-41!', 'Fern-and-moss-77', made, ...Object.values(typed)].filter(has)).toEqual([])
})
