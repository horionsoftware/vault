// Walks through every screen in both themes, checks each with axe, and leaves a picture of each in test-results/pictures
import { type BrowserContextOptions, expect, type Page, test } from '@playwright/test'
import axe from 'axe-core'

import type { Bitwarden } from '../../src/screens/host'
import { several } from '../../src/vault/entry'
import { begin, changed, choose, exchange, field, fill, lockWithPasskey, names, noDisk, open, PASSWORD, press, search, stand, title, unlock, zip } from './hands'
import { LOGINS } from './logins'
import { OTHERS } from './others'
import { again, answer, chooseIn, pick, section, tick, toast } from './screens/rows'

const [SITE, SCREENS] = ['http://localhost:4569', 'http://localhost:4570']

const FORMATS = {
  popup: { address: `${SCREENS}/?popup`, viewport: { width: 480, height: 600 }, deviceScaleFactor: 2 },
  phone: { address: `${SCREENS}/`, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
  wide: { address: `${SCREENS}/?tab`, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 },
} satisfies Record<string, BrowserContextOptions & { address: string }>
type Format = keyof typeof FORMATS

/** One of each kind, with all that an item can have. */
const ITEMS = {
  ...LOGINS,
  ...OTHERS,
  bank: {
    ...LOGINS.bank,
    folder: 'Money',
    favourite: true,
    'passkey a1': { creationDate: '2026-03-01T10:00:00.000Z' },
    'site https://online.bank.example/login': 'exact',
    'line 2': { name: 'Branch', value: 'Garden Street', hidden: false },
    'line 3': { name: 'Stay signed in', value: 'true', hidden: false, type: 'checkbox' },
    'line 4': { name: 'Card login', value: 'username', hidden: false, type: 'linked' },
  },
  card: { ...OTHERS.card, folder: 'Money/Cards' },
  library: { ...LOGINS.library, favourite: true },
}
/** For what is hard on a layout. */
const LONG = {
  name: 'The Society of Friends of the Botanical Garden and of its Tropical Houses',
  username: 'ada.augusta.byron.countess.of.lovelace@friends-of-the-botanical-garden.example',
  password: `${'aB3!xYz9'.repeat(25)}`,
  folder: 'Everything about gardens/The Society of Friends of the Botanical Garden',
  favourite: true,
  notes: 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft\n'.repeat(3),
  'site https://members.friends-of-the-botanical-garden.example/a/very/long/way/to/the/front/door?from=the-street': true,
  'line 1': { name: 'The number on the back of the card that every member of the society has', value: '0123456789'.repeat(12), hidden: false },
}
const rows = Object.values(LOGINS).filter(({ password }) => password).map((fields) => [fields.name, several(fields, 'site')[0]![0], fields.username, fields.password])
const CSV = [['name', 'url', 'username', 'password'], ...rows].map((row) => row.map((cell) => JSON.stringify(cell)).join(',')).join('\n')

type Look = (screen: string) => Promise<void>
const walk = (name: string, formats: Format[], way: (page: Page, look: Look, format: Format, address: string) => Promise<void>) => {
  for (const format of formats) for (const colorScheme of ['light', 'dark'] as const) {
    test(`${format}, ${name}, ${colorScheme}`, async ({ browser }) => {
      test.setTimeout(180_000)
      const { address, ...options } = FORMATS[format]
      const context = await browser.newContext({ ...options, colorScheme })
      const page = await context.newPage()
      const said: string[] = []
      page.on('console', (message) => message.type() === 'error' && said.push(message.text()))
      page.on('pageerror', (error) => said.push(String(error)))
      await way(page, async (screen) => {
        await expect(page.locator('.app')).toBeVisible()
        await page.screenshot({ path: `test-results/pictures/${format}-${screen}-${colorScheme}.png` })
        await page.evaluate(axe.source)
        const { violations } = await page.evaluate(() => axe.run())
        expect.soft(violations.map(({ id, nodes }) => [id, ...nodes.map(({ html, any }) => `${html} ${any[0]?.message ?? ''}`)]), screen).toEqual([])
        const wide = await page.evaluate(() =>
          [...document.querySelectorAll('*')]
            .filter((one) => one.scrollWidth > one.clientWidth + 1 && (getComputedStyle(one).overflowX === 'auto' || one.matches('header, footer, .find, nav')))
            .map((one) => one.outerHTML.slice(0, 80)))
        expect.soft(wide, `${screen} is too wide`).toEqual([])
        const over = await page.evaluate(() =>
          [...document.querySelectorAll(':is(header, footer, .rows > li, .lines > li, .box) > :not(.unseen, svg, select) + :not([popover])')]
            .filter((one) => one.checkVisibility() && one.getBoundingClientRect().left < one.previousElementSibling!.getBoundingClientRect().right - 1)
            .map((one) => one.outerHTML.slice(0, 80)))
        expect.soft(over, `${screen}: what stands in a line covers something`).toEqual([])
        const out = await page.evaluate(() =>
          [...document.querySelectorAll('.card *')]
            .filter((one) => one.checkVisibility() && one.getBoundingClientRect().right > one.closest('.card')!.getBoundingClientRect().right)
            .map((one) => one.outerHTML.slice(0, 80)))
        expect.soft(out, `${screen}: something stands out of its card`).toEqual([])
        const cut = await page.evaluate(() =>
          [...document.querySelectorAll('.rows > li, .lines > li')].filter((one) => one.checkVisibility() && one.scrollHeight > one.clientHeight).map((one) => one.outerHTML.slice(0, 80)))
        expect.soft(cut, `${screen}: a line is higher than its place`).toEqual([])
        const aside = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.front')].map((one) => one.offsetWidth - one.clientWidth))
        expect.soft(aside.filter(Boolean), `${screen} keeps room free for a scrollbar, which a Mac does not have`).toEqual([])
        const { width, height } = page.viewportSize()!
        const whole = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])
        expect.soft(whole, `${screen}: only what is inside of the page scrolls`).toEqual([width, height])
      }, format, address)
      expect(said).toEqual([])
      await context.close()
    })
  }
}

