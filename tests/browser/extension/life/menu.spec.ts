import { expect, test } from '@playwright/test'

import { MARK, SHUT } from '../../../../src/screens/mark'
import { toFields } from '../../../../src/vault/entry'
import { DOWN, ENTER, ESCAPE, inBoth, PASSWORD, type Rig, UP, VALUES } from './rig'

const form = '<form action="/in" method="post"><input name="email"><input type="password"><button>Sign in</button></form>'
const signUp = '<form action="/in" method="post"><input name="email"><input type="password" id="new"><input type="password" id="again"><button>Sign up</button></form>'
const pay = `<form>${['cc-name', 'cc-number', 'cc-exp', 'cc-csc'].map((name) => `<input autocomplete="${name}">`).join('')}</form>`
const code = '<input autocomplete="one-time-code">'

const card = toFields({ type: 'card', name: 'Debit card', parts: { cardholderName: 'Ada Byron', number: '4111 1111 1111 1111', brand: 'Visa', expMonth: '4', expYear: '2029', code: '123' } })
const me = toFields({ type: 'identity', name: 'Me', parts: { firstName: 'Ada', lastName: 'Byron', email: 'ada@mail.example', address1: '12 St James Square', city: 'London', postalCode: 'SW1Y 4JH', country: 'GB' } })

type Page = Awaited<ReturnType<Rig['visit']>>
/** The names in the menu, from top to bottom. */
const namesIn = (page: Page): Promise<string[]> => page.frame.evaluate(`[...document.querySelectorAll('.row b')].map(({ textContent }) => textContent)`).catch(() => [])
/** What is drawn on the icon at the field. */
const drawnIn = (page: Page) =>
  page.inPage(`() => {
    const host = [...document.querySelectorAll('div')].find((one) => one.style.display === 'contents')
    return [...(chrome.dom?.openOrClosedShadowRoot(host) ?? host.openOrClosedShadowRoot).querySelectorAll('path')].map((path) => path.getAttribute('d'))
  }`).catch(() => [])

