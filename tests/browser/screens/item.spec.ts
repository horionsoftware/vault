import { expect, type Locator, type Page } from '@playwright/test'

import type { Fields } from '../../../src/vault/items'
import { choose, field, fill, names, open, PASSWORD, press, search, stand, test, title } from '../hands'
import { LOGINS } from '../logins'
import { OTHERS } from '../others'
import { again, answer, calls, chooseIn, dialog, kept, pick, section, toast, values } from './rows'

// one screen at a time, as on a phone
test.use({ baseURL: 'http://localhost:4570', viewport: { width: 390, height: 844 } })

const HIDDEN = '••••••••'
const LINES = 'Closed on Mondays.\nAsk for the rye.'
const KEY = '-----BEGIN OPENSSH PRIVATE KEY-----\nmade up\n-----END OPENSSH PRIVATE KEY-----'

/** Types into a field, or takes an entry of a list. */
const put = async (page: Page, label: string, value: string) => {
  const one = field(page, label)
  if (await one.evaluate((one) => one.matches('select'))) await one.selectOption(value)
  else await one.fill(value)
}

/** What is typed into the form of each kind, the parts of its view, and what is there: how it reads, and what a copy gives when that is something else. */
const KINDS: Record<string, { typed: Record<string, string>, parts: string[], shows: Record<string, [shown: string, copied?: string]> }> = {
  Login: {
    typed: { 'Item name': 'Bakery', Username: 'ada', Password: 'Rye 0O1l!', Website: 'bakery.example/order', Notes: LINES },
    parts: ['Login credentials', 'Autofill options', 'Additional options', 'Item history'],
    shows: { Username: ['ada'], Password: [HIDDEN, 'Rye 0O1l!'], Website: ['bakery.example/order', 'https://bakery.example/order'], Note: [LINES] },
  },
  Card: {
    typed: { 'Item name': 'Debit card', 'Cardholder name': 'Ada Byron', Number: '5555 5555 5555 4444', 'Expiration month': '04 - April', 'Expiration year': '2029', 'Security code': '731' },
    parts: ['Mastercard details', 'Item history'],
    shows: { 'Cardholder name': ['Ada Byron'], Number: [HIDDEN, '5555 5555 5555 4444'], Expiration: ['04 / 2029'], 'Security code': [HIDDEN, '731'] },
  },
  Identity: {
    typed: {
      'Item name': 'Me', Title: 'Ms', 'First name': 'Ada', 'Last name': 'Byron', Username: 'ada', Company: 'Engines', SSN: '078-05-1120', 'Passport number': 'P1234567', 'License number': 'L98',
      Email: 'ada@mail.example', Phone: '+44 7700 900123', 'Address 1': '12 Garden Street', 'City or town': 'Harbor', 'Postal code': 'HB1 2CD', Country: 'Nowhere',
    },
    parts: ['Personal details', 'Identification', 'Contact info', 'Item history'],
    shows: {
      Name: ['Ms Ada Byron'], Username: ['ada'], Company: ['Engines'], SSN: [HIDDEN, '078-05-1120'], 'Passport number': [HIDDEN, 'P1234567'], 'License number': [HIDDEN, 'L98'],
      Email: ['ada@mail.example'], Phone: ['+44 7700 900123'], Address: ['12 Garden Street\nHarbor, HB1 2CD\nNowhere'],
    },
  },
  Note: {
    typed: { 'Item name': 'Wi-Fi', Notes: LINES },
    parts: ['Additional options', 'Item history'],
    shows: { Note: [LINES] },
  },
  'SSH key': {
    typed: { 'Item name': 'Server', 'Private key': KEY, 'Public key': 'ssh-ed25519 AAAA ada@attic', Fingerprint: 'SHA256:made/up' },
    parts: ['SSH key', 'Item history'],
    shows: { 'Private key': [HIDDEN, KEY], 'Public key': ['ssh-ed25519 AAAA ada@attic'], Fingerprint: ['SHA256:made/up'] },
  },
}