/** What is on the screen that is in front. */
const front = (page: Page) => page.locator('.screen:not([inert])').last()
const scrollDown = (page: Page) => front(page).locator('.body').evaluate((body) => body.scrollTo(0, body.scrollHeight))
/** To the first screen of a tab, from anywhere. */
const goHome = async (page: Page, tab: string) => {
  const tabs = page.getByRole('navigation')
  while (!(await tabs.isVisible())) await press(page, 'Back')
  await tabs.getByRole('button', { name: tab, exact: true }).click()
}

walk('the first visit', ['phone', 'wide'], async (page, look) => {
  await page.goto(SITE)
  await look('start')
  await press(page, 'Create a vault')
  await look('create')
  await fill(page, 'Main password', 'too short')
  await press(page, 'Create')
  await expect(page.getByRole('alert')).toHaveText('At least 12 characters')
  await look('create-refused')
  await press(page, 'Suggest')
  const words = field(page, 'Main password')
  await expect(words).toHaveValue(/^\S+( \S+){5}$/)
  expect(await words.evaluate((one) => [one.scrollWidth - one.clientWidth, one.scrollHeight - one.clientHeight]), 'all six words can be read').toEqual([0, 0])
  await look('create-suggested')
  await fill(page, 'Main password', PASSWORD)
  await fill(page, 'Again', PASSWORD)
  await press(page, 'Create')
  await expect(title(page)).toHaveText('Sync')
  await look('sync-first')
  await press(page, 'Not now')
  await look('list-empty')
  await press(page, 'Import from Bitwarden or a browser')
  await look('import')
  const give = (name: string, content: string) => page.locator('input[type=file]').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) })
  await give('nothing.txt', 'nothing that anybody exports')
  await expect(page.getByRole('alert')).toHaveText('Not a file that Vault can read')
  await look('import-refused')
  await give('bitwarden.zip', zip('data.json'))
  await expect(page.getByRole('alert')).toHaveText('Export it as .json, without the attachments')
  await look('import-refused-zip')
  await give('logins.csv', CSV)
  await expect(page.getByText('13 items')).toBeVisible()
  await look('import-found')
  await press(page, 'Import')
  await expect(page.getByText('Now delete the file')).toBeVisible()
  await look('import-done')
})

