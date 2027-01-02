// Bitwarden's JSON export, as libs/common/src/models/export of https://github.com/bitwarden/clients has it.
import { mainKey } from '../bitwarden/locks'
import { type Entry, type Line, RULES, several, toEntry, toFields, toFolders } from './entry'
import { Refused } from './file'
import type { Fields } from './items'
import { counted, type Passkey } from './passkey'
import { ADDRESS, filled, hostOf, lineIds, tidy } from './tidy'

type Field = { name?: string | null, value?: string | null, type: number, linkedId?: number | null }
type Uri = { uri?: string | null, match?: number | null }
export type Item = {
  id?: string | null
  type: number
  name?: string | null
  notes?: string | null
  favorite?: boolean
  reprompt?: number
  folderId?: string | null
  collectionIds?: string[] | null
  fields?: Field[] | null
  login?: {
    username?: string | null
    password?: string | null
    totp?: string | null
    uris?: Uri[] | null
    fido2Credentials?: Passkey[] | null
  } | null
}
type Group = { id: string, name: string }
type Locked = {
  passwordProtected: true
  salt: string
  kdfType: number
  kdfIterations: number
  kdfMemory?: number
  kdfParallelism?: number
  encKeyValidation_DO_NOT_EDIT: string
  data: string
}
type Plain = { passwordProtected?: false, encrypted?: boolean, folders?: Group[], collections?: Group[], items: Item[] }

/** What has no place in an entry of ours and goes back out. `type` is the number of a kind that Vault does not know. */
type Kept = { type?: number, login?: object }

export const TYPES: Record<string, number> = { login: 1, note: 2, card: 3, identity: 4, sshKey: 5 }
const [TEXT, HIDDEN, CHECKBOX, LINKED] = [0, 1, 2, 3]
/** What a linked field can stand for. Its number is that of its place here. */
const LINKS: Record<string, [first: number, parts: string[]]> = {
  login: [100, ['username', 'password']],
  card: [300, ['cardholderName', 'expMonth', 'expYear', 'code', 'brand', 'number']],
  identity: [400, [
    'title', 'middleName', 'address1', 'address2', 'address3', 'city', 'state', 'postalCode', 'country', 'company',
    'email', 'phone', 'ssn', 'username', 'passportNumber', 'licenseNumber', 'firstName', 'lastName', 'fullName',
  ]],
}

/** Ids and dates that a new account makes anew, and the key that locked an item there. */
const LEFT_OUT = ['id', 'organizationId', 'key', 'creationDate', 'revisionDate', 'secureNote']

const unlock = async ({ kdfType, kdfIterations, kdfMemory, kdfParallelism, ...file }: Locked, password: string) => {
  if (!password) throw new Refused('password')
  const key = await mainKey(password, file.salt, { kdfType, iterations: kdfIterations, memory: kdfMemory, parallelism: kdfParallelism })
  const open = async (locked: string, why: Refused['why']) => {
    const text = await key.open(locked).catch(() => {
      throw new Refused(why)
    })
    return new TextDecoder().decode(text)
  }
  await open(file.encKeyValidation_DO_NOT_EDIT, 'password')
  return JSON.parse(await open(file.data, 'damaged')) as Plain
}

const fromField = ({ name, value, type, linkedId }: Field, kind: string): Omit<Line, 'id'> => {
  const [first, parts] = LINKS[kind] ?? [0, []]
  return {
    name: name ?? '',
    value: (type === LINKED ? parts[linkedId! - first] : value) ?? '',
    hidden: type === HIDDEN,
    ...(type === CHECKBOX && { type: 'checkbox' }),
    ...(type === LINKED && { type: 'linked' }),
  }
}

export const fromItem = (item: Item, groups: Map<string | undefined, string>): Fields => {
  const { type: number, name, notes, favorite, reprompt, folderId, collectionIds, fields, login, ...others } = item
  const { username, password, totp, uris, fido2Credentials, ...settings } = login ?? {}
  const more = Object.entries(others).filter(([name]) => !LEFT_OUT.includes(name))
  // what is neither a login nor a note is one object of texts, named after its kind. It can be empty
  const [kind, parts] = (number > TYPES.note! && more.find(([, value]) => value && typeof value === 'object' && !Array.isArray(value))) || []
  const type = kind ?? (number === TYPES.login ? 'login' : 'note')
  const kept: Kept = filled({
    ...Object.fromEntries(more.filter(([name]) => name !== kind)),
    ...(!TYPES[type] && { type: number }),
    login: filled(settings),
  })
  return {
    ...tidy({
      type,
      name,
      username,
      password,
      code: totp,
      sites: uris?.map(({ uri, match }) => ({ address: uri ?? '', rule: RULES[match ?? -1] })),
      notes,
      // the file of a shared vault has the folder that somebody put an item in for themselves, but not its name
      folder: [folderId, ...(collectionIds ?? [])].map((id) => id && groups.get(id)).find(Boolean),
      favourite: favorite,
      reprompt: !!reprompt,
      lines: (fields ?? []).map((field) => fromField(field, type)),
    }),
    ...toFields({ parts: Object.fromEntries(Object.entries(filled(Object(parts))).map(([part, value]) => [part, String(value)])) }),
    ...Object.fromEntries((fido2Credentials ?? []).map((passkey) => [`passkey ${passkey.credentialId}`, passkey])),
    ...filled({ bitwarden: kept }),
  }
}

