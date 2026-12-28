import { expect, test } from '@playwright/test'

import { toFields } from '../../../../src/vault/entry'
import { inBoth, PASSWORD } from './rig'

const form = '<form action="/in" method="post"><input name="email"><input type="password"><button>Sign in</button></form>'
const pay = '<input autocomplete="cc-number"><input autocomplete="cc-csc">'
const address = '<input name="street"><input name="city">'
const wait = (time: number) => new Promise((done) => setTimeout(done, time))

inBoth((rig, name) => {
  test.beforeEach(async () => {
    await rig().ask('create', PASSWORD)
  })
  const save = async (id: string, more: object = {}) =>
    rig().ask('set', id, { name: id, username: `${id}@mail.example`, password: `of ${id}`, [`site ${rig().originOf('shop.example')}`]: true, ...more })
  const saveOthers = async () => {
    await rig().ask('set', 'card', toFields({ type: 'card', name: 'Debit card', parts: { number: '4111 1111 1111 1111', code: '123' } }))
    await rig().ask('set', 'me', toFields({ type: 'identity', name: 'Me', parts: { address1: '12 St James Square', city: 'London' } }))
  }
  const enter = async (button: string) => {
    const { popup } = rig()
    await expect.poll(popup.text).toContain('Main password')
    await popup.type('Main password', PASSWORD)
    await popup.press(button)
  }
  const close = async () => {
    await rig().popup.close()
    await expect.poll(rig().popup.isOpen).toBe(false)
  }
  const isOpen = async () => (await rig().ask('status')).value.open

  test('the button says how many logins there are for the page, and has a lock while the vault is locked', async () => {
    const { ask, icon, set, visit } = rig()
    const page = await visit('<h1>Shop</h1>')
    await saveOthers()
    const saveTo = async (count: number) => { for (let at = (await ask('list')).value.length - 1; at <= count; at += 1) await save(`Login ${at}`) }
    await saveTo(2)
    await expect.poll(page.badge).toBe('2')
    await saveTo(9)
    await expect.poll(page.badge).toBe('9')
    await saveTo(10)
    await expect.poll(page.badge).toBe('9+')
    await set({ count: false })
    await expect.poll(page.badge).toBe('')
    await set({ count: true })
    await expect.poll(page.badge).toBe('9+')
    expect(await icon()).toBe('icon-16.png')
    await ask('lock')
    await expect.poll(async () => [await page.badge(), await icon()]).toEqual(['', 'shut-16.png'])
    await ask('unlock', PASSWORD)
    await expect.poll(async () => [await page.badge(), await icon()]).toEqual(['9+', 'icon-16.png'])
    const other = await visit('<h1>Bank</h1>', { host: 'bank.example' })
    await ask('set', 'bank', { password: 'secret', [`site ${rig().originOf('bank.example')}`]: true })
    await expect.poll(other.badge).toBe('1')
  })

  test('a key fills in what was used last, and pressed again the next one, and others make a password and lock', async () => {
    const { ask, clipboard, key, visit } = rig()
    for (const id of ['One', 'Two']) await save(id)
    await saveOthers()
    const page = await visit(form)
    for (const id of ['One', 'Two', 'One']) {
      await key('login')
      await expect.poll(page.values).toEqual([`${id}@mail.example`, `of ${id}`])
    }
    for (const [command, html, values] of [['card', pay, ['4111111111111111', '123']], ['identity', address, ['12 St James Square', 'London']]] as const) {
      await page.go(page.address(html))
      await key(command)
      await expect.poll(page.values, command).toEqual(values)
    }
    await key('make')
    await expect.poll(async () => (await ask('memory')).value.made).toEqual([{ value: expect.stringMatching(/^\S{20}$/), at: expect.any(Number) }])
    expect(await clipboard.read()).toBe((await ask('memory')).value.made[0].value)
    await key('lock')
    await expect.poll(isOpen).toBe(false)
  })

  test('while the vault is locked the key asks for the main password first, and then fills', async () => {
    const { ask, key, popup, visit } = rig()
    await save('One')
    await ask('lock')
    const page = await visit(form)
    await key('login')
    await enter('Unlock')
    await expect.poll(page.values).toEqual(['One@mail.example', 'of One'])
    await expect.poll(popup.isOpen).toBe(false)
  })

  if (name === 'firefox') test('the keys themselves work over a page', async () => {
    const { inWindow, visit } = rig()
    await save('One')
    const page = await visit(form)
    await page.press('input')
    const first = process.platform === 'darwin' ? { key: 'Meta', keyCode: 224 } : { key: 'Control', keyCode: 17 }
    await inWindow!(`(() => {
      const hand = Cc['@mozilla.org/text-input-processor;1'].createInstance(Ci.nsITextInputProcessor)
      hand.beginInputTransactionForTests(window, () => true)
      const keys = ${JSON.stringify([first, { key: 'Shift', keyCode: 16 }, { key: 'L', code: 'KeyL', keyCode: 76 }])}.map((one) => new KeyboardEvent('', one))
      for (const one of keys) hand.keydown(one)
      for (const one of keys.toReversed()) hand.keyup(one)
    })()`)
    await expect.poll(page.values).toEqual(['One@mail.example', 'of One'])
  })

  test('a right click fills in and copies the one item that fits, and leaves everything else to the popup', async () => {
    const { ask, choose, clipboard, popup, visit } = rig()
    await save('One', { code: 'JBSWY3DPEHPK3PXP' })
    await saveOthers()
    const page = await visit(form)
    await choose('login')
    await expect.poll(page.values).toEqual(['One@mail.example', 'of One'])
    await expect.poll(clipboard.read, 'its code, for the page that comes next').toMatch(/^\d{6}$/)
    for (const [entry, copied] of [['username', /^One@mail.example$/], ['password', /^of One$/], ['code', /^\d{6}$/], ['make', /^\S{20}$/]] as const) {
      await choose(entry)
      await expect.poll(clipboard.read, entry).toMatch(copied)
    }
    for (const [entry, html, values] of [['card', pay, ['4111111111111111', '123']], ['identity', address, ['12 St James Square', 'London']]] as const) {
      await page.go(page.address(html))
      await choose(entry)
      await expect.poll(page.values, entry).toEqual(values)
    }
    expect(await popup.isOpen()).toBe(false)

    await clipboard.write('mine')
    await save('Two')
    await choose('password')
    await expect.poll(popup.text, 'nobody knows which').toContain('Autofill suggestions')
    await close()
    await ask('remove', 'One')
    await save('Two', { reprompt: true })
    await choose('password')
    await enter('OK')
    await expect.poll(popup.text).toContain('View login')
    await close()
    expect(await clipboard.read()).toBe('mine')
  })

  test('the code of a login is in the clipboard after a fill, and taken out after its time unless something else is there', async () => {
    const { clipboard, inside, set, visit } = rig()
    await save('One', { code: 'JBSWY3DPEHPK3PXP' })
    await set({ clear: 3 })
    const fill = async () => {
      const page = await visit(form)
      await page.press('input')
      await page.frame.press('One')
      await expect.poll(clipboard.read).toMatch(/^\d{6}$/)
    }
    await fill()
    await expect.poll(clipboard.read).toBe(' ')
    await fill()
    await clipboard.write('mine')
    await expect.poll(async () => 'copied' in (await inside('chrome.storage.session.get()')), 'its time is over').toBe(false)
    expect(await clipboard.read()).toBe('mine')
  })

  test('what is copied later stays for its whole time', async () => {
    const { choose, clipboard, set, visit } = rig()
    await save('One')
    await set({ clear: 4 })
    await visit('<h1>Shop</h1>')
    await choose('username')
    await expect.poll(clipboard.read).toBe('One@mail.example')
    await wait(2000)
    const start = Date.now()
    await choose('password')
    await expect.poll(clipboard.read).toBe('of One')
    await expect.poll(clipboard.read).toBe(' ')
    expect(Date.now() - start).toBeGreaterThan(3900)
  })

  test('locking takes what was copied out of the clipboard, and forgets where the popup was', async () => {
    const { ask, choose, clipboard, popup, visit } = rig()
    await save('One')
    await visit('<h1>Shop</h1>')
    await popup.open()
    await expect.poll(popup.text).toContain('One')
    await popup.press('Generator')
    await expect.poll(popup.text).toContain('Generator history')
    await close()
    await choose('password')
    await expect.poll(clipboard.read).toBe('of One')
    await ask('lock')
    await expect.poll(clipboard.read).toBe(' ')
    await popup.open()
    await enter('Unlock')
    await expect.poll(popup.text).toContain('Autofill suggestions')
    await close()
    await choose('password')
    await expect.poll(clipboard.read).toBe('of One')
    await ask('forget')
    await expect.poll(clipboard.read, 'and so does taking the vault off this device').toBe(' ')
  })

  test('the popup opens again where it was left, for two minutes', async () => {
    const { inside, popup, visit } = rig()
    for (const id of ['One', 'Two']) await save(id)
    await visit('<h1>Shop</h1>')
    const reopen = async () => {
      await close()
      await popup.open()
    }
    await popup.open()
    await expect.poll(popup.text).toContain('Autofill suggestions')
    await popup.type('Search', 'two')
    await expect.poll(popup.text).toContain('Search results')
    await reopen()
    await expect.poll(popup.text).toContain('Search results')
    expect(await popup.valueOf('Search')).toBe('two')
    await popup.press('Two')
    await expect.poll(popup.text).toContain('View login')
    await reopen()
    await expect.poll(popup.text).toMatch(/View login[^]*Two@mail.example/)
    await close()
    await inside(`chrome.storage.session.get('left').then(({ left }) => chrome.storage.session.set({ left: { ...left, at: left.at - 120_000 } }))`)
    await popup.open()
    await expect.poll(popup.text).toContain('Autofill suggestions')
    expect(await popup.valueOf('Search')).toBe('')
  })
})
