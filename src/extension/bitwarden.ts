import { type Account, type Memory, startAccount } from '../bitwarden/account'
import { meetOnce } from '../bitwarden/sync'
import type { Bitwarden } from '../screens/host'
import { BITWARDEN, type Kept } from '../vault/device'
import { Refused } from '../vault/file'
import { equal, type Items, shown } from '../vault/items'
import { Unreached, type Vault } from '../vault/vault'
import { awake, mayLeave } from './fkn'

/** Minutes until it looks again for what is new there. What is new here goes at once. */
const OFTEN = 5
/** In the memory of the browser, which stops this script all the time: what opens the account, and how it stood last. Both go when the vault locks. */
export const OPEN = ['bitwarden', 'bitwarden last']
/** On the disk: when both were last in step. Whoever counts on the other one has to hear when that was long ago. */
export const LAST = 'bitwarden at'

/** A Bitwarden account that is kept in step with the vault, as long as that is open. `tell` lets the pages of the extension look again. */
export const startBitwarden = (vault: Pick<Vault, 'key' | 'whole' | 'takeIn' | 'noteBitwarden' | 'set' | 'erase' | 'status' | 'sync'>, tell: () => Promise<void>) => {
  const read = async <Value extends object>(name: string) => (await chrome.storage.session.get<Record<string, Value | undefined>>(name))[name]
  /** Not once somebody locked the vault meanwhile. */
  const write = async (name: string, value: object) => {
    if (vault.key()) await chrome.storage.session.set({ [name]: value })
  }
  const last = () => read<Bitwarden>('bitwarden last')
  const memory = {
    read: async () => (await read<Memory>('bitwarden')) ?? {},
    write: async (change: Memory) => write('bitwarden', { ...(await memory.read()), ...change }),
  }
  const accountIn = async () => shown((await vault.whole()).items[BITWARDEN] ?? {}) as Partial<Account> & { email?: string }

  /** The next write is ours, and no reason to go there again. */
  let isOurs = false
  const takeIn = async (writes: Items) => {
    isOurs = true
    await vault.takeIn(writes).finally(() => (isOurs = false))
  }
  const hear = async () => (await vault.status()).shared && vault.sync()

  /** The key of the vault in which somebody disconnects at the moment. */
  let left: unknown
  type How = { isAgreed?: boolean, isAsked?: boolean }
  const look = async (how: How) => {
    const own = vault.key()
    if (!own) return
    /** Once somebody has locked the vault, or has another one here, or disconnects, nothing goes out any more, and nothing comes in. */
    const only = <Given extends unknown[], Value>(work: (...given: Given) => Promise<Value>) => async (...given: Given) => {
      if (vault.key() !== own || left === own) throw new Unreached('shut')
      return work(...given)
    }
    const note = only(async (now: Bitwarden) => {
      const before = await last()
      await write('bitwarden last', now)
      // the time alone is no news
      if (!equal({ ...before, at: 0 }, { ...now, at: 0 })) void tell()
    })
    const { client, email } = await accountIn()
    if (!client) {
      const before = await last()
      await chrome.storage.session.remove(OPEN)
      return void (before && tell())
    }
    // already now: a browser can stop this script in the middle
    await chrome.alarms.create('bitwarden', { delayInMinutes: OFTEN })
    const { [LAST]: at } = await chrome.storage.local.get<{ [LAST]?: number }>(LAST)
    // the first time can take minutes
    if (how.isAgreed || !(await last())) await note({ state: 'looks', email, at })
    if (!(await mayLeave())) return note({ state: 'kept in', email, at })
    const device = { whole: only(vault.whole), takeIn: only(takeIn), noteBitwarden: only(vault.noteBitwarden) }
    try {
      const met = await meetOnce(device, (account) => startAccount(account, { read: only(memory.read), write: only(memory.write) }), { ...how, hear })
      if (met.state === 'off') return
      if (met.state === 'asks') return await note({ ...met, email, at })
      const now = Date.now()
      await chrome.storage.local.set({ [LAST]: now })
      await note({ ...met, email, at: now })
    } catch (error) {
      await note({ state: error instanceof Unreached || error instanceof Refused ? error.why : 'silent', email, at })
    }
  }
  const run = (how: How = {}) => awake(() => look(how)).catch(() => {})

  let turn: Promise<unknown> = Promise.resolve()
  /** One at a time. */
  const inTurn = <Value>(work: () => Promise<Value>) => {
    const mine = turn.then(work)
    turn = mine.catch(() => {})
    return mine
  }
  /** Does what somebody pressed for, and only with the vault that was here then: `check` throws once it is another one. */
  const pressed = <Value>(work: (check: () => void) => Promise<Value>) => {
    const own = vault.key()
    const check = () => {
      if (vault.key() !== own) throw new Unreached('shut')
    }
    return inTurn(async () => (check(), work(check)))
  }
  let next: Promise<void> | undefined
  /** Whoever asks while another one waits for its turn shares that one. */
  const meet = () =>
    (next ??= inTurn(() => {
      next = undefined
      return run()
    }))

  const leave = async () => {
    await vault.erase(BITWARDEN)
    await vault.noteBitwarden()
    await chrome.storage.local.remove(LAST)
  }

  let end: string | undefined
  /** Bitwarden lists each name that somebody signs in with, so one that mistypes something goes on with the same. */
  let name = crypto.randomUUID()
  return {
    /** Nothing when no account is set. */
    status: last,
    meet,
    /** Somebody pressed for it, so what was not taken before is sent once more. */
    again: () => inTurn(() => run({ isAsked: true })),
    /** Something was written on this device. */
    changed: ({ file }: Kept) => {
      const now = file?.slice(-16).toHex()
      if (now === end) return
      end = now
      if (isOurs) isOurs = false
      else void meet()
    },
    /** Signs in before it keeps any of it. Without a `client` it is a new key or main password of the account that is set. */
    connect: async (given: Partial<Account>) => {
      await pressed(async (check) => {
        const before = await accountIn()
        const account = { ...(given.client ? { device: name } : before), ...given } as Account
        let mine: Memory = {}
        const own = { read: async () => mine, write: async (change: Memory) => void (mine = { ...mine, ...change }) }
        const { email } = await awake(() => startAccount(account, own).read())
        check()
        if (given.client) name = crypto.randomUUID()
        if (given.client && before.client) await leave()
        await vault.set(BITWARDEN, { kind: BITWARDEN, ...account, email })
        await write('bitwarden', mine)
      })
      await meet()
    },
    /** The person has seen what is to be done. */
    agree: () =>
      pressed(async () => {
        await vault.set(BITWARDEN, { since: Date.now() })
        await run({ isAgreed: true })
      }),
    drop: () => {
      left = vault.key()
      return pressed(async () => {
        await leave().finally(() => (left = undefined))
        await run()
      })
    },
  }
}