inBoth((rig, name) => {
  test.beforeEach(async () => {
    await rig().ask('create', PASSWORD)
  })
  const saveFor = (id: string, more: object = {}, host = 'shop.example') =>
    rig().ask('set', id, { name: id, username: `${id}@mail.example`, password: `of ${id}`, [`site ${rig().originOf(host)}`]: true, ...more })

  test('one press on a row fills in both fields, and the menu goes', async () => {
    const { visit } = rig()
    for (const id of ['One', 'Two']) await saveFor(id)
    const page = await visit(form)
    await page.press('[name=email]')
    await expect.poll(() => namesIn(page)).toEqual(['One', 'Two'])
    await page.frame.press('Two')
    await expect.poll(page.values).toEqual(['Two@mail.example', 'of Two'])
    await expect.poll(page.frame.text).toBe('')
  })

  test('the arrows of the keyboard reach every row from the field, and Enter fills it in', async () => {
    const { visit } = rig()
    for (const id of ['One', 'Two', 'Three']) await saveFor(id)
    const page = await visit(form)
    await page.press('[name=email]')
    await expect.poll(() => namesIn(page)).toEqual(['One', 'Three', 'Two'])
    const lit = () => page.frame.evaluate(`document.querySelector('[data-at] b')?.textContent`)
    for (const [key, name] of [[DOWN, 'One'], [DOWN, 'Three'], [UP, 'One'], [UP, 'Two'], [DOWN, 'One'], [DOWN, 'Three']]) {
      await page.type(key!)
      await expect.poll(lit).toBe(name)
    }
    await page.type(ESCAPE)
    await expect.poll(page.frame.text).toBe('')
    await page.type(DOWN)
    await expect.poll(page.frame.isOpen).toBe(true)
    await page.type(DOWN)
    await expect.poll(lit).toBe('One')
    await page.type(ENTER)
    await expect.poll(page.values).toEqual(['One@mail.example', 'of One'])
    expect(await page.text(), 'and the form is not sent').not.toContain('Welcome')
  })

  test('what was used last stands first, whether it was filled in or its website was opened', async () => {
    const { own, visit } = rig()
    for (const id of ['One', 'Three', 'Two']) await saveFor(id)
    const names = async () => {
      const page = await visit(form)
      await page.press('[name=email]')
      await expect.poll(() => namesIn(page)).toHaveLength(3)
      return [page, await namesIn(page)] as const
    }
    const [page, first] = await names()
    expect(first).toEqual(['One', 'Three', 'Two'])
    await page.frame.press('Two')
    await expect.poll(page.values).toEqual(['Two@mail.example', 'of Two'])
    expect((await names())[1]).toEqual(['Two', 'One', 'Three'])
    await own.press('Open website, Three')
    await expect.poll(async () => (await names())[1]).toEqual(['Three', 'Two', 'One'])
  })

  test('the address of a page is forgotten with the page, and whoever comes back to it finds the icon again', async () => {
    const { inside, set, visit } = rig()
    // Chromium keeps no page as it was while a frame of an extension is in it
    await set({ menu: 'icon' })
    const page = await visit(form)
    await page.press('[name=email]')
    await expect.poll(page.came).toBe(1)
    const kept = () => inside(`chrome.storage.session.get().then((all) => Object.keys(all).filter((name) => name.startsWith('field ')))`)
    expect(await kept()).toHaveLength(1)
    await page.evaluate(`void (wasHere = true, setTimeout(() => (location.href = ${JSON.stringify(page.address('<p>Next</p>'))})))`)
    await expect.poll(page.text).toContain('Next')
    await expect.poll(kept).toEqual([])
    await page.evaluate('void setTimeout(() => history.back())')
    await expect.poll(page.text).toContain('Sign in')
    // the Firefox of Playwright loads it again, and then nobody is in a field of it
    const isAsItWas = await page.evaluate('!!globalThis.wasHere')
    if (name === 'chrome') expect(isAsItWas).toBe(true)
    if (!isAsItWas) await page.press('[name=email]')
    await expect.poll(page.came).toBe(isAsItWas ? 2 : 1)
    await expect.poll(kept).toHaveLength(1)
  })

  test('an item that asks for the main password goes on in the popup, and is filled in after it', async () => {
    const { popup, visit } = rig()
    await saveFor('Safe', { reprompt: true })
    const page = await visit(form)
    await page.press('[name=email]')
    await page.frame.press('Safe')
    await expect.poll(popup.text).toContain('Main password')
    await popup.type('Main password', 'another password')
    await popup.press('OK')
    await expect.poll(popup.text).toContain('Wrong password')
    expect(await page.values()).toEqual(['', ''])
    await popup.type('Main password', PASSWORD)
    await popup.press('OK')
    await expect.poll(page.values).toEqual(['Safe@mail.example', 'of Safe'])
    await expect.poll(popup.isOpen).toBe(false)
  })

  test('while the vault is locked it leads to the popup, and then has the list, under an icon that is no lock any more', async () => {
    const { ask, popup, visit } = rig()
    await saveFor('One')
    await ask('lock')
    const page = await visit(form)
    await page.press('[name=email]')
    await expect.poll(() => namesIn(page)).toEqual(['Unlock Vault'])
    expect(await drawnIn(page)).toEqual(SHUT.map(([path]) => path))
    await page.frame.press('Unlock Vault')
    await expect.poll(popup.text).toContain('Main password')
    await popup.type('Main password', PASSWORD)
    await popup.press('Unlock')
    await expect.poll(popup.isOpen).toBe(false)
    await expect.poll(() => namesIn(page)).toEqual(['One'])
    expect(await drawnIn(page)).toEqual(MARK.map(([path]) => path))
  })

  if (name === 'firefox') test('while Firefox asks something itself the popup is a window of its own', async () => {
    const { ask, inWindow, popup, visit } = rig()
    await saveFor('One')
    await ask('lock')
    const page = await visit(form)
    await inWindow!(`void PopupNotifications.show(gBrowser.selectedBrowser, 'question', 'Really?', null, { label: 'Yes', accessKey: 'y', callback() {} }, null, { persistent: true })`)
    await expect.poll(() => inWindow!(`document.getElementById('notification-popup').state`)).toBe('open')
    await page.press('[name=email]')
    await page.frame.press('Unlock Vault')
    const small = await popup.findWindow()
    await expect.poll(small.text).toContain('Unlock')
    await small.type('Main password', PASSWORD)
    await small.press('Unlock')
    await expect.poll(() => namesIn(page)).toEqual(['One'])
  })

  test('where nothing is saved for the website it says so, and begins a login for it', async () => {
    const { ask, popup, visit, originOf } = rig()
    await saveFor('Elsewhere', {}, 'bank.example')
    const site = originOf('shop.example')
    const page = await visit(form)
    await page.press('[name=email]')
    await expect.poll(page.frame.text).toMatch(/No items to show[^]*New login/)
    await page.frame.press('New login')
    await expect.poll(popup.text).toContain('Authenticator key')
    expect(await Promise.all(['Item name', 'Website', 'Username', 'Password'].map(popup.valueOf))).toEqual([new URL(site).host, site, '', ''])
    await popup.type('Username', 'ada')
    await popup.type('Password', 'secret')
    await popup.press('Save')
    await expect.poll(page.values).toEqual(['ada', 'secret'])
    expect((await ask('list')).value).toHaveLength(2)
  })

  test('a new account can have the address of an identity', async () => {
    const { ask, visit } = rig()
    await saveFor('One')
    await ask('set', 'me', me)
    const page = await visit(signUp)
    await page.press('[name=email]')
    await expect.poll(() => namesIn(page)).toEqual(['Me', 'One', 'New login'])
    await page.frame.press('Me')
    await expect.poll(page.values).toEqual(['ada@mail.example', '', ''])
  })

  test('a made password goes into both of its fields and into the history, and can be saved before anything is sent', async () => {
    const { ask, visit } = rig()
    const page = await visit(signUp)
    await page.fill({ '[name=email]': 'ada' })
    await page.press('#new')
    const made = async () => (await page.frame.evaluate(`document.querySelector('.code')?.textContent`).catch(() => '')) as string
    await expect.poll(made).toMatch(/^\S{20}$/)
    const first = await made()
    await page.frame.press('Another one')
    await expect.poll(made).not.toBe(first)
    const password = await made()
    await page.frame.press('Fill generated password')
    await expect.poll(page.values).toEqual(['ada', password, password])
    await expect.poll(async () => (await ask('memory')).value.made).toMatchObject([{ value: password }])
    await expect.poll(page.frame.text).toContain('Save login')
    expect(await page.text()).toContain('Sign up')
    await page.frame.press('Save')
    await expect.poll(page.frame.text).toContain('Login saved')
    expect((await ask('list')).value).toMatchObject([{ fields: { username: 'ada', password } }])
  })

  test('for a change of the password it gives the old one and a new one, each where it belongs, and then updates the login', async () => {
    const { ask, visit } = rig()
    await saveFor('One')
    const page = await visit('<form><input type="password" id="old"><input type="password" id="new"><input type="password" id="again"></form>')
    await page.press('#old')
    await page.frame.press('One')
    await expect.poll(page.values).toEqual(['of One', '', ''])
    await page.press('#new')
    await page.frame.press('Fill generated password')
    await expect.poll(page.values).toEqual(['of One', expect.stringMatching(/^\S{20}$/), expect.stringMatching(/^\S{20}$/)])
    const [, password] = await page.values()
    await expect.poll(page.frame.text).toContain('Update login')
    await page.frame.press('Update')
    await expect.poll(page.frame.text).toContain('Login updated')
    expect((await ask('list')).value).toMatchObject([{ id: 'One', fields: { username: 'One@mail.example', password } }])
  })

  test('a card and an identity fill in their forms', async () => {
    const { ask, visit } = rig()
    await ask('set', 'card', card)
    await ask('set', 'me', me)
    const page = await visit(pay)
    await page.press('input')
    await expect.poll(() => namesIn(page)).toEqual(['Debit card'])
    await page.frame.press('Debit card')
    await expect.poll(page.values).toEqual(['Ada Byron', '4111111111111111', '04/29', '123'])

    await page.go(page.address(`<form><input name="name"><input name="street"><input name="city"><input name="zip">
      <select name="country"><option value="">Choose</option><option value="FR">France</option><option value="GB">United Kingdom</option></select></form>`))
    await page.press('input')
    await expect.poll(() => namesIn(page)).toEqual(['Me'])
    await page.frame.press('Me')
    await expect.poll(page.values).toEqual(['Ada Byron', '12 St James Square', 'London', 'SW1Y 4JH'])
    expect(await page.evaluate(`document.querySelector('select').value`)).toBe('GB')
  })

  test('the parts of a card can each have a frame of their own, and no other website gets one', async () => {
    const { ask, visit, originOf } = rig()
    await ask('set', 'card', card)
    const bank = originOf('bank.example')
    const frame = (origin: string, html: string) => `<iframe src="${origin}/pay?${encodeURIComponent(html)}" height="200"></iframe>`
    const page = await visit(`${frame(originOf('advert.example'), pay)}${frame(bank, '<input autocomplete="cc-csc">')}${frame(bank, '<button onclick="document.querySelector(`input`).focus()">Pay by card</button><input autocomplete="cc-number">')}`)
    const framed = async (origin: string) => (await page.documents()).filter(({ url }) => url.startsWith(origin))
    await (await framed(bank))[1]!.press('Pay by card')
    await expect.poll(page.frame.isOpen).toBe(true)
    const values = async (origin: string) => Promise.all((await framed(origin)).map(({ evaluate }) => evaluate(VALUES)))
    await page.type(DOWN)
    await page.type(ENTER)
    await expect.poll(() => values(bank)).toEqual([['123'], ['4111111111111111']])
    expect(await values(originOf('advert.example'))).toEqual([['', '', '', '']])
  })

  test('a field for a code has the one of this moment, for as long as it holds, and nothing when no login has one', async () => {
    const { visit } = rig()
    await saveFor('Two', {}, 'bank.example')
    const none = await visit(code, { host: 'bank.example' })
    await none.press('input')
    // a code that holds for three seconds
    await saveFor('One', { code: 'otpauth://totp/One?secret=JBSWY3DPEHPK3PXP&period=3' })
    const page = await visit(code)
    await page.press('input')
    const shown = async () => /\d{3} \d{3}/.exec(await page.frame.text())?.[0]
    await expect.poll(shown).toBeTruthy()
    expect(await page.frame.evaluate(`document.querySelector('.clock').ariaLabel`)).toMatch(/^[1-3] seconds$/)
    const first = await shown()
    await expect.poll(shown).not.toBe(first)
    await page.frame.press('One')
    await expect.poll(page.values).toEqual([expect.stringMatching(/^\d{6}$/)])
    expect([await none.came(), await page.came()]).toEqual([0, 2])
  })

  test('a field shows the menu, only the icon that opens it, or nothing, as the person has chosen it', async () => {
    const { ask, set, visit } = rig()
    await saveFor('One')
    await saveFor('One', {}, 'bank.example')
    await ask('set', 'card', card)
    await ask('set', 'me', me)
    const pressIn = async (change: object, html = form, host?: string) => {
      await set(change)
      const page = await visit(html, { host })
      await page.press('input')
      return page
    }
    const nothing = [
      await pressIn({ menu: 'nothing' }),
      await pressIn({ menu: 'menu', cards: false }, pay),
      await pressIn({ cards: true, identities: false }, '<form><input name="street"><input name="city"></form>'),
      await pressIn({ identities: true, blocked: ['shop.example'] }),
    ]
    const icon = await pressIn({ blocked: [], menu: 'icon' })
    await expect.poll(icon.came).toBe(1)
    await icon.pressIcon()
    await expect.poll(() => namesIn(icon)).toEqual(['One'])
    const last = await pressIn({ menu: 'menu' })
    await expect.poll(() => namesIn(last)).toEqual(['One'])
    expect([await Promise.all(nothing.map((page) => page.came())), await last.came()]).toEqual([[0, 0, 0, 0], 2])
  })
})
