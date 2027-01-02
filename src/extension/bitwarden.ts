import { type Account, type Memory, startAccount } from '../bitwarden/account'
import { ACCOUNT } from '../bitwarden/merge'
import { meetOnce } from '../bitwarden/sync'
import type { Bitwarden } from '../screens/host'
import type { Kept } from '../vault/device'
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
  const accountIn = async () => shown((await vault.whole()).items[ACCOUNT] ?? {}) as Partial<Account> & { email?: string }

  /** The next write is ours, and no reason to go there again. */
  let isOurs = false
  const device = {
    ...vault,
    takeIn: async (writes: Items) => {
      isOurs = true
      await vault.takeIn(writes).finally(() => (isOurs = false))
    },
  }
  const hear = async () => (await vault.status()).shared && vault.sync()

  const look = async (isAgreed: boolean): Promise<Bitwarden | undefined> => {
    const { client, email } = await accountIn()
    if (!client) return undefined
    // already now: a browser can stop this script in the middle
    await chrome.alarms.create('bitwarden', { delayInMinutes: OFTEN })
    const { [LAST]: at } = await chrome.storage.local.get<{ [LAST]?: number }>(LAST)
    if (!(await mayLeave())) return { state: 'kept in', email, at }
    try {
      const met = await meetOnce(device, (account) => startAccount(account, memory), { isAgreed, hear })
      if (met.state === 'off') return undefined
      if (met.state === 'asks') return { ...met, email, at }
      const now = Date.now()
      await chrome.storage.local.set({ [LAST]: now })
      return { ...met, email, at: now }
    } catch (error) {
      return { state: error instanceof Unreached || error instanceof Refused ? error.why : 'silent', email, at }
    }
  }
  const run = async (isAgreed = false) => {
    if (!vault.key()) return
    const now = await awake(() => look(isAgreed))
    const before = await last()
    await (now ? write('bitwarden last', now) : chrome.storage.session.remove(OPEN))
    // the time alone is no news
    if (!equal({ ...before, at: 0 }, { ...now, at: 0 })) void tell()
  }

  let turn: Promise<unknown> = Promise.resolve()
  /** One at a time. */
  const inTurn = <Value>(work: () => Promise<Value>) => {
    const mine = turn.then(work)
    turn = mine.catch(() => {})
    return mine
  }
  let next: Promise<void> | undefined
  /** Whoever asks while another one waits for its turn shares that one. */
  const meet = () =>
    (next ??= inTurn(() => {
      next = undefined
      return run()
    }).catch(() => {}))

  const leave = async () => {
    await vault.erase(ACCOUNT)
    await vault.noteBitwarden()
    await chrome.storage.local.remove(LAST)
  }

  let end: string | undefined
  return {
    /** Nothing when no account is set. */
    status: last,
    meet,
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
      await inTurn(async () => {
        const before = await accountIn()
        const account = { ...(given.client ? { device: crypto.randomUUID() } : before), ...given } as Account
        let mine: Memory = {}
        const own = { read: async () => mine, write: async (change: Memory) => void (mine = { ...mine, ...change }) }
        const { email } = await awake(() => startAccount(account, own).read())
        if (given.client && before.client) await leave()
        await vault.set(ACCOUNT, { kind: ACCOUNT, ...account, email })
        await write('bitwarden', mine)
      })
      await meet()
    },
    /** The person has seen what is to be done. */
    agree: () =>
      inTurn(async () => {
        await vault.set(ACCOUNT, { since: Date.now() })
        await run(true)
      }),
    drop: () =>
      inTurn(async () => {
        await leave()
        await run()
      }),
  }
}
