import '../weak'

import { expect, test, vi } from 'vitest'

import { Refused } from '../../src/vault/file'
import { startVault, Unreached } from '../../src/vault/vault'
import { account, computer } from '../fakes'

const begin = async () => {
  const [mine, { store, alone }] = [account(), computer()]
  const asked = { looks: 0, open: 0, most: 0, reached: true, why: 'signed out' as Unreached['why'], name: 'Ben', turn: Promise.resolve(), closing: Promise.resolve() }
  const start = (disk = store) => startVault(disk, alone, async (work) => {
    await asked.turn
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

test('a sync that began before a sign-in does not answer whoever asks after it', async () => {
  const [mine, { store, alone }, held] = [account(), computer(), Promise.withResolvers<void>()]
  const answers = [async () => {
    await held.promise
    throw new Unreached('signed out')
  }]
  const vault = startVault(store, alone, async (work) => {
    await answers.shift()?.()
    return work({ ...mine.fkn, name: async () => 'Ben', signOut: async () => {} })
  })
  await vault.create('correct horse battery staple')
  const before = vault.sync()
  await vault.signIn(async () => {})
  const after = vault.sync()
  held.resolve()
  expect([(await before).state, (await after).state]).toEqual(['signed out', 'empty'])
})

test('a sync that began before both vaults were put together does not answer whoever asks after that', async () => {
  const [mine, { store, alone }, other, held] = [account(), computer(), computer().window(), Promise.withResolvers<void>()]
  await other.create('another main password')
  mine.put((await other.backup())!)
  const ends = [undefined, held.promise]
  const vault = startVault(store, alone, async (work) => {
    const end = ends.shift()
    const answer = await work({ ...mine.fkn, name: async () => 'Ben', signOut: async () => {} })
    await end
    return answer
  })
  await vault.create('correct horse battery staple')
  const { version } = await vault.sync()
  const before = vault.sync()
  await vault.join('another main password', version!)
  const after = vault.sync()
  held.resolve()
  expect([(await before).state, (await after).state, (await vault.status()).unsent]).toEqual(['other', 'done', false])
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

test('a device knows that somebody signed in to FKN until they sign out: for longer than a window is open, and than the vault is there', async () => {
  const { asked, share, start, store } = await begin()
  await share()
  asked.reached = false
  expect(await start().forget(), 'whoever synced did').toBe(true)
  await expect(start().signOut()).rejects.toThrow(Unreached)
  await start().create('another horse battery staple')
  expect(await start().forget(), 'nobody could be signed out').toBe(true)
  asked.reached = true
  await start().signOut()
  expect([await start().forget(), await store.read()]).toEqual([false, {}])

  const shown = Promise.withResolvers<void>()
  void start().signIn(() => (shown.resolve(), new Promise(() => {})))
  await shown.promise
  expect(await start().forget(), 'the window closed before they were through').toBe(true)
  const damaged = { ...store, read: async (anyway?: true) => (anyway ? store.read() : Promise.reject(new Refused('damaged'))) }
  expect(await start(damaged).forget(), 'and the disk damaged the copy').toBe(true)
})

test('a vault that is taken off stays off, also when somebody just waited to open it with the copy at FKN', async () => {
  const { asked, vault, share } = await begin()
  await share()
  vault.lock()
  const turn = Promise.withResolvers<void>()
  asked.turn = turn.promise
  const opened = vault.unlockFrom('correct horse battery staple')
  await vault.forget()
  turn.resolve()
  await expect(opened).rejects.toThrow('password')
  expect((await vault.status()).vault).toBe(false)
  await vault.unlockFrom('correct horse battery staple')
  expect(await vault.status(), 'and it comes again for whoever asks after that').toMatchObject({ vault: true, open: true })
})

test('nobody signs in without that being noted, whatever else is written meanwhile', async () => {
  const { asked, vault, start, store } = await begin()
  const noted = async () => (await store.read()).signedIn
  const shown = Promise.withResolvers<void>()
  const saving = vault.set('bank', { password: 'typed' })
  void vault.signIn(() => (shown.resolve(), new Promise(() => {})))
  await Promise.all([saving, shown.promise])
  expect([(await vault.list()).map(({ id }) => id), await noted()]).toEqual([['bank'], true])

  const left = Promise.withResolvers<void>()
  asked.closing = left.promise
  const leaving = vault.signOut()
  const isSilent = vault.signIn(async () => {
    left.resolve()
    await leaving
    expect(await noted(), 'a sign-out from before ends while the person is asked').toBe(undefined)
    throw new Unreached('silent')
  })
  await expect(isSilent).rejects.toThrow('silent')
  expect(await noted(), 'and they can have signed in all the same').toBe(true)

  const show = vi.fn(async () => 'through')
  const write = vi.fn(store.write).mockRejectedValue(new Error('no disk'))
  await expect(start({ ...store, write }).signIn(show)).rejects.toThrow('no disk')
  expect(show).not.toHaveBeenCalled()
  write.mockImplementationOnce(store.write)
  expect(await start({ ...store, write }).signIn(show), 'one that is not written again undoes nothing').toBe('through')
})
