import { expect, test } from '@playwright/test'

import { inBoth, PASSWORD } from './rig'

const form = '<form action="/in" method="post"><input name="email"><input type="password"><button>Sign in</button></form>'
/** Some of what the extension's own pages can ask. */
const OWN: [call: string, ...given: unknown[]][] = [
  ['list'], ['status'], ['memory'], ['folders'], ['backup'], ['earlier', 'one'], ['set', 'one', { password: 'theirs' }], ['remove', 'one'], ['forget'], ['create', PASSWORD], ['check', PASSWORD],
  ['fill', 1, 'one', { sure: true }], ['beside', 1], ['copied', 'theirs'], ['key'], ['use'], ['sync'], ['lock'],
]
/** What the menu in a page can ask for its own field. */
const MENU: typeof OWN = [['look'], ['pick', 'one'], ['take', 'theirs'], ['add']]

inBoth((rig, name) => {
  test.beforeEach(async () => {
    const { ask, originOf } = rig()
    await ask('create', PASSWORD)
    await ask('set', 'one', { name: 'Shop', username: 'ada', password: 'secret', [`site ${originOf('shop.example')}`]: true })
  })
  const isUntouched = async () => {
    const { ask, inside } = rig()
    expect((await ask('list')).value).toMatchObject([{ fields: { password: 'secret' } }])
    expect(Object.keys(await inside('chrome.storage.session.get()'))).toContain('key')
  }

  test('a web page and a script in it get nothing of the vault, whatever they ask', async () => {
    const { inside, visit } = rig()
    const page = await visit(form)
    // what the extension has in every web page, if somebody else took it over. It gets to know the name of a menu, and nothing of what is in there
    const { token } = await page.inPage(`() => chrome.runtime.sendMessage({ field: 'username', isNew: false })`)
    expect(token).toMatch(/^[0-9a-f]{16}$/)
    for (const [call, ...given] of [...OWN, ...MENU, ['unlock', PASSWORD], ['save', {}]]) {
      const message = JSON.stringify({ call, given, token })
      expect(await page.inPage(`async () => String(await chrome.runtime.sendMessage(${message}))`), String(call)).toBe('undefined')
    }
    expect(await page.values()).toEqual(['', ''])
    await isUntouched()
    expect(await page.inPage('async () => { try { return Object.keys(await chrome.storage.session.get()) } catch { return [] } }')).toEqual([])

    expect(await page.evaluate('typeof globalThis.chrome?.runtime?.sendMessage')).toBe('undefined')
    // in Chromium the one page for websites has another address each time
    for (const file of ['popup.html', 'tab.html', ...(name === 'chrome' ? ['inside.html'] : [])]) {
      const address = await inside(`new URL('${file}', location.href).href`)
      expect(await page.evaluate(`fetch(${JSON.stringify(address)}).then(() => 'read', () => 'refused')`), file).toBe('refused')
      await page.evaluate(`new Promise((done) => {
        const frame = document.createElement('iframe')
        frame.src = ${JSON.stringify(address)}
        frame.onload = frame.onerror = () => done('done')
        setTimeout(done, 3000, 'done')
        document.body.append(frame)
      })`)
      expect((await page.documents()).filter(({ url }) => url.startsWith(address)), file).toEqual([])
    }
  })

  test('a frame of the menu that a page makes itself stays empty, and no frame gets more than its own menu', async () => {
    const { inside, visit } = rig()
    const other = await visit(form)
    await other.press('input')
    await expect.poll(other.frame.text).toContain('Shop')
    const isMenu = ({ url }: { url: string }) => url.includes('/inside.html')
    const token = new URL((await other.documents()).find(isMenu)!.url).hash
    const address = await inside(`chrome.runtime.getURL('inside.html')`)
    const page = await visit(form + ['', '#', '#0123456789abcdef', token].map((hash) => `<iframe src="${address}${hash}"></iframe>`).join(''))
    await page.press('input')
    await expect.poll(page.frame.text).toContain('Shop')

    const frames = (await page.documents()).filter(isMenu)
    const theirs = frames.slice(0, -1)
    expect(await Promise.all(theirs.map(({ evaluate }) => evaluate('document.body.innerText')))).toEqual(['', '', '', ''])
    const askIn = ({ evaluate }: typeof frames[number], [call, ...given]: typeof OWN[number]) =>
      evaluate(`chrome.runtime.sendMessage({ ...${JSON.stringify({ call, given })}, token: location.hash.slice(1) })`)
    for (const frame of theirs) for (const one of MENU) expect(await askIn(frame, one), one[0]).toEqual({ value: undefined })
    for (const frame of frames.slice(-2)) for (const one of OWN) expect(await askIn(frame, one), one[0]).toEqual({ error: expect.any(String) })
    expect(await page.values()).toEqual(['', ''])
    await isUntouched()
  })
})
