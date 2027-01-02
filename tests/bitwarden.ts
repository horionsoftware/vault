import { type Key, keyOf, mainKey, seal, textIn, unseal } from '../src/bitwarden/locks'
import { encode, random } from '../src/vault/file'

// A stand-in for Bitwarden's servers, which does what theirs do (server v2026.11.4) with everything that Vault asks of them. rigs/bitwarden-server of
// ~/dev/agent has the real ones, and the same tests run there

type Raw = Record<string, any> & { id: string }
/** The first one has the number 1. */
const KINDS = ['login', 'secureNote', 'card', 'identity', 'sshKey', 'bankAccount', 'driversLicense', 'passport']
/** What a server keeps of an item, of one that is a sealed piece and of any other. Everything else that somebody sends is gone. */
const BESIDE = ['type', 'folderId', 'favorite', 'reprompt', 'key', 'archivedDate']
const KEPT = [...BESIDE, 'name', 'notes', 'fields', 'passwordHistory', ...KINDS]
const PARTS: Record<string, string[]> = {
  login: ['uris', 'username', 'password', 'passwordRevisionDate', 'totp', 'autofillOnPageLoad', 'fido2Credentials'],
  fields: ['type', 'name', 'value', 'linkedId'],
  uris: ['uri', 'uriChecksum', 'match'],
  passwordHistory: ['password', 'lastUsedDate'],
  fido2Credentials: [
    'credentialId', 'keyType', 'keyAlgorithm', 'keyCurve', 'keyValue', 'rpId', 'rpName', 'userHandle', 'userName', 'userDisplayName', 'counter', 'discoverable', 'creationDate',
  ],
}
const only = (names: string[], from: Raw): Raw => Object.fromEntries(names.filter((name) => name in from).map((name) => [name, from[name]])) as Raw
const isLocked = (text: unknown) => typeof text === 'string' && /^(2\.[\w+/]{22}==\|[\w+/=]+\|[\w+/]{43}=|7\.[\w+/]{150,}=*)$/.test(text)
const isSealed = ({ data }: Raw) => !!data && 'format_version' in JSON.parse(data)

const READABLE = ['folderId', 'archivedDate', 'creationDate', 'passwordRevisionDate', 'lastUsedDate', 'lastKnownRevisionDate']
/** Any other text in an item that is not locked. A server refuses those, and no test should ever see one. */
const open = (value: any, name = ''): string[] =>
  typeof value === 'string' ? (isLocked(value) || READABLE.includes(name) ? [] : [`${name}: ${value}`])
  : value && typeof value === 'object' ? Object.entries(value).flatMap(([part, one]) => open(one, Array.isArray(value) ? name : part))
  : []