walk('ways to open a vault', ['phone', 'wide'], async (page, look) => {
  await page.goto(SITE)
  await press(page, 'Open my vault')
  await look('open')
  await page.locator('input[type=file]').setInputFiles('docs/example.vault')
  await expect(field(page, 'Main password')).toBeFocused()
  await look('open-backup')
  await begin(page, `${SITE}/?`)
  await exchange(page, 'newer')
  await expect(page.getByText('Update Vault to open it')).toBeVisible()
  await look('newer')
  await exchange(page, 'damaged')
  await expect(page.getByText("This device's copy is damaged")).toBeVisible()
  await look('damaged')
  await press(page, 'Remove from this device')
  await look('damaged-remove')
})

walk('the list and its menus', ['popup', 'phone', 'wide'], async (page, look, format, address) => {
  await stand(page, address, ITEMS)
  await expect(names(page).first()).toBeVisible()
  await look('list')
  if (format !== 'wide') {
    await scrollDown(page)
    await look('list-end')
  }
  for (const [menu, screen] of [['Add', 'add'], ['Copy, Me', 'copy'], ['More, Me', 'more'], ...(format === 'wide' ? [] : [['Folder', 'folder'], ['Type', 'type']])] as const) {
    await (format === 'popup' && /Me/.test(menu) ? section(page, 'All items').getByRole('button', { name: menu, exact: true }) : page.getByRole('button', { name: menu, exact: true })).click()
    await expect(page.getByRole('menuitem').first()).toBeFocused()
    await look(`list-menu-${screen}`)
    await page.keyboard.press('Escape')
  }
  if (format === 'wide') await open(page, 'Money')
  else await choose(page, 'Folder', 'Money')
  await expect(section(page, 'Items')).toContainText('Bank')
  await look('list-folder')
  if (format !== 'wide') {
    await press(page, 'Filters')
    await look('list-filters-hidden')
    await press(page, 'Filters')
    await press(page, 'Folder: Money')
  } else await open(page, 'Vault')
  await page.getByRole('heading', { name: 'All items' }).click()
  await look('list-closed')
  await page.getByRole('heading', { name: 'All items' }).click()
  await search(page).fill('mail')
  await look('search')
  await page.keyboard.press('ArrowDown')
  await look('search-arrow')
  await choose(page, 'Copy, Mail', 'Copy password')
  await expect(toast(page)).toHaveText('Password copied')
  await look('list-copied')
  await search(page).fill('zebra')
  await look('search-nothing')
})

/** An item of each kind, and what the pictures of it are called. */
const KINDS = [['Bank', 'Login'], ['Debit card', 'Card'], ['Me', 'Identity'], ['Wi-Fi', 'Note'], ['Server', 'SSH key']] as const

walk('an item of each kind', ['popup', 'phone', 'wide'], async (page, look, format, address) => {
  await stand(page, address, ITEMS)
  for (const [name, kind] of KINDS) {
    const word = kind.toLowerCase().replace(' ', '-')
    await search(page).fill(name)
    await search(page).press('Enter')
    await expect(page.getByText('Last edited:')).toBeVisible()
    if (kind === 'Login') await expect(page.locator('.clock')).toBeVisible()
    await look(`view-${word}`)
    const show = front(page).getByRole('button', { name: /^Show, / })
    while (await show.count()) await show.first().click()
    await scrollDown(page)
    await look(`view-${word}-shown`)
    await press(page, 'Edit')
    await look(`edit-${word}`)
    if (kind === 'Login') {
      await press(page, 'Match detection, https://bank.example')
      await front(page).getByText('Autofill options').scrollIntoViewIfNeeded()
      await look('edit-login-match')
    }
    await scrollDown(page)
    await look(`edit-${word}-end`)
    await press(page, 'Cancel')
    if (format !== 'wide') await press(page, 'Back')
  }
})

walk('new items, and the generator of a form', ['popup', 'phone', 'wide'], async (page, look, _, address) => {
  await stand(page, address, ITEMS)
  for (const [, kind] of KINDS) {
    await choose(page, 'Add', kind)
    await look(`new-${kind.toLowerCase().replace(' ', '-')}`)
    await press(page, 'Cancel')
  }
  await choose(page, 'Add', 'Login')
  await fill(page, 'Item name', '')
  await press(page, 'Save')
  await expect(page.getByText('It needs a name')).toBeVisible()
  await look('new-login-no-name')
  await fill(page, 'Item name', 'Bakery')
  await fill(page, 'Website', 'no website')
  await press(page, 'Save')
  await expect(page.getByText('Not a website')).toBeVisible()
  await look('new-login-no-website')
  await press(page, 'Generate, Password')
  await look('form-generator-password')
  await press(page, 'Back')
  await press(page, 'Generate, Username')
  await look('form-generator-username')
  await press(page, 'Use this username')
  await fill(page, 'Website', 'bakery.example')
  await press(page, 'Save')
  await expect(toast(page)).toHaveText('Login added')
  await look('view-login-added')
})