const TEXTS = ['name', 'notes', 'username', 'password', 'totp', 'uri', 'value', 'counter', 'discoverable']
const DATES = ['creationDate', 'lastUsedDate', 'passwordRevisionDate', 'archivedDate']
/** Other programs write this form as well, some with a number for a text, or a date that only they read. Bitwarden's own open no item with one of those. */
const cleaned = (item: Item): Item =>
  JSON.parse(JSON.stringify(item), (name, value) => {
    if (value === null) return value
    if (TEXTS.includes(name)) return String(value)
    if (name === 'autofillOnPageLoad') return String(value) === 'true'
    if (name === 'passwordHistory') return value.filter((one: { password?: string, lastUsedDate?: string }) => one.password && one.lastUsedDate)
    if (!DATES.includes(name) || /T.+(Z|[+-]\d\d:\d\d)$/.test(value)) return value
    return Number.isNaN(Date.parse(value)) ? undefined : new Date(value).toISOString()
  })

/** How the ids look that Bitwarden and Vault make. Any other one could be a name that stands for something else here, or only count the items. */
const ID = /^[\da-f-]{16,36}$/

/** `account` is a file that only opens in the Bitwarden account it comes from. */
export const fromBitwarden = async (file: Plain | Locked, password: string) => {
  const { encrypted, folders, collections, items } = file.passwordProtected ? await unlock(file, password) : file
  if (encrypted) return 'account'
  // Enpass and Psono have a list of this name too, and no number there
  if (!items.every(({ type }) => typeof type === 'number')) throw new Refused('damaged')
  const groups = new Map([...(folders ?? []), ...(collections ?? [])].map(({ id, name }) => [id as string | undefined, name]))
  return [...items.map((item) => ({ id: ID.test(item.id ?? '') ? item.id : undefined, fields: fromItem(cleaned(item), groups) })), ...(groups.size ? [toFolders([...groups.values()])] : [])]
}

export const toField = ({ name, value, hidden, type }: Omit<Line, 'id'>, kind: string): Field => {
  const [first, parts] = LINKS[kind] ?? [0, []]
  // Bitwarden's programs open no item with a number that stands for nothing
  if (type === 'linked') return { name, value: null, type: LINKED, linkedId: parts.includes(value) ? first + parts.indexOf(value) : null }
  return { name, value, type: type === 'checkbox' ? CHECKBOX : hidden ? HIDDEN : TEXT }
}

/** The lines of an entry that are an item's own fields there, and those that are among its websites. */
const linesFor = ({ type, parts, lines }: Entry) => {
  // Bitwarden refuses a whole file for one key without its private half
  const isWhole = !['login', 'note'].includes(type) && (type !== 'sshKey' || !!parts.privateKey)
  const isAddress = ({ id, value }: Line) => id.startsWith(ADDRESS) && !hostOf(value)
  const loose = isWhole ? [] : several<Omit<Line, 'id'>>(toFields({ parts }), 'line').map(([id, line]) => ({ id, ...line }))
  return { isWhole, own: [...lines.filter((line) => !isAddress(line)), ...loose], addresses: lines.filter(isAddress) }
}

/** What each field is called here that comes back from there under another name: Bitwarden keeps no id of a line. */
export const namesHere = (fields: Fields) => {
  const { own, addresses } = linesFor(toEntry(fields))
  return new Map([
    ...lineIds(own).map((id, at) => [`line ${id}`, `line ${own[at]!.id}`] as const),
    ...addresses.map(({ id, value }) => [`line ${ADDRESS}${value.trim()}`, `line ${id}`] as const),
  ])
}

export const toItem = (id: string, all: Fields, folderId?: string) => {
  const entry = toEntry(all)
  const { type, sites, parts, name, username, password, code, notes, favourite, reprompt } = entry
  const { type: number, login: settings, ...others } = (all.bitwarden ?? {}) as Kept
  const { isWhole, own, addresses } = linesFor(entry)
  const uris = [
    ...sites.map(({ address, rule }) => ({ uri: address, match: RULES.includes(rule!) ? RULES.indexOf(rule!) : null })),
    ...addresses.map(({ value }) => ({ uri: value, match: null })),
  ]
  return {
    ...others,
    id,
    folderId: folderId ?? null,
    name: name ?? '',
    notes: notes ?? null,
    favorite: !!favourite,
    reprompt: reprompt ? 1 : 0,
    fields: own.map((line) => toField(line, type)),
    ...(type === 'login' ? {
      type: TYPES.login,
      login: {
        ...settings,
        username: username ?? null,
        password: password ?? null,
        totp: code ?? null,
        uris,
        fido2Credentials: several<Passkey>(all, 'passkey').map(([, passkey]) => counted(passkey)),
      },
    }
    : isWhole ? { type: TYPES[type] ?? number, [type]: parts }
    : { type: TYPES.note, secureNote: { type: 0 } }),
  }
}

/** The whole vault in Bitwarden's own form, not locked. Takes the `list` and the `folders` of a device. */
export const toBitwarden = (list: { id: string, deleted: boolean, fields: Fields }[], names: string[]) => {
  const items = list.filter(({ deleted }) => !deleted)
  // Bitwarden's server refuses the whole file when the id of a folder is no UUID
  const folders = new Map(names.map((name) => [name, crypto.randomUUID()]))
  return JSON.stringify({
    encrypted: false,
    folders: [...folders].map(([name, id]) => ({ id, name })),
    items: items.map(({ id, fields }) => toItem(id, fields, folders.get(fields.folder as string))),
  }, null, 2)
}