// How Bitwarden's programs read what is in a sealed item. One wrong value, and they open none of it. What they do not know is gone once they save it
type Take = (value: any) => any
const wrong = (value: unknown): never => {
  throw new Error(`no program of Bitwarden opens an item with ${JSON.stringify(value)} in it`)
}
const text: Take = (value) => (typeof value === 'string' ? value : wrong(value))
const from = (first: number, last = Infinity): Take => (value) => (Number.isInteger(value) && value >= first && value <= last ? value : wrong(value))
const tick: Take = (value) => (typeof value === 'boolean' ? value : wrong(value))
const date: Take = (value) => (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(value) ? value : wrong(value))
const orNull = (take: Take): Take => (value) => (value === undefined || value === null ? value : take(value))
const orMissing = (take: Take): Take => (value) => (value === undefined ? value : take(value))
const these = (names: Record<string, Take>): Take => (from) => Object.fromEntries(Object.entries(names).map(([name, take]) => [name, take(from[name])]))
const list = (names: Record<string, Take>) => orMissing((value) => (Array.isArray(value) ? value.map(these(names)) : wrong(value)))
const texts = (names: string) => these(Object.fromEntries(names.split(' ').map((name) => [name, orNull(text)])))
const INSIDE: Record<string, Take> = {
  login: these({
    username: orNull(text), password: orNull(text), passwordRevisionDate: orNull(date), uris: list({ uri: orNull(text), match: orNull(from(0, 5)) }), totp: orNull(text),
    autofillOnPageLoad: orNull(tick), httpAuthenticationEnabled: orMissing(tick),
    fido2Credentials: list({
      credentialId: text, keyType: text, keyAlgorithm: text, keyCurve: text, keyValue: text, rpId: text, userHandle: orNull(text), userName: orNull(text), counter: from(0),
      rpName: orNull(text), userDisplayName: orNull(text), discoverable: tick, creationDate: date,
    }),
  }),
  secureNote: these({ secureNoteType: orMissing(from(0, 0)) }),
  card: texts('cardholderName expMonth expYear code brand number'),
  identity: texts('title firstName middleName lastName address1 address2 address3 city state postalCode country company email phone ssn username passportNumber licenseNumber'),
  sshKey: these({ privateKey: text, publicKey: text, fingerprint: text }),
  bankAccount: texts('bankName nameOnAccount accountType accountNumber routingNumber branchNumber pin swiftCode iban bankContactPhone'),
  driversLicense: texts('firstName middleName lastName dateOfBirth licenseNumber issuingCountry issuingState issueDate expirationDate issuingAuthority licenseClass'),
  passport: texts('surname givenName dateOfBirth sex birthPlace nationality issuingCountry passportNumber passportType nationalIdentificationNumber issuingAuthority issueDate expirationDate'),
}
const readContent = these({
  name: text, notes: orNull(text), typeData: (own) => ({ type: own.type, ...(INSIDE[own.type] ?? wrong)(own) }),
  fields: list({ name: orNull(text), value: orNull(text), type: from(0, 3), linkedId: orNull(from(100, 418)) }), passwordHistory: list({ password: text, lastUsedDate: date }),
})

export const PASSWORD = 'seven small lamps in the attic'
const SALT = 'ada@mail.example'

/** The key of a new account, byte for byte as Bitwarden makes it. Its name is in the middle. */
const newSecret = () => Uint8Array.from([0xa5, 1, 4, 2, 0x50, ...random(16), 3, 0x3a, 0, 1, 0x11, 0x79, 4, 0x84, 3, 4, 5, 6, 0x20, 0x58, 32, ...random(32), 1])

const never = new Promise<Response>(() => {})

