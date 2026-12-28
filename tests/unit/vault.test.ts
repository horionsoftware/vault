import '../weak'

import { expect, test } from 'vitest'

import { Refused } from '../../src/vault/file'
import { startVault, Unreached } from '../../src/vault/vault'
import { account, computer } from '../fakes'

const begin = async () => {
  const [mine, { store, alone }] = [account(), computer()]
  const asked = { looks: 0, open: 0, most: 0, reached: true, why: 'signed out' as Unreached['why'], name: 'Ben', closing: Promise.resolve() }
  const start = (disk = store) => startVault(disk, alone, async (work) => {
    if (!asked.reached) throw new Unreached(asked.why)
    asked.open += 1
    asked.most = Math.max(asked.most, asked.open)
    const look = async () => ((asked.looks += 1), mine.fkn.look())
    const result = await work({ ...mine.fkn, look, name: async () => asked.name, signOut: async () => {} })
    await asked.closing
    asked.open -= 1
    return result
  })
  const vault = start()
  await vault.create('correct horse battery staple')
  const share = async () => {
    await vault.sync()
    await vault.replace(null, 'Ben')
  }
  return { mine, asked, vault, share, start, store }
}

test('nothing goes to FKN before the first sync, and every change after it goes by itself', async () => {
  const { mine, asked, vault } = await begin()
  await vault.set('bank', { password: 'first' })
  expect(asked.looks).toBe(0)
  expect(await vault.sync()).toEqual({ state: 'empty', version: null, account: 'Ben' })
  expect(mine.writes).toBe(0)
  expect((await vault.replace(null, 'Ben')).state).toBe('done')
  await vault.set('bank', { password: 'second' })
  await expect.poll(async () => (await vault.status()).unsent).toBe(false)
  expect(mine.writes).toBe(2)
})

test('the yes to an empty account counts for that one and no other, also when the browser stopped the background after it asked', async () => {
  const { mine, asked, vault, start } = await begin()
  expect((await vault.sync()).account).toBe('Ben')
  asked.name = 'Ada'
  expect(await vault.replace(null, 'Ben')).toEqual({ state: 'empty', version: null, account: 'Ada' })
  expect(mine.writes).toBe(0)
  expect((await start().replace(null, 'Ada')).state).toBe('done')
})

test('one sync at a time, and whoever asks in the middle gets one that saw their change', async () => {
  const { mine, asked, vault, share } = await begin()
  await share()
  const closing = Promise.withResolvers<void>()
  Object.assign(asked, { looks: 0, closing: closing.promise })
  const first = vault.sync()
  expect(vault.sync(), 'nothing was changed since it began').toBe(first)
  await expect.poll(() => asked.looks).toBe(1)
  await vault.set('late', { password: 'late' })
  const [second, third] = [vault.sync(), vault.sync()]
  closing.resolve()
  expect((await Promise.all([first, second, third])).map(({ state }) => state)).toEqual(['done', 'done', 'done'])
  expect([(await vault.status()).unsent, mine.writes, asked.most, asked.looks]).toEqual([false, 2, 1, 2])
})

test('it says why FKN could not be asked, and goes on later', async () => {
  const { asked, vault, share } = await begin()
  await share()
  asked.reached = false
  await vault.set('bank', { password: 'first' })
  expect(await vault.sync()).toEqual({ state: 'signed out', version: null })
  expect(await vault.status()).toMatchObject({ unsent: true, last: { state: 'signed out' } })
  asked.reached = true
  expect((await vault.sync()).state).toBe('done')
  expect((await vault.status()).unsent).toBe(false)
})

test('a device knows that somebody is signed in to FKN for as long as they are: longer than any window is open, and than the vault is there', async () => {
  const { asked, start, store } = await begin()
  const isIn = async () => (await start().status()).signedIn
  const asks = async (why?: Unreached['why'], work = (vault: ReturnType<typeof start>): Promise<unknown> => vault.sync()) => {
    Object.assign(asked, { reached: !why, why })
    await work(start()).catch((error) => expect(error).toBeInstanceOf(why ? Unreached : Refused))
    return isIn()
  }
  expect([await isIn(), await asks('signed out'), await asks('silent')], 'nobody ever was').toEqual([false, false, false])
  expect(await asks('shut'), 'with a key that is still shut they are').toBe(true)
  expect(await asks('silent', (vault) => vault.signOut()), 'and stay it when nobody can be signed out').toBe(true)
  expect(await asks(undefined, (vault) => vault.signOut())).toBe(false)

  expect(await asks(), 'also where no vault is in their account').toBe(true)
  expect(await asks('signed out'), 'so it looks when they take back in Firefox that anything may leave').toBe(true)
  await start().forget()
  await start().create('another horse battery staple')
  expect(await isIn()).toBe(true)
  await asks(undefined, (vault) => vault.signOut())
  expect(await asks(undefined, (vault) => vault.unlockFrom('no vault is there')), 'whatever FKN was asked').toBe(true)

  // a copy that the disk damaged can be taken off as well
  await start({ ...store, read: async () => { throw new Refused('damaged') } }).forget()
  expect(await store.read()).toEqual({})
})