for (const [kind, { typed, parts, shows }] of Object.entries(KINDS)) {
  test(`a new item, ${kind}: its form, what then shows and what stays hidden`, async ({ page }) => {
    const word = kind === 'SSH key' ? kind : kind.toLowerCase()
    const last = async () => (await calls(page)).at(-1)
    await stand(page, '/?tab', {})
    await choose(page, 'Add', kind)
    await expect(title(page)).toHaveText(`New ${word}`)
    await expect(field(page, 'Item name')).toBeFocused()
    for (const [label, value] of Object.entries(typed)) await put(page, label, value)
    await press(page, 'Save')
    await expect(toast(page)).toHaveText(`${kind} added`)
    await expect(title(page)).toHaveText(`View ${word}`)
    await expect(page.locator('.head')).toHaveText(`${typed['Item name']}No folder`)
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(parts)
    await expect.poll(() => values(page)).toEqual(Object.fromEntries(Object.entries(shows).map(([label, [shown]]) => [label, shown])))
    for (const [label, [shown, copied = shown]] of Object.entries(shows)) {
      await press(page, `Copy, ${label}`)
      await expect(toast(page)).toHaveText(`${label} copied`)
      await expect.poll(last).toEqual(['copied', copied])
      if (shown !== HIDDEN) continue
      await press(page, `Show, ${label}`)
      expect((await values(page))[label]).toBe(copied)
      await press(page, `Hide, ${label}`)
      expect((await values(page))[label]).toBe(HIDDEN)
    }

    await press(page, 'Edit')
    await expect(title(page)).toHaveText(`Edit ${word}`)
    for (const [label, [shown, copied]] of Object.entries(shows)) {
      if (shown !== HIDDEN) continue
      await expect(field(page, label)).toHaveValue(copied!)
      await expect(field(page, label), 'nobody reads it over a shoulder').toHaveCSS('-webkit-text-security', 'disc')
      await press(page, `Show, ${label}`)
      await expect(field(page, label)).toHaveCSS('-webkit-text-security', 'none')
    }
  })
}

test('an item needs a name, and nothing else', async ({ page }) => {
  await stand(page, '/?tab', {})
  await choose(page, 'Add', 'Login')
  await fill(page, 'Username', 'ada')
  await press(page, 'Save')
  await expect(page.getByRole('alert')).toHaveText('It needs a name')
  await expect(field(page, 'Item name')).toBeFocused()
  await expect(field(page, 'Item name')).toHaveAccessibleDescription('It needs a name')
  await page.keyboard.type(' ')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert'), 'a space is none').toHaveText('It needs a name')
  expect(await kept(page)).toEqual({})
  await fill(page, 'Item name', 'Bakery')
  await fill(page, 'Username', '')
  await field(page, 'Item name').press('Enter')
  await expect(title(page)).toHaveText('View login')
  expect(Object.values(await kept(page)), 'what is empty is not kept').toEqual([{ type: 'login', name: 'Bakery' }])
})

test('what is wrong with a field can be read, however low the window is', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 600 })
  await stand(page, '/?tab', {})
  await choose(page, 'Add', 'Login')
  await fill(page, 'Item name', 'Bakery')
  await fill(page, 'Website', 'no website')
  await press(page, 'Save')
  await expect(page.getByRole('alert')).toHaveText('Not a website')
  await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 })
})

test('the number of a card says its brand, and the person has the last word', async ({ page }) => {
  await stand(page, '/?tab', {})
  await choose(page, 'Add', 'Card')
  for (const [number, brand] of [['4111', 'Visa'], ['2221 0000', 'Mastercard'], ['3782', 'American Express'], ['6011', 'Discover'], ['3530', 'JCB'], ['6200', 'UnionPay']] as const) {
    await fill(page, 'Number', number)
    await expect(field(page, 'Brand').locator('option:checked'), number).toHaveText(brand)
  }
  await field(page, 'Brand').selectOption('Maestro')
  await fill(page, 'Item name', 'Card')
  await press(page, 'Save')
  await expect(page.getByRole('heading', { name: 'Maestro details' })).toBeVisible()
})