walk('what an item asks', ['popup', 'phone', 'wide'], async (page, look, format, address) => {
  await stand(page, address, { ...ITEMS, cinema: { ...LOGINS.cinema, reprompt: true } })
  await choose(page, 'More, Cinema', 'Delete')
  await expect(again(page)).toBeFocused()
  await look('ask-main-password')
  await again(page).fill('not this one')
  await answer(page, 'OK')
  await expect(page.getByRole('alert')).toContainText('Wrong password')
  await look('ask-main-password-wrong')
  await page.keyboard.press('Escape')
  await choose(page, 'More, Trains', 'Delete')
  await look('ask-delete')
  await answer(page, 'Delete')
  await choose(page, 'Add', 'Folder')
  await look('ask-new-folder')
  await answer(page, 'Save')
  await expect(page.getByRole('alert')).toHaveText('A folder needs a name')
  await look('ask-new-folder-no-name')
  await page.keyboard.press('Escape')
  if (format === 'popup') {
    await chooseIn(section(page, 'All items'), 'More, Bank', 'Autofill')
    await look('ask-another-website')
    await answer(page, 'Cancel')
    await page.evaluate(() => void (standIn.fills = 'https://pay.example'))
    await section(page, 'Autofill suggestions').getByRole('button', { name: 'Debit card Visa, *1111' }).click()
    await look('ask-another-frame')
    await answer(page, 'Cancel')
    await page.evaluate(() => void (standIn.fills = false))
    await section(page, 'Autofill suggestions').getByRole('button', { name: 'Shop ada', exact: true }).click()
    await expect(toast(page)).toHaveText('No field for it on this page')
    await look('list-not-filled')
  }
  await chooseIn(section(page, 'All items'), 'More, Bank', 'Edit')
  await press(page, 'Add field')
  await look('ask-new-field')
  await page.keyboard.press('Escape')
  await press(page, 'Edit field, Branch')
  await look('ask-field-name')
  await page.keyboard.press('Escape')
  await fill(page, 'Password', 'another one')
  await fill(page, 'Username', '5551')
  await press(page, 'Save')
  await expect(toast(page)).toHaveText('Saved')
  if (format !== 'wide') await expect(search(page)).toBeVisible()
  await search(page).fill('bank')
  await search(page).press('Enter')
  await press(page, 'Earlier values')
  await expect(front(page).getByRole('listitem')).toHaveCount(2)
  await look('earlier-values')
})

walk('the generator', ['popup', 'phone', 'wide'], async (page, look, _, address) => {
  await stand(page, address, {})
  await open(page, 'Generator')
  await expect(page.locator('output')).toHaveText(/^.{20}$/)
  await look('generator-password')
  await fill(page, 'Length', '128')
  await look('generator-password-long')
  await press(page, 'Copy')
  await fill(page, 'Length', '20')
  await page.getByRole('radio', { name: 'Passphrase' }).check()
  await look('generator-passphrase')
  await press(page, 'Copy')
  await page.getByRole('radio', { name: 'Username' }).check()
  await look('generator-username')
  await pick(page, 'Type').selectOption('Plus addressed email')
  await look('generator-username-address')
  await press(page, 'Generator history')
  await expect(page.locator('li .code')).toHaveCount(2)
  await look('generator-history')
  await press(page, 'Clear history')
  await expect(page.getByText('Nothing yet')).toBeVisible()
  await look('generator-history-empty')
})

