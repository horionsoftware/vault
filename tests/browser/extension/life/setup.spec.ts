import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

import { expect, test } from '@playwright/test'

import { inBoth, PASSWORD, type Rig } from './rig'

const wait = (time: number) => new Promise((done) => setTimeout(done, time))
/** Without the bar that leads to the other screens. */
const steps = async ({ inside }: Rig): Promise<string[]> => (await inside(`document.querySelector('main')?.innerText ?? ''`)).split('\n').map((line: string) => line.trim()).filter(Boolean)

inBoth((rig, name) => {
  test('what is left to do in this browser, until it is done', async () => {
    const { own, inside, byHand, inWindow } = rig()
    // the driver switches it off
    await inWindow?.(`Services.prefs.setBoolPref('signon.rememberSignons', true)`)
    const [turnOff, box, key] = [name === 'chrome' ? `Turn off Chrome's password saving` : `Turn off Firefox's password saving`, 'Press Keep Tabs Hidden', 'Set the autofill shortcut']
    await expect.poll(own.text).toContain('Agree')
    await own.press('Agree')
    await own.press('Create a vault')
    await own.type('Main password', PASSWORD)
    await own.type('Again', PASSWORD)
    await own.press('Create')
    await expect.poll(() => steps(rig())).toEqual(['Vault', turnOff, ...(name === 'chrome' ? ['Pin Vault', key] : [box]), 'Import from Bitwarden or a browser', 'Sync', 'Done'])
    // Chrome gives the body of an extension's page three quarters of the size
    expect(await inside(`parseFloat(getComputedStyle(document.querySelector('.app')).fontSize)`)).toBeGreaterThanOrEqual(14)
    const saves = 'chrome.privacy.services.passwordSavingEnabled.get({}).then(({ value }) => value)'
    await own.press(turnOff)
    await expect.poll(own.text).not.toContain(turnOff)
    expect(await inside(saves)).toBe(false)

    if (name === 'chrome') {
      await byHand!('button')
      await expect.poll(own.text).not.toContain('Pin Vault')
      await byHand!('key')
      await expect.poll(own.text).not.toContain(key)
    } else {
      await own.press(box)
      await expect.poll(own.text).not.toContain(box)
      const hidden = `chrome.tabs.query({ hidden: true }).then((tabs) => tabs.map(({ url, discarded }) => [url.split('#')[0], discarded]))`
      expect(await inside(hidden), 'nobody is asked for the page that a sync needs').toEqual([['https://vault.fkn.app/carry/', true]])
    }
    await own.press('Done')
    await expect.poll(own.text).toContain('Your vault is empty')

    await own.press('Settings')
    await own.press('Autofill')
    const isOn = () => inside(`[...document.querySelectorAll('label')].find(({ innerText }) => innerText === ${JSON.stringify(turnOff)})?.control.checked`)
    await expect.poll(isOn).toBe(true)
    await own.press(turnOff)
    await expect.poll(isOn).toBe(false)
    expect(await inside(saves), 'as before').toBe(true)
    await own.press(turnOff)
    await expect.poll(isOn).toBe(true)
    expect(await inside(saves)).toBe(false)
  })

  if (name === 'firefox') test('it does not ask whether it should keep the main password', async () => {
    const { own, visit, inWindow } = rig()
    await inWindow!(`Services.prefs.setBoolPref('signon.rememberSignons', true)`)
    const asks = () => inWindow!(`PopupNotifications.getNotification('password', gBrowser.selectedBrowser)?.dismissed === false`)
    await expect.poll(own.text).toContain('Agree')
    await own.press('Agree')
    await own.press('Create a vault')
    await own.type('Main password', PASSWORD)
    await own.type('Again', PASSWORD)
    await own.press('Create')
    await expect.poll(own.text).toContain('Import')
    await wait(2000)
    expect(await asks()).toBe(false)
    const page = await visit('<form action="/in" method="post"><input name="email"><input type="password"><button>Sign in</button></form>')
    await page.fill({ '[name=email]': 'ada', '[type=password]': 'secret' })
    await page.press('button')
    await expect.poll(asks, 'as it asks on a website').toBe(true)
  })

  // Firefox reads its background from the folder each time that it starts it
  if (name === 'chrome') test('another build in its folder runs once somebody opened the popup', async () => {
    const { ask, build, popup, restart } = rig()
    await ask('create', PASSWORD)
    const { value: before } = await ask('build')
    for (const file of readdirSync(build).filter((name) => name.endsWith('.js'))) {
      writeFileSync(`${build}/${file}`, readFileSync(`${build}/${file}`, 'utf8').replaceAll(String(before), String(before + 1)))
    }
    expect((await ask('build')).value, 'the browser goes on with the one from before').toBe(before)
    await restart(popup.open)
    expect((await ask('build')).value).toBe(before + 1)
    await popup.open()
    await expect.poll(popup.text).toContain('Main password')
  })

  test('the browser gives it the keys that are free there', async () => {
    const all: { name: string, shortcut: string }[] = await rig().inside('chrome.commands.getAll()')
    const isMac = process.platform === 'darwin'
    expect(Object.fromEntries(all.map(({ name, shortcut }) => [name, shortcut]))).toEqual({
      card: '',
      identity: '',
      lock: '',
      ...(name === 'chrome' ?
        // Chromium (159) keeps the one that fills in a login for itself, and the person has to choose another
        { _execute_action: isMac ? '⇧⌘Y' : 'Ctrl+Shift+Y', login: '', make: isMac ? '⇧⌘9' : 'Ctrl+Shift+9' } :
        // Firefox tells them as the manifest has them, and takes them for Command on a Mac
        { _execute_action: process.platform === 'linux' ? 'Alt+Shift+Y' : 'Ctrl+Shift+Y', login: 'Ctrl+Shift+L', make: 'Ctrl+Shift+9' }),
    })
  })
}, true)