/** One account, and the programs of Bitwarden that its person has. `clock` is that of the server. A new one is as they are made since November 2026. */
export const bitwarden = async (clock: () => number, isNew = false) => {
  let secret = isNew ? newSecret() : random(64)
  let key = await keyOf(secret)
  const kdf = { kdfType: 0, iterations: 5000, memory: null, parallelism: null }
  const lockWith = async (password: string) => (await mainKey(password, SALT, kdf)).lock(secret)
  const there = {
    user: crypto.randomUUID() as string,
    client: '',
    secret: 'made up',
    locked: await lockWith(PASSWORD),
    /** It goes up when Bitwarden's programs begin to refuse an older form of something. */
    version: isNew ? 2 : undefined,
    revision: clock(),
    items: new Map<string, Raw>(),
    folders: new Map<string, string>(),
    /** Every request, such as `PUT /ciphers/<id>`, without the sign-ins. */
    asked: [] as string[],
    signIns: 0,
    tokens: new Set<string>(),
    /**
     * What happens to the request of that number: it never gets there, or its answer never comes back, or another answer does. Or the browser stops whoever
     * asked, before it gets there or after.
     */
    trouble: undefined as undefined | ((asked: string, number: number) => 'away' | 'lost' | 'stopped' | 'stopped late' | Response | undefined),
    sent: [] as any[],
  }
  there.client = `user.${there.user}`
  const now = () => new Date(clock()).toISOString()
  const touch = () => void (there.revision = clock())
  const said = (raw: Raw) => ({
    object: 'cipherDetails', organizationId: null, collectionIds: [], edit: true, viewPassword: true, permissions: { delete: true, restore: true }, organizationUseTotp: false,
    attachments: null, partialData: null, data: '{"Name":"as it was"}', ...Object.fromEntries(KEPT.map((name) => [name, null])), deletedDate: null, ...structuredClone(raw),
    ...(raw.login && { login: { ...raw.login, uri: raw.login.uris?.[0]?.uri ?? null } }),
  })
  const keep = (id: string, body: Raw, before?: Raw) => {
    const isWhole = isSealed(body)
    if (('data' in body && !isWhole) || 'attachments' in body) return say(400, { object: 'error', message: 'nobody asked for that' })
    const { data: _, encryptedFor, encryptedByKeyId, ...others } = body
    if (encryptedFor && encryptedFor !== there.user) return error(400, 'Cipher was not encrypted for the current user. Please try again.')
    if (encryptedByKeyId !== (isNew ? secret.slice(5, 21).toHex() : key.id)) return error(400, 'Cipher was not encrypted with the current user key. Please try again.')
    const readable = open(others)
    if (readable.length) return say(400, { object: 'error', message: `not locked: ${readable.join(', ')}` })
    if (!isWhole && !body.name) return error(400, 'The Name field is required.')
    const long = [['Name', body.name, 1000], ['Notes', body.notes, 10_000], ['Data', body.data, 500_000]].find(([, text, most]) => text?.length > most)
    if (long) {
      const [name, , most] = long
      const why = `The field ${name} ${name === 'Data' ? `must be a string with a maximum length of ${most}` : `exceeds the maximum encrypted value length of ${most} characters`}.`
      return say(400, { object: 'error', message: 'The model state is invalid.', validationErrors: { [name]: [why] } })
    }
    const item = only(isWhole ? [...BESIDE, 'data'] : KEPT, body)
    for (const list of isWhole ? [] : ['fields', 'passwordHistory']) item[list] = item[list]?.map((one: Raw) => only(PARTS[list]!, one)) ?? null
    if (item.login) {
      if (item.login.uri) return say(400, { object: 'error', message: 'one more website' })
      item.login = only(PARTS.login!, item.login)
      for (const list of ['uris', 'fido2Credentials']) item.login[list] = item.login[list]?.map((one: Raw) => only(PARTS[list]!, one)) ?? null
    }
    const raw = { ...item, id, creationDate: before?.creationDate ?? now(), revisionDate: now(), deletedDate: before?.deletedDate ?? null }
    there.items.set(id, raw)
    touch()
    return say(200, said(raw))
  }
  const say = (status: number, body?: unknown) => new Response(body === undefined ? '' : JSON.stringify(body), { status })
  const error = (status: number, message: string) => say(status, { object: 'error', message })

  const answer = (method: string, path: string, body: any): Response => {
    const [, of, id] = path.split('?')[0]!.split('/')
    const mine = (ids: string[]) => ids.flatMap((id) => there.items.get(id) ?? [])
    if (path === '/accounts/revision-date') return say(200, there.revision)
    if (of === 'sync') {
      return say(200, {
        object: 'sync',
        profile: { id: there.user, email: SALT, accountKeys: { securityState: there.version ? { securityVersion: there.version } : null } },
        folders: [...there.folders].map(([id, name]) => ({ id, name, object: 'folder' })),
        ciphers: [...there.items.values()].map(said),
        userDecryption: { masterPasswordUnlock: { kdf, salt: SALT, masterKeyEncryptedUserKey: there.locked } },
      })
    }
    if (of === 'folders' && method === 'POST') {
      if (!isLocked(body.name)) return error(400, 'not locked')
      if (body.name.length > 1000) return error(400, 'The field Name exceeds the maximum encrypted value length of 1000 characters.')
      const id = crypto.randomUUID()
      there.folders.set(id, body.name)
      touch()
      return say(200, { id, name: body.name })
    }
    if (of === 'folders' && method === 'DELETE') {
      if (!there.folders.delete(id!)) return error(404, 'Resource not found.')
      for (const item of there.items.values()) if (item.folderId === id) item.folderId = null
      touch()
      return say(200)
    }
    if (of !== 'ciphers') return error(404, 'Resource not found.')
    if (body?.ids?.length > 500) return error(400, 'You can only do that with up to 500 items at a time.')
    if (method === 'POST' && !id) return keep(crypto.randomUUID(), body)
    if (method === 'PUT' && id === 'delete') {
      for (const item of mine(body.ids)) Object.assign(item, { deletedDate: now(), revisionDate: now() })
      touch()
      return say(200)
    }
    if (method === 'PUT' && id === 'restore') {
      for (const item of mine(body.ids)) Object.assign(item, { deletedDate: null, revisionDate: now() })
      touch()
      return say(200, { data: mine(body.ids).map(said) })
    }
    if (method === 'PUT' && id === 'move') {
      if (body.folderId && !there.folders.has(body.folderId)) return error(400, 'Invalid folder.')
      // this alone is no new moment of an item
      for (const item of mine(body.ids)) item.folderId = body.folderId
      touch()
      return say(200)
    }
    const item = there.items.get(id!)
    if (!item) return error(404, 'Resource not found.')
    if (method === 'GET') return say(200, said(item))
    if (Math.abs(Date.parse(body.lastKnownRevisionDate) - Date.parse(item.revisionDate)) > 1000) {
      return error(400, 'The item cannot be saved because it is out of date. To edit this item, first sync your vault, or log out and back in.')
    }
    return keep(id!, { ...body, type: item.type }, item)
  }

  const fetch = async (url: string, { method = 'GET', body, headers, credentials }: { method?: string, body?: unknown, headers: Record<string, string>, credentials?: string }) => {
    const { hostname, pathname, search } = new URL(url)
    if (credentials !== 'omit') return say(400, { error: 'the cookies of the person came along' })
    if (!headers['bitwarden-client-version']) return say(400, { error: 'version_header_missing' })
    if (hostname === 'identity.bitwarden.com') {
      const form = Object.fromEntries(body as URLSearchParams)
      there.signIns += 1
      if (form.client_id !== there.client || form.client_secret !== there.secret) return say(400, { error: 'invalid_client' })
      if (!form.deviceIdentifier || !form.deviceType || !form.deviceName) return say(400, { error: 'device_error' })
      const token = random(8).toHex()
      there.tokens.add(token)
      return say(200, { access_token: token, expires_in: 3600, token_type: 'Bearer', scope: 'api' })
    }
    const asked = `${method} ${pathname}`
    const trouble = there.trouble?.(asked, there.asked.length)
    there.asked.push(asked)
    if (trouble instanceof Response) return trouble
    if (trouble === 'away') throw new TypeError('Failed to fetch')
    if (trouble === 'stopped') return never
    if (!there.tokens.has(headers.authorization!.slice('Bearer '.length))) return say(401)
    const given = body ? JSON.parse(String(body)) : undefined
    if (given) there.sent.push(given)
    const came = answer(method, pathname + search, given)
    if (trouble === 'lost') throw new TypeError('Failed to fetch')
    return trouble === 'stopped late' ? never : came
  }

  // what a person does in Bitwarden's own programs

  const lock = async (value: any, own: Key, name = ''): Promise<any> =>
    typeof value === 'string' ? (READABLE.includes(name) ? value : own.lock(value))
    : Array.isArray(value) ? Promise.all(value.map((one) => lock(one, own)))
    : value && typeof value === 'object' ? Object.fromEntries(await Promise.all(Object.entries(value).map(async ([part, one]) => [part, await lock(one, own, part)])))
    : value
  /** Bitwarden's programs put a sum beside each website. */
  const whole = async (item: Raw) => {
    const sum = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', encode(text))).toBase64()
    const uris = item.login?.uris && (await Promise.all(item.login.uris.map(async (one: Raw) => ({ ...one, uriChecksum: await sum(one.uri) }))))
    return uris ? { ...item, login: { ...item.login, uris } } : item
  }
  const unlock = async (value: any, own: Key): Promise<any> =>
    isLocked(value) ? textIn(await own.open(value))
    : Array.isArray(value) ? Promise.all(value.map((one) => unlock(one, own)))
    : value && typeof value === 'object' ? Object.fromEntries(await Promise.all(Object.entries(value).map(async ([part, one]) => [part, await unlock(one, own)])))
    : value
  const keyFor = async (raw: Raw) => (raw.key ? keyOf(await key.open(raw.key, 'key')) : key)
  /** How they show an item. */
  const show = async (raw: Raw): Promise<Raw> => {
    const { key: _, data, ...others } = raw
    const own = await keyFor(raw)
    if (!isSealed(raw)) {
      const item = await unlock(others, own)
      // a website without its right sum is not there for them
      const uris = item.login?.uris && (await whole(item)).login.uris.flatMap((one: Raw, at: number) => (one.uriChecksum === item.login.uris[at].uriChecksum ? [only(['uri', 'match'], one)] : []))
      return uris ? { ...item, login: { ...item.login, uris } } : item
    }
    const { typeData: { type: kind, secureNoteType, fingerprint, ...parts }, ...content } = readContent(await unseal(data, own))
    return {
      ...others,
      ...content,
      [kind]: {
        ...parts,
        ...(kind === 'secureNote' && { type: secureNoteType }),
        ...(kind === 'sshKey' && { keyFingerprint: fingerprint }),
        ...(parts.fido2Credentials && { fido2Credentials: parts.fido2Credentials.map((one: Raw) => ({ ...one, counter: `${one.counter}`, discoverable: `${one.discoverable}` })) }),
      },
    }
  }
  /** How they save one. In a new account it is a sealed piece from then on, whatever it was before. */
  const save = async (item: Raw, own: Key, isWhole = isNew) => {
    const { name, notes, fields, passwordHistory, type } = item
    if (!isWhole) return lock(only(KEPT, await whole(item)), own)
    const kind = KINDS[type - 1]!
    const { type: secureNoteType, keyFingerprint: fingerprint, uris, fido2Credentials, ...parts } = item[kind]
    const passkeys = fido2Credentials?.map((one: Raw) => ({ ...one, counter: Number(one.counter), discoverable: one.discoverable === 'true' }))
    // an empty list is left out
    const some = (list?: unknown[] | null) => (list?.length ? list : undefined)
    const typeData = { type: kind, httpAuthenticationEnabled: false, ...parts, secureNoteType, fingerprint, uris: some(uris), fido2Credentials: some(passkeys) }
    return { ...only(BESIDE, item), data: await seal(readContent({ name, notes, typeData, fields: some(fields), passwordHistory: some(passwordHistory) }), own) }
  }
  /** One of them opens an item and saves it again. */
  const openOne = async (raw: Raw) => ({ raw, item: await show(raw), own: raw.key ? await key.open(raw.key, 'key') : random(64) })
  const saveOne = async ({ id, creationDate, deletedDate }: Raw, item: Raw, own: Uint8Array<ArrayBuffer>) =>
    there.items.set(id, { ...(await save(item, await keyOf(own))), id, key: await key.lock(own), creationDate, deletedDate, revisionDate: now() })
  const folderNames = async () => new Map(await Promise.all([...there.folders].map(async ([id, name]) => [id, new TextDecoder().decode(await key.open(name))] as const)))

  return Object.assign(there, {
    fetch,
    account: () => ({ server: 'bitwarden.com', client: there.client, secret: there.secret, password: PASSWORD }),
    /** Everything there, opened, by its names, with the name of its folder. */
    list: async (isDeleted = false) => {
      const names = await folderNames()
      const all = await Promise.all([...there.items.values()].filter(({ deletedDate }) => !!deletedDate === isDeleted).map(show))
      return all.map((item): Raw => ({ ...item, folder: names.get(item.folderId) })).sort((one, other) => (one.name + one.id < other.name + other.id ? -1 : 1))
    },
    folderNames: async () => [...(await folderNames()).values()].sort(),
    /** Saves a new item, as Bitwarden's programs do it by now in such an account. Older ones had it in the other form, or without a key of its own. */
    add: async (item: object, { isWhole = isNew, hasKey = true } = {}) => {
      const own = random(64)
      const id = crypto.randomUUID() as string
      const at = now()
      const all = { id, type: 1, favorite: false, reprompt: 0, notes: null, fields: null, passwordHistory: null, folderId: null, ...item }
      const raw = { ...(await save(all, hasKey ? await keyOf(own) : key, isWhole)), key: hasKey ? await key.lock(own) : null }
      there.items.set(id, { ...raw, id, creationDate: at, revisionDate: at, deletedDate: null })
      touch()
      return id
    },
    /** What is in a sealed item, and another content in its place, which their programs may not know. */
    inside: async (id: string) => unseal(there.items.get(id)!.data, await keyFor(there.items.get(id)!)),
    reseal: async (id: string, work: (content: any) => object) => {
      const raw = there.items.get(id)!
      const own = await keyFor(raw)
      Object.assign(raw, { data: await seal(work(await unseal(raw.data, own)), own), revisionDate: now() })
      touch()
    },
    /** Changes an item as its form does it. */
    edit: async (id: string, work: (item: Raw) => object) => {
      const { raw, item, own } = await openOne(there.items.get(id)!)
      await saveOne(raw, { ...item, ...work(item) }, own)
      touch()
    },
    /** Moves the account to the new kind, as they do it with each old one some day: another key, and everything is saved again. */
    renew: async () => {
      const [all, names] = [await Promise.all([...there.items.values()].map(openOne)), await folderNames()]
      isNew = true
      secret = newSecret()
      key = await keyOf(secret)
      Object.assign(there, { version: 2, locked: await lockWith(PASSWORD) })
      for (const { raw, item, own } of all) await saveOne(raw, item, own)
      for (const [id, name] of names) there.folders.set(id, await key.lock(name))
      touch()
    },
    /** One of their programs for phones gives a copy the very same key. */
    copy: async (id: string) => {
      const other = await openOne(there.items.get(id)!)
      const now = { ...other.raw, id: crypto.randomUUID() as string, creationDate: new Date(clock()).toISOString() }
      await saveOne(now, { ...other.item, name: `${other.item.name} - Clone` }, other.own)
      Object.assign(there.items.get(now.id)!, { key: other.raw.key })
      touch()
      return now.id
    },
    addFolder: async (name: string) => {
      const id = crypto.randomUUID() as string
      there.folders.set(id, await key.lock(name))
      touch()
      return id
    },
    renameFolder: async (id: string, name: string) => {
      there.folders.set(id, await key.lock(name))
      touch()
    },
    dropFolder: (id: string) => answer('DELETE', `/folders/${id}`, undefined),
    star: (id: string, favorite: boolean, folderId?: string | null) => {
      Object.assign(there.items.get(id)!, { favorite, ...(folderId !== undefined && { folderId }) })
      touch()
    },
    trash: (...ids: string[]) => answer('PUT', '/ciphers/delete', { ids }),
    untrash: (...ids: string[]) => answer('PUT', '/ciphers/restore', { ids }),
    erase: (...ids: string[]) => {
      for (const id of ids) there.items.delete(id)
      touch()
    },
    /** After 30 days the server empties the trash by itself, and the number of the account says nothing of it. */
    emptyTrash: () => {
      for (const [id, { deletedDate }] of there.items) if (deletedDate) there.items.delete(id)
    },
    changePassword: async (password: string) => {
      there.locked = await lockWith(password)
      touch()
    },
  })
}
export type Bitwarden = Awaited<ReturnType<typeof bitwarden>>
