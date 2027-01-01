import { expect, test } from '@playwright/test'

import { inBoth, PASSWORD } from './rig'

inBoth((rig, name) => {
  if (name === 'firefox') test('the browser asks the person before anything leaves it, and nothing does after a no', async () => {
    const { own, inside, inWindow } = rig()
    const question = `(PopupNotifications.getNotification('addon-webext-permissions', gBrowser.selectedBrowser) && document.getElementById('addon-webext-permissions-notification'))`
    /** The browser takes no press in the first moment of it. */
    const answer = async (button: 'button' | 'secondaryButton') => {
      await expect.poll(() => inWindow!(`${question}?.textContent`)).toMatch(
        /wants to collect: authentication information, personally identifying information, financial and payment information(?!,)/,
      )
      await expect.poll(() => inWindow!(`(${question}?.${button}.click(), !!${question})`)).toBe(false)
    }
    await expect.poll(own.text).toContain('Agree')
    await own.press('Agree')
    await own.press('Create a vault')
    await own.type('Main password', PASSWORD)
    await own.type('Again', PASSWORD)
    await own.press('Create')
    // the last of its steps comes in late and moves the rest down
    await expect.poll(own.text).toContain('Press Keep Tabs Hidden')
    await own.press('Sync')
    await own.press('Sign in to FKN')
    await answer('secondaryButton')
    await expect.poll(() => inside(`!!document.querySelector('[aria-disabled=true]')`)).toBe(false)
    expect(await own.text()).toContain('Only on this device')
    expect(await inside(`chrome.storage.local.get('fkn')`), 'nobody asked FKN').toEqual({})
    await own.press('Sign in to FKN')
    await answer('button')
    await expect.poll(own.text).toContain('Sync with Ben')
  })

  test('a change goes to FKN by itself, and what had to wait goes when the popup opens and after unlocking', async () => {
    const { ask, inside, popup, sleep } = rig()
    const version = () => inside(`chrome.storage.local.get('fkn').then(({ fkn }) => fkn.version)`)
    const reach = (why?: 'silent') => inside(`chrome.storage.local.get('fkn').then(({ fkn }) => chrome.storage.local.set({ fkn: { ...fkn, why: ${JSON.stringify(why ?? '')} } }))`)
    const waits = async (id: string) => {
      await reach('silent')
      await ask('set', id, { name: id, password: 'secret' })
      await expect.poll(async () => (await ask('status')).value).toMatchObject({ unsent: true, last: { state: 'silent' } })
    }
    await ask('create', PASSWORD)
    expect(await ask('signIn')).toEqual({ value: true })
    expect(await ask('sync')).toMatchObject({ value: { state: 'empty', account: 'Ben' } })
    // the browser stops it while the person reads whose account it is
    await sleep()
    await ask('replace', null, 'Ben')
    await ask('set', 'one', { name: 'one', password: 'secret' })
    await expect.poll(version).toBe(2)

    await waits('two')
    await reach()
    await popup.open()
    await expect.poll(version).toBe(3)
    await popup.close()
    await expect.poll(popup.isOpen).toBe(false)

    await waits('three')
    await ask('lock')
    await reach()
    await popup.open()
    await expect.poll(popup.text).toContain('Unlock')
    await popup.type('Main password', PASSWORD)
    await popup.press('Unlock')
    await expect.poll(version).toBe(4)
  })
})