test('a login can have several websites, each with its own rule', async ({ page }) => {
  await stand(page, '/?tab', {})
  await choose(page, 'Add', 'Login')
  await fill(page, 'Item name', 'Bakery')
  await fill(page, 'Website', 'no website')
  await press(page, 'Save')
  await expect(page.getByRole('alert')).toHaveText('Not a website')
  await expect(field(page, 'Website')).toBeFocused()
  await fill(page, 'Website', 'bakery.example/?next=https://shop.example')
  await expect(page.getByRole('alert')).toHaveCount(0)

  for (const [at, address, rule] of [[2, 'rye.example/login', 'Exact'], [3, '^https://.*\\.bakery\\.example', 'Regular expression'], [4, 'javascript://bakery.example/%0aalert(1)', 'Never']] as const) {
    await press(page, 'Add website')
    await expect(field(page, `Website ${at}`)).toBeFocused()
    await page.keyboard.type(address)
    await press(page, `Match detection, ${address}`)
    const rules = field(page, 'Match detection')
    await expect(rules.locator('option')).toHaveText(['Default (Base domain)', 'Base domain', 'Host', 'Starts with', 'Exact', 'Regular expression', 'Never'])
    await rules.selectOption(rule)
  }
  await press(page, 'Save')
  await expect(page.locator('.value', { hasText: 'Website' }), 'by their letters').toHaveText([
    'Website^https://.*\\.bakery\\.example', 'Websitebakery.example/?next=https://shop.example', 'Websiterye.example/login', 'Websitejavascript://bakery.example/%0aalert(1)',
  ])
  await expect(page.getByRole('link', { name: 'Open website' }), 'only what a browser may open').toHaveCount(2)
  const [saved] = Object.values(await kept(page))
  expect(saved).toEqual({
    type: 'login',
    name: 'Bakery',
    'site https://bakery.example/?next=https://shop.example': true,
    'site https://rye.example/login': 'exact',
    'site ^https://.*\\.bakery\\.example': 'pattern',
    'site javascript://bakery.example/%0aalert(1)': 'never',
  })

  await press(page, 'Edit')
  await press(page, 'Match detection, https://rye.example/login')
  await field(page, 'Match detection').selectOption('Default (Base domain)')
  await press(page, 'Remove, javascript://bakery.example/%0aalert(1)')
  await press(page, 'Save')
  await expect(page.locator('.value', { hasText: 'Website' })).toHaveCount(3)
  expect(Object.values(await kept(page))[0]).toMatchObject({ 'site https://rye.example/login': true })
})

test('a login has fields of its own, of four kinds, and each can get another name', async ({ page }) => {
  await stand(page, '/?tab', {})
  await choose(page, 'Add', 'Login')
  await fill(page, 'Item name', 'Bakery')
  for (const [kind, label] of [['Text', 'Member'], ['Hidden', 'PIN'], ['Checkbox', 'Stay signed in'], ['Linked', 'Card login']] as const) {
    await press(page, 'Add field')
    await expect(field(page, 'Field label')).toBeFocused()
    await field(page, 'Field type').selectOption(kind)
    await fill(page, 'Field label', label)
    await answer(page, 'Add')
    await expect(dialog(page)).toHaveCount(0)
    await expect(field(page, label), 'ready to be filled in').toBeFocused()
  }
  await fill(page, 'Member', '4471')
  await fill(page, 'PIN', '9317')
  await expect(field(page, 'PIN')).toHaveCSS('-webkit-text-security', 'disc')
  await field(page, 'Stay signed in').check()
  await expect(field(page, 'Card login').locator('option')).toHaveText(['Username', 'Password'])
  await field(page, 'Card login').selectOption('Password')
  await press(page, 'Edit field, Member')
  await expect(dialog(page), 'what it is stays').not.toContainText('Field type')
  await fill(page, 'Field label', 'Member number')
  await answer(page, 'Save')
  await press(page, 'Save')

  await expect(title(page)).toHaveText('View login')
  await expect(page.locator('.part', { hasText: 'Custom fields' })).toHaveText(`Custom fieldsMember number4471PIN${HIDDEN}Stay signed inCard loginPassword`)
  await expect(field(page, 'Stay signed in')).toBeChecked()
  await expect(field(page, 'Stay signed in'), 'a view changes nothing').toBeDisabled()
  await press(page, 'Copy, PIN')
  await expect.poll(async () => (await calls(page)).at(-1)).toEqual(['copied', '9317'])
  await press(page, 'Edit')
  await press(page, 'Remove, Stay signed in')
  await press(page, 'Save')
  await expect(page.locator('.part', { hasText: 'Custom fields' })).toHaveText(`Custom fieldsMember number4471PIN${HIDDEN}Card loginPassword`)
})

