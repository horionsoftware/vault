import { namesHere } from './bitwarden'
import { several, toFolders } from './entry'
import { type Bytes, changePassword, create, encode, lockKey, mergeCopies, nameOf, open, random, read, Refused, same, save, unlockKey, type Vault } from './file'
import { equal, erase, type Fields, isFromFile, type Item, type Items, lastOf, left, merge, set, shown } from './items'
import { type Choices, CHOICES } from './maker'
import { missing, renewed } from './old'

/** A passkey that opens the vault on this device, and what to ask it. To the same question it always gives the same 32 secret bytes. */
export type Passkey = { id: Bytes, transports: AuthenticatorTransport[], question: Bytes }

/** What no other device hears of: when each item was last used, how the generator was left, and what it made, the newest first. */
export type Memory = { used: Record<string, number>, choices: Choices, made: { value: string, at: number }[] }

/**
 * All that a device keeps, always written as a whole: its copy of the vault, and which version at FKN is inside it. `end` is how the file of that version
 * ended. Ours ends otherwise as long as something waits here. `locked` is the vault's key under the answer of the passkey, and `memory` is locked under
 * the vault's key, and so is `bitwarden`, what was last seen of an account there. `signedIn`: somebody signed in to FKN here, which lasts for longer than
 * the vault, until they sign out.
 */
export type Kept = { file?: Bytes, seen?: { version: string, end: string }, passkey?: Passkey & { locked: Bytes }, memory?: Bytes, bitwarden?: Bytes, signedIn?: true }
/** Gives back exactly what was written, or throws, unless it was asked for `anyway`. */
export type Store = { read: (anyway?: true) => Promise<Kept>, write: (kept: Kept) => Promise<void> }
/** Runs one piece of work at a time among all windows of the device. */
export type Alone = <T>(work: () => Promise<T>) => Promise<T>

/**
 * The one file of an FKN account. A `version` tells what is there from what was there before. It has to change with the account's key as well: after a
 * reset the same file is there, and nobody can open it.
 */
export type Fkn = {
  look: () => Promise<string | null>
  /** `file` is missing when FKN cannot give it any more: it was lost, or locked with a key from before a reset. Any other failure throws. */
  read: () => Promise<{ version: string, file?: Bytes } | null>
  /** Lands only over the version `over`, and answers `null` when another device was quicker. */
  write: (file: Bytes, over: string | null) => Promise<string | null>
}

/**
 * What a sync came to, and which version it met. `locked`: there is a newer copy, and the vault has to be open to take it in. `busy`: others were
 * quicker, five times. The rest waits for the person, and nothing was written: `empty` is an account without a vault, `other` one with another vault,
 * `newer` a file by a newer version of the app, `damaged` one that does not open.
 */
export type Synced = { state: 'done' | 'locked' | 'busy' | 'empty' | 'other' | 'newer' | 'damaged', version: string | null }

/** The item that says how Vault signs in to a Bitwarden account, when somebody keeps one in step with the vault. It is none of the list, and never goes there. */
export const BITWARDEN = 'bitwarden'

const REMEMBERED = 200

/** The tag of AES-GCM, which no two files share. */
const end = (file: Bytes) => file.slice(-16).toHex()

/** An item is gone when nothing is left but what a device that had not heard of that can have written: a star, or another name for its folder. */
export const isThere = (item: Item = {}) => Object.keys(shown(item)).some((name) => !['deleted', 'type', 'folder', 'favourite'].includes(name))

