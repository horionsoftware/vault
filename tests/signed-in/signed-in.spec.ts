import { execFileSync } from 'node:child_process'

import { expect, test } from '@playwright/test'

import { openDevice } from '../browser/extension/device'
import { openNetwork } from '../browser/extension/network'

// On a copy of FKN that runs on this computer, never on the real one. FKN_LIB is the folder with the library that was built for it:
//   FKN_LIB=../fkn/lib npm run test:signed-in

const web = 'http://localhost:1234'
const site = 'http://localhost/'
const main = 'correct horse battery staple'
const other = 'six other words that nobody knows'

type Device = Awaited<ReturnType<typeof openDevice>>
type Document = Awaited<ReturnType<Device['documents']>>[number]

/** What the background answers, and an error when it threw one. */
const get = async (device: Device, ...asked: [name: string, ...unknown[]]) => {
  const { value, error } = await device.ask(...asked)
  if (error) throw Error(error)
  return value
}

/** A page or frame, once it says something. */
const find = async (device: Device, address: string, words: string) => {
  let found: Document | undefined
  const said = async () => {
    found = (await device.documents()).find(({ url }) => url.startsWith(address))
    return found?.evaluate('document.body.innerText').catch(() => undefined)
  }
  await expect.poll(said, { message: `${address} says "${words}"` }).toContain(words)
  return found!
}
const fkn = (device: Device, path: string, words: string) => find(device, web + path, words)

const type = (page: Document, texts: Record<string, string>) =>
  page.evaluate(`document.querySelectorAll('input').forEach((field) => {
    const text = ${JSON.stringify(texts)}[field.type]
    if (!text) return
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, text)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })`)

