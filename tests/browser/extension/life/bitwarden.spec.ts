import { expect, test } from '@playwright/test'

import { bitwarden, PASSWORD as THEIRS } from '../../../bitwarden'
import { inBoth, PASSWORD } from './rig'

inBoth((rig) => {
  test('a Bitwarden account and the vault go together from the press in the settings on, and go on when the browser stopped the background', async () => {
    const { own, ask, popup, sleep, there } = rig()
    const account = (there.bitwarden = await bitwarden(Date.now))
    const names = async () => (await account.list()).map(({ name }) => name)
    const id = await account.add({ type: 1, name: 'Theirs', login: { username: 'ada', password: 'first', uris: [] } })
    await ask('create', PASSWORD)
    await ask('set', 'mine', { name: 'Mine', password: 'secret' })

    await expect.poll(own.text).toContain('Settings')
    for (const way of ['Settings', 'Vault', 'Bitwarden']) await own.press(way)
    await own.type('client_id', account.client)
    await own.press('Connect')
    await own.type('client_secret', account.secret)
    await own.type("Bitwarden's master password", THEIRS)
    await own.press('Connect')
    await expect.poll(own.text).toMatch(/0 items in both\s+Comes into Vault\s+1 new\s+Goes to Bitwarden\s+1 new/)
    expect(await names(), 'nobody said yes').toEqual(['Theirs'])
    await own.press('Synchronize')
    await expect.poll(own.text).toContain('Synced')
    expect(await names()).toEqual(['Mine', 'Theirs'])

    await ask('set', 'next', { name: 'Next' })
    await expect.poll(names).toEqual(['Mine', 'Next', 'Theirs'])
    await sleep()
    await account.edit(id, ({ login }) => ({ name: 'Theirs, with another name', login }))
    await popup.open()
    await expect.poll(popup.text).toContain('Theirs, with another name')
    expect(account.signIns, 'the browser remembers that while the vault is open').toBe(1)
  })
}, true)