/** One window's vault. All windows of a device share the store. `changed` runs after every change that is on the disk, and nobody waits for it. */
export const startDevice = (store: Store, alone: Alone, changed = async () => {}) => {
  // a name of its own for every change: one that is kept would come twice after a browser profile was copied, or a backup opened again
  const by = () => random(4).toHex()
  const seconds = () => Math.floor(Date.now() / 1000)
  let key: Bytes | undefined

  /** The key, if it opens that file. Another window may have gone on with another vault, and then this one is locked. */
  const keyOf = async (file?: Bytes, own = key) => (file && own && (await nameOf(own)) === read(file).header.vault ? own : undefined)
  const opened = async ({ file }: Kept) => {
    const own = await keyOf(file)
    if (!file || !own) throw new Refused('password')
    return open(file, own)
  }
  /** On the disk once it answers. */
  const change = async (work: (vault: Vault) => Vault | Promise<Vault>) => {
    await alone(async () => {
      const kept = await store.read()
      const before = await opened(kept)
      const after = await work(before)
      if (!same(before, after)) await store.write({ ...kept, file: await save(after) })
    })
    changed().catch(() => {})
  }
  const edit = (work: (items: Items) => Items) => change((vault) => ({ ...vault, items: work(vault.items) }))

  const begin = (vault: Vault, file: Bytes) =>
    alone(async () => {
      const kept = await store.read()
      if (kept.file) throw new Refused('other')
      await store.write({ ...kept, file })
      key = vault.key
    })

  /**
   * Takes in a copy from FKN. `own` opens the vault that is on this device. Without it there is none yet, or another copy of theirs. Nothing happens once
   * the one that `wasHere` was taken off or exchanged. Whoever learns nothing from ours keeps those bytes, or two devices could write over each other for ever.
   */
  const take = (theirs: Vault, bytes: Bytes, version: string, own?: Bytes, wasHere = !!own) =>
    alone(async () => {
      const { file, passkey, memory, bitwarden, ...kept } = await store.read()
      if (wasHere && !(own ? await keyOf(file, own) : file)) return undefined
      const both = file ? mergeCopies(await open(file, own ?? theirs.key), theirs) : theirs
      // they belong to the key of the vault that was here
      const stays = (await keyOf(file, theirs.key)) && { passkey, memory, bitwarden }
      await store.write({ ...kept, file: same(both, theirs) ? bytes : await save(both), seen: { version, end: end(bytes) }, ...stays })
      return both
    })

  /**
   * Brings this device's copy and the one at FKN together. A locked device only sends. `over` is the version that the person wants this vault to take the
   * place of, once they were asked about an `empty` account, an `other` vault or a `damaged` file.
   */
  const sync = async (fkn: Fkn, over?: string | null): Promise<Synced> => {
    let version: string | null = null
    for (let round = 0; round < 5; round += 1) {
      version = await fkn.look()
      if (version === null && over !== null) return { state: 'empty', version }
      const before = await store.read()
      if (version !== null && version !== over && version !== before.seen?.version) {
        const own = await keyOf(before.file)
        if (!own) return { state: 'locked', version }
        const there = await fkn.read()
        if (there?.version !== version) continue
        let theirs: Vault
        try {
          if (!there.file) throw new Refused('damaged')
          theirs = await open(there.file, own)
        } catch (error) {
          if (error instanceof Refused && error.why !== 'password') return { state: error.why, version }
          throw error
        }
        if (!(await take(theirs, there.file, version, own))) continue // the next round says why
      }
      const { file, seen } = await store.read()
      if (!file || (seen?.version === version && seen?.end === end(file))) return { state: 'done', version }
      if (version !== over && version !== seen?.version) continue // another window went on with a copy that this version is not in
      const landed = await fkn.write(file, version)
      if (!landed) continue
      const sent = await alone(async () => {
        const kept = await store.read()
        // after an edit, or with another copy here by now, the next round looks once more
        if (!kept.file || end(kept.file) !== end(file)) return false
        await store.write({ ...kept, seen: { version: landed, end: end(file) } })
        return true
      })
      if (sent) return { state: 'done', version: landed }
    }
    return { state: 'busy', version }
  }

  const there = async (fkn: Fkn, password: string) => {
    const found = await fkn.read()
    if (!found?.file) throw new Refused(found ? 'damaged' : 'empty')
    return { file: found.file, version: found.version, vault: await open(found.file, password) }
  }
  const goOnWith = async ({ file, version, vault }: Awaited<ReturnType<typeof there>>, own?: Bytes, wasHere?: boolean) => {
    const both = await take(vault, file, version, own, wasHere)
    // the copy at FKN still opens with the main password before, until the new one gets there
    if (!equal(both?.header, vault.header)) throw new Refused('password', both?.header.password.stamp[0])
    key = vault.key
  }

  /** One with a `kind` is not for the list. That of a Bitwarden account can have lost its own, when one device ends what another one still adds to. */
  const listOf = (items: Items) =>
    Object.entries(items).flatMap(([id, item]) => {
      const { deleted = false, ...fields } = shown(item)
      return isThere(item) && !item.kind && id !== BITWARDEN ? [{ id, deleted: deleted === true, fields: renewed(fields) }] : []
    })
  /** Before anything goes to that account again, a person looks at what it is. */
  const unasked = (items: Items) => (shown(items[BITWARDEN] ?? {}).since ? set(items, { [BITWARDEN]: { since: null } }, by()) : items)

  const timeOf = (at: number) => (isFromFile(at) ? at * 1000 : at)
  /** Only of the fields that the page with these values shows. */
  const earlierIn = (item: Item = {}) =>
    Object.entries(item).flatMap(([field, all]) => {
      const writes = /^(name|username|password|code|notes)$|^line /.test(field) ? left(all) : []
      const others = writes.filter(([, , value], at) => at && value !== null && !equal(value, writes[at - 1]![2]))
      return others.map(([at, , value]) => ({ field, value, at: timeOf(at) }))
    }).sort((one, other) => other.at - one.at)

  const memoryOf = async ({ memory }: Kept, own: Bytes): Promise<Memory> =>
    ({ used: {}, choices: CHOICES, made: [], ...(memory && JSON.parse(new TextDecoder().decode(await unlockKey(memory, own)))) })
  const rememberWith = (work: (memory: Memory) => Partial<Memory>) =>
    alone(async () => {
      const kept = await store.read()
      const own = await keyOf(kept.file)
      if (!own) throw new Refused('password')
      const before = await memoryOf(kept, own)
      await store.write({ ...kept, memory: await lockKey(encode(JSON.stringify({ ...before, ...work(before) })), own) })
    })

  return {
    sync,
    status: async () => {
      const { file, seen, passkey } = await store.read()
      return {
        vault: !!file,
        open: !!(await keyOf(file)),
        shared: !!seen,
        unsent: !!file && seen?.end !== end(file),
        passkey: passkey && { id: passkey.id, transports: passkey.transports, question: passkey.question },
      }
    },

    create: async (password: string) => {
      const vault = await create(password, by())
      await begin(vault, await save(vault))
    },
    /** Starts from a backup, on a device without a vault. A Bitwarden account does not come back, as with `bringBack`. */
    startFrom: async (backup: Bytes, password: string) => {
      const vault = await open(backup, password)
      const { [BITWARDEN]: account, ...items } = vault.items
      await begin({ ...vault, items }, account ? await save({ ...vault, items }) : backup)
    },
    unlock: async (secret: string | Bytes) => {
      const { file } = await store.read()
      if (!file) throw new Refused('password')
      key = (await open(file, secret)).key
    },
    /** Unlocks with the copy at FKN: on a new device, and when the main password was changed on another one, for the vault that `wasHere` when they asked. */
    unlockFrom: async (fkn: Fkn, password: string, wasHere = false) => goOnWith(await there(fkn, password), undefined, wasHere),
    lock: (): void => void (key = undefined),
    /** Unlocks this vault for good, whatever the main password is by then. */
    key: () => key,
    /** Refuses any other than the main password, and changes nothing. */
    check: async (password: string) => {
      const { file } = await store.read()
      if (file) await open(file, password)
    },
    changePassword: (password: string) => change((vault) => changePassword(vault, password, by())),

    /** From now on this passkey opens the vault here, too. `answer` is what it says to its question. */
    keepPasskey: ({ answer, ...passkey }: Passkey & { answer: Bytes }) =>
      alone(async () => {
        const kept = await store.read()
        const own = await keyOf(kept.file)
        if (!own) throw new Refused('password')
        await store.write({ ...kept, passkey: { ...passkey, locked: await lockKey(own, answer) } })
      }),
    dropPasskey: () =>
      alone(async () => {
        const { passkey: _, ...kept } = await store.read()
        await store.write(kept)
      }),
    /** Unlocks with the passkey's answer. The `next` question takes the place of that one, so that no later answer opens an old copy of this disk. */
    unlockWith: (answer: Bytes, next: { question: Bytes, answer: Bytes }) =>
      alone(async () => {
        const { passkey, ...kept } = await store.read()
        if (!passkey) throw new Refused('password')
        const own = await unlockKey(passkey.locked, answer)
        await store.write({ ...kept, passkey: { ...passkey, question: next.question, locked: await lockKey(own, next.answer) } })
        key = own
      }),

    /** What is in another vault at FKN. Whoever made it can read all that is added to it, so a person looks before they join. */
    other: async (fkn: Fkn, password: string) => {
      const { version, vault } = await there(fkn, password)
      return { version, list: listOf(vault.items) }
    },
    /** Goes on with that `version` of the other vault, and adds to it what is in the one here that `own` opens. */
    join: async (fkn: Fkn, password: string, version: string, own = key) => {
      const found = await there(fkn, password)
      // it was locked since they asked, or is another one by now
      if (!own || own !== key) throw new Refused('password')
      if (found.version !== version) throw new Refused('other')
      await edit(unasked)
      await goOnWith({ ...found, vault: { ...found.vault, items: unasked(found.vault.items) } }, own)
    },
    /** Takes the vault off this device, also a damaged one. Answers whether somebody is signed in to FKN here, which stays noted until they sign out. */
    forget: () =>
      alone(async () => {
        // whoever synced did it signed in
        const { seen, signedIn = !!seen } = await store.read(true)
        await store.write(signedIn ? { signedIn } : {})
        key = undefined
        return signedIn
      }),
    /** Somebody signs in to FKN here, or has signed out. */
    noteSignIn: (signedIn?: true) => alone(async () => store.write({ ...(await store.read()), signedIn })),

    list: async () => {
      const kept = await store.read()
      const { key: own, items } = await opened(kept)
      const { used } = await memoryOf(kept, own)
      return listOf(items).map((item) => ({ ...item, used: used[item.id] }))
    },
    /** The names of all folders, also of those without an item. */
    folders: async () => {
      const { items } = await opened(await store.read())
      const inUse = listOf(items).flatMap(({ fields }) => (fields.folder as string) || [])
      return [...new Set([...several(shown(items.folders ?? {}), 'folder').map(([name]) => name), ...inUse])]
    },
    /** Makes a folder, or gives one another `name`, with all that is in it. Without a `name` it takes the folder away, and its items stand in none. */
    setFolder: (name?: string, before?: string) =>
      edit((items) => {
        const inside = Object.entries(items).filter(([, item]) => before && shown(item).folder === before)
        const { id, fields } = toFolders(name ? [name] : [])
        const moved = Object.fromEntries(inside.map(([id]) => [id, { folder: name ?? null }]))
        return set(items, { ...moved, [id]: { ...(before && { [`folder ${before}`]: null }), ...fields } }, by())
      }),

    memory: async () => {
      const kept = await store.read()
      return memoryOf(kept, (await opened(kept)).key)
    },
    remember: (change: Partial<Memory>) => rememberWith(() => change),
    /** An item was filled in or opened. */
    use: (id: string) => rememberWith(({ used }) => ({ used: { ...used, [id]: Date.now() } })),
    /** The generator made this, and somebody took it. */
    keepMade: (value: string) => rememberWith(({ made }) => ({ made: [{ value, at: Date.now() }, ...made].slice(0, REMEMBERED) })),

    /** What the fields of an item held before, the newest first, also those that were taken away. */
    earlier: async (id: string) => earlierIn((await opened(await store.read())).items[id]),
    /** When it was made and last changed, and how many values it held before. */
    dates: async (id: string) => {
      const item = (await opened(await store.read())).items[id] ?? {}
      const all = Object.values(item).flat().map(([at]) => timeOf(at))
      return { created: Math.min(...all), edited: Math.max(...all), before: earlierIn(item).length }
    },
    /**
     * `fields` are those that the person changed: a whole form would turn back what came in from another device meanwhile. The caller makes the id of a new
     * item when its form opens, so that saving it once more after a lost answer makes no second one. A deleted item comes back.
     */
    set: (id: string, fields: Fields) => edit((items) => set(items, { [id]: { ...missing(shown(items[id] ?? {})), ...fields, deleted: null } }, by())),
    remove: (id: string) => edit((items) => set(items, { [id]: { deleted: true } }, by())),
    restore: (id: string) => edit((items) => set(items, { [id]: { deleted: null } }, by())),
    erase: (id: string) => edit((items) => erase(items, id)),
    /**
     * Only writes values that a field never had, so that importing one file again changes nothing. An item that is there gets no more websites from a file:
     * somebody else can have made it, and its password would be filled in on theirs.
     */
    add: (many: Record<string, Fields>) =>
      edit((items) => {
        const fresh = Object.entries(many).map(([id, fields]) => {
          const [item, now] = [items[id], shown(items[id] ?? {})]
          // a line has no id in a file, and the one with its label is the same
          const here = new Map<string, string>(namesHere(now))
          // a passkey stays what it is, and only its count can differ, which an export makes anew
          const isFresh = ([name, value]: [string, unknown]) =>
            !left(item?.[name]).some(([, , before]) => name.startsWith('passkey ') || equal(before, value)) && !(name.startsWith('site ') && isThere(item) && !(name in now))
          return [id, { ...missing(now), ...Object.fromEntries(Object.entries(fields).map(([name, value]): [string, unknown] => [here.get(name) ?? name, value]).filter(isFresh)) }]
        })
        return set(items, Object.fromEntries(fresh), by(), seconds())
      }),

    /** For a Bitwarden account that is kept in step: all items with their earlier values, how the file of this moment ends, and what was noted of that account. */
    whole: async () => {
      const kept = await store.read()
      const { items, key: own } = await opened(kept)
      const noted: unknown = kept.bitwarden && JSON.parse(new TextDecoder().decode(await unlockKey(kept.bitwarden, own)))
      return { items, end: end(kept.file!), noted }
    },
    /** Takes in writes that have their time, as it takes in a copy from FKN. */
    takeIn: (writes: Items) => edit((items) => merge(items, writes)),
    noteBitwarden: (noted?: unknown) =>
      alone(async () => {
        const kept = await store.read()
        const own = await keyOf(kept.file)
        if (!own) throw new Refused('password')
        await store.write({ ...kept, bitwarden: noted ? await lockKey(encode(JSON.stringify(noted)), own) : undefined })
      }),

    /** The locked file itself. */
    backup: async () => (await store.read()).file,
    /**
     * Shows again what a backup shows and this vault does not, and overwrites nothing. A backup of another vault needs its password. A Bitwarden account does
     * not come back: it can be one that somebody has left, or that of somebody else.
     */
    bringBack: (backup: Bytes, password?: string) =>
      change(async (vault) => {
        const { [BITWARDEN]: _, ...items } = (await open(backup, password ?? vault.key)).items
        const both = merge(vault.items, items)
        const back = Object.entries(items).flatMap(([id, item]) => {
          const { deleted, ...fields } = shown(item)
          const erased = Object.entries(fields).filter(([name]) => !left(both[id]![name]).length)
          return deleted ? [] : [[id, Object.fromEntries(erased)] as const]
        })
        // somebody wants them from now on, also those that went to the trash of a Bitwarden account after they were erased here
        const isGone = ([id]: readonly [string, unknown]) => !isThere(vault.items[id]) || shown(vault.items[id]!).deleted
        const alive = back.filter(isGone).map(([id]): [string, Item] => [id, { deleted: [[Math.max(Date.now(), lastOf(both[id]!) + 1), by(), null]] }])
        return { ...vault, items: merge(set(both, Object.fromEntries(back), by(), seconds()), Object.fromEntries(alive)) }
      }),
  }
}

export type Device = ReturnType<typeof startDevice>
