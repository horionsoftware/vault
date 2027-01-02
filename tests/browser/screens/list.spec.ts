import { expect, type Page } from '@playwright/test'

import type { Fields } from '../../../src/vault/items'
import { choose, field, names, open, press, search, stand, test, title } from '../hands'
import { LOGINS } from '../logins'
import { OTHERS } from '../others'
import { calls, chooseIn, dialog, kept, namesIn, pick, section, toast } from './rows'

test.use({ baseURL: 'http://localhost:4570' })

const ALL = { ...LOGINS, ...OTHERS }
const favourite = (fields?: Fields) => ({ ...fields, favourite: true })
const inFolder = (folder: string, fields?: Fields) => ({ ...fields, folder })
const PHONE = { width: 390, height: 844 }
const SHOP = { name: 'Shop ada', exact: true }

test.describe('beside a web page', () => {
  test.skip(({ browserName }) => browserName === 'webkit', 'Safari has no extension of ours')

  test('what fits the page is on top, the one used last first, then the favorites, then everything', async ({ page }) => {
    await stand(page, '/?popup', { ...ALL, bank: favourite(LOGINS.bank), shop: favourite(LOGINS.shop) })
    await expect(namesIn(page, 'Autofill suggestions'), 'another host of the same owner comes last').toHaveText(['Shop', 'Shop, work', 'Shop seller', 'Debit card', 'Me'])
    await expect(page.getByRole('heading', { level: 3 })).toHaveText(['Cards', 'Identities'])
    await expect(namesIn(page, 'Favorites'), 'without what stands above').toHaveText(['Bank'])
    await scroll(page, 1e6)
    await expect(namesIn(page, 'All items')).toHaveText(['Bank', 'Cinema', 'Debit card', /./, /./, /./, /./, /./, 'Me', /./, /./, 'Server', 'Shop', 'Shop seller', 'Shop, work', 'Trains', 'Wi-Fi'])
    await expect(page.locator('.group > :is(.heading, summary)')).toHaveText(['Autofill suggestions5', 'Favorites1', 'All items17'])

    await section(page, 'Autofill suggestions').getByRole('button', { name: 'Shop seller ada@work.example' }).click()
    await expect.poll(() => calls(page)).toEqual([['fill', 'seller', { sure: false }]])
    await page.reload()
    await expect(namesIn(page, 'Autofill suggestions')).toHaveText(['Shop seller', 'Shop', 'Shop, work', 'Debit card', 'Me'])
  })

  test('a press on a suggestion fills, and anywhere else it opens', async ({ page }) => {
    await stand(page, '/?popup')
    const suggestions = section(page, 'Autofill suggestions')
    await suggestions.getByRole('button', SHOP).click()
    const word = suggestions.getByText('Fill', { exact: true }).nth(1)
    await expect(word).toHaveCSS('opacity', '0')
    await suggestions.getByRole('button', { name: 'Shop, work ada@work.example' }).hover()
    await expect(word, 'it says so under the mouse').toHaveCSS('opacity', '1')
    await word.click()
    await expect.poll(async () => (await calls(page)).map(([, id]) => id)).toEqual(['shop', 'work'])

    await section(page, 'All items').getByRole('button', SHOP).click()
    await expect(title(page)).toHaveText('View login')
    await press(page, 'Back')
    await search(page).fill('shop')
    await section(page, 'Search results').getByRole('button', SHOP).click()
    await expect(title(page)).toHaveText('View login')
    expect(await calls(page)).toHaveLength(2)
  })

  test('a page that nothing was saved for has no logins on top', async ({ page }) => {
    await stand(page, '/?popup&page=https://weather.example')
    await expect(page.locator('.group > .heading')).toHaveText('Autofill suggestions0')
    await expect(namesIn(page, 'All items')).toHaveCount(14)
  })

  test('the menu of a row has what can be done there', async ({ page }) => {
    await stand(page, '/?popup', ALL)
    const [suggestions, all] = [section(page, 'Autofill suggestions'), section(page, 'All items')]
    for (const [within, name, first] of [
      [suggestions, 'Shop', ['View']],
      [all, 'Shop', ['Autofill']],
      [all, 'Debit card', ['Autofill']],
      [all, 'Server', []],
      [all, 'Wi-Fi', []],
    ] as const) {
      await within.getByRole('button', { name: `More, ${name}`, exact: true }).click()
      await expect(page.getByRole('menuitem'), name).toHaveText([...first, 'Favorite', 'Edit', 'Clone', 'Delete'])
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menu')).toHaveCount(0)
    }

    await chooseIn(suggestions, 'More, Shop', 'View')
    await expect(title(page)).toHaveText('View login')
    await press(page, 'Back')
    await chooseIn(all, 'More, Shop', 'Autofill')
    await expect.poll(() => calls(page)).toEqual([['fill', 'shop', { sure: false }]])
    await expect(search(page), 'the list stays').toBeVisible()
  })

  test('with nothing in it the vault says so, and offers a first login of this page', async ({ page }) => {
    await stand(page, '/?popup', {})
    await expect(page.locator('.body.list')).toHaveText('Your vault is emptyNew loginImport from Bitwarden or a browser')
    await press(page, 'New login')
    await expect(field(page, 'Item name')).toHaveValue('shop.example')
    await press(page, 'Cancel')
    await press(page, 'Import from Bitwarden or a browser')
    await expect.poll(() => calls(page), 'a file closes a popup').toEqual([['openTab', '#import']])
  })
})

