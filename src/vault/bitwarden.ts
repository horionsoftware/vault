// Bitwarden's JSON export, as libs/common/src/models/export of https://github.com/bitwarden/clients has it.
import { argon2idAsync } from '@noble/hashes/argon2.js'

import { type Entry, type Line, RULES, several, toEntry, toFields, toFolders } from './entry'
import { type Bytes, encode, join, Refused } from './file'
import type { Fields } from './items'
import { counted, type Passkey } from './passkey'
import { ADDRESS, filled, hostOf, tidy } from './tidy'

type Field = { name?: string | null, value?: string | null, type: number, linkedId?: number | null }
type Uri = { uri?: string | null, match?: number | null }
type Item = {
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
    fido2Credentials?: { credentialId: string }[] | null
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

const TYPES: Record<string, number> = { login: 1, note: 2, card: 3, identity: 4, sshKey: 5 }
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

const stretch = async ({ kdfType, kdfIterations, kdfMemory, kdfParallelism, ...file }: Locked, password: string): Promise<Bytes> => {
  const salt = encode(file.salt)
  if (kdfType === 0) {
    const key = await crypto.subtle.importKey('raw', encode(password), 'PBKDF2', false, ['deriveBits'])
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: kdfIterations }, key, 256))
  }
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', salt))
  // the page goes on meanwhile: the file has the numbers, and the largest that Bitwarden allows take minutes
  return new Uint8Array(await argon2idAsync(encode(password), hash, { m: kdfMemory! * 1024, t: kdfIterations, p: kdfParallelism!, dkLen: 32 }))
}

const unlock = async (file: Locked, password: string) => {
  if (!password) throw new Refused('password')
  const main = await crypto.subtle.importKey('raw', await stretch(file, password), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  // the second half of HKDF (RFC 5869, "expand") without the first
  const [aes, mac] = await Promise.all(['enc', 'mac'].map((part) => crypto.subtle.sign('HMAC', main, encode(`${part}\x01`))))
  const [cipher, seal] = [
    await crypto.subtle.importKey('raw', aes!, 'AES-CBC', false, ['decrypt']),
    await crypto.subtle.importKey('raw', mac!, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']),
  ]
  const open = async (locked: string, why: Refused['why']) => {
    const [iv, text, tag] = locked.replace(/^2\./, '').split('|').map((part) => Uint8Array.fromBase64(part)) as [Bytes, Bytes, Bytes]
    if (!(await crypto.subtle.verify('HMAC', seal, tag, join(iv, text)))) throw new Refused(why)
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, cipher, text))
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

const fromItem = (item: Item, groups: Map<string | undefined, string>): Fields => {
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

/** `account` is a file that only opens in the Bitwarden account it comes from. */
export const fromBitwarden = async (file: Plain | Locked, password: string) => {
  const { encrypted, folders, collections, items } = file.passwordProtected ? await unlock(file, password) : file
  if (encrypted) return 'account'
  // Enpass and Psono have a list of this name too, and no number there
  if (!items.every(({ type }) => typeof type === 'number')) throw new Refused('damaged')
  const groups = new Map([...(folders ?? []), ...(collections ?? [])].map(({ id, name }) => [id as string | undefined, name]))
  return [...items.map((item) => ({ id: item.id, fields: fromItem(item, groups) })), ...(groups.size ? [toFolders([...groups.values()])] : [])]
}

const toField = ({ name, value, hidden, type }: Line, kind: string): Field => {
  const [first, parts] = LINKS[kind] ?? [0, []]
  if (type === 'linked') return { name, value: null, type: LINKED, linkedId: first + parts.indexOf(value) }
  return { name, value, type: type === 'checkbox' ? CHECKBOX : hidden ? HIDDEN : TEXT }
}

const toItem = (id: string, all: Fields, folderId?: string) => {
  const { type, sites, parts, lines, name, username, password, code, notes, favourite, reprompt }: Entry = toEntry(all)
  const { type: number, login: settings, ...others } = (all.bitwarden ?? {}) as Kept
  // Bitwarden refuses a whole file for one key without its private half
  const isWhole = !['login', 'note'].includes(type) && (type !== 'sshKey' || !!parts.privateKey)
  const isAddress = ({ id, value }: Line) => id.startsWith(ADDRESS) && !hostOf(value)
  const uris = [
    ...sites.map(({ address, rule }) => ({ uri: address, match: rule ? RULES.indexOf(rule) : null })),
    ...lines.filter(isAddress).map(({ value }) => ({ uri: value, match: null })),
  ]
  const loose = isWhole ? [] : (Object.values(toFields({ parts })) as Omit<Line, 'id'>[]).map((line) => ({ id, ...line }))
  return {
    ...others,
    id,
    folderId: folderId ?? null,
    name: name ?? '',
    notes: notes ?? null,
    favorite: !!favourite,
    reprompt: reprompt ? 1 : 0,
    fields: [...lines.filter((line) => !isAddress(line)), ...loose].map((line) => toField(line, type)),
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
