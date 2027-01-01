import { type Alone, type Fkn, startDevice, type Store, type Synced } from './device'

/** FKN did not do it: nobody is signed in, its own lock is shut, the account has no room for the vault, or it could not be asked just now. */
export class Unreached extends Error {
  why: 'signed out' | 'shut' | 'full' | 'silent'
  constructor(why: Unreached['why']) {
    super(why)
    this.why = why
  }
}

/** `account` is whose an `empty` account is, so that the person can say yes to it. `busy` is also a sync that failed on this device. */
export type Outcome = { state: Synced['state'] | Unreached['why'], version: string | null, account?: string }

/** Gives FKN for as long as the work takes. The extension opens a page for that. */
export type Reach = <T>(work: (fkn: Fkn & { name: () => Promise<string>, signOut: () => Promise<void> }) => Promise<T>) => Promise<T>

/** Everything that a screen can ask of the vault. */
export const startVault = (store: Store, alone: Alone, ask: Reach) => {
  let turn: Promise<unknown> = Promise.resolve()
  /** One piece of work at a time, or an older one could say last how it stands. */
  const reach: Reach = (work) => {
    const now = turn.then(() => ask(work))
    turn = now.catch(() => {})
    return now
  }
  let locks = 0
  /** For work that opens the vault. It can take long, and whoever locked it since they asked for that finds it locked. */
  const opens = (work: (fkn: Fkn) => Promise<void>) => {
    const before = locks
    return reach(async (fkn) => {
      await work(fkn)
      if (locks !== before) device.lock()
    })
  }

  let last: Outcome | undefined
  /** `over` and `asked` are the version and the account of the outcome that the person said yes to, for the vault that is open then. */
  const attempt = async (over?: string | null, asked?: string) => {
    const own = device.key()
    try {
      last = await reach(async (fkn) => {
        // an empty account has no version, and somebody else may have signed in since the person was asked
        const isAsked = device.key() === own && (over !== null || (await fkn.name()) === asked)
        const met = await device.sync(fkn, isAsked ? over : undefined)
        return met.state === 'empty' ? { ...met, account: await fkn.name() } : met
      })
    } catch (error) {
      // what came can also find no room here
      last = { state: error instanceof Unreached ? error.why : 'busy', version: null }
      if (!(error instanceof Unreached)) throw error
    }
    return last
  }

  let running: Promise<Outcome> | undefined
  let changed = false
  /** Whoever asks while one runs shares it, or gets the one after it if something was changed since it began. */
  const sync = (): Promise<Outcome> => {
    if (running) return changed ? running.catch(() => {}).then(sync) : running
    changed = false
    running = attempt().finally(() => (running = undefined))
    return running
  }

  // the first sync is a button. After it every change goes out by itself, and what fails here is tried again later
  const { noteSignIn, ...device } = startDevice(store, alone, async () => {
    changed = true
    if ((await store.read()).seen) await sync()
  })

  return {
    ...device,
    /** `last` is what the last sync of this window came to. */
    status: async () => {
      const now = await device.status()
      // or the next vault here would go by it
      if (!now.vault) last = undefined
      return { ...now, last }
    },
    sync,
    /** Puts this vault in the place of what a sync met there. */
    replace: attempt,
    lock: (): void => {
      locks += 1
      device.lock()
    },
    unlockFrom: (password: string) => {
      // before it waits for its turn at FKN, as below: there can be another vault by then
      const here = device.status()
      return opens(async (fkn) => device.unlockFrom(fkn, password, (await here).vault))
    },
    other: (password: string) => reach((fkn) => device.other(fkn, password)),
    join: (password: string, version: string) => {
      const own = device.key()
      return opens((fkn) => device.join(fkn, password, version, own))
    },
    /** `show` asks the person. Noted before it does: from then on they can be signed in, also when this window closes or FKN says nothing more. */
    signIn: async <T>(show: () => Promise<T>) => {
      await noteSignIn(true)
      try {
        return await show()
      } finally {
        // a sign-out from before can have ended meanwhile
        await noteSignIn(true).catch(() => {})
        // and a sync from before knows nothing of it
        changed = true
      }
    },
    /** Whoever wants to sync here after that has to sign in first. */
    signOut: async () => {
      await reach((fkn) => fkn.signOut())
      await noteSignIn()
    },
  }
}

export type Vault = ReturnType<typeof startVault>