test('every value of a row can be copied', async ({ page }) => {
  await stand(page, '/?tab', { ...ALL, door: { name: 'Door', password: '4711' }, idea: { name: 'Idea' } })
  const menus: Record<string, Record<string, string | RegExp>> = {
    Bank: { username: '40291177', password: 'wide-Harbor-41!', 'verification code': /^\d{6}$/ },
    'Debit card': { number: '4111111111111111', 'security code': '731' },
    Me: { username: 'ada', email: 'ada@mail.example', phone: '+44 7700 900123', address: '12 Garden Street\nHarbor, HB1 2CD\nNowhere' },
    Server: { 'private key': /^-----BEGIN/, 'public key': 'ssh-ed25519 AAAAmadeup ada@attic', fingerprint: 'SHA256:made/up/and/no/key/at/all' },
  }
  const isCopied = async (value: string | RegExp) =>
    expect.poll(async () => (await calls(page)).at(-1)).toEqual(['copied', typeof value === 'string' ? value : expect.stringMatching(value)])
  for (const [name, all] of Object.entries(menus)) {
    for (const [what, value] of Object.entries(all)) {
      await press(page, `Copy, ${name}`)
      await expect(page.getByRole('menuitem')).toHaveText(Object.keys(all).map((what) => `Copy ${what}`))
      await page.getByRole('menuitem', { name: `Copy ${what}` }).click()
      await expect(toast(page)).toHaveText(new RegExp(`^${what} copied$`, 'i'))
      await isCopied(value)
    }
  }
  // one value alone needs no menu
  await press(page, 'Copy password, Door')
  await isCopied('4711')
  await press(page, 'Copy note, Wi-Fi')
  await isCopied(LOGINS.wifi!.notes as string)
  await expect(page.getByRole('button', { name: /^Copy.*Idea/ })).toHaveCount(0)
})

test('a favorite, a clone and what goes to the trash, out of the menu of a row', async ({ page }) => {
  const { cinema } = LOGINS
  const bank = { ...LOGINS.bank, folder: 'Money', 'passkey a1': { credentialId: 'a1' } }
  await stand(page, '/?tab', { bank, cinema: cinema! })
  await choose(page, 'More, Bank', 'Favorite')
  await expect(namesIn(page, 'Favorites')).toHaveText(['Bank'])

  const all = section(page, 'All items')
  await chooseIn(all, 'More, Bank', 'Clone')
  await expect(title(page)).toHaveText('New login')
  await expect(field(page, 'Item name')).toHaveValue('Bank - Clone')
  expect(Object.keys(await kept(page)), 'nothing is saved yet').toEqual(['bank', 'cinema'])
  await press(page, 'Save')
  await expect(title(page)).toHaveText('View login')
  const { bank: _, cinema: __, ...made } = await kept(page)
  const { 'passkey a1': ___, ...rest } = bank
  expect(Object.values(made), 'without the star, and the passkey is for one login alone').toEqual([{ ...rest, type: 'login', name: 'Bank - Clone' }])

  await chooseIn(all, 'More, Bank', 'Unfavorite')
  await expect(section(page, 'Favorites')).toHaveCount(0)
  await chooseIn(all, 'More, Cinema', 'Delete')
  await expect(dialog(page)).toContainText('Move it to the trash?')
  await dialog(page).getByRole('button', { name: 'Delete' }).click()
  await expect(toast(page)).toHaveText('Moved to the trash')
  await expect(names(page)).toHaveText(['Bank', 'Bank - Clone'])
})

