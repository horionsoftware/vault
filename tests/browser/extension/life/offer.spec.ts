import { expect, test } from '@playwright/test'

import { inBoth, PASSWORD, type Rig } from './rig'

const [username, password, code] = ['<input name="email">', '<input type="password">', '<input name="otp">']
/** A form, and the page that comes after it when it is not the one that says Welcome. */
const formOf = (inputs: string, next?: string) =>
  `<form action="${next ? `/next?${encodeURIComponent(next)}` : '/in'}" method="post">${inputs}<button>Go on</button></form>`
const form = formOf(username + password)
const change = formOf('<input type="password" id="old"><input type="password" id="new"><input type="password" id="again">')

/** What is typed on a page still waits in the memory of the browser. */
const waiting = ({ inside }: Rig): Promise<object[]> =>
  inside(`Object.entries(await chrome.storage.session.get()).filter(([name]) => name.startsWith('typed ')).map(([, typed]) => typed)`)
const passwords = async ({ ask }: Rig) => (await ask('list')).value.map(({ fields }: { fields: { password: string } }) => fields.password)

inBoth((rig) => {
  test.beforeEach(async () => {
    await rig().ask('create', PASSWORD)
  })

  const signIn = async (html = form, texts: Record<string, string> = { '[name=email]': 'ada', '[type=password]': 'secret' }, host = 'shop.example') => {
    const page = await rig().visit(html, { host })
    await page.fill(texts)
    await page.press('button')
    return page
  }
  /** Somebody signs in to another website after that. Once its card is there, one for what was typed before would be, too. */
  const signInElsewhere = async () => {
    const page = await signIn(form, { '[name=email]': 'eve', '[type=password]': 'elsewhere' }, 'bank.example')
    await expect.poll(page.frame.text).toContain('eve')
  }
  const unlock = async () => {
    const { popup } = rig()
    await expect.poll(popup.text).toContain('Unlock')
    await popup.type('Main password', PASSWORD)
    await popup.press('Unlock')
    await expect.poll(popup.isOpen).toBe(false)
  }

  test('a new login is saved with one press, and into a folder where there are some', async () => {
    const { ask, originOf } = rig()
    const site = originOf('shop.example')
    const saved = { name: new URL(site).host, username: 'ada', password: 'secret', [`site ${site}`]: true }
    const first = await signIn()
    await expect.poll(first.frame.text).toContain('Save login')
    expect(await first.frame.text()).not.toContain('Folder')
    await first.frame.press('Save')
    await expect.poll(first.frame.text).toContain('Login saved')
    await expect.poll(first.frame.text, { message: 'it goes by itself' }).toBe('')
    expect((await ask('list')).value.map(({ fields }: { fields: object }) => fields)).toEqual([saved])

    await ask('setFolder', 'Work')
    const second = await signIn(form, { '[name=email]': 'eve', '[type=password]': 'another' })
    await expect.poll(second.frame.text).toContain('Folder')
    await second.frame.type('Folder', 'Work')
    await second.frame.press('Save')
    await expect.poll(second.frame.text).toContain('Login saved')
    expect((await ask('list')).value.map(({ fields }: { fields: object }) => fields)).toContainEqual({ ...saved, username: 'eve', password: 'another', folder: 'Work' })
  })

  test('where nobody can tell which login has a new password, the person chooses it', async () => {
    const { ask, originOf } = rig()
    for (const name of ['First', 'Second', 'Third']) await ask('set', name, { name, username: name, password: `of ${name}`, [`site ${originOf('shop.example')}`]: true })
    const page = await signIn(change, { '#old': 'mistyped', '#new': 'new', '#again': 'new' })
    await expect.poll(page.frame.text).toContain('Update login')
    expect(await page.frame.text()).toMatch(/First[^]*Second[^]*Third/)
    await page.frame.press('Update', 'Second')
    await expect.poll(page.frame.text).toContain('Login updated')
    expect(await passwords(rig())).toEqual(['of First', 'new', 'of Third'])
  })

  test('the pencil goes on in the form, with all that was typed', async () => {
    const { ask, popup, originOf } = rig()
    const site = originOf('shop.example')
    const page = await signIn()
    await expect.poll(page.frame.text).toContain('Save login')
    await page.frame.press('Edit')
    await expect.poll(popup.text).toContain('New login')
    expect(await Promise.all(['Item name', 'Username', 'Password', 'Website'].map(popup.valueOf))).toEqual([new URL(site).host, 'ada', 'secret', site])
    await popup.type('Item name', 'Shop')
    await popup.press('Save')
    await expect.poll(async () => (await ask('list')).value).toMatchObject([{ fields: { name: 'Shop', username: 'ada', password: 'secret', [`site ${site}`]: true } }])
    await expect.poll(page.frame.text, { message: 'nothing is left to save' }).toBe('')
  })

  test('after saving, View opens the login', async () => {
    const { popup } = rig()
    const page = await signIn()
    await expect.poll(page.frame.text).toContain('Save login')
    await page.frame.press('Save')
    await expect.poll(page.frame.text).toContain('Login saved')
    await page.frame.press('View')
    await expect.poll(popup.text).toMatch(/View login[^]*ada/)
  })

  test('the card is there on every page that follows, until somebody answers it', async () => {
    const page = await signIn()
    await expect.poll(page.frame.text).toContain('Save login')
    await page.go(page.address('<h1>The next one</h1>'))
    await expect.poll(page.frame.text).toContain('Save login')
    // a page of the browser itself can show none
    await page.go('about:blank')
    await page.go(page.address('<h1>The last one</h1>'))
    await expect.poll(page.frame.text).toContain('Save login')
    await page.frame.press('Close')
    await expect.poll(page.frame.text).toBe('')
    expect(await waiting(rig())).toEqual([])
  })

  test('closed it stays away from this sign-in alone, and from a website that is left out always', async () => {
    const { originOf, set } = rig()
    for (const _ of ['once', 'once more']) {
      const page = await signIn()
      await expect.poll(page.frame.text).toContain('Save login')
      await page.frame.press('Close')
      await expect.poll(page.frame.text).toBe('')
      expect([await waiting(rig()), await passwords(rig())]).toEqual([[], []])
    }
    await set({ never: [originOf('shop.example')] })
    const page = await signIn()
    await signInElsewhere()
    expect([await page.came(), await waiting(rig())]).toEqual([0, [expect.objectContaining({ username: 'eve' })]])
  })

  test('while the vault is locked only a new password has a card, and unlocking brings all of them', async () => {
    const { ask, popup } = rig()
    // held back by the code until the vault is locked
    const before = await signIn(formOf(username + password, formOf(code)))
    await expect.poll(before.values).toEqual([''])
    await ask('lock')
    await before.press('button')
    const locked = await signIn(form, { '[name=email]': 'eve', '[type=password]': 'secret' })
    const page = await signIn(formOf('<input name="email"><input type="password" id="new"><input type="password" id="again">'), { '[name=email]': 'joe', '#new': 'new', '#again': 'new' })
    await expect.poll(page.frame.text).toContain('Unlock to save it')
    expect(await page.frame.text()).not.toContain('joe')
    expect([await before.text(), await before.came(), await locked.came()]).toEqual(['Welcome', 0, 0])

    await page.frame.press('Unlock to save it')
    await unlock()
    await expect.poll(page.frame.text).toMatch(/Save login[^]*joe/)
    await expect.poll(before.frame.text).toMatch(/Save login[^]*ada/)
    await expect.poll(locked.frame.text).toMatch(/Save login[^]*eve/)
    await page.frame.press('Save')
    await expect.poll(() => passwords(rig())).toEqual(['new'])
    expect(await popup.isOpen()).toBe(false)
  })

  test('what the vault has already is not offered', async () => {
    const { ask, originOf } = rig()
    await ask('set', 'one', { username: 'Ada', password: 'secret', [`site ${originOf('login.shop.example')}`]: true })
    const page = await signIn()
    await signInElsewhere()
    expect([await page.text(), await page.came(), await waiting(rig())]).toEqual(['Welcome', 0, [expect.objectContaining({ username: 'eve' })]])
  })

  test('it waits as long as the page asks for a password or a code, and the last attempt counts', async () => {
    // each step in the place of the one before, without another page
    const page = await signIn(`${form}<script>
      const form = document.querySelector('form')
      let step = 0
      form.onsubmit = (event) => {
        event.preventDefault()
        if ((step += 1) === 1) form.reset()
        else form.innerHTML = step === 2 ? '${code}<button>Go on</button>' : '<h1>Welcome</h1>'
      }
    </script>`)
    await signInElsewhere()
    expect(await page.frame.text()).toBe('')
    await page.show()
    await page.fill({ '[name=email]': 'ada', '[type=password]': 'right' })
    await page.press('button')
    await expect.poll(page.values).toEqual([''])
    await signInElsewhere()
    expect(await page.frame.text()).toBe('')
    await page.show()
    await page.press('button')
    await expect.poll(page.frame.text).toContain('Save login')
    await page.frame.press('Save')
    await expect.poll(() => passwords(rig())).toEqual(['right'])
  })

  test('a password that the website did not take is not offered', async () => {
    const page = await signIn(formOf(username + password, form))
    await expect.poll(page.values).toEqual(['', ''])
    await expect.poll(() => waiting(rig())).toEqual([])
    await page.fill({ '[name=email]': 'ada', '[type=password]': 'right' })
    await page.press('button')
    await expect.poll(page.frame.text).toContain('Save login')
    await page.frame.press('Save')
    await expect.poll(() => passwords(rig())).toEqual(['right'])
  })

  test('a password that was refused in the same page is not offered on the one for a forgotten password', async () => {
    const forgotten = `<form name="forgot-password" action="/in" method="post">${username}<button>Go on</button></form>`
    const page = await signIn(`${form}<a href="/next?${encodeURIComponent(forgotten)}">Forgot it?</a>
      <script>document.querySelector('form').onsubmit = (event) => event.preventDefault()</script>`)
    await page.press('a')
    await expect.poll(page.values).toEqual([''])
    await page.fill({ '[name=email]': 'ada' })
    await page.press('button')
    await expect.poll(page.text).toContain('Welcome')
    await expect.poll(() => waiting(rig())).toMatchObject([{ alone: 'ada' }])
    expect((await waiting(rig()))[0]).not.toHaveProperty('password')
    await signInElsewhere()
    expect(await page.came()).toBe(0)
  })

  test('a page that asks for one more address after the sign-in only holds the card back', async () => {
    const page = await signIn(formOf(username + password, `<form name="account"><input name="phone"><button>Go on</button></form><a href="/in">Not now</a>`))
    await expect.poll(page.values).toEqual([''])
    await signInElsewhere()
    expect(await page.came()).toBe(0)
    await page.show()
    await page.press('a')
    await expect.poll(page.frame.text).toContain('Save login')
  })

  test('a username and its password on two pages are one login', async () => {
    const { ask } = rig()
    const page = await signIn(formOf(username, formOf(password)), { '[name=email]': 'ada' })
    await expect.poll(page.values).toEqual([''])
    await page.fill({ '[type=password]': 'secret' })
    await page.press('button')
    await expect.poll(page.frame.text).toMatch(/Save login[^]*ada/)
    await page.frame.press('Save')
    await expect.poll(async () => (await ask('list')).value).toMatchObject([{ fields: { username: 'ada', password: 'secret' } }])
  })

  test('none for the vault itself, and none where the person switched them off', async () => {
    const { set } = rig()
    const own = await signIn(form, undefined, 'vault.fkn.app')
    await signInElsewhere()
    expect([await own.text(), await own.came()]).toEqual(['Welcome', 0])
    await set({ offers: false })
    const page = await signIn()
    await expect.poll(page.text).toContain('Welcome')
    // the one for a new login is off, and that for another password is not
    await rig().ask('set', 'one', { username: 'eve', password: 'before', [`site ${rig().originOf('bank.example')}`]: true })
    await signInElsewhere()
    expect(await page.came()).toBe(0)
  })

  test('two tabs have one each', async () => {
    const both = [await signIn(form, { '[name=email]': 'ada', '[type=password]': 'first' }), await signIn(form, { '[name=email]': 'eve', '[type=password]': 'second' })] as const
    await expect.poll(both[0].frame.text).toContain('ada')
    await expect.poll(both[1].frame.text).toContain('eve')
    await both[1].frame.press('Save')
    await expect.poll(both[1].frame.text).toContain('Login saved')
    expect(await passwords(rig())).toEqual(['second'])
    await both[0].show()
    await both[0].frame.press('Save')
    await expect.poll(async () => (await passwords(rig())).sort()).toEqual(['first', 'second'])
  })

  test('it takes no letter from somebody who types when it comes', async () => {
    const page = await signIn(formOf(username + password, '<textarea autofocus></textarea>'))
    await expect.poll(() => page.evaluate('document.activeElement.localName').catch(() => '')).toBe('textarea')
    let typed = ''
    await expect.poll(async () => {
      await page.type('a')
      typed += 'a'
      return page.frame.isOpen()
    }).toBe(true)
    await page.type('b')
    expect(await page.evaluate(`document.querySelector('textarea').value`)).toBe(`${typed}b`)
  })

  test('nothing is left of it once the tab is closed', async () => {
    const { inside, ask } = rig()
    await ask('lock')
    const page = await signIn()
    await expect.poll(() => waiting(rig())).toMatchObject([{ username: 'ada', password: 'secret' }])
    await inside(`chrome.tabs.remove(${page.id})`)
    await expect.poll(() => waiting(rig())).toEqual([])
  })
})
