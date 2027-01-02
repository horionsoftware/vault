import { expect, test } from '@playwright/test'

import { toFields } from '../../../../src/vault/entry'
import { inBoth, PASSWORD, VALUES } from './rig'

const form = '<form action="/in" method="post"><input name="email"><input type="password"><button>Sign in</button></form>'

inBoth((rig) => {
  test.beforeEach(async () => {
    await rig().ask('create', PASSWORD)
  })

  /** The part of the list that is for the page. */
  const suggestions = async () => (await rig().popup.text()).split('All items')[0]!
  const openBeside = async (name: string) => {
    const { popup } = rig()
    await popup.open()
    await expect.poll(popup.text).toContain(name)
  }

  test('a press fills in a login of this website, and one of another website only once the person says so', async () => {
    const { ask, popup, visit, originOf } = rig()
    const [here, near, far] = ['shop.example', 'login.shop.example', 'bank.example'].map((host) => `site ${originOf(host)}`) as [string, string, string]
    await ask('set', '1', { name: 'Here', username: 'ada', password: 'first', [here]: true })
    await ask('set', '2', { name: 'Near', username: 'eve', password: 'second', [near]: true })
    await ask('set', '3', { name: 'Far', username: 'joe', password: 'third', [far]: true })
    const sitesOf = async (id: string) =>
      Object.keys((await ask('list')).value.find((one: { id: string }) => one.id === id).fields).filter((name) => name.startsWith('site '))
    const page = await visit(form)
    await openBeside('Far')
    expect(await suggestions()).toMatch(/Here[^]*Near/)
    expect(await suggestions()).not.toContain('Far')
    await popup.press('Fill', 'Near')
    await expect.poll(page.values).toEqual(['eve', 'second'])
    await expect.poll(popup.isOpen).toBe(false)

    const fillFar = async (answer: string, values: string[]) => {
      await page.go(page.address(form))
      await openBeside('Far')
      await popup.press('More, Far')
      await popup.press('Autofill')
      await expect.poll(popup.text).toContain('Another website')
      for (const site of [far, here]) expect(await popup.text()).toContain(new URL(site.slice(5)).host)
      await popup.press(answer)
      await expect.poll(popup.text).not.toContain('Another website')
      await expect.poll(page.values).toEqual(values)
    }
    await fillFar('Cancel', ['', ''])
    await popup.close()
    await expect.poll(popup.isOpen).toBe(false)
    await fillFar('Autofill', ['joe', 'third'])
    expect([await sitesOf('2'), await sitesOf('3')]).toEqual([[near], [far]])
    await fillFar('Autofill and save this website', ['joe', 'third'])
    expect(await sitesOf('3')).toEqual([far, here])
  })

  test('on http only what was saved on that same address', async () => {
    const { ask, popup, visit, originOf } = rig()
    await ask('set', 'one', { name: 'Safe', username: 'ada', password: 'first', [`site ${originOf('shop.example')}`]: true })
    await ask('set', 'two', { name: 'Open', username: 'eve', password: 'second', [`site ${originOf('shop.example', 'http')}`]: true })
    const page = await visit(form, { scheme: 'http' })
    await openBeside('Safe')
    expect(await suggestions()).not.toContain('Safe')
    await popup.press('Fill', 'Open')
    await expect.poll(page.values).toEqual(['eve', 'second'])
  })

  test('a login that is made beside a page that asks for a new password goes in there at once, and not where the old one belongs', async () => {
    const { ask, popup, visit } = rig()
    await ask('set', 'one', { name: 'Elsewhere', password: 'first' })
    const page = await visit(`<form>${'<input type="password">'.repeat(3)}<button>Change</button></form>`)
    await openBeside('Elsewhere')
    await popup.press('Add')
    await popup.press('Login')
    await expect.poll(popup.text).toContain('Authenticator key')
    await popup.type('Password', 'second')
    await popup.press('Save')
    await expect.poll(popup.isOpen).toBe(false)
    expect(await page.values()).toEqual(['', 'second', 'second'])
  })

  test('a login goes into the page itself before a frame, and into no frame of another website', async () => {
    const { ask, popup, visit, originOf } = rig()
    const hosts = ['shop.example', 'login.shop.example', 'bank.example'] as const
    await ask('set', 'one', { name: 'All', username: 'ada', password: 'secret', ...Object.fromEntries(hosts.map((host) => [`site ${originOf(host)}`, true])) })
    const [, near, far] = hosts.map((host) => `<iframe src="${originOf(host)}/frame?${encodeURIComponent(form)}"></iframe>`)
    const page = await visit(form + near + far)
    const valuesIn = async (host: string) => (await page.documents()).find(({ url }) => url.startsWith(`${originOf(host)}/frame`))!.evaluate(VALUES)

    await openBeside('ada')
    await popup.press('All')
    await expect.poll(page.values).toEqual(['ada', 'secret'])
    expect([await valuesIn(hosts[1]), await valuesIn(hosts[2])]).toEqual([['', ''], ['', '']])

    await page.go(page.address(`<h1>Shop</h1>${far}${near}`))
    await openBeside('ada')
    await popup.press('All')
    await expect.poll(() => valuesIn(hosts[1])).toEqual(['ada', 'secret'])
    expect(await valuesIn(hosts[2])).toEqual(['', ''])

    await page.go(page.address(`<h1>Shop</h1>${far}`))
    await openBeside('ada')
    await popup.press('All')
    await expect.poll(popup.text).toContain('No field for it on this page')
    expect(await valuesIn(hosts[2])).toEqual(['', ''])
  })

  test('a login for the page alone goes into a frame of the same owner once the person has read where it is', async () => {
    const { ask, popup, visit, originOf } = rig()
    const [shop, near] = [originOf('shop.example'), originOf('login.shop.example')]
    await ask('set', 'one', { name: 'Shop', username: 'ada', password: 'secret', [`site ${shop}`]: 'host' })
    const page = await visit(`<h1>Shop</h1><iframe src="${near}/frame?${encodeURIComponent(form)}"></iframe>`)
    await openBeside('ada')
    expect(await suggestions()).toContain('ada')
    await popup.press('Fill', 'Shop')
    await expect.poll(popup.text).toContain('Another website')
    for (const site of [shop, near]) expect(await popup.text()).toContain(new URL(site).host)
    await popup.press('Autofill')
    await expect.poll(async () => (await page.documents()).find(({ url }) => url.startsWith(near))!.evaluate(VALUES)).toEqual(['ada', 'secret'])
    await expect.poll(popup.isOpen).toBe(false)
  })

  test('a card goes into a frame of another website once the person has read whose it is', async () => {
    const { ask, popup, visit, originOf } = rig()
    await ask('set', 'card', toFields({ type: 'card', name: 'Debit card', parts: { number: '4111 1111 1111 1111', code: '123' } }))
    const [shop, bank] = [originOf('shop.example'), originOf('bank.example')]
    const page = await visit(`<h1>Pay</h1><iframe src="${bank}/pay?${encodeURIComponent('<input autocomplete="cc-number"><input autocomplete="cc-csc">')}"></iframe>`)
    await openBeside('Debit card')
    const press = async () => {
      await popup.press('Debit card')
      await expect.poll(popup.text).toContain('Another website')
      for (const site of [shop, bank]) expect(await popup.text()).toContain(new URL(site).host)
    }
    await press()
    await popup.press('Cancel')
    await expect.poll(popup.text).not.toContain('Another website')
    // the popup is still there, so nothing was filled in
    await press()
    await popup.press('Autofill')
    const values = async () => (await page.documents()).find(({ url }) => url.startsWith(bank))!.evaluate(VALUES)
    await expect.poll(values).toEqual(['4111111111111111', '123'])
    await expect.poll(popup.isOpen).toBe(false)
  })

  test('beside an advert that is busy with itself', async () => {
    const { ask, popup, visit, originOf, inWindow } = rig()
    await ask('set', 'one', { name: 'Shop', username: 'ada', password: 'secret', [`site ${originOf('shop.example')}`]: true })
    // the driver puts all websites into one process, where a person's Firefox gives each its own
    await inWindow?.(`Services.prefs.setIntPref('fission.webContentIsolationStrategy', 1)`)
    const advert = `<script>
      setTimeout(() => {
        parent.postMessage('busy', '*')
        setTimeout(() => { for (const end = Date.now() + 15_000; Date.now() < end;); })
      }, 1000)
    </script>`
    const page = await visit(`${form}<script>onmessage = ({ data }) => { document.title = data }</script><iframe src="${originOf('bank.example')}/frame?${encodeURIComponent(advert)}"></iframe>`)
    await expect.poll(() => page.evaluate('document.title')).toBe('busy')
    await openBeside('ada')
    await popup.press('Shop')
    await expect.poll(page.values, { timeout: 5000 }).toEqual(['ada', 'secret'])
  })

  test('in a small window, which has no button, the popup is a window as well', async () => {
    const { ask, inside, popup, visit, originOf } = rig()
    await ask('set', 'one', { name: 'Shop', username: 'ada', password: 'secret', [`site ${originOf('shop.example')}`]: true })
    const page = await visit(form, { window: { type: 'popup' } })
    const windows = () => inside('chrome.windows.getAll().then(({ length }) => length)')
    const before = await windows()
    await page.press('input')
    await page.frame.press('View, Shop')
    const small = await popup.findWindow()
    await expect.poll(small.text).toContain('View login')
    await small.press('Autofill')
    await expect.poll(page.values).toEqual(['ada', 'secret'])
    await expect.poll(windows).toBe(before)
  })

  test('in a window of its own the popup goes on where it was, beside the same page, and stays after a fill', async () => {
    const { ask, popup, visit, originOf } = rig()
    await ask('set', 'one', { name: 'Shop', username: 'ada', password: 'secret', [`site ${originOf('shop.example')}`]: true })
    const page = await visit(form)
    await openBeside('ada')
    await popup.press('More, Shop')
    await popup.press('View')
    await expect.poll(popup.text).toContain('View login')
    await popup.press('Open in a window')
    const own = await popup.findWindow()
    await expect.poll(own.text).toContain('View login')
    for (const _ of ['once', 'once more']) {
      await own.press('Autofill')
      await expect.poll(page.values).toEqual(['ada', 'secret'])
      await page.go(page.address(form))
    }
  })

  test('nothing once the tab has gone on to another website', async () => {
    const { ask, popup, visit, originOf } = rig()
    await ask('set', 'one', { name: 'Shop', username: 'ada', password: 'secret', [`site ${originOf('shop.example')}`]: true })
    const page = await visit(form)
    await openBeside('ada')
    await page.go(`${originOf('bank.example')}/?${encodeURIComponent(form)}`)
    await popup.press('Shop')
    await expect.poll(popup.text).toContain('No field for it on this page')
    expect(await page.values()).toEqual(['', ''])
  })

  test('the code of this moment', async () => {
    const { ask, popup, visit, originOf } = rig()
    await ask('set', 'one', { name: 'Shop', username: 'ada', code: 'JBSWY3DPEHPK3PXP', [`site ${originOf('shop.example')}`]: true })
    const page = await visit('<input autocomplete="one-time-code">')
    await openBeside('ada')
    await popup.press('Shop')
    await expect.poll(page.values).toEqual([expect.stringMatching(/^\d{6}$/)])
  })
})