test('an edit out of the menu of a row leads back to the list', async ({ page }) => {
  await stand(page, '/?tab')
  await page.setViewportSize(PHONE)
  for (const [button, name] of [['Cancel', 'Bank'], ['Save', 'My bank']] as const) {
    await choose(page, 'More, Bank', 'Edit')
    await expect(title(page)).toHaveText('Edit login')
    await field(page, 'Item name').fill('My bank')
    await press(page, button)
    await expect(search(page)).toBeVisible()
    await expect(names(page).filter({ hasText: /bank/i })).toHaveText([name])
  }
})

test('a website opens out of its row, and only one that a browser can open', async ({ page, context }) => {
  await context.route('https://**', (route) => route.fulfill({ contentType: 'text/html', body: '' }))
  await stand(page, '/?tab', {
    bank: LOGINS.bank!,
    mail: { name: 'Mail', username: 'ada', 'site https://ads.mail.example': 'never', 'site https://mail.example': true },
    old: { name: 'Old', username: 'ada', 'site https://old.example': 'never' },
    phone: { name: 'Phone', username: 'ada', 'site androidapp://com.phone': true, 'site https://phone.example/login': 'exact' },
    shop: { name: 'Shop', username: 'ada', 'site ^https://.*\\.shop': 'pattern' },
    wifi: LOGINS.wifi!,
  })
  const links = page.getByRole('link')
  await expect(links).toHaveCount(4)
  for (const [name, href] of [['Phone', 'https://phone.example/login'], ['Mail', 'https://mail.example'], ['Old', 'https://old.example']] as const) {
    await expect(page.getByRole('link', { name: `Open website, ${name}` })).toHaveAttribute('href', href)
  }
  const opens = page.waitForEvent('popup')
  await page.getByRole('link', { name: 'Open website, Bank' }).click()
  await expect(await opens).toHaveURL('https://bank.example/')
  expect(Object.keys((await page.evaluate(() => standIn.vault.memory())).used), 'it was used now').toEqual(['bank'])
})

test('a section that somebody closed stays closed, but shows what they look for', async ({ page }) => {
  await stand(page, '/?tab', { ...LOGINS, bank: favourite(LOGINS.bank) })
  const all = section(page, 'All items')
  // the browser shows it at once, and says so only afterwards
  const closed = () => page.evaluate(async () => (await chrome.storage.local.get<{ closed?: string[] }>()).closed?.length)
  await page.getByRole('heading', { name: 'All items' }).click()
  await expect(all.getByRole('button', SHOP)).toBeHidden()
  await expect.poll(closed).toBe(1)
  await page.reload()
  await expect(section(page, 'Favorites').getByRole('button', { name: 'Bank 40291177', exact: true })).toBeVisible()
  await expect(all.getByRole('button', SHOP)).toBeHidden()
  await search(page).fill('shop')
  await expect(section(page, 'Search results').getByRole('button', SHOP)).toBeVisible()
  await search(page).fill('')
  await expect(all.getByRole('button', SHOP)).toBeHidden()
  await page.getByRole('heading', { name: 'All items' }).click()
  await expect(all.getByRole('button', SHOP)).toBeVisible()
  await expect.poll(closed).toBe(0)
  await search(page).fill('shop')
  await page.getByRole('heading', { name: 'Search results' }).click()
  await expect(section(page, 'Search results').getByRole('button', SHOP)).toBeHidden()
  await search(page).fill('')
  await expect(all.getByRole('button', SHOP), 'nobody closed this one').toBeVisible()
  await page.reload()
  await expect(all.getByRole('button', SHOP)).toBeVisible()
})

