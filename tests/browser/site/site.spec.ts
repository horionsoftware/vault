import { expect, type Page } from '@playwright/test'

import { add, begin, choose, create, exchange, field, fill, fillMemory, names, noDisk, open, PASSWORD, press, search, startDisk, stopDisk, test, title, unlock } from '../hands'

const BANK = { 'Item name': 'Bank', Username: '40291177', Password: 'wide-Harbor-41!', Website: 'bank.example' }
const SHOP = { 'Item name': 'Shop', Username: 'ada', Password: 't7kQ2xRm9VbL!', Website: 'shop.example' }

const account = (page: Page) => page.getByRole('button', { name: /^Account, / })
const said = (page: Page) => page.locator('.toast')
const answer = (page: Page, name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click()
/** Opens the form, which has the keyboard then. */
const start = async (page: Page) => {
  await choose(page, 'Add', 'Login')
  await expect(field(page, 'Item name')).toBeFocused()
}
const lockAfter15Minutes = async (page: Page) => {
  await open(page, 'Settings', 'Account security')
  await field(page, 'Lock').selectOption('After 15 minutes')
}

test('the first visit makes a vault', async ({ page, browserName }) => {
  await page.goto('/')
  const privacy = page.getByRole('link', { name: 'Privacy', exact: true })
  await expect(privacy).toHaveAttribute('href', 'https://vault.fkn.app/privacy/')
  await press(page, 'Create a vault')
  await expect(field(page, 'Main password')).toBeFocused()
  for (const [password, again, refusal] of [
    ['too short', '', 'At least 12 characters'],
    ['Password1234', 'Password1234', 'Too common'],
    [PASSWORD, `${PASSWORD}s`, 'Not the same'],
  ] as const) {
    await fill(page, 'Main password', password)
    await fill(page, 'Again', again)
    await press(page, 'Create')
    await expect(page.getByRole('alert')).toHaveText(refusal)
  }
  await press(page, 'Suggest')
  await expect(page.getByRole('alert')).toBeEmpty()
  await expect(field(page, 'Main password')).not.toHaveValue(PASSWORD)
  const words = await field(page, 'Main password').inputValue()
  expect(words).toMatch(/^[a-z-]+( [a-z-]+){5}$/)
  await fill(page, 'Again', words)
  await fillMemory(page)
  await press(page, 'Create')
  await expect(page.getByRole('alert')).toHaveText('Not enough memory')
  await press(page, 'Create')
  await expect(title(page)).toHaveText('Sync')
  await expect(page.getByRole('button', { name: 'Sign in to FKN' })).toBeVisible()
  const erases = browserName === 'webkit'
  const alone = erases ? 'The vault is gone after a week without a visit' : 'Only on this device'
  const status = page.getByRole('main').getByRole('status')
  await expect(status, 'before the person says no').toHaveText(alone)
  await press(page, 'Not now')
  await expect(page.getByText('Your vault is empty')).toBeVisible()
  await expect(account(page)).toHaveAccessibleName(`Account, ${alone}`)
  await expect(status, 'over the list only where somebody has to do something about it').toHaveCount(erases ? 1 : 0)
  await page.reload()
  await expect(privacy).toBeVisible()
  await unlock(page, words)
  await expect(page.getByText('Your vault is empty')).toBeVisible()
})

test('Safari keeps the vault of an app in the Dock', async ({ page }) => {
  await page.addInitScript(() => {
    const { matchMedia } = globalThis
    globalThis.matchMedia = (query) => (query === '(display-mode: standalone)' ? { ...matchMedia(query), matches: true } : matchMedia(query))
  })
  await begin(page)
  await expect(account(page)).toHaveAccessibleName('Account, Only on this device')
})

test('the browser is asked once to keep the vault, and not before there is one', async ({ page }) => {
  await page.addInitScript(() => {
    // not on `navigator.storage` itself, which WebKit makes anew
    StorageManager.prototype.persist = async () => {
      document.documentElement.dataset.asked = `${Number(document.documentElement.dataset.asked ?? 0) + 1}`
      return true
    }
  })
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Create a vault' })).toBeVisible()
  await expect(page.locator('html')).not.toHaveAttribute('data-asked')
  await begin(page)
  await add(page, SHOP)
  await expect(page.locator('html')).toHaveAttribute('data-asked', '1')
})

test('a login is added, found, copied and changed', async ({ page }) => {
  await begin(page)
  await press(page, 'New login')
  await expect(field(page, 'Item name')).toBeFocused()
  for (const name of ['Item name', 'Username', 'Password', 'Notes']) await expect(field(page, name)).toHaveJSProperty('spellcheck', false)
  await press(page, 'Generate, Password')
  await press(page, 'Use this password')
  await expect(field(page, 'Password')).toHaveValue(/^\S{20}$/)
  await press(page, 'Save')
  await expect(page.getByRole('alert')).toHaveText('It needs a name')
  await expect(field(page, 'Item name')).toBeFocused()
  await page.keyboard.type('Bäckerei')
  await fill(page, 'Username', 'ada')
  await fill(page, 'Password', 'Rye 0O1l!')
  await fill(page, 'Website', 'no website')
  await press(page, 'Save')
  await expect(page.getByRole('alert')).toHaveText('Not a website')
  // on a phone the keyboard covers whatever is further down
  await expect(field(page, 'Website'), 'the words stand at their field').toBeFocused()
  await fill(page, 'Website', 'bakery.example/?next=https://shop.example')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await press(page, 'Add website')
  await expect(field(page, 'Website 2')).toBeFocused()
  await page.keyboard.type('javascript://bakery.example/%0aalert(1)')
  await fill(page, 'Authenticator key', 'GEZDGNBVGY3TQOJQ')
  await press(page, 'Add field')
  await field(page, 'Field type').selectOption('Hidden')
  await fill(page, 'Field label', 'PIN')
  await answer(page, 'Add')
  await expect(field(page, 'PIN')).toBeFocused()
  await page.keyboard.type('9317')
  await press(page, 'Save')

  await expect(title(page)).toHaveText('View login')
  await expect(said(page)).toHaveText('Login added')
  const link = page.getByRole('link', { name: 'Open website', exact: true })
  await expect(link, 'only what is a website opens').toHaveCount(1)
  await expect(link).toHaveAttribute('href', 'https://bakery.example/?next=https://shop.example')
  await expect(page.getByText(/^\d{3} \d{3}$/)).toBeVisible()
  await expect(page.getByRole('img', { name: /^\d+ seconds$/ })).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText(/Rye|9317/)
  await press(page, 'Show, Password')
  await expect(page.locator('.digit, .sign')).toHaveText(['0', '1', '!'])
  await page.evaluate(() => {
    const { writeText } = Clipboard.prototype
    Clipboard.prototype.writeText = () => {
      Clipboard.prototype.writeText = writeText
      return Promise.reject(new DOMException('', 'NotAllowedError'))
    }
  })
  await press(page, 'Copy, Password')
  await expect(said(page)).toHaveText('Not copied')
  await press(page, 'Copy, Password')
  await expect(said(page)).toHaveText('Password copied')
  await search(page).click()
  await page.keyboard.press('ControlOrMeta+V')
  await expect(search(page)).toHaveValue('Rye 0O1l!')
  await expect(names(page), 'nobody finds a password by searching for it').toHaveCount(0)
  await expect(search(page)).toHaveAccessibleDescription('Nothing found')
  for (const words of ['BACK', 'ada', 'bakery.ex', 'ada back']) {
    await search(page).fill(words)
    await expect(names(page), words).toHaveText(['Bäckerei'])
  }

  await search(page).press('Enter')
  await press(page, 'Edit')
  await fill(page, 'Username', 'ada@mail.example')
  await fill(page, 'Authenticator key', '')
  await press(page, 'Save')
  await expect(said(page)).toHaveText('Saved')
  await expect(page.locator('.value', { hasText: 'Username' })).toContainText('ada@mail.example')
  await expect(page.getByText('Verification code'), 'what is emptied is gone').toHaveCount(0)
  await press(page, 'Earlier values')
  for (const label of ['Username', 'Authenticator key']) await expect(page.getByText(new RegExp(`^${label}, \\d+ \\w+ \\d{4}`))).toBeVisible()
  await press(page, 'Back')

  await press(page, 'Edit')
  await fill(page, 'Username', 'nobody')
  await press(page, 'Cancel')
  await expect(page.locator('.value', { hasText: 'Username' })).toContainText('ada@mail.example')
  await press(page, 'Edit')
  await expect(field(page, 'Username'), 'Cancel forgets the edit').toHaveValue('ada@mail.example')
})

test('it locks after the chosen time, and says at once when a password is wrong', async ({ page }) => {
  await page.clock.install()
  await begin(page)
  await add(page, SHOP)
  await lockAfter15Minutes(page)
  await open(page, 'Vault')
  await page.clock.fastForward('14:00')
  await search(page).press('s')
  await page.clock.fastForward('14:00')
  await expect(names(page), 'it was used in between').toHaveText(['Shop'])
  await page.clock.fastForward('02:00')
  await expect(title(page)).toHaveText('Your vault is locked')
  await expect(field(page, 'Main password')).toBeFocused()
  await expect(page.locator('body')).not.toContainText('Shop')
  await unlock(page, 'not this one')
  await expect(page.getByRole('alert')).toHaveText(/^Wrong password\. It was set on \d+ \w{3}$/)
  await expect(field(page, 'Main password')).toBeFocused()
  await unlock(page)
  await expect(names(page)).toHaveText(['Shop'])
})

test('after a sleep it locks as soon as somebody is there', async ({ page }) => {
  // no timer has run yet by then
  await page.addInitScript(() => Object.assign(globalThis, { setInterval: () => 0 }))
  await begin(page)
  await lockAfter15Minutes(page)
  const shows = () => page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))
  for (const [hours, wake] of [[5, () => page.mouse.move(100, 100)], [10, shows]] as const) {
    await page.clock.setSystemTime(Date.now() + hours * 3_600_000)
    await expect(title(page)).toHaveText('Account security')
    await wake()
    await unlock(page)
  }
})