test('a star, and a folder that is made on the way', async ({ page }) => {
  await stand(page, '/?tab', {})
  await choose(page, 'Add', 'Note')
  await fill(page, 'Item name', 'Recipe')
  await press(page, 'Favorite')
  await expect(page.getByRole('button', { name: 'Favorite' })).toHaveAttribute('aria-pressed', 'true')
  await press(page, 'New folder')
  await fill(page, 'Name', 'Kitchen')
  await answer(page, 'Save')
  await expect(pick(page, 'Folder').locator('option:checked')).toHaveText('Kitchen')
  await press(page, 'Save')
  await expect(page.locator('.head')).toHaveText('RecipeKitchen')
  await expect(page.getByRole('main').getByLabel('Favorite')).toBeVisible()
  await press(page, 'Back')
  await expect(section(page, 'Favorites')).toContainText('Recipe')
})

test('a passkey shows since when it is there, and can be taken off its login', async ({ page }) => {
  await stand(page, '/?tab', { shop: { ...LOGINS.shop, 'passkey a1': { creationDate: '2026-03-01T10:00:00.000Z' }, 'passkey b2': {} } })
  await page.getByRole('button', { name: 'Shop ada' }).click()
  const passkeys = page.getByText('Passkey', { exact: true }).locator('..')
  await expect(passkeys).toHaveText([/^PasskeyCreated 1 Mar 2026, \d\d:\d\d$/, 'PasskeyKept'])
  await press(page, 'Edit')
  await page.getByRole('button', { name: 'Remove, Passkey' }).first().click()
  await press(page, 'Save')
  await expect(passkeys).toHaveText(['PasskeyKept'])
})

test('a verification code runs out and comes anew, and what makes none stays hidden', async ({ page }) => {
  await page.clock.install({ time: '2026-12-28T10:00:00Z' })
  await stand(page, '/?tab', { shop: LOGINS.shop!, odd: { name: 'Odd', code: 'otpauth://hotp/Odd?secret=GEZDGNBV' } })
  await page.getByRole('button', { name: 'Shop ada' }).click()
  const code = () => values(page).then((all) => all['Verification code'])
  await expect.poll(code).toMatch(/^\d{3} \d{3}$/)
  await page.clock.pauseAt('2026-12-28T10:05:01Z')
  const clock = page.getByRole('img', { name: '29 seconds' })
  await expect(clock).not.toHaveClass(/danger/)
  const middle = async (one: Locator) => one.boundingBox().then((box) => box!.y + box!.height / 2)
  expect(await middle(clock), 'level with the button beside it').toBeCloseTo(await middle(page.getByRole('button', { name: 'Copy, Verification code' })), 0)
  const first = await code()
  await page.clock.fastForward(24_000)
  await expect(page.getByRole('img', { name: '5 seconds' }), 'it says so in another colour').toHaveClass(/danger/)
  expect(await code()).toBe(first)
  await page.clock.fastForward(6000)
  await expect(page.getByRole('img', { name: '29 seconds' })).toBeVisible()
  expect(await code()).not.toBe(first)
  await page.clock.resume()
  await press(page, 'Back')
  await page.getByRole('button', { name: 'Odd', exact: true }).click()
  await expect.poll(code).toBe(HIDDEN)
  await press(page, 'Show, Verification code')
  expect(await code()).toBe('otpauth://hotp/Odd?secret=GEZDGNBV')
})