walk('the settings', ['popup', 'phone', 'wide'], async (page, look, format, address) => {
  await stand(page, address, { ...ITEMS, trains: LOGINS.trains! })
  // one of the pages has the name of a tab
  const enter = (name: string) => front(page).getByRole('button', { name, exact: true }).click()
  await open(page, 'Settings')
  await look('settings')
  for (const name of ['Account security', 'Autofill', ...(format === 'phone' ? [] : ['Notifications']), 'Vault', 'Appearance', 'About']) {
    await enter(name)
    if (['Autofill', 'Notifications'].includes(name) && format !== 'phone') {
      await fill(page, 'Website', 'news.example')
      await press(page, 'Add')
      await expect(field(page, 'Website')).toHaveValue('')
      await front(page).locator('.body').evaluate((body) => body.scrollTo(0, 0))
    }
    const word = name.toLowerCase().replace(' ', '-')
    await look(`settings-${word}`)
    if (name === 'Autofill') {
      await scrollDown(page)
      await look('settings-autofill-end')
    }
    await press(page, 'Back')
  }

  await enter('Vault')
  await enter('Folders')
  await look('folders')
  await press(page, 'Edit, Money')
  await look('ask-folder-name')
  await page.keyboard.press('Escape')
  await press(page, 'Delete, Money')
  await look('ask-delete-folder')
  await answer(page, 'Cancel')
  for (const name of ['Money', 'Money/Cards']) {
    await press(page, `Delete, ${name}`)
    await answer(page, 'Delete')
  }
  await expect(page.getByText('No folders')).toBeVisible()
  await look('folders-empty')
  await press(page, 'Back')
  await enter('Trash')
  await look('trash-empty')
  await page.evaluate(async () => {
    for (const id of ['bank', 'shop', 'wifi']) await standIn.vault.remove(id)
    standIn.tell()
  })
  await expect(page.getByRole('button', { name: 'Empty the trash' })).toBeVisible()
  await look('trash')
  await press(page, 'Delete, Bank')
  await look('ask-delete-forever')
  await answer(page, 'Cancel')
  await press(page, 'Empty the trash')
  await look('ask-empty-trash')
  await answer(page, 'Cancel')
  await front(page).getByRole('button', { name: 'Bank 40291177' }).click()
  await expect(page.getByText('Last edited:')).toBeVisible()
  await look('view-deleted')
  await press(page, 'Back')
  await press(page, 'Back')
  if (format !== 'popup') {
    await press(page, 'Export')
    await look('export')
    await press(page, 'Back')
  }
  await press(page, 'Back')
  await press(page, 'Account security')
  await press(page, 'Main password')
  await look('main-password')
  await press(page, 'Back')
  await press(page, 'Remove from this device')
  await look('ask-remove')
  await answer(page, 'Cancel')
  if (format === 'phone') return
  await tick(page, 'Unlock with a PIN').click()
  await look('ask-pin')
})

walk('a Bitwarden account', ['popup', 'wide'], async (page, look, format, address) => {
  const stands = (now?: Bitwarden) => page.evaluate((now) => {
    standIn.bitwarden = now
    standIn.tell()
  }, now)
  const email = 'ada.augusta.byron.countess.of.lovelace@friends-of-the-botanical-garden.example'
  await stand(page, address, ITEMS)
  await stands({ state: 'signed out', email })
  await expect(page.locator('.line')).toBeVisible()
  await look('list-bitwarden')
  if (format === 'popup') return
  await stands()
  await open(page, 'Settings', 'Vault', 'Bitwarden')
  await look('bitwarden')
  await stands({ state: 'asks', email, question: { email, both: 285, here: { made: 0, changed: 0, dropped: 0 }, there: { made: 12, changed: 1, dropped: 3 } } })
  await expect(page.getByText('285 items in both')).toBeVisible()
  await look('bitwarden-asks')
  await stands({ state: 'done', email, at: Date.now(), stuck: { bank: 'The field Notes exceeds the maximum encrypted value length of 10000 characters.' }, apart: 3 })
  await expect(page.getByRole('heading', { name: 'Not synced' })).toBeVisible()
  await look('bitwarden-done')
  for (const state of ['password', 'signed out', 'silent'] as const) {
    await stands({ state, email, at: Date.now() })
    await expect(page.locator('.card')).toHaveText(new RegExp(`${email}.*Bitwarden`))
    await look(`bitwarden-${state.replace(' ', '-')}`)
  }
  await press(page, 'Disconnect')
  await look('ask-disconnect')
})

