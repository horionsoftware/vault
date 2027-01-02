import { type Key, keyOf, mainKey } from '../src/bitwarden/locks'
import { encode, random } from '../src/vault/file'

// A stand-in for Bitwarden's servers, which does what theirs do (server v2026.11.4) with everything that Vault asks of them. rigs/bitwarden-server of
// ~/dev/agent has the real ones, and the same tests run there

type Raw = Record<string, any> & { id: string }
const KINDS = ['login', 'card', 'identity', 'sshKey', 'secureNote']
/** What a server keeps of an item. Everything else that somebody sends is gone. */
const KEPT = ['type', 'folderId', 'favorite', 'reprompt', 'key', 'name', 'notes', 'fields', 'passwordHistory', 'archivedDate', ...KINDS]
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
const isLocked = (text: unknown) => typeof text === 'string' && /^2\.[\w+/]{22}==\|[\w+/=]+\|[\w+/]{43}=$/.test(text)

/** Any text in an item that is not locked, and is no date, id or number. A server refuses those, and no test should ever see one. */
const open = (value: any, name = ''): string[] =>
  typeof value === 'string' ? (isLocked(value) || /Date$|^folderId$/.test(name) ? [] : [`${name}: ${value}`])
  : value && typeof value === 'object' ? Object.entries(value).flatMap(([part, one]) => open(one, Array.isArray(value) ? name : part))
  : []

export const PASSWORD = 'seven small lamps in the attic'
const SALT = 'ada@mail.example'

const never = new Promise<Response>(() => {})

/** One account, and the programs of Bitwarden that its person has. `clock` is that of the server. */
export const bitwarden = async (clock: () => number) => {
  const secret = random(64)
  const key = await keyOf(secret)
  const kdf = { kdfType: 0, iterations: 5000, memory: null, parallelism: null }
  const lockWith = async (password: string) => (await mainKey(password, SALT, kdf)).lock(secret)
  const there = {
    user: crypto.randomUUID() as string,
    client: '',
    secret: 'made up',
    locked: await lockWith(PASSWORD),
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
    attachments: null, partialData: null, data: '{"Name":"as it was"}', ...Object.fromEntries(KINDS.map((kind) => [kind, null])), deletedDate: null, ...structuredClone(raw),
    ...(raw.login && { login: { ...raw.login, uri: raw.login.uris?.[0]?.uri ?? null } }),
  })
  const keep = (id: string, body: Raw, before?: Raw) => {
    if ('data' in body || 'attachments' in body) return say(400, { object: 'error', message: 'nobody asked for that' })
    if (body.encryptedFor && body.encryptedFor !== there.user) return error(400, 'Cipher was not encrypted for the current user. Please try again.')
    const wrong = open(only(KEPT, body))
    if (wrong.length) return say(400, { object: 'error', message: `not locked: ${wrong.join(', ')}` })
    if (isLocked(body.name) && body.name.length > 1000 || body.notes?.length > 10_000) return say(400, { object: 'error', message: 'The model state is invalid.' })
    const item = only(KEPT, body)
    for (const list of ['fields', 'passwordHistory']) item[list] = item[list]?.map((one: Raw) => only(PARTS[list]!, one)) ?? null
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
        profile: { id: there.user, email: SALT },
        folders: [...there.folders].map(([id, name]) => ({ id, name, object: 'folder' })),
        ciphers: [...there.items.values()].map(said),
        userDecryption: { masterPasswordUnlock: { kdf, salt: SALT, masterKeyEncryptedUserKey: there.locked } },
      })
    }
    if (of === 'folders' && method === 'POST') {
      if (!isLocked(body.name)) return error(400, 'not locked')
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
    typeof value === 'string' ? (/Date$|^folderId$/.test(name) ? value : own.lock(encode(value)))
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
    isLocked(value) ? new TextDecoder().decode(await own.open(value))
    : Array.isArray(value) ? Promise.all(value.map((one) => unlock(one, own)))
    : value && typeof value === 'object' ? Object.fromEntries(await Promise.all(Object.entries(value).map(async ([part, one]) => [part, await unlock(one, own)])))
    : value
  const keyFor = async (raw: Raw) => (raw.key ? keyOf(await key.open(raw.key)) : key)
  const show = async (raw: Raw): Promise<Raw> => {
    const { key: _, ...others } = raw
    return unlock(others, await keyFor(raw))
  }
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
    /** Saves a new item. Without `isOld` it has a key of its own, as Bitwarden's programs make them by now. */
    add: async (item: object, isOld = false) => {
      const own = random(64)
      const id = crypto.randomUUID() as string
      const now = new Date(clock()).toISOString()
      const none = Object.fromEntries(KINDS.map((kind) => [kind, null]))
      const some = { type: 1, favorite: false, reprompt: 0, notes: null, fields: null, passwordHistory: null, folderId: null, ...none }
      const raw = { ...some, ...(await lock(await whole(item as Raw), isOld ? key : await keyOf(own))), key: isOld ? null : await key.lock(own) }
      there.items.set(id, { ...raw, id, creationDate: now, revisionDate: now, deletedDate: null })
      touch()
      return id
    },
    /** Changes an item as its form does it. */
    edit: async (id: string, work: (item: Raw) => object) => {
      const raw = there.items.get(id)!
      const own = await keyFor(raw)
      const item = await show(raw)
      there.items.set(id, { ...raw, ...(await lock(await whole({ ...item, ...work(item) }), own)), id, key: raw.key, creationDate: raw.creationDate, deletedDate: raw.deletedDate, revisionDate: new Date(clock()).toISOString() })
      touch()
    },
    addFolder: async (name: string) => {
      const id = crypto.randomUUID() as string
      there.folders.set(id, await key.lock(encode(name)))
      touch()
      return id
    },
    renameFolder: async (id: string, name: string) => {
      there.folders.set(id, await key.lock(encode(name)))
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
