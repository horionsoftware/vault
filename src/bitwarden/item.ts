import { fromItem, type Item, toField, toItem } from '../vault/bitwarden'
import { type Line, type Rule, RULES } from '../vault/entry'
import { type Bytes, encode, random } from '../vault/file'
import { equal, type Fields } from '../vault/items'
import { counted, type Passkey } from '../vault/passkey'
import { ADDRESS, lineIds, tidy } from '../vault/tidy'
import { type Key, keyOf } from './locks'
import { asThere, type There } from './merge'

/** An item as the account has it: its texts are locked, and its numbers, ticks and dates are not. */
export type Raw = {
  id: string
  revisionDate: string
  deletedDate?: string | null
  /** Of an item that is shared. Its texts are locked with a key of those who share it. */
  organizationId?: string | null
  /** The item's own key, locked with that of the account. Not every item has one. */
  key?: string | null
  [name: string]: unknown
}
/** The same, opened. */
type Open = Item & { passwordHistory?: { password: string, lastUsedDate: string }[] | null, login?: Item['login'] & { passwordRevisionDate?: string | null } }

/**
 * What a server says of an item, and must not hear back: with `data` it takes that text and nothing else. All other names go back with a change, also those
 * that nobody here knows, since whatever is missing then is deleted there.
 */
const SAID = [
  'id', 'object', 'data', 'partialData', 'attachments', 'organizationId', 'collectionIds', 'sharedFolderIds', 'edit', 'viewPassword', 'permissions', 'organizationUseTotp',
  'creationDate', 'revisionDate', 'deletedDate', 'key',
]
/** As many as Bitwarden keeps. */
const REMEMBERED = 5

const keyFor = async ({ key }: Raw, account: Key) => (key ? keyOf(await account.open(key)) : account)
const parts = (raw: Raw): Record<string, unknown> => {
  const rest = Object.fromEntries(Object.entries(raw).filter(([name]) => !SAID.includes(name)))
  // the first website once more, for old programs. In a change it would be one more website
  const { uri: _, ...login } = (rest.login ?? {}) as Record<string, unknown>
  return { ...rest, ...(!!rest.login && { login }) }
}

const walk = async (value: unknown, work: (text: string) => Promise<string>): Promise<unknown> => {
  if (typeof value === 'string') return /^\d\.[\w+/=|]+$/.test(value) ? work(value) : value
  if (Array.isArray(value)) return Promise.all(value.map((one) => walk(one, work)))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([name, one]) => [name, await walk(one, work)])))
}
const open = async (locked: object, key: Key) => (await walk(locked, async (text) => new TextDecoder().decode(await key.open(text)))) as Open

/** Locks what differs from how it `was`, and leaves everything else as it came. Dates and the id of a folder stay readable. */
const seal = async (now: unknown, key: Key, was?: unknown, locked?: unknown): Promise<unknown> => {
  if (was !== undefined && equal(now, was)) return locked
  if (typeof now === 'string') return key.lock(encode(now))
  if (!now || typeof now !== 'object') return now
  const inside = (name: string, one: unknown) =>
    (/Date$|^folderId$/.test(name) ? one : seal(one, key, (was as Record<string, unknown>)?.[name], (locked as Record<string, unknown>)?.[name]))
  const all = await Promise.all(Object.entries(now).map(async ([name, one]) => [name, await inside(name, one)] as const))
  return Array.isArray(now) ? all.map(([, one]) => one) : Object.fromEntries(all)
}

/** The servers take whatever is locked, and nobody gets back what was locked wrongly. So it is opened once before it goes. */
const sealed = async (now: Open, key: Key, was?: Open, locked?: object) => {
  const all = (await seal(now, key, was, locked)) as object
  if (!equal(await open(all, key), now)) throw new Error('the locked item does not open as it was')
  return all
}

/** Bitwarden's programs leave out a website without the right sum beside it, and lose it for good when they save the item. */
const summed = async (item: Open): Promise<Open> => {
  const sum = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', encode(text))).toBase64()
  const uris = await Promise.all((item.login?.uris ?? []).map(async (one) => ({ ...one, uriChecksum: await sum(one.uri ?? '') })))
  return uris.length ? { ...item, login: { ...item.login, uris } } : item
}

/** The secret behind what a website locks with a passkey has no place there. */
const bare = (passkey: Passkey): Passkey => {
  const { prf: _, ...others } = counted(passkey)
  return others
}

/** An item there, for a comparison. Without fields when it belongs to others, or does not open. `folders` has the names by their ids. */
export const read = async (raw: Raw, account: Key, folders: Map<string | undefined, string>): Promise<There> => {
  const one = { id: raw.id, at: Date.parse(raw.revisionDate) }
  // the newest accounts have an item as one locked piece, and nothing in the places where its texts were. And of a shared one sometimes only a part comes
  if (raw.organizationId || raw.partialData || typeof raw.name !== 'string') return one
  try {
    const fields = fromItem(await open(parts(raw), await keyFor(raw, account)), folders)
    const passkeys = Object.entries(fields).filter(([name]) => name.startsWith('passkey '))
    return { ...one, fields: { ...asThere({ ...fields, deleted: !!raw.deletedDate }), ...Object.fromEntries(passkeys), ...(!!fields.bitwarden && { bitwarden: fields.bitwarden }) } }
  } catch {
    return one
  }
}