test('a search goes over everything, and Enter opens what it lights', async ({ page }) => {
  await stand(page, '/?tab', { ...ALL, bakery: inFolder('Food', { name: 'Bäckerei', username: 'ada', 'site https://rye.example': true }) })
  await page.setViewportSize(PHONE)
  for (const [words, found] of [
    ['BACK', ['Bäckerei']],
    ['ada back', ['Bäckerei']],
    ['rye.ex', ['Bäckerei']],
    ['food', ['Bäckerei']],
    ['visa', ['Debit card']],
    ['mail', ['Electricity', 'Mail', 'Trains']],
    ['wide-Harbor', []],
  ] as const) {
    await search(page).fill(words)
    await expect(names(page), words).toHaveText([...found])
  }
  await expect(page.locator('.body.list')).toHaveText('Nothing found')
  await expect(search(page), 'also for those who only hear it').toHaveAccessibleDescription('Nothing found')
  await press(page, 'Clear')
  await expect(search(page)).toBeFocused()
  await search(page).press('Enter')
  await expect(search(page), 'nothing is lit before somebody typed').toHaveAccessibleDescription('')
  await search(page).fill('shop')
  await expect(page.locator('.group > summary')).toHaveText('Search results3')
  await expect(search(page)).toHaveAccessibleDescription('Shop ada')
  await search(page).press('Enter')
  await expect(title(page)).toHaveText('View login')
  await expect(page.locator('.head')).toContainText('Shop')
  await press(page, 'Back')
  await expect(search(page), 'the next search takes its place').toHaveValue('shop')
  await expect(search(page)).toBeFocused()
  await page.keyboard.type('m')
  await expect(search(page)).toHaveValue('m')
})