walk('a locked vault', ['popup', 'phone', 'wide'], async (page, look, format, address) => {
  await stand(page, address)
  await page.getByRole('button', { name: /^Account, / }).click()
  await look('account')
  await press(page, 'Lock now')
  await look('unlock')
  await unlock(page, 'not this one')
  await expect(page.getByRole('alert')).toContainText('Wrong password')
  await look('unlock-refused')
  await unlock(page)
  await expect(title(page)).toHaveText('Account')
  if (format !== 'phone') {
    await press(page, 'Account security')
    await tick(page, 'Unlock with a PIN').click()
    await fill(page, 'PIN', '2468')
    await answer(page, 'Save')
    await expect(tick(page, 'Unlock with a PIN')).toBeChecked()
    await press(page, 'Back')
    await press(page, 'Lock now')
    await look('unlock-pin')
    await page.keyboard.type('1111')
    await expect(page.getByRole('alert')).toHaveText('Wrong PIN')
    await look('unlock-pin-refused')
    await page.keyboard.type('2468')
    await expect(title(page)).toHaveText('Account')
  }
  await lockWithPasskey(page)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Use a passkey' })).toBeVisible()
  await look('unlock-passkey')
  await page.addInitScript(noDisk)
  await page.reload()
  await look('no-storage')
})

walk('what is long', ['popup', 'phone', 'wide'], async (page, look, format, address) => {
  await stand(page, address, { ...LOGINS, long: LONG })
  await search(page).fill('society')
  await look('long-search')
  await press(page, 'Clear')
  if (format === 'wide') await open(page, LONG.folder)
  else await choose(page, 'Folder', LONG.folder)
  await look('long-list')
  await page.getByRole('button', { name: new RegExp(`^${LONG.name}`) }).first().click()
  await press(page, 'Show, Password')
  await look('long-view')
  await scrollDown(page)
  await look('long-view-end')
  await press(page, 'Edit')
  await press(page, 'Show, Password')
  await look('long-edit')
  await scrollDown(page)
  await look('long-edit-end')
  await press(page, 'Cancel')
  await goHome(page, 'Settings')
  for (const name of ['Vault', 'Folders']) await front(page).getByRole('button', { name, exact: true }).click()
  await look('long-folders')
})

walk('the ways of a sync', ['phone', 'wide'], async (page, look, _, address) => {
  await stand(page, address)
  await open(page, 'Settings', 'Vault', 'Sync')
  await page.evaluate((name) => (standIn.name = name), LONG.username)
  await press(page, 'Sign in to FKN')
  await expect(page.getByRole('button', { name: `Sync with ${LONG.username}` })).toBeEnabled()
  await look('sync-long-name')
  await press(page, `Sync with ${LONG.username}`)
  await expect(page.getByRole('button', { name: 'Done' })).toBeVisible()
  await look('sync-done')
  await goHome(page, 'Vault')
  await page.evaluate(async () => {
    standIn.why = 'signed out'
    await standIn.vault.sync()
    standIn.tell()
    new BroadcastChannel('vault').postMessage(null)
  })
  await expect(page.locator('.line')).toHaveText('Signed out of FKNSign in')
  await look('list-signed-out')
  await page.getByRole('button', { name: /^Account, / }).click()
  await look('account-signed-out')
  await page.evaluate(async (password) => {
    standIn.why = undefined
    const other = standIn.computer()
    await other.create('another main password')
    for (const name of ['Bakery', 'Swimming pool', 'Tax office']) await other.set(name, { name, password })
    standIn.mine.put((await other.backup())!)
  }, PASSWORD)
  await press(page, 'Sign in')
  await expect(page.getByRole('button', { name: 'Open it' })).toBeVisible()
  await press(page, 'Open it')
  await look('sync-other')
  await fill(page, 'Its main password', 'another main password')
  await press(page, 'Open')
  await expect(page.getByText('3 items')).toBeVisible()
  await look('sync-other-found')
  await press(page, 'Replace it')
  await look('ask-replace')
})

walk('setup in the browser', ['wide'], async (page, look, _, address) => {
  await page.goto(address)
  await look('setup-agree')
  await stand(page, address)
  await page.goto(`${address}#ready`)
  await expect(page.getByText('Pin Vault')).toBeVisible()
  await look('setup-ready')
})

