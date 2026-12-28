import { createHash, createPublicKey, verify } from 'node:crypto'

import { expect, test } from '@playwright/test'

import { ENTER, ESCAPE, inBoth, PASSWORD, type Rig, TAB } from './rig'

/**
 * A website with passkeys. `outcome` is what became of the last one: the name of an error, or what the website gets of the answer, with its bytes as hex, and
 * `last` is that answer. `more` is what the website wants besides, and with `stop` it wants none any more.
 */
const SHOP = `<h1>Shop</h1><input name="email" autocomplete="username webauthn"><input type="password"><button id="make">New passkey</button><button id="use">Sign in</button>
<script>
  var outcome, last, stop, more = {}
  const bytes = (text) => new TextEncoder().encode(text)
  const hex = (buffer) => new Uint8Array(buffer).toHex()
  const ask = (how, publicKey, others) => {
    outcome = undefined
    stop = new AbortController()
    navigator.credentials[how]({ publicKey: { ...publicKey, ...more }, signal: stop.signal, ...others }).then((got) => {
      const { id, response } = last = got
      outcome = how === 'create' ?
        { id, isOwn: response instanceof AuthenticatorAttestationResponse, publicKey: hex(response.getPublicKey()) } :
        { id, isOwn: response instanceof AuthenticatorAssertionResponse, user: new TextDecoder().decode(response.userHandle), said: hex(response.authenticatorData), client: hex(response.clientDataJSON), signature: hex(response.signature) }
    }, ({ name }) => { outcome = name })
  }
  const user = (id, name) => ({ id: bytes(id), name, displayName: name })
  make.onclick = () => ask('create', { challenge: bytes('new'), rp: { name: 'The shop' }, user: user('7', 'ada'), pubKeyCredParams: [{ type: 'public-key', alg: -7 }], authenticatorSelection: { residentKey: 'required' } })
  const signIn = (others) => ask('get', { challenge: bytes('in') }, others)
  use.onclick = () => signIn()
</script>`