test('the arrows go through the rows, and what somebody types goes to the search', async ({ page }) => {
  await stand(page, '/?tab', { ...LOGINS, bank: favourite(LOGINS.bank) })
  const row = (name: string, within = 'All items') => section(page, within).getByRole('button', { name, exact: true })
  await expect(search(page)).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(search(page), 'nothing is above it').toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(row('Bank 40291177', 'Favorites')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(row('Cinema ada')).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('ArrowUp')
  await expect(row('Bank 40291177'), 'also from the buttons of a row').toBeFocused()
  await page.keyboard.type('sh')
  await expect(search(page)).toHaveValue('sh')
  await page.keyboard.press('ArrowDown')
  await expect(row('Shop seller ada@work.example', 'Search results'), 'the first one is lit already').toBeFocused()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await search(page).fill('cinema')
  await expect(names(page)).toHaveText(['Cinema'])
  await page.keyboard.press('ArrowDown')
  await expect(search(page), 'the only row is the one that Enter takes').toBeFocused()
})

const many = (count: number, more?: Fields) => Object.fromEntries(Array.from({ length: count }, (_, at) => [`many ${at}`, { name: `Login ${at}`, password: 'made up', ...more }]))
const scroll = (page: Page, to: number) => page.locator('.body').last().evaluate((body, to) => void (body.scrollTop = to), to)
/** What shows of the long list with that name: the place and the name of each row, from the top. */
const inSight = (page: Page, name: string | RegExp) =>
  section(page, name).locator('li').evaluateAll((rows) => {
    const body = rows[0]!.closest('.body')!.getBoundingClientRect()
    const isSeen = (row: Element) => row.getBoundingClientRect().bottom > body.top && row.getBoundingClientRect().top < body.bottom
    return rows.filter(isSeen).map((row) => [Number(row.ariaPosInSet), row.querySelector('b')!.textContent] as const)
  })

test('of a long list only the rows around those that show are in the page, and each comes into sight', async ({ page }) => {
  await stand(page, '/?tab', { ...LOGINS, ...many(250) })
  await page.setViewportSize(PHONE)
  const rows = section(page, 'All items').locator('li')
  await expect(rows.first()).toHaveAttribute('aria-setsize', '264')
  const seen = new Map<number, string | null>()
  for (let top = 0; seen.size < 264 && top < 264 * 80; top += 500) {
    await scroll(page, top)
    // none is missing between the first and the last one that show, and they fill the screen
    const shows = async () => (await inSight(page, 'All items')).map(([place]) => place)
    await expect.poll(async () => (await shows()).length, `at ${top}`).toBeGreaterThan(top ? 9 : 7)
    const places = await shows()
    expect(places).toEqual(places.map((_, at) => places[0]! + at))
    for (const [place, name] of await inSight(page, 'All items')) seen.set(place, name)
    expect(await rows.count()).toBeLessThan(60)
  }
  const names = Object.values({ ...LOGINS, ...many(250) }).map(({ name }) => name as string)
  expect([...seen.values()]).toEqual(names.sort(new Intl.Collator(undefined, { numeric: true }).compare))

})

test('the rows that show are there, whatever became larger or smaller, and however many there are', async ({ page }) => {
  await stand(page, '/?tab', many(200))
  await page.setViewportSize(PHONE)
  const list = section(page, 'All items').getByRole('list')
  /** Scrolls so that this row is the first that shows. */
  const scrollTo = (row: number) =>
    list.evaluate((list, row) => {
      const body = list.closest('.body')!
      body.scrollTop += list.getBoundingClientRect().top - body.getBoundingClientRect().top + row * (list.getBoundingClientRect().height / Number(list.firstElementChild!.ariaSetSize))
    }, row)
  /** How many of the places in sight have no row, one every ten pixels. */
  const missing = () =>
    list.evaluate((list) => {
      const { top, height } = list.closest('.body')!.getBoundingClientRect()
      const rows = [...list.children].map((row) => row.getBoundingClientRect())
      return Array.from({ length: Math.floor(height / 10) }, (_, at) => top + 10 * at).filter((y) => !rows.some((row) => row.top - 10 < y && y < row.bottom + 10)).length
    })
  await scrollTo(182)
  await expect.poll(missing).toBe(0)
  await page.evaluate(async (more) => {
    await standIn.vault.add(more)
    standIn.tell()
  }, Object.fromEntries(Object.entries(many(220)).slice(200)))
  await expect(list.locator('li').first()).toHaveAttribute('aria-setsize', '220')
  // whoever still counts with 200 rows takes that for the same place
  await scrollTo(200.2)
  await expect.poll(missing, 'there are more').toBe(0)
  await scrollTo(100)
  await expect.poll(missing).toBe(0)
  for (const size of ['24px', '12px', '']) {
    await page.evaluate((size) => void (document.documentElement.style.fontSize = size), size)
    await expect.poll(missing, `the text is ${size || 'as before'}`).toBe(0)
  }
  await page.setViewportSize({ width: 390, height: 3000 })
  await expect.poll(missing, 'the window is higher').toBe(0)
})

test('the list is drawn again for what is new, and not for a look that finds nothing', async ({ page }) => {
  await stand(page, '/?tab', LOGINS)
  await expect(names(page)).not.toHaveCount(0)
  const drawnBy = (change: object) => page.evaluate(async (change) => {
    await standIn.vault.add(change as Parameters<typeof standIn.vault.add>[0])
    standIn.drawn = 0
    standIn.tell()
    await new Promise((done) => setTimeout(done, 300))
    return standIn.drawn
  }, change)
  expect(await drawnBy({})).toBe(0)
  expect(await drawnBy(many(1))).toBeGreaterThan(0)
})

test('arrows that come faster than the screen shows them go one row each', async ({ page }) => {
  await stand(page, '/?tab', many(200))
  await page.setViewportSize(PHONE)
  await expect(search(page)).toBeFocused()
  await page.evaluate(async () => {
    const { port1, port2 } = new MessageChannel()
    for (let presses = 0; presses < 60; presses += 1) {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
      // a task of its own for each, as the browser does it, and no time to draw
      await new Promise((done) => {
        port1.onmessage = done
        port2.postMessage('')
      })
    }
  })
  await expect(page.getByRole('button', { name: 'Login 59', exact: true })).toBeFocused()
})

test('the list stays where it was while somebody looks at an item', async ({ page }) => {
  await stand(page, '/?tab', { ...LOGINS, ...many(250) })
  await page.setViewportSize(PHONE)
  await scroll(page, 1e6)
  await expect(names(page).last()).toHaveText('Wi-Fi')
  await expect(names(page).last()).toBeInViewport()
  await names(page).last().click()
  await expect(title(page)).toHaveText('View note')
  await page.goBack()
  await expect(names(page).last()).toBeInViewport()
})

test('the keyboard goes on from the row that somebody was in, however far they scrolled since', async ({ page }) => {
  await stand(page, '/?tab', { ...LOGINS, ...many(250) })
  await page.setViewportSize(PHONE)
  const row = (name: string) => page.getByRole('button', { name, exact: true })
  // more than once: WebKit can bring a row with the keyboard into sight a moment after it got it
  const goAway = () =>
    expect.poll(async () => {
      await scroll(page, 9000)
      return (await inSight(page, /./))[0]?.[0]
    }).toBeGreaterThan(100)
  for (const [words, first] of [['login', 'Login 1'], ['', 'Bank 40291177']] as const) {
    await search(page).fill(words)
    await goAway()
    await page.keyboard.press('ArrowDown')
    await expect(row(first), 'out of the search').toBeFocused()
    await expect(row(first)).toBeInViewport()
  }
  for (let presses = 0; presses < 8; presses += 1) await page.keyboard.press('ArrowDown')
  for (const [key, next] of [['ArrowDown', 'Login 3'], ['ArrowUp', 'Login 2'], ['ArrowUp', 'Login 1']] as const) {
    await goAway()
    await page.keyboard.press(key)
    await expect(row(next)).toBeFocused()
    await expect(row(next)).toBeInViewport()
  }
  await goAway()
  await page.keyboard.type('login 24')
  await expect(search(page)).toHaveValue('login 24')
  await expect.poll(() => inSight(page, 'Search results'), 'from the top').toEqual(expect.arrayContaining([[1, 'Login 24'], [2, 'Login 124'], [3, 'Login 224']]))
})

test('the arrows get from one long section to the next, and what comes up when one closes is there', async ({ page }) => {
  await stand(page, '/?tab', { ...LOGINS, ...many(60, { favourite: true }) })
  await page.setViewportSize(PHONE)
  const row = (within: string, name: string) => section(page, within).getByRole('button', { name, exact: true })
  await page.keyboard.press('ArrowDown')
  await expect(row('Favorites', 'Login 0')).toBeFocused()
  await row('Favorites', 'Login 59').focus()
  await page.keyboard.press('ArrowDown')
  await expect(row('All items', 'Bank 40291177')).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(row('Favorites', 'Login 59')).toBeFocused()
  await scroll(page, 0)
  await page.getByRole('heading', { name: 'Favorites' }).click()
  await expect.poll(async () => (await inSight(page, 'All items')).map(([place]) => place)).toEqual(expect.arrayContaining([1, 2, 3, 4, 5, 6, 7, 8]))
})

test('the trash can be long, too', async ({ page }) => {
  await stand(page, '/?tab', { ...LOGINS, ...many(120, { deleted: true }) })
  await page.setViewportSize(PHONE)
  await open(page, 'Settings', 'Vault', 'Trash (120)')
  const rows = page.locator('.screen').last().locator('li')
  expect(await rows.count()).toBeLessThan(60)
  await scroll(page, 1e6)
  await expect(rows.last()).toContainText('Login 119')
  await expect(rows.nth(-5)).toContainText('Login 115')
  await expect(rows.nth(-5)).toBeInViewport()
  await press(page, 'Restore, Login 117')
  await expect(toast(page)).toHaveText('Restored')
  await expect(rows.nth(-3)).toContainText('Login 116')
})

/** Two folders, one inside of the other, and something in no folder. */
const FOLDERS = {
  bank: favourite(inFolder('Money', LOGINS.bank)),
  card: inFolder('Money/Cards', OTHERS.card),
  shop: inFolder('Money', LOGINS.shop),
  wifi: LOGINS.wifi!,
}

test('the filters leave what has both the folder and the type', async ({ page }) => {
  await stand(page, '/?tab', FOLDERS)
  await page.setViewportSize(PHONE)
  await press(page, 'Folder')
  await expect(page.getByRole('menuitem')).toHaveText(['Money', 'Cards', 'No folder'])
  await page.getByRole('menuitem', { name: 'Money' }).click()
  await expect(namesIn(page, 'Favorites')).toHaveText(['Bank'])
  await expect(namesIn(page, 'Items'), 'and not what is further inside').toHaveText(['Bank', 'Shop'])
  await search(page).fill('sho')
  await expect(names(page), 'the search stays inside').toHaveText(['Shop'])
  await search(page).fill('')

  await choose(page, 'Type', 'Card')
  await expect(page.locator('.body.list')).toHaveText('Nothing found')
  await press(page, 'Folder: Money')
  await expect(names(page)).toHaveText(['Debit card'])
  await choose(page, 'Folder', 'Cards')
  await expect(page.getByRole('button', { name: 'Folder: Money/Cards' })).toHaveAttribute('aria-pressed', 'true')
  await expect(names(page)).toHaveText(['Debit card'])

  const filters = page.getByRole('button', { name: 'Filters' })
  await filters.click()
  await expect(page.getByRole('button', { name: 'Type: Card' })).toBeHidden()
  await expect(filters, 'a dot says that the list is not all').toHaveClass(/dot/)
  await page.reload()
  await expect(filters, 'it stays so').toHaveAttribute('aria-expanded', 'false')
  await expect(filters).not.toHaveClass(/dot/)
  await filters.click()
  await choose(page, 'Folder', 'No folder')
  await expect(names(page)).toHaveText(['Wi-Fi'])
})

test('a folder that gets another name is no filter any more', async ({ page }) => {
  await stand(page, '/?tab', FOLDERS)
  await page.setViewportSize(PHONE)
  await choose(page, 'Folder', 'Money')
  await expect(namesIn(page, 'Items')).toHaveText(['Bank', 'Shop'])
  await page.evaluate(async () => {
    await standIn.vault.setFolder('Bills', 'Money')
    standIn.tell()
  })
  await expect(namesIn(page, 'All items')).toHaveCount(4)
  await expect(page.getByRole('button', { name: 'Folder', exact: true })).toBeVisible()
})

test('a wide window has the filters at its side and the item beside the list', async ({ page }) => {
  await stand(page, '/?tab', FOLDERS)
  const side = page.getByRole('navigation').getByRole('button')
  const now = page.getByRole('navigation').locator('[aria-current]')
  await expect(side).toHaveText(['Vault', 'Favorites', 'Login', 'Card', 'Identity', 'Note', 'SSH key', 'Money', 'Cards', 'No folder', 'Trash', 'Generator', 'Settings'])
  await expect(page.getByRole('button', { name: 'Filters' }), 'there is no second place for them').toHaveCount(0)
  const right = (selector: string) => page.locator(selector).first().evaluate((one) => one.getBoundingClientRect().right)
  expect(await right('.find .box'), 'the search ends where the rows do').toBe(await right('.rows'))
  await expect(now).toHaveText('Vault')
  for (const [filter, inside] of [
    ['Favorites', ['Bank']],
    ['Note', ['Wi-Fi']],
    ['Cards', ['Debit card']],
    ['No folder', ['Wi-Fi']],
    ['Money', ['Bank', 'Shop']],
  ] as const) {
    await open(page, filter)
    await expect(now).toHaveText(filter)
    await expect(namesIn(page, 'Items')).toHaveText([...inside])
  }

  await namesIn(page, 'Items').getByText('Shop').click()
  await expect(title(page)).toHaveText('View login')
  await expect(names(page), 'the list is still there').toHaveText(['Bank', 'Bank', 'Shop'])
  await expect(now).toHaveText('Money')
  await press(page, 'Back')
  await expect(search(page), 'somebody can type at once').toBeFocused()
  await page.keyboard.type('ban')
  await expect(search(page)).toHaveValue('ban')
  await press(page, 'Clear')
  await choose(page, 'Add', 'Card')
  await expect(title(page)).toHaveText('New card')
  await expect(pick(page, 'Folder').locator('option:checked'), 'it goes where the person is').toHaveText('Money')
  await press(page, 'Cancel')
  await open(page, 'Vault')
  await expect(now).toHaveText('Vault')
  await expect(namesIn(page, 'All items')).toHaveCount(4)
  await open(page, 'Trash')
  await expect(now).toHaveText('Trash')
  await expect(title(page)).toHaveText('Trash')
  await expect(search(page), 'it has the whole width').toBeHidden()
})

test('beside the list somebody can go on to another item while one is still saved', async ({ page }) => {
  await stand(page, '/?tab', FOLDERS)
  await choose(page, 'More, Shop', 'Edit')
  await page.evaluate(() => {
    const { set } = standIn.vault
    standIn.vault.set = async (...given) => {
      await new Promise((done) => addEventListener('room', done, { once: true }))
      return set(...given)
    }
    history.back = () => void standIn.calls.push(['back'])
  })
  await press(page, 'Save')
  await page.getByRole('button', { name: 'Wi-Fi', exact: true }).click()
  await expect(title(page)).toHaveText('View note')
  await page.evaluate(() => void dispatchEvent(new Event('room')))
  await expect(toast(page)).toHaveText('Saved')
  expect(await calls(page), 'not back to the form').toEqual([])
})

test('in a vault that is empty again there is a way to begin', async ({ page }) => {
  await stand(page, '/?tab', { shop: LOGINS.shop! })
  await page.setViewportSize(PHONE)
  await page.evaluate(async () => {
    await standIn.vault.remove('shop')
    standIn.tell()
  })
  await expect(page.locator('.body.list')).toHaveText('Your vault is emptyNew loginImport from Bitwarden or a browser')
  await press(page, 'Import from Bitwarden or a browser')
  await expect(title(page)).toHaveText('Import')
  await press(page, 'Back')
  await press(page, 'New login')
  await expect(title(page)).toHaveText('New login')
})
