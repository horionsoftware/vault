import { expect, test } from '@playwright/test'

import { inBoth, type Rig } from './rig'

const login = { username: 'ada@mail.example', password: 'R4vn-pTq8zWc_Ym3hKd6' }
const both = [login.username, login.password]
const form = '<form><input name="email"><input type="password"><button>Sign in</button></form>'
const card = { type: 'card', parts: { number: '4111111111111111', expMonth: '5', expYear: '2031', code: '123' } }
const payment = '<form><input name="cardnumber"><input name="cvv"></form>'

const inputs = (page: Rig, host?: string) => page.evaluate('all("input").map(({ value }) => value)', host)
/** Looks, and fills the first document as the popup does. */
const fill = async (page: Rig, values: object = login) => {
  const [seen] = await page.look()
  return page.fill(seen!, values)
}

inBoth((rig) => {
  test('sticks where React holds the values', async () => {
    const page = rig()
    await page.open('<div id="root"></div><script src="/react.js"></script>')
    await expect.poll(() => page.evaluate('all("input").length')).toBe(2)
    expect(await fill(page)).toEqual(['username', 'password'])
    expect(await page.evaluate('held')).toEqual({ email: login.username, password: login.password })
  })

  test('sticks where only typing counts', async () => {
    const page = rig()
    const before = form.replace('<input', '<input value="eve"')
    for (const html of [before, `<div><template shadowrootmode="open">${before}</template></div>`]) {
      await page.open(`${html}<script>
        for (const name of ['beforeinput', 'input', 'change']) all('form')[0].addEventListener(name, (event) => { if (!event.isTrusted) event.target.value = '' }, true)
      </script>`)
      expect(await fill(page)).toEqual(['username', 'password'])
      expect(await inputs(page)).toEqual(both)
    }
  })

  test('sets what typing does not bring in whole, and the page hears of it', async () => {
    const page = rig()
    await page.open(`<form><input name="user"><input type="password" maxlength="4"></form><script>
      heard = []
      for (const name of ['input', 'change']) addEventListener(name, ({ type, target }) => heard.push([type, target.value]))
    </script>`)
    expect(await fill(page)).toEqual(['username', 'password'])
    expect(await inputs(page)).toEqual(both)
    expect((await page.evaluate('heard')).slice(-2)).toEqual([['input', login.password], ['change', login.password]])
  })

  test('types nothing into a field that takes the keyboard for itself', async () => {
    const page = rig()
    await page.open('<input id="search"><form><input name="user" onfocus="search.focus()"><input type="password" onfocus="search.focus()"></form>')
    expect(await fill(page)).toEqual(['username', 'password'])
    expect(await inputs(page)).toEqual(['', ...both])
  })

  test('fills a field that opens with the keyboard, and says nothing of one that takes no value', async () => {
    const page = rig()
    for (const [kind, value] of [['readonly', 'eve'], ['disabled', 'eve'], ['type="number"', '']]) {
      await page.open(`<form><input name="user" value="eve" ${kind}><input type="password" readonly onfocus="readOnly = false"></form>`)
      expect(await fill(page), kind).toEqual(['password'])
      expect(await inputs(page), kind).toEqual([value, login.password])
    }
  })

  test('never sends the form, does not move the page, and leaves the keyboard in the password', async () => {
    const page = rig()
    await page.open(`${form}<p style="height: 3000px"></p><script>sent = 0; addEventListener('submit', (event) => { sent += 1; event.preventDefault() })</script>`)
    await fill(page)
    expect(await page.evaluate('[sent, scrollY, document.activeElement.type]')).toEqual([0, 0, 'password'])
    await page.key('Enter')
    expect(await page.evaluate('sent')).toBe(1)
  })

  test('touches nothing at another address', async () => {
    const page = rig()
    await page.open(form + payment)
    const [seen] = await page.look()
    for (const origin of [seen!.origin.replace('http', 'https'), seen!.origin.replace('shop.', 'login.shop.'), 'http://shop.example', page.address('', { host: 'bank.example' })]) {
      expect([await page.fill({ ...seen!, origin }, login), await page.fillItem({ ...seen!, origin }, card)], origin).toEqual([[], []])
    }
    expect(await inputs(page)).toEqual(['', '', '', ''])
    expect(await page.evaluate('document.activeElement.localName')).toBe('body')
  })

  test('fills the one document that was looked at', async () => {
    const page = rig()
    const frame = (host: string, attributes = '') => `<iframe src="${page.address(form, { host })}" ${attributes}></iframe>`
    await page.open(frame('login.shop.example') + frame('bank.example') + frame('app.shop.example', 'sandbox="allow-scripts"'))
    await expect.poll(async () => (await page.look()).length).toBe(3)
    const seen = await page.look()
    const { port, origin } = new URL(page.address(''))
    expect(seen.map(({ origin }) => origin).sort()).toEqual([`http://bank.example:${port}`, `http://login.shop.example:${port}`, 'null'])

    const at = (name: string) => seen.find((frame) => frame.origin.includes(name))!
    expect(await page.fill({ ...at('bank'), origin: at('login').origin }, login)).toEqual([])
    for (const address of [page.address('', { host: 'app.shop.example' }), 'androidapp://com.shop.example']) {
      expect(await page.fill({ ...at('null'), origin: address }, login), address).toEqual([])
    }
    expect(await page.fill(at('login'), login)).toEqual(['username', 'password'])
    expect(await inputs(page, 'login.shop.example')).toEqual(both)
    expect(await inputs(page, 'bank.example')).toEqual(['', ''])
    expect(await inputs(page, 'app.shop.example')).toEqual(['', ''])

    await page.open(frame('bank.example') + form)
    await expect(async () => expect(await inputs(page, 'bank.example')).toEqual(['', ''])).toPass()
    expect((await page.look()).map(({ origin }) => origin), 'the page itself when it has a form').toEqual([origin])
  })

  test('fills nothing once the person has left the page', async () => {
    const page = rig()
    await page.open(form)
    const [seen] = await page.look()
    await page.open(form)
    await expect(page.fill(seen!, login)).rejects.toThrow()
    expect(await inputs(page)).toEqual(['', ''])
  })

  test('does not wait for a page that never finishes to load', async () => {
    const page = rig()
    await page.evaluate(`void (location.href = ${JSON.stringify(page.address(`${form}<script src="/never"></script>`))})`)
    // in its first moment the tab has no address in Firefox (162), and the rig does not find it
    await expect.poll(async () => (await page.look().catch(() => []))[0]?.kinds).toEqual(['username', 'password'])
    expect(await fill(page)).toEqual(['username', 'password'])
  })

  test('sees nothing where no script may run', async () => {
    expect(await rig().inside('await look((await chrome.tabs.getCurrent()).id)')).toEqual([])
  })

  test('takes the form with the keyboard, or else the one that asks for what there is', async () => {
    const page = rig()
    const signUp = '<form><input name="email"><input type="password"><input type="password"></form>'
    await page.open(signUp + form)
    await fill(page)
    expect(await inputs(page)).toEqual(['', '', '', ...both])
    await page.open(signUp + form)
    await page.press('input')
    await fill(page)
    expect(await inputs(page)).toEqual([...both, login.password, '', ''])
  })

  test('a card takes the form with the keyboard too, or else the first one that asks for it', async () => {
    const page = rig()
    await page.open(form + payment + payment)
    const [seen] = await page.look('card')
    expect(await page.fillItem(seen!, card)).toEqual(['number', 'code'])
    expect(await inputs(page)).toEqual(['', '', card.parts.number, '123', '', ''])
    await page.open(form + payment + payment)
    await page.press('form:last-of-type input')
    expect(await page.fillItem((await page.look('card'))[0]!, card)).toEqual(['number', 'code'])
    expect(await inputs(page)).toEqual(['', '', '', '', card.parts.number, '123'])
  })

  test('an identity takes the form that asks for most of it, and not a newsletter before that', async () => {
    const page = rig()
    await page.open('<form><input type="email"><button>Subscribe</button></form><form><input name="city"><input name="zip"><input name="email"></form>')
    const [seen] = await page.look('identity')
    expect(await page.fillItem(seen!, { type: 'identity', parts: { city: 'London', postalCode: 'W1U 6QS', email: 'ada@mail.example' } })).toEqual(['city', 'postalCode', 'email'])
    expect(await inputs(page)).toEqual(['', 'London', 'W1U 6QS', 'ada@mail.example'])
  })

  test('an address of an identity goes into a sign-in only where somebody is in its username', async () => {
    const page = rig()
    const parts = { username: 'ada', email: 'ada@mail.example' }
    for (const [name, given, filled, value] of [['email', parts, 'email', parts.email], ['user', parts, 'username', 'ada'], ['user', { email: parts.email }, 'username', parts.email]] as const) {
      await page.open(`<form><input name="${name}"><input type="password"></form>`)
      const [seen] = await page.look()
      expect(await page.fillItem(seen!, { type: 'identity', parts: given })).toEqual([])
      await page.press('input')
      expect(await page.fillItem(seen!, { type: 'identity', parts: given })).toEqual([filled])
      expect(await inputs(page)).toEqual([value, ''])
    }
  })

  test('a card goes into each of the frames that its form is made of', async () => {
    const page = rig()
    const parts = { 'cc-number': card.parts.number, 'cc-exp': '05/31', 'cc-csc': '123' }
    const hostOf = (part: string) => `${part}.pay.example`
    await page.open(Object.keys(parts).map((part) => `<iframe src="${page.address(`<input autocomplete="${part}">`, { host: hostOf(part) })}"></iframe>`).join(''))
    await expect.poll(async () => (await page.look('card')).length).toBe(3)
    for (const seen of await page.look('card')) await page.fillItem(seen, card)
    for (const [part, value] of Object.entries(parts)) expect(await inputs(page, hostOf(part)), part).toEqual([value])
  })

  test('what somebody named themselves goes into the field that is called like it, and the rest is guessed', async () => {
    const page = rig()
    await page.open(`<form>
      <input name="email"><input type="password"><input name="memberNo"><input aria-label="Log in as"><input name="note">
      <label>Branch <select><option value="1">North</option><option value="2">South</option></select></label>
      <label><input type="checkbox"> Keep me signed in</label><label><input type="checkbox" checked> News</label>
    </form>`)
    const lines = [['memberno', '4711'], ['Log in as', 'username', 'linked'], ['Branch', 'South'], ['Keep me signed in', 'yes'], ['News', 'false', 'checkbox'], ['Nowhere', 'lost']] as const
    const item = { type: 'login', ...login, lines: lines.map(([name, value, type]) => ({ id: name, name, value, type, hidden: false })) }
    const [seen] = await page.look()
    expect(await page.fillItem(seen!, item)).toEqual(['username', 'password', 'memberno', 'Log in as', 'Branch', 'Keep me signed in', 'News'])
    expect(await page.evaluate('all("input, select").map(({ type, checked, value }) => (type === "checkbox" ? checked : value))')).toEqual([...both, '4711', login.username, '', '2', true, false])
    // also where it would guess something else
    await page.open(form)
    expect(await page.fillItem((await page.look())[0]!, { ...item, lines: [{ id: '1', name: 'email', value: 'ada@work.example', hidden: false }] })).toEqual(['password', 'email'])
    expect(await inputs(page)).toEqual(['ada@work.example', login.password])
  })

  test('says the address of what asks, and whether somebody has been in it', async () => {
    const page = rig()
    const { href, origin } = new URL(page.address(form))
    await page.open(form)
    expect(await page.look()).toMatchObject([{ href, origin, isUsed: false }])
    await page.press('input')
    expect(await page.look()).toMatchObject([{ isUsed: true }])
    // one that the page has written itself has no address of its own
    await page.open(`<iframe srcdoc="${form.replaceAll('"', "'")}"></iframe>`)
    await expect.poll(() => page.look()).toMatchObject([{ href: origin, origin, isUsed: false }])
  })

  test('a password alone goes into the old field, and into new ones where there is no old one', async () => {
    const page = rig()
    await page.open('<form><input type="password"><input type="password"><input type="password"></form>')
    expect(await fill(page, { password: 'old' })).toEqual(['password'])
    expect(await inputs(page)).toEqual(['old', '', ''])
    await page.open('<form><input type="password"><input type="password"></form>')
    expect(await fill(page, { password: 'new' })).toEqual(['newPassword'])
    expect(await inputs(page)).toEqual(['new', 'new'])
  })

  test('a number goes part by part into its fields, and without parts into the last one', async () => {
    const page = rig()
    for (const [username, ...parts] of [['123 4567890', '123', '4567890'], ['4567890', '', '4567890']]) {
      await page.open('<form><input type="tel" maxlength="3"><input inputmode="numeric" maxlength="7"><input type="password"></form>')
      expect(await fill(page, { ...login, username })).toEqual(['username', 'password'])
      expect(await inputs(page)).toEqual([...parts, login.password])
    }
  })

  test('fills a field that the edge of the window cuts, wherever', async () => {
    const page = rig()
    // next to nothing of its 38 and 260 px, exactly half, and a bit more: then its middle lies under the scrollbar, where the system draws one
    for (const [high, wide] of [[1, 1], [19, 130], [20, 131]] as const) {
      for (const place of [`top: ${462 + high}px`, `left: ${240 + wide}px`, `top: calc(500px + 100vh - ${high}px)`, `left: calc(500px + 100vw - ${wide}px)`]) {
        await page.open(`<style>body { width: 300vw; height: 300vh }</style>
          <form><input name="user"><input type="password" style="position: absolute; margin: 0; top: 600px; left: 600px; ${place}"></form>
          <script>scrollTo(500, 500)</script>`)
        expect(await fill(page), place).toEqual(['username', 'password'])
        expect(await inputs(page), place).toEqual(both)
      }
    }
  })

  test('shows the password in no field for something else', async () => {
    const page = rig()
    for (const field of ['name="PasswordRecovery1$UserName"', 'name="forgot-password-email"', 'name="passwordHint"', 'name="forgot_password_code"', 'type="tel" name="forgotPassword"']) {
      await page.open(`<form><input ${field}><input type="password"><input type="password"></form>`)
      await fill(page)
      expect((await inputs(page))[0], field).not.toBe(login.password)
    }
  })

  test('fills no decoy that turns up only once the page has scrolled to it', async () => {
    const page = rig()
    await page.open('<form style="padding-top: 3000px"><div style="height: 0; overflow: hidden"><input name="user"><input type="password"></div></form>')
    expect(await fill(page)).toEqual([])
    expect(await inputs(page)).toEqual(['', ''])
  })

  test('sees no fields once a page has taken them away', async () => {
    const page = rig()
    await page.open(`${form}<form hidden><input name="otp"></form>`)
    expect((await page.look())[0]?.kinds).toEqual(['username', 'password'])
    await page.evaluate('all("form").forEach((form) => { form.hidden = !form.hidden })')
    expect((await page.look())[0]?.kinds).toEqual(['code'])
    await page.evaluate('all("form").forEach((form) => { form.hidden = true })')
    expect(await page.look()).toEqual([])
  })
})