inBoth((rig, name) => {
  test.beforeEach(async () => {
    await rig().ask('create', PASSWORD)
  })

  const open = async (html = SHOP, where?: Parameters<Rig['visit']>[1]) => {
    const page = await rig().visit(html, where)
    return {
      ...page,
      outcome: (): Promise<any> => page.evaluate('outcome').catch(() => undefined),
      /** Presses that button in the page, and then this one in the card. */
      answer: async (button: '#make' | '#use', choice: string, row?: string) => {
        await page.press(button)
        await page.frame.press(choice, row)
        await expect.poll(() => page.evaluate('outcome')).toBeTruthy()
        await expect.poll(page.frame.isOpen).toBe(false)
        return page.evaluate('outcome')
      },
    }
  }
  const list = async (): Promise<{ id: string, fields: Record<string, any> }[]> => (await rig().ask('list')).value
  const passkeysIn = (fields: Record<string, any>) => Object.entries(fields).filter(([name]) => name.startsWith('passkey ')).map(([, passkey]) => passkey)
  const waiting = () => rig().inside(`Object.keys(await chrome.storage.session.get()).filter((name) => name.startsWith('passkey '))`)
  const unlock = async () => {
    const { popup } = rig()
    await expect.poll(popup.text).toContain('Unlock')
    await popup.type('Main password', PASSWORD)
    await popup.press('Unlock')
    await expect.poll(popup.isOpen).toBe(false)
  }

  test('a website makes a passkey, which is a login of the vault then, and signs in with it', async () => {
    const page = await open()
    expect(await page.evaluate('PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()')).toBe(true)
    await page.press('#make')
    await expect.poll(page.frame.text).toBe('Save passkey\nThe shop\nada\nSave\nUse your device or hardware key')
    await page.frame.press('Save')
    await expect.poll(page.outcome).toMatchObject({ isOwn: true })
    const made = await page.outcome()
    const { fields } = (await list())[0]!
    expect(fields).toMatchObject({ name: 'The shop', username: 'ada', [`site ${rig().originOf('shop.example')}`]: true })
    expect(passkeysIn(fields)).toMatchObject([{ rpId: 'shop.example', userName: 'ada', prf: expect.any(String) }])

    const used = await page.answer('#use', 'The shop')
    expect(used).toMatchObject({ id: made.id, isOwn: true, user: '7' })
    const [said, client, signature] = [used.said, used.client, used.signature].map((text) => Buffer.from(text, 'hex')) as [Buffer, Buffer, Buffer]
    const key = createPublicKey({ key: Buffer.from(made.publicKey, 'hex'), format: 'der', type: 'spki' })
    expect(verify('sha256', Buffer.concat([said, createHash('sha256').update(client).digest()]), key, signature)).toBe(true)
    expect(JSON.parse(client.toString())).toMatchObject({ type: 'webauthn.get', challenge: Buffer.from('in').toString('base64url'), origin: rig().originOf('shop.example') })
    expect(await waiting()).toEqual([])
  })

  test('the card has the keyboard while the website waits, and gives it back', async () => {
    const page = await open()
    await page.answer('#make', 'Save')
    await page.press('#use')
    await expect.poll(() => page.frame.evaluate('document.hasFocus()').catch(() => false)).toBe(true)
    // over the button that closes it
    await page.type(`${TAB}${TAB}${ENTER}`)
    await expect.poll(page.outcome).toMatchObject({ user: '7' })
    await page.press('#use')
    await expect.poll(() => page.frame.evaluate('document.hasFocus()').catch(() => false)).toBe(true)
    await page.type(ESCAPE)
    await expect.poll(page.outcome).toBe('NotAllowedError')
    await expect.poll(page.frame.isOpen).toBe(false)
    expect(await page.evaluate('document.hasFocus() && document.activeElement.id')).toBe('use')
  })

  test('what the website gets is as the browser would give it, and says what else a passkey can do', async () => {
    const page = await open()
    const want = (more: string) => page.evaluate(`void (more = ${more})`)
    expect(await page.evaluate('PublicKeyCredential.getClientCapabilities()')).toMatchObject({ conditionalGet: true, userVerifyingPlatformAuthenticator: true, 'extension:prf': true })
    await want('{ extensions: { credProps: true, prf: {} } }')
    const { id } = await page.answer('#make', 'Save')
    expect(await page.evaluate(`({
      json: last.toJSON(), raw: hex(last.rawId), given: last.getClientExtensionResults(), is: last instanceof PublicKeyCredential,
      transports: last.response.getTransports(), algorithm: last.response.getPublicKeyAlgorithm(), said: hex(last.response.getAuthenticatorData()),
    })`)).toEqual({
      json: expect.objectContaining({ id, rawId: id, type: 'public-key', response: expect.objectContaining({ attestationObject: expect.any(String), clientDataJSON: expect.any(String) }) }),
      raw: Buffer.from(id, 'base64url').toString('hex'),
      given: { credProps: { rk: true }, prf: { enabled: true } },
      is: true,
      transports: ['internal', 'hybrid'],
      algorithm: -7,
      said: expect.stringMatching(/^[0-9a-f]{296}$/),
    })

    const secretFor = async (input: string) => {
      await want(`{ extensions: { prf: { eval: { first: bytes('${input}') } } } }`)
      await page.answer('#use', 'The shop')
      return page.evaluate('hex(last.getClientExtensionResults().prf.results.first)')
    }
    const secrets = [await secretFor('notes'), await secretFor('notes'), await secretFor('photos')]
    expect(secrets).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/), secrets[0], expect.not.stringContaining(secrets[0])])

    await want('{ extensions: null }')
    expect(await page.answer('#use', 'The shop'), 'a browser takes that for nothing').toMatchObject({ id })
    const before = await page.came()
    for (const wrong of [`{ challenge: 'a text' }`, `{ user: { id: bytes('7'), name: 'ada' } }`]) {
      await want(wrong)
      await page.evaluate('void (outcome = undefined)')
      await page.press('#make')
      await expect.poll(page.outcome, wrong).toBe('TypeError')
    }
    expect(await page.came()).toBe(before)
  })

  test('the card can be used over a dialog of the page, however that keeps the keyboard', async () => {
    const dialogs = {
      'in a shadow root': `<my-dialog></my-dialog><script>
        customElements.define('my-dialog', class extends HTMLElement {
          connectedCallback() {
            this.attachShadow({ mode: 'open' }).innerHTML = '<dialog><button>Go</button></dialog>'
            this.shadowRoot.querySelector('button').onclick = () => use.click()
            this.shadowRoot.querySelector('dialog').showModal()
          }
        })</script>`,
      'made by a script': `<div id="own"><button onclick="use.click()">Go</button></div><script>
        const back = (one) => one && !own.contains(one) && own.firstElementChild.focus()
        document.addEventListener('focusin', ({ target }) => back(target))
        document.addEventListener('focusout', ({ relatedTarget }) => back(relatedTarget))
        own.firstElementChild.focus()</script>`,
    }
    await (await open()).answer('#make', 'Save')
    for (const [what, dialog] of Object.entries(dialogs)) {
      const page = await open(SHOP + dialog)
      // the button has the keyboard
      await page.type(ENTER)
      await expect.poll(() => page.frame.evaluate('document.hasFocus()').catch(() => false), what).toBe(true)
      await page.type(`${TAB}${TAB}${ENTER}`)
      await expect.poll(page.outcome, what).toMatchObject({ user: '7' })
    }
  })

  test('it goes into a login that is there, or into a folder as a new one, and one of the same person takes the place of the one before', async () => {
    const { ask, originOf } = rig()
    await ask('set', 'one', { name: 'Shop', username: 'eve', password: 'secret', [`site ${originOf('shop.example')}`]: true })
    await ask('setFolder', 'Work')
    const page = await open()
    await page.press('#make')
    await expect.poll(page.frame.text).toContain('Save passkey\n\nFor ada\n\nShop\neve\nSave\nSave as new login')
    await page.frame.type('Folder', 'Work')
    await page.frame.press('Save as new login')
    await expect.poll(async () => (await list()).map(({ fields: { name, username, folder } }) => [name, username, folder]).sort()).toEqual([['Shop', 'eve', undefined], ['The shop', 'ada', 'Work']])
    const all = []
    for (const [person, name, button] of [['7', 'ada', 'Save'], ['7', 'ada', 'Replace'], ['8', 'bob', 'Save']] as const) {
      await page.evaluate(`void (more = { user: user('${person}', '${name}') })`)
      all.push(await page.answer('#make', button, 'eve'))
    }
    const { fields } = (await list()).find(({ fields }) => fields.name === 'Shop')!
    expect(fields).toMatchObject({ username: 'eve', password: 'secret' })
    expect(passkeysIn(fields).map(({ userName }) => userName).sort()).toEqual(['ada', 'bob'])
    await page.evaluate('void (more = {})')
    await page.press('#use')
    await expect.poll(page.frame.text).toContain('bob')
    // the one of the new login, and two of this one
    expect((await page.frame.text()).split('\n').slice(1, -1)).toEqual(['Shop', 'ada', 'Shop', 'bob', 'The shop', 'ada'])
    await page.frame.press('bob')
    await expect.poll(page.outcome).toMatchObject({ id: all[2].id, user: '8' })
  })

  test('a website gets one that it names, and cannot see before a press which of its accounts has one', async () => {
    const page = await open()
    const { id } = await page.answer('#make', 'Save')
    const named = (of: string, id: string) => page.evaluate(`void (more = { ${of}: [{ type: 'public-key', id: Uint8Array.fromBase64('${id}', { alphabet: 'base64url' }) }] })`)
    await named('excludeCredentials', id)
    await page.press('#make')
    await page.frame.press('Save', 'The shop')
    await expect.poll(page.frame.text).toContain('You already have a passkey for this account')
    await page.frame.press('Close')
    await expect.poll(page.outcome).toBe('InvalidStateError')
    expect(await list()).toHaveLength(1)
    await named('allowCredentials', id)
    expect(await page.answer('#use', 'The shop')).toMatchObject({ id })

    const heights: Record<string, number[]> = { allowCredentials: [], excludeCredentials: [], field: [] }
    for (const one of [id, 'AAAA']) {
      for (const [of, button, title] of [['allowCredentials', '#use', 'Log in'], ['excludeCredentials', '#make', 'Save passkey']] as const) {
        await named(of, one)
        await page.press(button)
        await expect.poll(page.frame.text).toContain(title)
        await expect.poll(page.frame.isOpen).toBe(true)
        heights[of]!.push(await page.frame.height())
        await page.frame.press('Close')
        await expect.poll(page.frame.isOpen).toBe(false)
      }
      await named('allowCredentials', one)
      await page.evaluate(`void signIn({ mediation: 'conditional' })`)
      await expect.poll(waiting).toHaveLength(1)
      await page.press('[name=email]')
      await expect.poll(page.frame.text).toContain('ada')
      await expect.poll(page.frame.isOpen).toBe(true)
      heights.field!.push(await page.frame.height())
      await page.evaluate('stop.abort()')
      await expect.poll(waiting).toEqual([])
      await page.press('h1')
      await expect.poll(page.frame.isOpen).toBe(false)
    }
    for (const [where, [has, hasNot]] of Object.entries(heights)) expect([has! > 40, hasNot], where).toEqual([true, has])
  })

  test('a locked vault is opened first, and a login that wants the main password goes on in the popup', async () => {
    const { ask, popup } = rig()
    const page = await open()
    const made = await page.answer('#make', 'Save')
    await ask('lock')
    await page.press('#use')
    await expect.poll(page.frame.text).toBe('Log in with passkey?\nUnlock Vault\nUse your device or hardware key')
    await page.frame.press('Unlock Vault')
    await unlock()
    await page.frame.press('The shop')
    await expect.poll(page.outcome).toMatchObject({ id: made.id })

    const { id } = (await list())[0]!
    await ask('set', id, { reprompt: true })
    await page.press('#use')
    await page.frame.press('The shop')
    await expect.poll(popup.text).toContain('Main password')
    expect(await page.outcome()).toBeFalsy()
    await popup.type('Main password', PASSWORD)
    await popup.press('OK')
    await expect.poll(page.outcome).toMatchObject({ id: made.id })
  })

  test('at a field of a page that waits quietly the menu has them too, and nothing is left when the page wants none any more', async () => {
    const { ask, originOf } = rig()
    // where the browser takes part, too
    const page = await open(SHOP, { host: 'localhost', scheme: 'http' })
    const made = await page.answer('#make', 'Save')
    await ask('set', 'one', { name: 'Shop', username: 'eve', password: 'secret', [`site ${originOf('localhost', 'http')}`]: true })
    const wait = () => page.evaluate(`void signIn({ mediation: 'conditional' })`)
    await wait()
    await page.press('[name=email]')
    await expect.poll(page.frame.text).toBe('Passkeys\nThe shop\nada\nPasswords\nShop\neve')
    await page.frame.press('The shop')
    await expect.poll(page.outcome).toMatchObject({ id: made.id })
    await expect.poll(page.frame.isOpen).toBe(false)
    expect(await page.values()).toEqual(['', ''])

    await wait()
    await expect.poll(waiting).toHaveLength(1)
    await page.evaluate(`stop.abort()`)
    await expect.poll(page.outcome).toBe('AbortError')
    await expect.poll(waiting).toEqual([])
    await page.press('h1')
    await page.press('[name=email]')
    await expect.poll(page.frame.text).toBe('The shop\nada\nShop\neve')

    await wait()
    await expect.poll(waiting).toHaveLength(1)
    await page.go(page.address('<h1>The next one</h1>'))
    await expect.poll(waiting, 'nor when the page goes').toEqual([])
  })

  test('the browser goes on by itself where the person wants that, and where Vault takes no part', async () => {
    const { ask, giveKey, originOf, set } = rig()
    const page = await open(SHOP, { host: 'localhost', scheme: 'http' })
    await giveKey(page.url)
    const isTheirs = async (made: object) => {
      expect(made).toMatchObject({ id: expect.any(String), isOwn: true })
      expect(await list()).toEqual([])
      expect(await waiting()).toEqual([])
    }
    await ask('lock')
    await page.press('#use')
    await page.frame.press('Unlock Vault')
    await unlock()
    await expect.poll(page.frame.text).toBe('Log in with passkey?\n\nNo passkey for this website\n\nUse your device or hardware key')
    await page.frame.press('Close')
    await expect.poll(page.outcome).toBe('NotAllowedError')

    for (const button of ['#make', '#use'] as const) await isTheirs(await page.answer(button, 'Use your device or hardware key'))
    const alone = async (button: string) => {
      const before = await page.came()
      await page.evaluate('void (outcome = undefined)')
      await page.press(button)
      await expect.poll(page.outcome).toBeTruthy()
      expect(await page.came()).toBe(before)
      return page.outcome()
    }

    const origin = originOf('localhost', 'http')
    for (const [change, back] of [[{ passkeys: false }, { passkeys: true }], [{ never: [origin] }, { never: [] }], [{ blocked: ['localhost'] }, { blocked: [] }]]) {
      await set(change!)
      await isTheirs(await alone('#make'))
      await set(back!)
    }
    await page.evaluate(`void (more = { pubKeyCredParams: [{ type: 'public-key', alg: -257 }] })`)
    expect(await alone('#make'), 'a kind of key that Vault does not make').toBeTruthy()
    expect(await list()).toEqual([])
  })

  test('a page that goes takes with it what it wanted, and what somebody typed waits until the website has its answer', async () => {
    const page = await open()
    await page.fill({ '[name=email]': 'ada', '[type=password]': 'secret' })
    // sends what was typed, and the website asks for it no more
    await page.type(ENTER)
    await page.evaluate(`document.querySelectorAll('input').forEach((one) => one.remove())`)
    await expect.poll(page.frame.text).toContain('Save login')
    await page.press('#make')
    await expect.poll(page.frame.text).toContain('Save passkey')
    await new Promise((done) => setTimeout(done, 2500))
    expect(await page.frame.text()).toContain('Save passkey')
    await page.frame.press('Save')
    await expect.poll(page.outcome).toMatchObject({ isOwn: true })
    await expect.poll(page.frame.text, 'the password is for the login that the passkey made').toContain('Update login')
    await page.press('#use')
    await expect.poll(page.frame.text).toContain('Log in with passkey?')
    await page.go(page.address('<h1>The next one</h1>'))
    await expect.poll(waiting).toEqual([])
    await expect.poll(page.frame.text).toContain('Update login')
  })

  test('a page without a lock cannot ask', async () => {
    const isTaken = `!dispatchEvent(new MessageEvent('vault-passkey', { cancelable: true, ports: [new MessageChannel().port1] }))`
    expect(await (await open(SHOP)).evaluate(isTaken)).toBe(true)
    expect(await (await open(SHOP, { scheme: 'http' })).evaluate(isTaken)).toBe(false)
  })

  if (name === 'chrome') test('a tab that is older than the extension asks once, also after the next update', async () => {
    const { giveKey, inside } = rig()
    const page = await open(SHOP, { host: 'localhost', scheme: 'http' })
    await giveKey(page.url)
    for (let times = 0; times < 2; times += 1) {
      await inside(`chrome.scripting.executeScript({ target: { tabId: ${page.id} }, files: ['passkeys.js'], world: 'MAIN' }).then(() => {})`)
    }
    await page.press('#make')
    await page.frame.press('Use your device or hardware key')
    await expect.poll(page.outcome).toMatchObject({ isOwn: true })
    expect([await page.came(), await list()]).toEqual([1, []])
  })
})
