import { Refused } from '../vault/file'
import type { Fields } from '../vault/items'
import { Unreached } from '../vault/vault'
import { change, make, type Raw, read } from './item'
import { type Key, keyOf, mainKey, type Slow } from './locks'
import type { There } from './merge'

/**
 * How Vault signs in. `client` and `secret` are the API key that Bitwarden gives a person for other programs: with it nobody asks for a second step. The main
 * password opens what comes, and never leaves the browser. `server` is `bitwarden.com`, `bitwarden.eu` or the address of somebody's own, and `device` a name
 * for all devices of the vault, which Bitwarden lists as one.
 */
export type Account = { server: string, client: string, secret: string, password: string, device: string }

/** What outlives a background that the browser stops, and only in its memory. `locked` is the account's key as it came, and `key` the same opened. */
export type Memory = { token?: string, until?: number, locked?: string, key?: string }

/** The account did not take one item, and says why. All others go on. */
export class Declined extends Error {}

/** All that is in the account at one moment. */
export type Whole = { revision: number, email: string, items: There[], folders: Map<string, string> }

/**
 * The servers sign in nobody who does not name a version of Bitwarden's programs: it says which forms of items somebody knows, so a newer one comes with those
 * forms. 21 stands for a program that is none of theirs (https://contributing.bitwarden.com/architecture/adr/integration-identifiers/).
 */
const SAYS = { 'bitwarden-client-version': '2026.11.3', 'device-type': '21' }
/** The servers take 60 changes in a minute. */
const PACE = 1050

