import { fromItem, type Item, toField, toItem } from '../vault/bitwarden'
import { type Line, type Rule, RULES, typeOf } from '../vault/entry'
import { encode } from '../vault/file'
import { equal, type Fields } from '../vault/items'
import { counted, type Passkey } from '../vault/passkey'
import { ADDRESS, filled, lineIds, tidy } from '../vault/tidy'
import { type Key, keyOf, seal, textIn, unseal } from './locks'
import { asThere, type There } from './merge'

/**
 * An item as the account has it. In an old account each of its texts is locked, and its numbers, ticks and dates are not. In a new one nearly all of it is one
 * sealed piece, `data`, and the places of its texts are empty. An account can have some of both, and a change leaves each in its form.
 */
export type Raw = {
  id: string
  creationDate: string
  revisionDate: string
  deletedDate?: string | null
  /** Of an item that is shared. Its texts are locked with a key of those who share it. */
  organizationId?: string | null
  /** The item's own key, locked with that of the account. Not every item has one. */
  key?: string | null
  name?: string | null
  data?: string | null
  [name: string]: unknown
}
/** The same, opened. */
type Open = Item & { passwordHistory?: { password: string, lastUsedDate: string }[] | null, login?: Item['login'] & { passwordRevisionDate?: string | null } }

/** What is inside a sealed one. The word `type` says under which name an `Open` one has the others beside it. */
type Content = { typeData: { type: string, fido2Credentials?: object[], [name: string]: unknown }, [name: string]: unknown }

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

const keyFor = async ({ key }: Raw, account: Key) => (key ? keyOf(await account.open(key, 'key')) : account)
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
const openEach = async (raw: object, key: Key) => (await walk(raw, async (text) => textIn(await key.open(text)))) as Open

/** All texts that stay readable. The dates of a passport are none of them. */
const READABLE = ['folderId', 'archivedDate', 'creationDate', 'passwordRevisionDate', 'lastUsedDate']
/** Locks what differs from how it `was`, and leaves everything else as it came. */
const lockEach = async (now: unknown, key: Key, was?: unknown, raw?: unknown): Promise<unknown> => {
  if (was !== undefined && equal(now, was)) return raw
  if (typeof now === 'string') return key.lock(now)
  if (!now || typeof now !== 'object') return now
  const inside = (name: string, one: unknown) =>
    (READABLE.includes(name) ? one : lockEach(one, key, (was as Record<string, unknown>)?.[name], (raw as Record<string, unknown>)?.[name]))
  const all = await Promise.all(Object.entries(now).map(async ([name, one]) => [name, await inside(name, one)] as const))
  return Array.isArray(now) ? all.map(([, one]) => one) : Object.fromEntries(all)
}

/** The servers take whatever is locked, and nobody gets back what was locked wrongly. So it is opened once before it goes. */
const check = (opened: unknown, now: unknown) => {
  if (!equal(opened, now)) throw new Error('the locked item does not open as it was')
}
const locked = async (now: Open, key: Key, was?: Open, raw?: object) => {
  const all = (await lockEach(now, key, was, raw)) as object
  check(await openEach(all, key), now)
  return all
}

/** What has another name inside the seal. */
const RENAMED: Record<string, string[]> = { secureNote: ['type', 'secureNoteType'], sshKey: ['keyFingerprint', 'fingerprint'] }
const rename = (of: object, [before, after]: string[] = []) => Object.fromEntries(Object.entries(of).map(([name, one]) => [name === before ? after! : name, one]))

const isSealed = ({ name }: Raw) => typeof name !== 'string'
const unfold = (raw: Raw, { name, notes, fields, passwordHistory, typeData: { type: kind, ...own } }: Content) => {
  // a number and a tick there, and text everywhere else
  const passkeys = (own.fido2Credentials as Passkey[] | undefined)?.map((one) => ({ ...one, counter: String(one.counter), discoverable: String(one.discoverable) }))
  return { ...parts(raw), name, notes, fields, passwordHistory, [kind]: { ...rename(own, RENAMED[kind]?.toReversed()), fido2Credentials: passkeys } } as unknown as Open
}
/** Bitwarden's programs cannot open any of a sealed item in which a part of a key, a list or a tick is `null`. */
const fold = (item: Open, kind: string, before?: Content): Content => {
  const own = rename(item[kind as keyof Open] as object, RENAMED[kind])
  return {
    ...before,
    name: item.name,
    notes: item.notes,
    fields: item.fields,
    passwordHistory: item.passwordHistory,
    typeData: {
      type: kind,
      ...own,
      ...(kind === 'sshKey' && Object.fromEntries(['privateKey', 'publicKey', 'fingerprint'].map((part) => [part, own[part] ?? '']))),
      fido2Credentials: item.login?.fido2Credentials?.map((one) => ({ ...one, counter: Number(one.counter), discoverable: one.discoverable === 'true' })),
    },
  }
}