walk('the popup before there is a vault, and larger', ['popup'], async (page, look, _, address) => {
  await page.goto(address)
  await look('start')
  await stand(page, address, {})
  await look('list-empty')
  await choose(page, 'Add', 'Login')
  await page.setViewportSize({ width: 720, height: 600 })
  await page.evaluate(() => (document.documentElement.style.fontSize = '150%'))
  await look('new-login-large')
})

test('one sees where the keyboard is', async ({ browser }) => {
  test.setTimeout(120_000)
  const context = await browser.newContext(FORMATS.popup)
  const page = await context.newPage()
  await stand(page, `${SCREENS}/?tab`, { bank: ITEMS.bank, wifi: LOGINS.wifi! })
  const seen: string[] = []
  for (const [place, words] of [['', 'Bank'], ['#item/bank', 'Last edited'], ['#edit/wifi', 'Item details'], ['#generator', 'Include'], ['#settings', 'About'], ['#settings/security', 'Lock']]) {
    await page.goto(`${SCREENS}/?tab${place}`)
    await page.reload()
    await expect(page.getByText(words!).first()).toBeVisible()
    for (let presses = 0; presses < 16; presses += 1) {
      await page.keyboard.press('Tab')
      const [name, around] = await page.evaluate(() => {
        const { outerHTML, offsetWidth, offsetHeight } = document.activeElement as HTMLElement
        return [outerHTML.slice(0, 80), 2 * (offsetWidth + offsetHeight)] as const
      })
      // after the last one it leaves the page
      if (name.startsWith('<body')) break
      const on = await page.screenshot()
      await page.evaluate(() => (document.activeElement as HTMLElement).blur())
      // a line all around it, about as thick as a border: a pixel of the page has two on each side in a picture
      expect.soft(await changed(page, on, await page.screenshot()), name).toBeGreaterThan(1.5 * 2 * around)
      seen.push(name)
    }
  }
  for (const kind of ['checkbox', 'radio', 'number', '<select', '<summary', '<textarea', '<a ']) expect(seen.join('\n')).toContain(kind)
  await context.close()
})

test('before there is a vault everything stands in the middle of a wide window', async ({ page }) => {
  await page.setViewportSize(FORMATS.wide.viewport)
  await page.goto(SITE)
  for (const [name, next] of [['Create a vault', 'Create a vault'], ['Create', 'Back'], ['Open my vault', 'Open my vault'], ['Sign in to FKN', 'Back']] as const) {
    const { x, width } = (await page.getByRole('button', { name, exact: true }).boundingBox())!
    // but for the room of a scrollbar
    expect(Math.abs(x + width / 2 - 640), name).toBeLessThan(10)
    await press(page, next)
  }
})

test('nothing stands under the notch or the home bar of a phone', async ({ browser }) => {
  const context = await browser.newContext({ ...FORMATS.phone, viewport: { width: 390, height: 450 } })
  const page = await context.newPage()
  await stand(page, `${SCREENS}/`)
  await (await context.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34 } })
  const box = async (name: string) => (await page.getByRole('button', { name, exact: true }).boundingBox())!
  const bottom = async (name: string) => (await box(name)).y + (await box(name)).height
  await expect.poll(async () => (await box('Add')).y).toBeGreaterThanOrEqual(59)
  expect(await bottom('Generator'), 'the tabs').toBeLessThanOrEqual(450 - 34)
  await choose(page, 'Add', 'Login')
  expect((await box('Back')).y).toBeGreaterThanOrEqual(59)
  expect(await bottom('Save'), 'the foot of a form').toBeLessThanOrEqual(450 - 34)
  await press(page, 'Cancel')
  await open(page, 'Settings', 'Account security')
  await scrollDown(page)
  expect(await bottom('Remove from this device'), 'also at the end of what scrolls').toBeLessThanOrEqual(450 - 34)
  await context.close()
})

test('an iPhone outside of its Home Screen', async ({ browser }) => {
  const context = await browser.newContext(FORMATS.phone)
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: false })
    CSS.supports = (name: string) => name === '-webkit-touch-callout'
  })
  const page = await context.newPage()
  await page.goto(SITE)
  await expect(page.locator('body')).toHaveText('VaultAdd to Home Screen')
  await page.screenshot({ path: 'test-results/pictures/phone-iphone-light.png' })
  await context.close()
})