test('a login comes back from the trash, unless it is deleted there too', async ({ page }) => {
  await begin(page)
  await add(page, SHOP)
  await press(page, 'Delete')
  await answer(page, 'Delete')
  await expect(said(page)).toHaveText('Moved to the trash')
  await expect(page.getByText('Your vault is empty')).toBeVisible()
  await open(page, 'Settings', 'Vault', 'Trash (1)')
  await press(page, 'Restore, Shop')
  await expect(page.getByText('Nothing in the trash')).toBeVisible()
  await open(page, 'Vault')
  await choose(page, 'More, Shop', 'Delete')
  await answer(page, 'Delete')
  await open(page, 'Settings', 'Vault', 'Trash (1)')
  await press(page, 'Delete, Shop')
  await expect(page.getByRole('dialog')).toContainText('Delete it forever?')
  await answer(page, 'Cancel')
  await expect(names(page)).toHaveText(['Shop'])
  await press(page, 'Delete, Shop')
  await answer(page, 'Delete')
  await expect(page.getByText('Nothing in the trash')).toBeVisible()
})

test('two tabs show the same, and an edit in each of them stays', async ({ page, context }) => {
  await begin(page)
  await add(page, SHOP)
  const other = await context.newPage()
  await other.goto('/')
  await unlock(other)
  await other.getByRole('button', { name: 'Shop ada' }).click()
  await press(page, 'Edit')
  await press(other, 'Edit')
  await fill(page, 'Username', 'ada@work.example')
  await fill(other, 'Password', 'changed in the other tab')
  await press(page, 'Save')
  await press(other, 'Save')
  await expect(other.locator('.value', { hasText: 'Username' })).toContainText('ada@work.example')
  await press(page, 'Show, Password')
  await expect(page.getByText('changed in the other tab')).toBeVisible()
  await press(other, 'Delete')
  await answer(other, 'Delete')
  await expect(page.getByText('Your vault is empty')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Restore' }), 'it says that it is in the trash').toBeVisible()
  await open(other, 'Settings', 'Vault', 'Trash (1)')
  await press(other, 'Delete, Shop')
  await answer(other, 'Delete')
  await expect(title(page), 'an item that is gone is not shown').toHaveText('Vault')
})

test('a folder gets another name in one tab while the other one edits what is in it', async ({ page, context }) => {
  await begin(page)
  await add(page, SHOP)
  const other = await context.newPage()
  await other.goto('/')
  await unlock(other)
  await choose(page, 'Add', 'Folder')
  await fill(page, 'Name', 'Work')
  await answer(page, 'Save')
  const folder = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true })
  await expect(folder(other, 'Work')).toBeVisible()
  await other.getByRole('button', { name: 'Shop ada' }).click()
  await press(other, 'Edit')
  await field(other, 'Folder').selectOption('Work')
  await press(other, 'Save')
  await folder(page, 'Work').click()
  await expect(names(page)).toHaveText(['Shop'])

  await press(other, 'Edit')
  await open(page, 'Settings', 'Vault', 'Folders')
  await press(page, 'Edit, Work')
  await fill(page, 'Name', 'Office')
  await answer(page, 'Save')
  await expect(folder(other, 'Office')).toBeVisible()
  await fill(other, 'Username', 'ada@work.example')
  await press(other, 'Save')
  await expect(other.locator('.head')).toContainText('Office')
  await expect(folder(other, 'Work')).toHaveCount(0)

  await press(page, 'Delete, Office')
  await expect(page.getByRole('dialog')).toContainText('Its items stay, without a folder.')
  await answer(page, 'Delete')
  await expect(other.locator('.head')).toContainText('No folder')
  await expect(names(other)).toHaveText(['Shop'])
  await expect(other.locator('.value', { hasText: 'Username' })).toContainText('ada@work.example')
})