test('what stood in a field before is under earlier values', async ({ page }) => {
  await stand(page, '/?tab', { bank: LOGINS.bank! })
  await page.getByRole('button', { name: 'Bank 40291177' }).click()
  await expect(page.getByText('Last edited:')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Earlier values' })).toHaveCount(0)
  await press(page, 'Edit')
  await fill(page, 'Username', '5551')
  await fill(page, 'Password', 'another one')
  await fill(page, 'PIN', '2000')
  await press(page, 'Save')
  await press(page, 'Earlier values')
  await expect(title(page)).toHaveText('Earlier values')
  const before = page.getByRole('main').getByRole('listitem')
  await expect(before.filter({ hasText: /^Username, .*40291177$/ })).toHaveCount(1)
  await expect(before.filter({ hasText: new RegExp(`^Password, .*${HIDDEN}$`) })).toHaveCount(1)
  await before.filter({ hasText: /^PIN, / }).getByRole('button', { name: /^Copy/ }).click()
  await expect.poll(async () => (await calls(page)).at(-1)).toEqual(['copied', '9317'])
  await press(page, 'Back')
  await expect(title(page)).toHaveText('View login')
})

/** Each way to something of an item, and what is there after the main password. */
const WAYS: Record<string, [go: (page: Page) => Promise<void>, isThere: (page: Page) => Promise<void>]> = {
  open: [(page) => page.getByRole('button', { name: 'Bank 40291177', exact: true }).click(), (page) => expect(title(page)).toHaveText('View login')],
  'open out of the search': [(page) => search(page).fill('bank').then(() => search(page).press('Enter')), (page) => expect(title(page)).toHaveText('View login')],
  'copy the password': [(page) => choose(page, 'Copy, Bank', 'Copy password'), (page) => expect(toast(page)).toHaveText('Password copied')],
  'copy the code': [(page) => choose(page, 'Copy, Bank', 'Copy verification code'), (page) => expect(toast(page)).toHaveText('Verification code copied')],
  'copy a note': [(page) => press(page, 'Copy note, Wi-Fi'), (page) => expect(toast(page)).toHaveText('Note copied')],
  'copy an address': [(page) => choose(page, 'Copy, Me', 'Copy address'), (page) => expect(toast(page)).toHaveText('Address copied')],
  edit: [(page) => choose(page, 'More, Bank', 'Edit'), (page) => expect(title(page)).toHaveText('Edit login')],
  clone: [(page) => choose(page, 'More, Bank', 'Clone'), (page) => expect(field(page, 'Item name')).toHaveValue('Bank - Clone')],
  delete: [(page) => choose(page, 'More, Bank', 'Delete'), (page) => expect(dialog(page)).toContainText('Move it to the trash?')],
}
for (const [way, [go, isThere]] of Object.entries(WAYS)) {
  test(`an item that asks for the main password does so before it gives anything away: ${way}`, async ({ page }) => {
    const asking = (fields?: Fields) => ({ ...fields, reprompt: true })
    await stand(page, '/?tab', { bank: asking(LOGINS.bank), wifi: asking(LOGINS.wifi), me: asking(OTHERS.me) })
    await go(page)
    await expect(again(page)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    await expect(search(page)).toBeVisible()
    expect(await calls(page), 'nothing left the vault').toEqual([])
    await go(page)
    await again(page).fill('not this one')
    await answer(page, 'OK')
    await expect(page.getByRole('alert')).toHaveText(/^Wrong password/)
    await again(page).fill(PASSWORD)
    await answer(page, 'OK')
    await isThere(page)
  })
}

test('the wish for the main password is a tick in the form, and what a row shows can be copied without it', async ({ page }) => {
  await stand(page, '/?tab', { bank: LOGINS.bank! })
  await choose(page, 'More, Bank', 'Edit')
  await field(page, 'Ask for the main password').check()
  await press(page, 'Save')
  await choose(page, 'Copy, Bank', 'Copy username')
  await expect(toast(page)).toHaveText('Username copied')
  await page.getByRole('button', { name: 'Bank 40291177', exact: true }).click()
  await expect(dialog(page)).toBeVisible()
  await again(page).fill(PASSWORD)
  await answer(page, 'OK')
  await press(page, 'Copy, Password')
  await expect(toast(page), 'inside of the item nobody asks again').toHaveText('Password copied')
  await press(page, 'Edit')
  await field(page, 'Ask for the main password').uncheck()
  await press(page, 'Save')
  await expect(title(page)).toHaveText('View login')
  await press(page, 'Back')
  await page.getByRole('button', { name: 'Bank 40291177', exact: true }).click()
  await expect(title(page)).toHaveText('View login')
})

test.describe('beside a web page', () => {
  test.skip(({ browserName }) => browserName === 'webkit', 'Safari has no extension of ours')

  test('on another website the person decides, and can save it for the next time', async ({ page }) => {
    await stand(page, '/?popup')
    const ask = () => chooseIn(section(page, 'All items'), 'More, Bank', 'Autofill')
    await ask()
    await expect(dialog(page)).toHaveText('Another websiteSavedbank.exampleThis pageshop.exampleAutofill and save this websiteAutofillCancel')
    await expect(dialog(page).getByRole('button', { name: 'Cancel' }), 'Enter alone does nothing').toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toHaveCount(0)
    expect(await calls(page)).toEqual([])

    await ask()
    await answer(page, 'Autofill')
    await expect.poll(() => calls(page)).toEqual([['fill', 'bank', { sure: true }]])
    expect(await kept(page), 'nothing was changed').toEqual(LOGINS)

    // the same out of the item
    await section(page, 'All items').getByRole('button', { name: 'Bank 40291177' }).click()
    await press(page, 'Autofill')
    await answer(page, 'Autofill and save this website')
    await expect.poll(() => calls(page)).toHaveLength(2)
    expect(await kept(page)).toEqual({ ...LOGINS, bank: { ...LOGINS.bank, 'site https://shop.example': true } })
    await press(page, 'Back')
    await page.evaluate(() => standIn.tell())
    await expect(section(page, 'Autofill suggestions'), 'from then on it belongs here').toContainText('Bank')
  })

  test('a page without a lock gets no login of the one with it, unless the person says so', async ({ page }) => {
    await stand(page, '/?popup&page=http://shop.example')
    await expect(section(page, 'Autofill suggestions')).toHaveText('Autofill suggestions0')
    await chooseIn(section(page, 'All items'), 'More, Shop', 'Autofill')
    await expect(dialog(page)).toContainText('Savedshop.exampleThis pagehttp://shop.example')
    await answer(page, 'Cancel')
    expect(await calls(page)).toEqual([])
  })

  test('a form in a frame of another website gets a card only after a yes to that one', async ({ page }) => {
    await stand(page, '/?popup', OTHERS)
    await page.evaluate(() => void (standIn.fills = 'https://pay.example'))
    const card = section(page, 'Autofill suggestions').getByRole('button', { name: 'Debit card Visa, *1111' })
    await card.click()
    await expect(dialog(page)).toHaveText('Another websiteThis pageshop.exampleIts formpay.exampleAutofillCancel')
    await answer(page, 'Cancel')
    await card.click()
    await answer(page, 'Autofill')
    const first = ['fill', 'card', { sure: false }]
    await expect.poll(() => calls(page)).toEqual([first, first, ['fill', 'card', { sure: false, frame: 'https://pay.example' }]])
    expect(await toast(page).innerText()).toBe('')
    await card.click()
    await expect(dialog(page)).toBeVisible()
    // the page has put another frame in its place before the person was done reading
    await page.evaluate(() => void (standIn.fills = 'https://other.example'))
    await answer(page, 'Autofill')
    await expect(toast(page)).toHaveText('No field for it on this page')
  })

  test('a login that asks for the main password goes nowhere before it', async ({ page }) => {
    await stand(page, '/?popup', { shop: { ...LOGINS.shop, reprompt: true }, bank: { ...LOGINS.bank, reprompt: true } })
    const row = section(page, 'Autofill suggestions').getByRole('button', { name: 'Shop ada' })
    await row.click()
    await answer(page, 'OK')
    await expect(page.getByRole('alert')).toHaveText(/^Wrong password/)
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    expect(await calls(page)).toEqual([])
    await row.click()
    await again(page).fill(PASSWORD)
    await page.keyboard.press('Enter')
    await expect.poll(() => calls(page)).toEqual([['fill', 'shop', { sure: false }]])

    await choose(page, 'More, Bank', 'Autofill')
    await again(page).fill(PASSWORD)
    await answer(page, 'OK')
    await expect(dialog(page), 'then it still asks about the website').toContainText('Another website')
    await answer(page, 'Autofill')
    await expect.poll(async () => (await calls(page)).at(-1)).toEqual(['fill', 'bank', { sure: true }])
  })
})

/** Moves an item to the trash by the menu of its row. */
const remove = async (page: Page, name: string) => {
  await choose(page, `More, ${name}`, 'Delete')
  await answer(page, 'Delete')
  await expect(toast(page)).toHaveText('Moved to the trash')
}
const here = (page: Page) => names(page).filter({ visible: true })

test('what is deleted waits in the trash until somebody takes it back', async ({ page }) => {
  const { bank, cinema, shop } = LOGINS
  await stand(page, '/?tab', { bank: bank!, cinema: cinema!, shop: shop! })
  await page.getByRole('button', { name: 'Shop ada' }).click()
  await press(page, 'Delete')
  await answer(page, 'Cancel')
  await expect(title(page)).toHaveText('View login')
  await press(page, 'Delete')
  await answer(page, 'Delete')
  await expect(names(page)).toHaveText(['Bank', 'Cinema'])
  await search(page).fill('shop')
  await expect(page.locator('.body.list')).toHaveText('Nothing found')
  await search(page).fill('')
  await remove(page, 'Bank')

  await open(page, 'Settings', 'Vault', 'Trash (2)')
  await expect(here(page)).toHaveText(['Bank', 'Shop'])
  await press(page, 'Restore, Bank')
  await expect(toast(page)).toHaveText('Restored')
  await here(page).getByText('Shop').click()
  await expect(title(page)).toHaveText('View login')
  expect((await values(page)).Username).toBe('ada')
  await expect(page.getByRole('button', { name: 'Edit' }), 'it is only there to look at').toHaveCount(0)
  await press(page, 'Restore')
  await expect(page.getByText('Nothing in the trash')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Empty the trash' })).toHaveCount(0)
  await press(page, 'Back')
  await press(page, 'Back')
  await open(page, 'Vault')
  await expect(names(page)).toHaveText(['Bank', 'Cinema', 'Shop'])
})

test('deleted forever it is gone, one by one or all that is in the trash', async ({ page }) => {
  const { bank, cinema, dentist, shop } = LOGINS
  await stand(page, '/?tab', { bank: bank!, cinema: cinema!, dentist: dentist!, shop: shop! })
  const all = () => page.evaluate(async () => (await standIn.vault.list()).map(({ id }) => id))
  for (const name of ['Bank', 'Dentist', 'Shop']) await remove(page, name)
  await open(page, 'Settings', 'Vault', 'Trash (3)')
  await press(page, 'Delete, Bank')
  await expect(dialog(page)).toContainText('Delete it forever?')
  await answer(page, 'Cancel')
  await expect(here(page)).toHaveText(['Bank', 'Dentist', 'Shop'])
  await press(page, 'Delete, Bank')
  await answer(page, 'Delete')
  await expect(toast(page)).toHaveText('Deleted')
  await expect(here(page)).toHaveText(['Dentist', 'Shop'])
  expect(await all()).toEqual(['cinema', 'dentist', 'shop'])
  await press(page, 'Empty the trash')
  await expect(dialog(page)).toContainText('Delete 2 items forever?')
  await answer(page, 'Delete')
  await expect(page.getByText('Nothing in the trash')).toBeVisible()
  expect(await all()).toEqual(['cinema'])
})

test('an item that asks for the main password does so in the trash, too', async ({ page }) => {
  await stand(page, '/?tab', { bank: { ...LOGINS.bank, reprompt: true } })
  await page.evaluate(async () => {
    await standIn.vault.remove('bank')
    standIn.tell()
  })
  await open(page, 'Settings', 'Vault', 'Trash (1)')
  for (const go of [() => here(page).getByText('Bank').click(), () => press(page, 'Delete, Bank')]) {
    await go()
    await expect(again(page)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(title(page)).toHaveText('Trash')
  }
  await here(page).getByText('Bank').click()
  await again(page).fill(PASSWORD)
  await answer(page, 'OK')
  await expect(title(page)).toHaveText('View login')
})

test('deleted out of its form, an item leaves the person at the list', async ({ page }) => {
  await stand(page, '/?tab', { bank: LOGINS.bank!, shop: LOGINS.shop! })
  await page.getByRole('button', { name: 'Shop ada' }).click()
  await press(page, 'Edit')
  await fill(page, 'Username', 'nobody')
  await press(page, 'Delete')
  await answer(page, 'Delete')
  await expect(names(page)).toHaveText(['Bank'])
  await expect(search(page)).toBeVisible()
})