/** What stays readable beside the sealed piece. */
const BESIDE = ['type', 'folderId', 'favorite', 'reprompt', 'archivedDate'] as (keyof Open)[]
const sealed = async (now: Open, kind: string, key: Key, before?: Content) => {
  const content = fold(now, kind, before)
  const data = await seal(content, key)
  check(await unseal(data, key), content)
  return { ...Object.fromEntries(BESIDE.map((name) => [name, now[name]])), data }
}

/** Bitwarden's programs leave out a website without the right sum beside it, and lose it for good when they save the item. */
const summed = async (item: Open): Promise<Open> => {
  const sum = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', encode(text))).toBase64()
  const uris = await Promise.all((item.login?.uris ?? []).map(async (one) => ({ ...one, uriChecksum: await sum(one.uri ?? '') })))
  return uris.length ? { ...item, login: { ...item.login, uris } } : item
}

/** Bitwarden's programs cannot open an item with a passkey that lacks one of these, and in an old account no other item either. */
const WHOLE = { keyType: 'public-key', keyAlgorithm: 'ECDSA', keyCurve: 'P-256', counter: '0', discoverable: 'false', creationDate: '1970-01-01T00:00:00.000Z' }
/** The secret behind what a website locks with a passkey has no place there. */
const bare = (passkey: Passkey): Passkey => {
  const { prf: _, ...others } = counted(passkey)
  if (!others.credentialId || !others.keyValue || !others.rpId) throw new Error('a passkey without all of its parts')
  return { ...WHOLE, ...(filled(others) as Passkey) }
}

/** The key of an item that Vault makes there comes from its id here. So each device knows it again, whatever became of the answer. */
export const secretOf = (id: string, account: Key) => account.derive(`FKN Vault item ${id}`)

/**
 * An item there, for a comparison. Without fields when it belongs to others, or does not open. `folders` has the names by their ids, and `owners` the ids of
 * ours by the keys that they get there.
 */
export const read = async (raw: Raw, account: Key, folders: Map<string | undefined, string>, owners = new Map<string, string>()): Promise<There> => {
  // what lies in the trash can still get another date, such as with a new key of the account, and that is no word on where it lies
  const one = { id: raw.id, made: Date.parse(raw.creationDate), at: Date.parse(raw.deletedDate ?? raw.revisionDate) }
  // of a shared one sometimes only a part comes
  if (raw.organizationId || raw.partialData) return one
  try {
    const secret = raw.key && (await account.open(raw.key, 'key'))
    const key = secret ? await keyOf(secret) : account
    const fields = fromItem(isSealed(raw) ? unfold(raw, await unseal(raw.data!, key)) : await openEach(parts(raw), key), folders)
    const passkeys = Object.entries(fields).filter(([name]) => name.startsWith('passkey '))
    return { ...one, own: secret ? owners.get(secret.toHex()) : undefined, fields: { ...asThere({ ...fields, deleted: !!raw.deletedDate }), ...Object.fromEntries(passkeys), ...(!!fields.bitwarden && { bitwarden: fields.bitwarden }) } }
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
    else if (name === 'notes') next.notes = text
    // no item there is without one
    else if (name === 'name') next.name = text ?? ''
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
  const beside = { key: raw.key ?? null, lastKnownRevisionDate: raw.revisionDate }
  if (isSealed(raw)) {
    const content: Content = await unseal(raw.data!, key)
    const now = put(unfold(raw, content), send, type, folders)
    return { ...parts(raw), ...(await sealed(now, content.typeData.type, key, content)), ...beside }
  }
  const was = await openEach(parts(raw), key)
  return { ...(await locked(await summed(put(was, send, type, folders)), key, was, parts(raw))), ...beside }
}

/** What to send for an item that is not there yet. It gets a key of its own, as Bitwarden's programs do it. */
export const make = async (ours: string, fields: Fields, account: Key, folders: Map<string, string>) => {
  const secret = await secretOf(ours, account)
  const key = await keyOf(secret)
  const all = { ...asThere(fields), bitwarden: fields.bitwarden }
  const { id: _, ...item } = toItem('', all, folders.get(fields.folder as string)) as Open
  const { login } = item
  const whole = { ...item, ...(login && { login: { ...login, fido2Credentials: (login.fido2Credentials ?? []).map(bare) } }) }
  const kind = 'secureNote' in item ? 'secureNote' : typeOf(all)
  return { ...(account.isNew ? await sealed(whole, kind, key) : await locked(await summed(whole), key)), key: await account.lock(secret) }
}
