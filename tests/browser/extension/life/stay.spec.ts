import { expect, test } from '@playwright/test'

import { DOWN, ENTER, inBoth, PASSWORD } from './rig'

const form = '<form action="/in" method="post"><input name="email"><input type="password"><button>Sign in</button></form>'

const wait = (time: number) => new Promise((done) => setTimeout(done, time))

inBoth((rig, name) => {
  test('it locks once the picked time has passed without use, also when the background was stopped', async () => {
    const { ask, inside, own, sleep } = rig()
    await ask('create', PASSWORD)
    const isOpen = async () => (await ask('status')).value.open
    await inside('chrome.storage.local.set({ lockAfter: 0.1 })')
    for (let presses = 0; presses < 5; presses += 1) {
      await inside(`dispatchEvent(new KeyboardEvent('keydown'))`)
      await wait(2000)
    }
    expect(await isOpen()).toBe(true)
    await sleep()
    await expect.poll(own.text).toContain('Unlock')
    expect([await isOpen(), await inside('chrome.storage.session.get()')]).toEqual([false, {}])
  })

  test('an edit that is not finished waits for the next popup', async () => {
    const { ask, own, popup, visit, originOf } = rig()
    await ask('create', PASSWORD)
    const page = await visit(form)
    await popup.open()
    await expect.poll(popup.text).toContain('Your vault is empty')
    await popup.press('New login')
    await expect.poll(popup.text).toContain('Authenticator key')
    await popup.type('Username', 'ada')
    await popup.type('Password', 'secret')
    await popup.close()
    await expect.poll(popup.isOpen).toBe(false)
    await own.press('New login')
    await expect.poll(own.text).toContain('Authenticator key')
    await own.type('Username', 'eve')
    await page.show()
    await popup.open()
    await expect.poll(popup.text).toContain('Authenticator key')
    expect(await popup.valueOf('Username'), 'and not the one of the tab').toBe('ada')
    await popup.press('Save')
    await expect.poll(page.values).toEqual(['ada', 'secret'])
    expect((await ask('list')).value).toMatchObject([{ fields: { username: 'ada', password: 'secret', [`site ${originOf('shop.example')}`]: true } }])
  })

  // Chromium keeps its private windows from the scripts of a test
  if (name === 'firefox') test('a private window has the same vault, and neither what is used nor what is made there is written down', async () => {
    const { ask, find, home, inside, popup, visit, originOf } = rig()
    await ask('create', PASSWORD)
    await ask('set', 'one', { name: 'Shop', username: 'ada', password: 'secret', [`site ${originOf('shop.example')}`]: true })
    const page = await visit(form, { window: { incognito: true } })
    await page.press('[name=email]')
    await page.frame.press('Shop')
    await expect.poll(page.values).toEqual(['ada', 'secret'])
    const inPopup = async () => {
      await popup.open()
      await expect.poll(popup.text).toContain('Generator')
      await popup.press('Generator')
      await expect(() => popup.press('Copy')).toPass()
      await expect.poll(popup.text).toContain('copied')
      await popup.close()
    }
    const inTab = async () => {
      await inside(`chrome.windows.create({ incognito: true, url: 'tab.html#generator' }).then(() => {})`)
      const tab = await find(`${home}tab.html#generator`)
      await expect(() => tab.evaluate(`[...document.querySelectorAll('button')].find((one) => one.ariaLabel === 'Copy').click()`)).toPass()
      await expect.poll(() => tab.evaluate('document.body.innerText')).toContain('copied')
      await tab.evaluate('void chrome.tabs.getCurrent().then(({ id }) => chrome.tabs.remove(id))')
    }
    const make = async (press: () => Promise<void>) => {
      await press()
      // what was used and made is in one part of what is on the disk
      const isWritten = await inside(`new Promise((done) => {
        indexedDB.open('vault').onsuccess = ({ target: { result } }) => {
          result.transaction('kept').objectStore('kept').get('kept').onsuccess = ({ target }) => done((result.close(), !!target.result.memory))
        }
      })`)
      return [(await ask('memory')).value.made.length, isWritten]
    }
    expect(await make(inPopup), 'until the browser closes it is in the history').toEqual([1, false])
    expect(await make(inTab), 'and so is what the tab of the extension makes there').toEqual([2, false])
    const goToShop = async () => {
      await inside(`chrome.windows.create({ incognito: true, url: 'tab.html#all' }).then(() => {})`)
      const tab = await find(`${home}tab.html#all`)
      await expect(() => tab.evaluate(`document.querySelector('[aria-label="Open website, Shop"]').click()`)).toPass()
      await expect.poll(() => inside(`chrome.tabs.query({}).then((all) => all.filter(({ url }) => url === '${originOf('shop.example')}/').length)`)).toBe(1)
      await tab.evaluate('void chrome.tabs.getCurrent().then(({ id }) => chrome.tabs.remove(id))')
    }
    expect(await make(goToShop), 'and that somebody used a login there is nowhere').toEqual([2, false])
    await page.show()
    await page.fill({ '[type=password]': 'er' })
    await page.press('button')
    await expect.poll(page.text).toContain('Welcome')
    // the same in another window has a card
    const other = await visit(form, { window: {} })
    expect(await make(inPopup)).toEqual([3, true])
    await other.fill({ '[name=email]': 'eve', '[type=password]': 'secret' })
    await other.press('button')
    await expect.poll(other.frame.text).toContain('Save login')
    expect(await page.came()).toBe(0)
    expect(Object.keys(await inside('chrome.storage.session.get()')).filter((name) => name.startsWith('typed '))).toEqual([`typed ${other.id}`])
  })

  if (name === 'firefox') test('an update does not come in the middle of an edit', async () => {
    const { inWindow, sleep } = rig()
    const isLate = () => inWindow!(`ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs').AddonManagerPrivate.hasUpgradeListener('vault@fkn.app')`)
    await expect.poll(isLate).toBe(true)
    await sleep()
    expect(await isLate()).toBe(true)
  })

  test('after an update it is locked, and has all that it had', async () => {
    const { ask, own, popup, restart, visit, originOf } = rig()
    await ask('create', PASSWORD)
    await ask('set', 'one', { name: 'Shop', username: 'ada', password: 'secret', [`site ${originOf('shop.example')}`]: true })
    // a tab that is older than the extension's scripts
    const page = await visit(form)
    await restart()
    await expect.poll(own.text).toContain('Unlock')
    await page.show()
    await page.press('[name=email]')
    await page.frame.press('Unlock Vault')
    await expect.poll(popup.text).toContain('Main password')
    await popup.type('Main password', PASSWORD)
    await popup.press('Unlock')
    await expect.poll(popup.isOpen).toBe(false)
    await page.frame.press('Shop')
    await expect.poll(page.values).toEqual(['ada', 'secret'])
    await page.fill({ '[type=password]': 'er' })
    await page.press('button')
    await expect.poll(page.frame.text).toContain('Update login')
  })

  test('a page that gets the script of the extension once more, as after an update of Chrome, still has one menu', async () => {
    const { ask, inside, visit, originOf } = rig()
    await ask('create', PASSWORD)
    await ask('set', 'one', { name: 'Shop', username: 'ada', password: 'secret', [`site ${originOf('shop.example')}`]: true })
    const page = await visit(form)
    await inside(`chrome.scripting.executeScript({ target: { tabId: ${page.id} }, files: ['page.js'] }).then(() => {}, () => {})`)
    await page.press('[name=email]')
    await expect.poll(page.frame.isOpen).toBe(true)
    expect(await page.came(), 'the icon and the menu').toBe(2)
    await page.type(DOWN + ENTER)
    await expect.poll(page.values).toEqual(['ada', 'secret'])
  })
})