/** The names of an item's websites as its fields here have them. */
const siteNames = (uris: NonNullable<NonNullable<Item['login']>['uris']>) =>
  uris.map(({ uri, match }) => Object.keys(tidy({ sites: [{ address: uri ?? '', rule: RULES[match ?? -1] }], lines: [] })).find((name) => /^(site|line) /.test(name)) ?? '')

type Named<One> = [name: string, one: One][]
const named = <One>(names: string[], all: One[]): Named<One> => all.map((one, at) => [names[at]!, one])
/** Puts one in the place of what had that name, or at the end, or takes all of that name away. */
const turn = <One>(all: Named<One>, name: string, work?: (before?: One) => One): Named<One> => {
  const at = all.findIndex(([other]) => other === name)
  const others = all.filter(([other]) => other !== name)
  return work ? others.toSpliced(at < 0 ? others.length : at, 0, [name, work(all[at]?.[1])]) : others
}
/** A list that had nothing stays as it was. */
const back = <One>(all: Named<One>, before?: One[] | null) => (all.length || before ? all.map(([, one]) => one) : before)

/** Puts what is new here into an item as it is there, and touches nothing else. `folders` has the ids by their names. */
const put = (item: Open, send: Fields, type: string, folders: Map<string, string>): Open => {
  const { login, fields, ...others } = item
  const next: Record<string, unknown> = others
  const own = { ...login }
  let lines = named(lineIds((fields ?? []).map(({ name }) => ({ name: name ?? '' }))).map((id) => `line ${id}`), fields ?? [])
  let sites = named(siteNames(login?.uris ?? []), login?.uris ?? [])
  let passkeys = named((login?.fido2Credentials ?? []).map(({ credentialId }) => `passkey ${credentialId}`), login?.fido2Credentials ?? [])

  for (const [name, value] of Object.entries(send)) {
    const text = value as string | null
    const rest = name.slice(name.indexOf(' ') + 1)
    if (name.startsWith('site ')) sites = turn(sites, name, value ? (before) => ({ uri: rest, ...before, match: value === true ? null : RULES.indexOf(value as Rule) }) : undefined)
    else if (name.startsWith(`line ${ADDRESS}`)) sites = turn(sites, name, value ? () => ({ uri: rest.slice(ADDRESS.length), match: null }) : undefined)
    else if (name.startsWith('line 0 ')) next[type] = { ...(next[type] as object), [rest.slice(2)]: (value as Line | null)?.value ?? null }
    else if (name.startsWith('line ')) lines = turn(lines, name, value ? (before) => ({ ...before, ...toField(value as Line, type) }) : undefined)
    else if (name.startsWith('passkey ')) passkeys = turn(passkeys, name, value ? () => bare(value as Passkey) : undefined)
    else if (name === 'folder') next.folderId = text ? folders.get(text) : null
    else if (name === 'favourite') next.favorite = !!value
    else if (name === 'reprompt') next.reprompt = value ? 1 : 0
    else if (name === 'username' || name === 'password') own[name] = text
    else if (name === 'code') own.totp = text
    else if (name === 'name' || name === 'notes') next[name] = text
  }
  if ('password' in send && login?.password) {
    const now = new Date().toISOString()
    own.passwordRevisionDate = now
    next.passwordHistory = [{ password: login.password, lastUsedDate: now }, ...(item.passwordHistory ?? [])].slice(0, REMEMBERED)
  }
  return {
    ...next as Open,
    fields: back(lines, fields),
    ...(login && { login: { ...own, uris: back(sites, login.uris), fido2Credentials: back(passkeys, login.fido2Credentials) } }),
  }
}

/** What to send for an item that is there, so that it has what is new here. */
export const change = async (raw: Raw, send: Fields, type: string, account: Key, folders: Map<string, string>) => {
  const key = await keyFor(raw, account)
  const was = await open(parts(raw), key)
  const now = await sealed(await summed(put(was, send, type, folders)), key, was, parts(raw))
  return { ...now, key: raw.key ?? null, lastKnownRevisionDate: raw.revisionDate }
}

/** What to send for an item that is not there yet. It gets a key of its own, as Bitwarden's programs do it. */
export const make = async (fields: Fields, account: Key, folders: Map<string, string>) => {
  const secret: Bytes = random(64)
  const { id: _, ...item } = toItem('', { ...asThere(fields), bitwarden: fields.bitwarden }, folders.get(fields.folder as string)) as Open
  const { login } = item
  const whole = { ...item, ...(login && { login: { ...login, fido2Credentials: (login.fido2Credentials ?? []).map(bare) } }) }
  return { ...(await sealed(await summed(whole), await keyOf(secret))), key: await account.lock(secret) }
}