export const startAccount = (account: Account, memory: { read: () => Promise<Memory>, write: (change: Memory) => Promise<void> }, pace = PACE) => {
  const urlOf = (part: 'api' | 'identity') => (account.server.includes('//') ? `${account.server}/${part}` : `https://${part}.${account.server}`)
  // without the cookies of the person's own visits there
  const send = async (url: string, { headers, ...more }: RequestInit) => {
    const answer = await fetch(url, { ...more, headers: { ...SAYS, ...headers }, credentials: 'omit', cache: 'no-store' }).catch(() => undefined)
    // it is away, has too much to do, or something before it says no
    if (!answer || answer.status === 429 || answer.status === 403 || answer.status >= 500) throw new Unreached('silent')
    return answer
  }

  const signIn = async () => {
    const answer = await send(`${urlOf('identity')}/connect/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        scope: 'api',
        client_id: account.client,
        client_secret: account.secret,
        deviceType: SAYS['device-type'],
        deviceIdentifier: account.device,
        deviceName: 'FKN Vault',
      }),
    })
    const { access_token: token, expires_in: seconds, error } = await answer.json().catch(() => ({}))
    if (error === 'invalid_client_version') throw new Refused('newer')
    if (error) throw new Unreached('signed out')
    if (!token) throw new Unreached('silent')
    await memory.write({ token, until: Date.now() + (seconds - 60) * 1000 })
    return token as string
  }

  let next = 0
  const ask = async (path: string, method = 'GET', body?: object, isSecond = false): Promise<any> => {
    if (method !== 'GET') {
      const wait = next - Date.now()
      next = Math.max(Date.now(), next) + pace
      if (wait > 0) await new Promise((done) => setTimeout(done, wait))
    }
    const { token, until = 0 } = await memory.read()
    const answer = await send(urlOf('api') + path, {
      method,
      headers: { authorization: `Bearer ${until > Date.now() ? token : await signIn()}`, ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    })
    if (answer.status === 401) {
      await memory.write({ until: 0 })
      if (isSecond) throw new Unreached('signed out')
      return ask(path, method, body, true)
    }
    const text = await answer.text()
    if (!answer.ok) throw new Declined(text)
    return text && JSON.parse(text)
  }

  let key: Key
  /** Whose key an item was locked with. The servers refuse it when the account has another one by now. */
  let whose = {}
  let raws = new Map<string, Raw>()
  let names = new Map<string | undefined, string>()
  const ids = () => new Map([...names].map(([id, name]) => [name, id!]))

  /** The account's key, opened with the main password as often as it is another one, since that is slow. */
  const keyIn = async ({ kdf, salt, masterKeyEncryptedUserKey: locked }: { kdf: Slow, salt: string, masterKeyEncryptedUserKey: string }) => {
    const kept = await memory.read()
    if (kept.locked === locked) return keyOf(Uint8Array.fromHex(kept.key!))
    const main = await mainKey(account.password, salt.trim().toLowerCase(), kdf)
    const bytes = await main.open(locked).catch(() => {
      throw new Refused('password')
    })
    const opened = await keyOf(bytes).catch(() => {
      throw new Refused('newer')
    })
    await memory.write({ locked, key: bytes.toHex() })
    return opened
  }

  /** What came back of an item that was written. */
  const came = async (raw: Raw) => {
    raws.set(raw.id, raw)
    return read(raw, key, names)
  }

  return {
    /** A number that is another one as soon as anything in the account has changed. */
    revision: (): Promise<number> => ask('/accounts/revision-date'),
    read: async (): Promise<Omit<Whole, 'revision'>> => {
      const { profile, ciphers, folders, userDecryption } = await ask('/sync?excludeDomains=true')
      // a server in trouble can answer with nothing in it, and that would look as if everything was deleted
      if (!profile?.id || !Array.isArray(ciphers) || !userDecryption?.masterPasswordUnlock) throw new Unreached('silent')
      // this number goes up once Bitwarden's programs take something only in a newer form
      if (profile.accountKeys?.securityState?.securityVersion > 2) throw new Refused('newer')
      key = await keyIn(userDecryption.masterPasswordUnlock)
      whose = { encryptedFor: profile.id, encryptedByKeyId: key.id }
      // one that does not open stays there, and is none here. When none of them does, they are in a form that came later
      const named = (folders as { id: string, name: string }[]).map(({ id, name }) => key.open(name).then((bytes) => [[id, new TextDecoder().decode(bytes)] as const], () => []))
      names = new Map((await Promise.all(named)).flat())
      if (named.length && !names.size) throw new Refused('newer')
      raws = new Map((ciphers as Raw[]).map((raw) => [raw.id, raw]))
      return { email: profile.email, items: await Promise.all([...raws.values()].map((raw) => read(raw, key, names))), folders: ids() }
    },

    make: async (fields: Fields) => came(await ask('/ciphers', 'POST', { ...(await make(fields, key, ids())), ...whose })),
    /** `undefined` when it is another one by now than the one that was read. */
    change: async (id: string, fields: Fields, type: string) => {
      const raw = raws.get(id)!
      try {
        return await came(await ask(`/ciphers/${id}`, 'PUT', { ...(await change(raw, fields, type, key, ids())), ...whose }))
      } catch (error) {
        if (!(error instanceof Declined)) throw error
        const now = await ask(`/ciphers/${id}`).catch((other) => (other instanceof Declined ? undefined : Promise.reject(other)))
        if (now?.revisionDate === raw.revisionDate) throw error
        return undefined
      }
    },
    /** To the trash there and back. Nothing is ever deleted for good. */
    remove: (ids: string[]) => ask('/ciphers/delete', 'PUT', { ids }),
    restore: (ids: string[]) => ask('/ciphers/restore', 'PUT', { ids }),
    move: (all: string[], folder?: string) => ask('/ciphers/move', 'PUT', { ids: all, folderId: folder ? ids().get(folder) : null }),
    addFolder: async (name: string) => {
      const { id } = await ask('/folders', 'POST', { name: await key.lock(name) })
      names.set(id, name)
    },
    dropFolder: (name: string) => ask(`/folders/${ids().get(name)}`, 'DELETE'),
  }
}
export type Session = ReturnType<typeof startAccount>