test('Lock now locks every tab at once', async ({ page, context }) => {
  await begin(page)
  await add(page, SHOP)
  const other = await context.newPage()
  await other.goto('/')
  await unlock(other)
  await expect(names(other)).toHaveText(['Shop'])
  await account(page).click()
  await press(page, 'Lock now')
  await expect(field(page, 'Main password')).toBeVisible()
  await expect(field(other, 'Main password')).toBeVisible()
  await expect(other.locator('body')).not.toContainText('Shop')
})

test("the browser's own way back works", async ({ page }) => {
  await begin(page)
  await add(page, BANK)
  await press(page, 'Back')
  await add(page, SHOP)
  await press(page, 'Back')
  await search(page).fill('shop')
  await search(page).press('Enter')
  await press(page, 'Edit')
  await expect(title(page)).toHaveText('Edit login')
  await page.goBack()
  await expect(title(page)).toHaveText('View login')
  await page.goBack()
  await expect(title(page)).toHaveText('Vault')
  await expect(search(page)).toHaveValue('shop')
  await expect(names(page)).toHaveText(['Shop'])
  await page.goForward()
  await expect(title(page)).toHaveText('View login')
  await page.reload()
  await unlock(page)
  await expect(names(page)).toHaveText(['Bank', 'Shop'])
  await expect(title(page), 'the address does not say which item it was').toHaveText('Vault')
  await start(page)
  await page.keyboard.type('Cinema')
  await page.goBack()
  await start(page)
  await expect(field(page, 'Item name'), 'what somebody typed is not lost on the way back').toHaveValue('Cinema')
  await press(page, 'Cancel')
  await start(page)
  await expect(field(page, 'Item name')).toHaveValue('')
  await press(page, 'Cancel')
  await page.goto('/#item/nobody')
  await expect(title(page), 'an item that is not there').toHaveText('Vault')
  await expect(names(page)).toHaveText(['Bank', 'Shop'])
})