for (const name of ['chrome', 'firefox'] as const) {
  test(`two devices of one person keep one vault in ${name}`, async () => {
    for (const mode of ['site', name]) execFileSync('npx', ['vp', 'build', '--config', 'tests/signed-in/build.ts', '--mode', mode], { stdio: 'ignore' })
    const account = `vault-${name}-${Date.now()}`
    const enter = async (page: Document, button: string) => {
      await type(page, { email: `${account}@rig.local`, password: 'vault-rig-Rk5vTq9WmZc3Hn7Y' })
      await page.press(button)
    }
    /** What a person does with FKN's card. */
    const connect = async (device: Device, card: string, button: string) => {
      const { press } = await fkn(device, '/api', card)
      const window = async () => (await device.documents()).some(({ url }) => url.startsWith(`${web}/connect`))
      // FKN takes no press in the first moment of its card
      await expect(async () => {
        await press('Connect')
        await expect.poll(window, { timeout: 2_000 }).toBe(true)
      }).toPass()
      await enter(await fkn(device, '/connect', button), button)
    }
    /** Signs in where the extension asks for it, and comes back when its tab has closed by itself. */
    const signIn = async (device: Device, card: string, button: string) => {
      const signedIn = get(device, 'signIn')
      await connect(device, card, button)
      await signedIn
      expect(await device.open()).toEqual([])
    }

    const network = await openNetwork({ rig: true })
    const devices = [await openDevice(name, network, 'rig'), await openDevice(name, network, 'rig'), await openDevice(name, network, 'rig')] as const
    const [first, second, third] = devices
    /** Firefox stops a background that had nothing to do for 20 seconds, and the one of this test loses its key by that. The other device can take longer. */
    const change = async (device: Device, id: string, fields: object) => {
      await get(device, 'unlock', main)
      await get(device, 'set', id, fields)
    }
    const sync = async (...all: Device[]) => {
      for (const device of all) {
        await get(device, 'unlock', main)
        expect(await get(device, 'sync')).toMatchObject({ state: 'done' })
      }
      expect([await first.open(), await second.open()]).toEqual([[], []])
    }
    try {
      // whoever is signed in at fkn.app is signed in at the vault's site as well
      await first.page(`${web}/register`)
      await enter(await fkn(first, '/register', 'Create account'), 'Create account')
      await fkn(first, '/', 'Verify your email')
      await get(first, 'create', main)
      expect(await get(first, 'sync')).toEqual({ state: 'empty', version: null, account })
      expect(await get(first, 'replace', null, account)).toMatchObject({ state: 'done' })

      expect(await get(second, 'sync')).toEqual({ state: 'signed out', version: null })
      await signIn(second, 'wants to use your account', 'Sign in and connect')
      expect(await get(second, 'sync')).toMatchObject({ state: 'locked' })
      await get(second, 'unlockFrom', main)

      await change(first, 'shop', { name: 'shop.example', password: 'one' })
      await change(second, 'bank', { name: 'bank.example', password: 'two' })
      await sync(first, second, first)
      await Promise.all([change(first, 'shop', { password: 'three' }), change(second, 'shop', { note: 'four' })])
      await sync(first, second, first)
      const both = [
        { id: 'bank', deleted: false, fields: { name: 'bank.example', password: 'two' } },
        { id: 'shop', deleted: false, fields: { name: 'shop.example', password: 'three', note: 'four' } },
      ]
      expect([await get(first, 'list'), await get(second, 'list')]).toEqual([both, both])

      // FKN's own key is forgotten here. The text file runs none of FKN's code
      const text = await first.page(`${web}/licenses.txt`)
      await text.evaluate(`new Promise((done) => {
        const opened = indexedDB.open('fkn-e2e')
        opened.onsuccess = () => {
          const work = opened.result.transaction('remember', 'readwrite')
          work.objectStore('remember').clear()
          work.oncomplete = () => done(opened.result.close())
        }
      })`)
      expect(await get(first, 'sync')).toEqual({ state: 'shut', version: null })
      await signIn(first, 'sign in again to open your encrypted files', 'Unlock with account password')
      await sync(first)

      // whoever is still signed in at fkn.app has to sign in once more here
      await get(first, 'signOut')
      expect(await get(first, 'sync')).toEqual({ state: 'signed out', version: null })

      // the website alone, in a browser that has nothing yet. Somebody begins a vault there, meets theirs in the account, and leaves it at that
      await third.page(site)
      const says = (words: string) => find(third, site, words)
      const presses = async (...names: string[]) => {
        for (const name of names) await (await says(name)).press(name)
      }
      await presses('Create a vault')
      await type(await says('Again'), { password: other })
      await presses('Create', 'Sign in to FKN')
      await connect(third, 'wants to use your account', 'Sign in and connect')
      await says('Another vault in this account')
      await presses('Not now')
      // the next window knows nothing of that, and takes the vault off again
      await (await says('Settings')).evaluate('void location.reload()')
      await type(await says('Unlock'), { password: other })
      await presses('Unlock', 'Settings', 'Account security', 'Remove from this device', 'Remove')
      await says('Open my vault')
      // that signs Vault out of FKN. At fkn.app they are signed in as before, so two presses and no password bring them back
      await third.page(`${web}/account`)
      await fkn(third, '/account', account)
      await presses('Open my vault', 'Sign in to FKN')
      const card = await fkn(third, '/api', 'wants to use your account')
      await expect(async () => {
        await card.press('Connect').catch(() => {})
        await expect.poll(async () => (await third.documents()).some(({ url }) => url.startsWith(`${web}/connect`)), { timeout: 2_000 }).toBe(true)
      }).toPass()
      const chooses = async () => {
        const window = (await third.documents()).find(({ url }) => url.startsWith(`${web}/connect`))
        await window?.evaluate(`document.querySelector('button.account')?.click()`)
        return window
      }
      await expect.poll(chooses, { message: 'the account that is still signed in there' }).toBeUndefined()
      const locked = await says('Main password')
      await type(locked, { password: main })
      await locked.press('Open')
      const open = await says('All items')
      expect(await open.evaluate(`[...document.querySelectorAll('.row b')].map(({ innerText }) => innerText)`)).toEqual(['bank.example', 'shop.example'])
      expect(network.asked.filter((host) => host.includes('fkn'))).toEqual([])
    } finally {
      for (const { close } of devices) await close()
      network.close()
    }
  })
}