test('the browser asks before what somebody typed is lost, and for nothing else', async ({ page }) => {
  const asks = () => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })))
  const leave = async () => {
    await page.goBack()
    await expect(title(page)).toHaveText('Vault')
  }
  await begin(page)
  await start(page)
  expect(await asks(), 'its password may be in use already').toBe(true)
  await leave()
  expect(await asks(), 'nobody typed anything').toBe(false)
  await start(page)
  await page.keyboard.type('Cinema')
  await leave()
  expect(await asks()).toBe(true)
  await start(page)
  await press(page, 'Cancel')
  await expect(title(page)).toHaveText('Vault')
  expect(await asks()).toBe(false)

  await start(page)
  await page.keyboard.type('Cinema')
  await leave()
  await account(page).click()
  await press(page, 'Remove from this device')
  await answer(page, 'Remove')
  await create(page)
  expect(await asks(), 'it was an edit of the vault that is gone').toBe(false)
  await start(page)
  await expect(field(page, 'Item name')).toHaveValue('')
})

test('the keyboard alone is enough', async ({ page, browserName }) => {
  // Safari on a Mac leaves buttons out of Tab, unless Option is held
  const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
  const here = () => page.evaluate(() => {
    const { textContent, ariaLabel, labels } = document.activeElement as HTMLInputElement
    return textContent || ariaLabel || labels?.[0]?.textContent
  })
  const to = async (name: string) => {
    for (let presses = 0; presses < 30 && (await here()) !== name; presses += 1) await page.keyboard.press(tab)
  }
  const go = async (name: string) => {
    await to(name)
    await page.keyboard.press('Enter')
  }
  await page.setViewportSize({ width: 800, height: 700 })
  await page.goto('/')
  await expect(title(page)).toBeFocused()
  await go('Create a vault')
  await expect(field(page, 'Main password')).toBeFocused()
  await page.keyboard.type(PASSWORD)
  await to('Again')
  await page.keyboard.type(PASSWORD)
  await page.keyboard.press('Enter')
  await expect(title(page)).toHaveText('Sync')
  await go('Not now')
  await expect(search(page)).toBeFocused()
  await go('New login')
  await expect(field(page, 'Item name')).toBeFocused()
  await page.keyboard.type('Bank')
  await page.keyboard.press('Enter')
  await expect(title(page)).toHaveText('View login')
  await go('Back')
  await expect(search(page)).toBeFocused()
  for (const name of ['Cinema', 'Shop']) {
    await add(page, { 'Item name': name })
    await press(page, 'Back')
  }
  const row = (name: string) => page.locator('.row', { hasText: name })
  await expect(search(page)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(row('Bank')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(row('Shop')).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(row('Cinema')).toBeFocused()
  await page.keyboard.type('sh')
  await expect(search(page)).toHaveValue('sh')
  await page.keyboard.press('ArrowDown')
  await expect(search(page), 'the only row is the one that Enter takes').toBeFocused()
  await page.keyboard.press('Enter')
  await expect(title(page)).toHaveText('View login')
  await expect(page.locator('.head')).toContainText('Shop')
})

test("FKN's frame may come into the page, and is seen only with a class", async ({ page }) => {
  await page.route('https://fkn.app/**', (route) => route.fulfill({ contentType: 'text/html', body: '' }))
  await page.goto('/')
  const loaded = page.waitForEvent('requestfinished', (request) => request.url() === 'https://fkn.app/')
  await page.evaluate(() => void document.body.append(Object.assign(document.createElement('iframe'), { src: 'https://fkn.app/', title: 'FKN' })))
  await loaded
  await expect(page.locator('iframe')).toBeHidden()
  await page.evaluate(() => document.documentElement.classList.add('fkn'))
  await expect(page.locator('iframe')).toBeVisible()
})

test('a new main password opens the vault from then on', async ({ page }) => {
  await begin(page)
  await open(page, 'Settings', 'Account security', 'Main password')
  await fill(page, 'Main password', 'a new one for the winter')
  await fill(page, 'Again', 'a new one for the winter')
  await press(page, 'Save')
  await expect(said(page)).toHaveText('Main password changed')
  await expect(title(page)).toHaveText('Account security')
  await page.reload()
  await unlock(page)
  await expect(page.getByRole('alert')).toContainText('Wrong password')
  await unlock(page, 'a new one for the winter')
  await expect(title(page)).toHaveText('Settings')
})

test('the settings have only what does something on a website', async ({ page }) => {
  await begin(page)
  await open(page, 'Settings')
  await expect(page.locator('main .lines b')).toHaveText(['Account security', 'Autofill', 'Vault', 'Appearance', 'About'])
  for (const [name, inside] of [['Account security', ['Unlock with a passkey', 'Lock']], ['Autofill', ['Default match detection']], ['Appearance', ['Theme']]] as const) {
    await open(page, 'Settings', name)
    await expect(page.locator('main label'), name).toHaveText([...inside])
  }
})

test('a copy that the disk changed is not used, and removing it leaves the two ways to go on', async ({ page }) => {
  await begin(page)
  await exchange(page, 'damaged')
  await expect(page.getByText("This device's copy is damaged")).toBeVisible()
  await press(page, 'Remove from this device')
  await expect(page.getByRole('dialog')).toContainText('This cannot be undone.')
  await answer(page, 'Remove')
  await expect(page.getByRole('button', { name: 'Create a vault' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Open my vault' })).toBeVisible()
})

test('a disk that does not answer for a moment is no damage', async ({ page, context }) => {
  await begin(page)
  await add(page, SHOP)
  const other = await context.newPage()
  await other.goto('/')
  await unlock(other)
  await stopDisk(page)
  await add(other, BANK)
  await expect(page.locator('body')).toHaveAttribute('data-asked')
  await expect(names(page), 'what it knows stays').toHaveText(['Shop'])
  await startDisk(page)
  await expect(names(page), 'it looks again by itself').toHaveText(['Bank', 'Shop'])

  await page.reload()
  await expect(field(page, 'Main password')).toBeVisible()
  await stopDisk(page)
  await unlock(page)
  await expect(page.getByRole('alert')).toHaveText('Try again')
  await startDisk(page)
  await fillMemory(page)
  await unlock(page)
  await expect(page.getByRole('alert')).toHaveText('Not enough memory')
  await unlock(page)
  await expect(names(page)).toHaveText(['Bank', 'Shop'])
})

test('a browser without storage says so, and goes on once there is some', async ({ page }) => {
  await page.addInitScript(noDisk)
  await page.goto('/')
  await expect(page.locator('.app')).toHaveText("VaultVault cannot use this browser's storage")
  await startDisk(page)
  await expect(page.getByRole('button', { name: 'Create a vault' })).toBeVisible()
})

test('an older version leaves the file of a newer one alone', async ({ page }) => {
  await begin(page)
  await exchange(page, 'newer')
  await expect(page.locator('.app'), 'there is no button to remove it').toHaveText('VaultUpdate Vault to open it')
  await page.reload()
  await unlock(page)
  await expect(page.getByRole('alert')).toHaveText('Update Vault to open it')
})

test('removing the vault says first what is lost', async ({ page }) => {
  await begin(page)
  await page.reload()
  await press(page, 'Remove from this device')
  await expect(page.getByRole('dialog')).toContainText('The vault is only on this device. It will be gone.')
  await page.keyboard.press('Escape')
  await expect(field(page, 'Main password')).toBeVisible()
  await press(page, 'Remove from this device')
  await answer(page, 'Remove')
  await expect(page.getByRole('button', { name: 'Create a vault' })).toBeVisible()
})

test('the next vault in the same window begins with its whole list', async ({ page }) => {
  await begin(page)
  await press(page, 'Card')
  await open(page, 'Settings', 'Account security')
  await press(page, 'Remove from this device')
  await answer(page, 'Remove')
  await create(page)
  await add(page, SHOP)
  await expect(names(page)).toHaveText(['Shop'])
})

test.describe('on a phone', () => {
  // Firefox has no way to be one for a test
  test.use({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: async ({ browserName }, use) => use(browserName !== 'firefox') })

  test('one screen shows at a time, and nothing that a finger does not ask for', async ({ page, browserName }) => {
    await begin(page)
    await add(page, SHOP)
    await expect(page.getByRole('navigation'), 'an item has the whole screen').toBeHidden()
    await expect(names(page)).toBeHidden()
    await press(page, 'Back')
    await expect(names(page)).toBeVisible()
    await expect(page.getByRole('navigation')).toBeVisible()
    if (browserName !== 'firefox') await expect(search(page), 'a keyboard would cover half of the list').not.toBeFocused()
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'nothing stands beside the screen').toBe(390)
  })
})
