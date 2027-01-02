// Every file here is made up, in the shape its program writes. Where a shape comes from stands beside it.
import '../weak'

import { readFile } from 'node:fs/promises'

import { expect, test, vi } from 'vitest'

import { toBitwarden } from '../../src/vault/bitwarden'
import { Refused } from '../../src/vault/file'
import { type Rule, newId, newLineId, toEntry, toFields } from '../../src/vault/entry'
import { readExport } from '../../src/vault/import'
import type { Fields } from '../../src/vault/items'
import { isSecret, labelOf } from '../../src/vault/kinds'
import { computer } from '../fakes'

const bytes = (text: string) => new TextEncoder().encode(text)
const refused = (why: Refused['why']) => expect.objectContaining({ why })
const found = async (file: string) => {
  const all = await readExport(bytes(file))
  if (typeof all === 'string') throw new Error(all)
  return all
}
/** In the order that a vault keeps, without empty lists, the ids of lines and a type that nobody wrote down. An address without a rule is its text. */
const shows = (fields: Fields = {}) => {
  const { type, sites, parts, lines, ...others } = toEntry(Object.fromEntries(Object.keys(fields).sort().map((name) => [name, fields[name]])))
  return {
    ...others,
    ...(fields.type !== undefined && { type }),
    ...(sites.length && { sites: sites.map(({ address, rule }) => (rule ? { address, rule } : address)) }),
    ...(Object.keys(parts).length && { parts }),
    ...(lines.length && { lines: lines.map((line) => ({ ...line, id: undefined })) }),
  }
}
const logins = async (file: string) => Object.values(await found(file)).map(shows)
const line = (name: string, value: string, hidden = false) => ({ name, value, hidden })
const at = (address: string, rule: Rule) => ({ address, rule })
const device = async (many: Record<string, Fields>) => {
  const one = computer().window()
  await one.create('correct horse battery staple')
  await one.add(many)
  return one
}

// Bitwarden's JSON: libs/common/src/models/export and libs/tools/export-vault-core of github.com/bitwarden/clients

const BARE = {
  passwordHistory: null,
  revisionDate: '2026-12-01T10:00:00.000Z',
  creationDate: '2024-05-01T10:00:00.000Z',
  deletedDate: null,
  archivedDate: null,
  organizationId: null,
  folderId: null,
  type: 1,
  reprompt: 0,
  notes: null,
  favorite: false,
  fields: [],
  collectionIds: null,
}
const item = <More extends object>(id: number, more: More) =>
  ({ ...BARE, id: `0a1b2c3d-0000-4000-8000-00000000000${id}`, name: `Item ${id}`, ...more }) as Omit<typeof BARE, keyof More> & { id: string, name: string } & More
const WORK = { id: '7f000000-0000-4000-8000-000000000001', name: 'Work/Mail' }
const EMPTY = { id: '7f000000-0000-4000-8000-000000000002', name: 'Empty' }
const PASSKEY = {
  credentialId: '5b1f6c1e-0000-4000-8000-0000000000aa',
  keyType: 'public-key',
  keyAlgorithm: 'ECDSA',
  keyCurve: 'P-256',
  keyValue: 'MIGHAgEAMBMGByqGSM49',
  rpId: 'shop.example',
  userHandle: 'bWU',
  userName: 'me',
  counter: '0',
  rpName: 'Shop',
  userDisplayName: 'Me',
  discoverable: 'true',
  creationDate: '2026-01-01T10:00:00.000Z',
}
// addresses and fields in the order that a vault keeps: by the alphabet, and what is no address after them
const LOGIN = {
  uris: [
    { match: null, uri: 'androidapp://example.shop' },
    { match: 5, uri: 'https://forum.example' },
    { match: null, uri: 'pay.shop.example' },
    { match: 2, uri: 'https://shop.example/login?from=a,b' },
    { match: 3, uri: 'https://www.shop.example' },
    { match: 4, uri: 'https?://[a-z]+\\.shop\\.example/' },
    { match: null, uri: 'no address' },
  ],
  username: 'me@shop.example',
  password: ' with spaces ',
  totp: 'otpauth://totp/Shop:me?secret=GEZDGNBVGY3TQOJQ&issuer=Shop',
  httpAuthenticationEnabled: true,
  fido2Credentials: [PASSKEY],
}
const HISTORY = [{ lastUsedDate: '2026-06-01T10:00:00.000Z', password: 'the one before' }]
const SHOP = item(1, {
  name: 'Shop',
  notes: 'first line\nsecond line',
  folderId: WORK.id,
  favorite: true,
  reprompt: 1,
  passwordHistory: HISTORY,
  fields: [
    { name: 'Customer', value: '1234', type: 0, linkedId: null },
    { name: 'Newsletter', value: 'false', type: 2, linkedId: null },
    { name: 'PIN', value: '0042', type: 1, linkedId: null },
    { name: 'login_field', value: null, type: 3, linkedId: 101 },
  ],
  login: LOGIN,
})
const NOTE = item(2, { type: 2, name: 'Router', notes: 'below the stairs', secureNote: { type: 0 } })
const PARTS = { cardholderName: 'A Person', brand: 'Visa', number: '4242424242424242', expMonth: '4', expYear: '2030', code: '123' }
const CARD = item(3, {
  type: 3,
  name: 'Card',
  fields: [{ name: 'Number', value: 'of the bank', type: 0, linkedId: null }],
  card: PARTS,
})
const PERSON = item(4, {
  type: 4,
  name: 'Me',
  identity: { firstName: 'A', lastName: 'Person', address1: 'Some street 1', address2: null, ssn: '000-00-0000', username: 'me' } as Record<string, string | null>,
})
const KEY = item(5, {
  type: 5,
  name: 'Server',
  sshKey: { privateKey: '-----BEGIN\nmade up\n-----END', publicKey: 'ssh-ed25519 AAAA', keyFingerprint: 'SHA256:made/up' },
})
const PLAIN = JSON.stringify({ encrypted: false, folders: [WORK, EMPTY], items: [SHOP, NOTE, CARD, PERSON, KEY] }, null, 2)

test('everything in a file of Bitwarden comes in', async () => {
  const all = await found(PLAIN)
  expect(shows(all[SHOP.id])).toEqual({
    type: 'login',
    name: 'Shop',
    username: 'me@shop.example',
    password: ' with spaces ',
    code: 'otpauth://totp/Shop:me?secret=GEZDGNBVGY3TQOJQ&issuer=Shop',
    sites: [
      'androidapp://example.shop',
      at('https://forum.example', 'never'),
      'https://pay.shop.example',
      at('https://shop.example/login?from=a,b', 'start'),
      at('https://www.shop.example', 'exact'),
      at('https?://[a-z]+\\.shop\\.example/', 'pattern'),
    ],
    notes: 'first line\nsecond line',
    folder: 'Work/Mail',
    favourite: true,
    reprompt: true,
    lines: [
      line('Customer', '1234'),
      { ...line('Newsletter', 'false'), type: 'checkbox' },
      line('PIN', '0042', true),
      { ...line('login_field', 'password'), type: 'linked' },
      line('Website', 'no address'),
    ],
    [`passkey ${PASSKEY.credentialId}`]: PASSKEY,
    bitwarden: { passwordHistory: HISTORY, login: { httpAuthenticationEnabled: true } },
  })
  expect(all[NOTE.id], 'and what says nothing stays out').toEqual({ type: 'note', name: 'Router', notes: 'below the stairs' })
  expect(shows(all[CARD.id])).toEqual({ type: 'card', name: 'Card', parts: PARTS, lines: [line('Number', 'of the bank')] })
  expect(all[CARD.id]).toMatchObject({ 'line 0 number': line('Number', PARTS.number, true), 'line 0 expYear': line('Expiry year', '2030') })
  const { address2: _, ...parts } = PERSON.identity
  expect(shows(all[PERSON.id])).toEqual({ type: 'identity', name: 'Me', parts })
  expect(shows(all[KEY.id])).toEqual({ type: 'sshKey', name: 'Server', parts: KEY.sshKey })
  expect(all.folders, 'and a folder without an item').toEqual({ kind: 'folders', 'folder Work/Mail': true, 'folder Empty': true })
})

test('a regular expression stays as somebody typed it', async () => {
  const [shop] = await logins(JSON.stringify({ items: [item(1, { login: { uris: [{ match: 4, uri: '^shop\\.' }] } })] }))
  expect(shop).toMatchObject({ sites: [at('^shop\\.', 'pattern')] })
})

test('a rule that a later version wrote goes out as none', async () => {
  const { items } = await out(await device({ shop: { type: 'login', name: 'Shop', 'site https://shop.example': 'later' } }))
  expect(items).toMatchObject([{ login: { uris: [{ uri: 'https://shop.example', match: null }] } }])
})

test('a kind that Vault does not know comes in whole, and goes back out', async () => {
  const pass = item(6, { type: 8, name: 'Passport', passport: { surname: 'Person', passportNumber: 'X1' } })
  const all = await found(JSON.stringify({ items: [pass] }))
  expect(shows(all[pass.id])).toEqual({ type: 'passport', name: 'Passport', parts: pass.passport, bitwarden: { type: 8 } })
  expect((await out(await device(all))).items).toMatchObject([{ type: 8, name: 'Passport', passport: pass.passport, fields: [] }])
  const bank = item(7, { type: 6, bankAccount: { bankName: 'The bank', accountNumber: '1', pin: '2', iban: '3', swiftCode: '4' } })
  const parts = toEntry((await found(JSON.stringify({ items: [bank] })))[bank.id]!).parts
  expect(Object.keys(parts).filter(isSecret), 'as Bitwarden does').toEqual(['accountNumber', 'pin', 'iban', 'swiftCode'])
  expect(['swiftCode', 'driversLicense', 'iban'].map(labelOf)).toEqual(['SWIFT code', "Driver's license", 'IBAN'])
})

test('a card with nothing in it is still one, also when it goes back out', async () => {
  const all = [item(1, { type: 3, card: {} }), item(2, { type: 4, identity: {} }), item(3, { type: 6, bankAccount: {}, notes: 'closed' })]
  const inside = await found(JSON.stringify({ items: all }))
  expect(Object.values(inside).map(({ type }) => type)).toEqual(['card', 'identity', 'bankAccount'])
  expect((await out(await device(inside))).items).toMatchObject([{ type: 3, card: {} }, { type: 4, identity: {} }, { type: 6, bankAccount: {}, notes: 'closed' }])
})

test('a file of a family has shared folders, and one made by hand can lack ids and names', async () => {
  const shared = { id: 'c0000000-0000-4000-8000-000000000001', organizationId: 'a0000000-0000-4000-8000-000000000001', name: 'Home', externalId: null }
  const own = { ...item(1, { login: { username: 'me', password: 'one' } }), collectionIds: [shared.id], organizationId: shared.organizationId }
  const file = JSON.stringify({ encrypted: false, collections: [shared], items: [own] })
  const { folders, ...others } = await found(file)
  expect(Object.values(others).map(shows)).toEqual([{ type: 'login', name: 'Item 1', username: 'me', password: 'one', folder: 'Home' }])
  expect(folders).toEqual({ kind: 'folders', 'folder Home': true })
  const sorted = { ...own, folderId: '7f000000-0000-4000-8000-000000000009', collectionIds: ['c0000000-0000-4000-8000-000000000009', shared.id] }
  expect(await logins(JSON.stringify({ collections: [shared], items: [sorted] })), 'the file does not say how those others are called').toMatchObject([{ folder: 'Home' }, {}])
  const bare = [{ type: 1, login: { uris: [{ uri: 'www.shöp.example:8443/login' }], password: 'one' } }, { type: 1, login: { username: 'me', password: 'two' } }]
  expect((await logins(JSON.stringify({ items: bare }))).map(({ name }) => name)).toEqual(['shöp.example:8443', 'me'])
})

test('what another program wrote in its own way comes in as Bitwarden has it', async () => {
  const day = '2026-12-01T10:00:00'
  const odd = item(1, {
    name: 5, notes: 2026, archivedDate: 'some day',
    fields: [{ name: 'PIN', value: 1234, type: 1, linkedId: null }, { name: 'Yes', value: true, type: 2, linkedId: null }],
    passwordHistory: [{ password: 'a', lastUsedDate: null }, { password: null, lastUsedDate: `${day}Z` }, { password: 'b', lastUsedDate: day }, { password: 'c', lastUsedDate: `${day}.1234567Z` }, { password: 'd', lastUsedDate: `${day}+00:00` }],
    login: { username: 7, password: 123456, totp: null, uris: [], autofillOnPageLoad: 'true', passwordRevisionDate: day, fido2Credentials: [{ ...PASSKEY, counter: 0, discoverable: true, creationDate: day }] },
  })
  const right = new Date(day).toISOString()
  expect((await found(JSON.stringify({ items: [odd] })))[odd.id]).toEqual({
    type: 'login', name: '5', username: '7', password: '123456', notes: '2026',
    'line 00 PIN': { name: 'PIN', value: '1234', hidden: true }, 'line 00 Yes': { name: 'Yes', value: 'true', hidden: false, type: 'checkbox' },
    [`passkey ${PASSKEY.credentialId}`]: { ...PASSKEY, counter: '0', discoverable: 'true', creationDate: right },
    bitwarden: {
      passwordHistory: [{ password: 'b', lastUsedDate: right }, { password: 'c', lastUsedDate: `${day}.1234567Z` }, { password: 'd', lastUsedDate: `${day}+00:00` }],
      login: { autofillOnPageLoad: true, passwordRevisionDate: right },
    },
  })
})

test('an id of another program stands for nothing here, and one of ours comes back as it was', async () => {
  const ids = ['bitwarden', 'folders', '1', newId(), crypto.randomUUID()]
  const all = await found(JSON.stringify({ items: ids.map((id, at) => ({ ...item(at, { type: 2, notes: id }), id })) }))
  expect(Object.keys(all).filter((id) => !/^[\da-f-]{16,36}$/.test(id))).toEqual([])
  expect(Object.values(all).map(({ notes }) => notes)).toEqual(ids)
  expect(Object.entries(all).slice(3).map(([id]) => id)).toEqual(ids.slice(3))
})

test('a file that Vault cannot take says what it is', async () => {
  const own = new Uint8Array(await readFile(new URL('../../docs/example.vault', import.meta.url)))
  expect(await readExport(own)).toBe('backup')
  expect(await readExport(bytes('{"format":2,"vault":"a newer one"}\nlocked'))).toBe('backup')
  const restricted = { encrypted: true, encKeyValidation_DO_NOT_EDIT: '2.a|b|c', folders: [], items: [{ ...SHOP, name: '2.a|b|c' }] }
  expect(await readExport(bytes(JSON.stringify(restricted)))).toBe('account')
  // the first file in the ZIP of Bitwarden (libs/tools/export-vault-core/src/services of github.com/bitwarden/clients), of 1Password
  // (support.1password.com/1pux-format) and of Proton Pass (packages/pass/lib/export/archive.ts of github.com/ProtonMail/WebClients)
  for (const [first, form] of [['data.json', 'archive'], ['export.attributes', 'zip'], ['Proton Pass/data.json', 'zip']] as const) {
    const numbers = [...Array(22).fill(0xe2), first.length, 0, 0, 0] // some of them can be any bytes
    expect(await readExport(Uint8Array.of(...bytes('PK\x03\x04'), ...numbers, ...bytes(first))), first).toBe(form)
  }
  const others = {
    'nothing': '',
    'a letter': 'Dear shop,\nplease, send me "two".\n',
    'a list of people': 'Name,Email,Phone\nA Person,a@bank.example,1234\n',
    'JSON of another program': '{"version":1,"services":[]}',
    // libs/importer/src/importers/enpass and psono of github.com/bitwarden/clients
    'JSON of Enpass': '{"folders":[],"items":[{"title":"Bank","category":"login","fields":[{"label":"Password","type":"password","value":"pw"}]}]}',
    'JSON of Psono': '{"folders":[],"items":[{"type":"website_password","name":"Bank","website_password_password":"pw"}]}',
    'half a file': PLAIN.slice(0, -100),
  }
  for (const [what, text] of Object.entries(others)) await expect(readExport(bytes(text)), what).rejects.toThrow(refused('damaged'))
  const latin = Uint8Array.from('url,username,password\nhttps://shop.example,me,café', (letter) => letter.charCodeAt(0))
  await expect(readExport(latin), 'another alphabet would change a password').rejects.toThrow(refused('damaged'))
})

// CSV

const OTP = 'otpauth://totp/Shop:me?secret=GEZDGNBVGY3TQOJQ'
const LOGIN_ROW = { name: 'Shop', sites: ['https://shop.example'], username: 'me', password: 'pw' }
const NOTE_ROW = { name: 'Router', notes: 'below the stairs' }

/** How a program ends its rows, the rows, and what is in them. */
const CSV: Record<string, [end: string, rows: string[], inside: Fields[]]> = {
  // components/password_manager/core/browser/export of Chromium, on Windows. The byte order mark comes from an editor that saved it again
  'Chrome and Edge': [
    '\r\n',
    [
      '\uFEFFname,url,username,password,note',
      'shop.example,https://shop.example/login,me,"a,""b""","one\r\ntwo, three"',
      ',android://aGFzaA==@example.shop/,me,pw,',
      '',
    ],
    [
      { name: 'shop.example', sites: ['https://shop.example/login'], username: 'me', password: 'a,"b"', notes: 'one\r\ntwo, three' },
      { name: 'example.shop', sites: ['android://aGFzaA==@example.shop/'], username: 'me', password: 'pw' },
    ],
  ],
  // toolkit/components/passwordmgr/LoginExport.sys.mjs of Firefox
  'Firefox': [
    '\r\n',
    [
      '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"',
      '"https://www.shop.example","me","pw",,"https://www.shop.example","{0d0d0d0d-0000-4000-8000-000000000000}","1743265493999","1743265493999","1743265493999"',
      '"chrome://FirefoxAccounts","abc","{""version"":1}","Firefox Accounts credentials",,"{0d0d0d0d-0000-4000-8000-000000000001}","1","1","1"',
    ],
    [{ ...LOGIN_ROW, name: 'shop.example', sites: ['https://www.shop.example'] }],
  ],
  // packages/pass/lib/import/providers/safari of github.com/ProtonMail/WebClients
  'Safari': [
    '\n',
    ['Title,URL,Username,Password,Notes,OTPAuth', `shop.example (me),https://shop.example,me,pw,,${OTP}`, ''],
    [{ ...LOGIN_ROW, name: 'shop.example (me)', code: OTP }],
  ],
  // support.1password.com/export, and a sample in core/client/src/transfer/import of github.com/aliasvault/aliasvault
  '1Password': [
    '\n',
    [
      'Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes',
      `Shop,https://shop.example,me,pw,${OTP},true,false,home;food,a note`,
      'Shop,https://shop.example,you,pw,,false,true,,',
      '',
    ],
    [{ ...LOGIN_ROW, code: OTP, favourite: true, folder: 'home;food', notes: 'a note' }, { ...LOGIN_ROW, username: 'you' }],
  ],
  // libs/importer/src/importers/lastpass of github.com/bitwarden/clients. On Windows its rows end like this
  'LastPass': [
    '\r\r\n',
    [
      'url,username,password,totp,extra,name,grouping,fav',
      'https://shop.example,me,pw,GEZDGNBVGY3TQOJQ,,Shop,Home,1',
      'http://sn,,,,"NoteType:Wi-Fi Password\nSSID:home",Router,,0',
      'http://,me,pw,,,No address,,0',
    ],
    [
      { ...LOGIN_ROW, code: 'GEZDGNBVGY3TQOJQ', folder: 'Home', favourite: true },
      { name: 'Router', notes: 'NoteType:Wi-Fi Password\nSSID:home' },
      { name: 'No address', username: 'me', password: 'pw' },
    ],
  ],
  // packages/pass/lib/import/providers/lastpass/mocks of github.com/ProtonMail/WebClients: the note of a login has no quotes
  'LastPass, with notes of several lines': [
    '\n',
    [
      'url,username,password,totp,extra,name,grouping,fav',
      'https://shop.example,me,pw,,first line',
      '',
      'a "third" line,Shop,Home,1',
      'http://sn,,,,"first line',
      'second, line",Router,,0',
      ',,,,first line',
      'second line,Door,,0',
      'https://cut.off,me,pw',
      'https://shop.example,you,pw,,,Shop,,0',
      '',
    ],
    [
      { ...LOGIN_ROW, notes: 'first line\n\na "third" line', folder: 'Home', favourite: true },
      { name: 'Router', notes: 'first line\nsecond, line' },
      { name: 'Door', notes: 'first line\nsecond line' },
      { name: 'cut.off', sites: ['https://cut.off'], username: 'me', password: 'pw' },
      { ...LOGIN_ROW, username: 'you' },
    ],
  ],
  // bitwarden.com/help/condition-bitwarden-import has such a row in its sample
  'a person, where a row leaves out its empty cells': ['\n', ['name,username,password,url,notes', 'Shop,me,pw', 'Door,,1234'], [
    { name: 'Shop', username: 'me', password: 'pw' },
    { name: 'Door', password: '1234' },
  ]],
  // libs/importer/src/importers/dashlane of github.com/bitwarden/clients
  'Dashlane': [
    '\n',
    [
      'username,username2,username3,title,password,note,url,category,otpUrl',
      `me,me@shop.example,,Shop,pw,,shop.example,Home,${OTP}`,
      ',,,"with a , and a """,pw,,,,',
    ],
    [{ ...LOGIN_ROW, folder: 'Home', code: OTP, lines: [line('username2', 'me@shop.example')] }, { name: 'with a , and a "', password: 'pw' }],
  ],
  'Dashlane, its notes': ['\n', ['title,note', 'Router,below the stairs'], [NOTE_ROW]],
  // packages/pass/lib/export/csv.ts of github.com/ProtonMail/WebClients, which only lately has the column autofillUrls
  'Proton Pass': [
    '\n',
    [
      'type,name,url,autofillUrls,email,username,password,note,totp,createTime,modifyTime,vault',
      'login,Shop,https://a.example/,"[{""url"":""https://a.example/"",""mode"":0},{""url"":""https://b.example/"",""mode"":1},{""url"":""https://c.example/"",""mode"":2}]"'
      + ',me,,pw,,,1795031204,1795031204,Home',
    ],
    [{ ...LOGIN_ROW, sites: ['https://a.example/', 'https://b.example/', at('https://c.example/', 'never')], folder: 'Home' }],
  ],
  'Proton Pass, older': [
    '\r\n',
    [
      'type,name,url,email,username,password,note,totp,createTime,modifyTime,vault',
      'login,Shop,"https://a.example/1,2, https://b.example/",me@shop.example,me,pw,,,1707735320,1707735349,Home',
      'note,Router,,,,,below the stairs,,1706621831,1707735222,Home',
    ],
    [
      { ...LOGIN_ROW, sites: ['https://a.example/1,2', 'https://b.example/'], folder: 'Home', lines: [line('email', 'me@shop.example')] },
      { ...NOTE_ROW, folder: 'Home' },
    ],
  ],
  // src/format/CsvExporter.cpp of github.com/keepassxreboot/keepassxc
  'KeePassXC': [
    '\n',
    [
      '"Group","Title","Username","Password","URL","Notes","TOTP","Icon","Last Modified","Created"',
      `"Root/Home","Shop","me","pw","https://shop.example","","${OTP}","42","2026-11-20T10:10:43Z","2026-11-20T10:09:59Z"`,
      '',
    ],
    [{ ...LOGIN_ROW, code: OTP, folder: 'Root/Home' }],
  ],
}

for (const [program, [end, rows, inside]] of Object.entries(CSV)) {
  test(`the list of ${program}`, async () => expect(await logins(rows.join(end))).toEqual(inside))
}

test('the list of Bitwarden is refused for what it lacks, and no other file', async () => {
  // libs/tools/export-vault-core/src/services of github.com/bitwarden/clients, for a person and for an organization
  for (const head of ['folder,favorite,type,name,notes,fields,reprompt,archivedDate', 'collections,type,name,notes,fields,reprompt,archivedDate']) {
    const list = `${head},login_uri,login_username,login_password,login_totp\r\n,,login,Shop,,,0,,https://shop.example,me,pw,`
    for (const mark of ['', '\ufeff']) expect(await readExport(bytes(mark + list))).toBe('list')
  }
  for (const file of [PLAIN, JSON.stringify({ items: [item(1, { notes: 'login_uri' })] }), 'name,password\nlogin_uri,pw']) expect(await readExport(bytes(file))).toBeTypeOf('object')
})

test('what stands in a column or an address that nobody knows is kept as a line', async () => {
  expect(await logins('name,password,url,Security Question,\nShop,pw,"https://sh op.example",First pet?,beyond\n')).toEqual([
    { name: 'Shop', password: 'pw', lines: [line('', 'beyond', true), line('security question', 'First pet?', true), line('Website', 'https://sh op.example')] },
  ])
})

test('nobody can bring a login to another site with a comma in a link', async () => {
  for (const address of [
    'https://bank.example/login?from=,https://other.example',
    'https://bank.example/,https://other.example',
    'https://bank.example#,https://other.example',
    // the host is behind the name
    'https://other.example,x@bank.example/login',
  ]) {
    const { sites, lines } = toEntry(Object.values(await found(`url,username,password\n"${address}",me,pw`))[0]!)
    expect([sites, lines]).toEqual([[{ address }], []])
  }
})

test('an address can have another one inside', async () => {
  const link = 'shop.example/login?next=https://shop.example/'
  expect(await logins(`url,username,password\n${link},me,pw`)).toEqual([{ name: 'shop.example', username: 'me', password: 'pw', sites: [`https://${link}`] }])
})

test('an address of something at home is one on http, where it has no certificate', async () => {
  const kept = async (address: string) => (await logins(`url,username,password\n${address},me,pw`))[0]!.sites
  for (const address of [
    '192.168.1.10:8080/login', '10.0.0.1', '127.0.0.1:3000', '169.254.1.1', '172.31.0.1', '[fd00::1]', '[fe80::1]/a', '[::1]:8080',
    'router', 'localhost:3000', 'printer.local/admin', 'NAS.home.arpa',
  ]) expect(await kept(address)).toEqual([`http://${address}`])
  for (const address of [
    // these belong to somebody on the internet
    '198.51.100.7', '172.32.0.1', '[2001:db8::1]:8080', '10.shop.example', 'local.shop.example', 'shop.example:8080', 'shop.example/192.168.1.10',
    'www.com', 'shop。example', '134744072',
    // and this one to a company, where it has a certificate
    'mail.corp.internal',
  ]) expect(await kept(address)).toEqual([`https://${address}`])
  expect(await kept('https://192.168.1.10'), 'somebody wrote it whole').toEqual(['https://192.168.1.10'])
})

test('an address is one in every browser or in none', async () => {
  // Chrome takes the first two, Safari and Node the second, all of them take the third for the host `shop`, and none takes the last
  for (const address of ['https://sh op.example', 'https://.*\\.shop\\.example/.*', 'https://shop\\.example/.*', 'https://shop.example:99999']) {
    expect(await logins(`url,username,password\n${address},me,pw`)).toEqual([{ name: 'me', username: 'me', password: 'pw', lines: [line('Website', address)] }])
  }
})

test('a quote that nobody closed or doubled loses no letter', async () => {
  const [head] = CSV.LastPass![1]
  expect(await logins([head, 'https://shop.example,me,p"w,,"a" b,Shop,,0', 'https://shop.example,you,"open,,,Shop,,0'].join('\n'))).toEqual([
    { ...LOGIN_ROW, password: 'p"w', notes: '"a" b' },
    { ...LOGIN_ROW, username: 'you', password: '"open' },
  ])
})

// importing twice

const rows = (...all: string[]) => ['name,url,username,password', ...all].join('\n')
const [FIRST, SECOND, BANK] = ['Shop,https://shop.example,me,one', 'Shop,https://shop.example,me,two', 'Bank,https://bank.example,me,three'] as const

test('a login is found again, and two with one site and username stay two', async () => {
  const all = await found(rows(FIRST, SECOND, BANK))
  const [, , bank] = Object.keys(all)
  expect(Object.values(all).map(({ password }) => password)).toEqual(['one', 'two', 'three'])
  const ids = ['a4d0cf717edaa673', '00f0a166b90fb3ca', '532e1d4fa16e897d']
  expect(Object.keys(all), 'the same in every later version, or an import would double each login').toEqual(ids)
  expect(await found(rows(BANK, SECOND, FIRST)), 'in any order').toEqual(all)
  expect(Object.keys(await found(rows(BANK.replace('three', 'new')))), 'with a new password').toEqual([bank])
  expect(Object.keys(await found(rows(BANK, BANK))), 'the same row twice is one login').toEqual([bank])
})

test('importing again changes nothing, and a week later only what is new comes in', async () => {
  const [bank] = Object.keys(await found(rows(BANK)))
  for (const [file, id, later] of [
    [PLAIN, SHOP.id, PLAIN.replace(LOGIN.password, 'new')],
    [rows(FIRST, SECOND, BANK), bank!, rows(FIRST, SECOND, BANK.replace('three', 'new'))],
  ] as const) {
    const one = await device(await found(file))
    await one.set(id, { password: 'changed here', name: 'Mine' })
    const before = await one.backup()
    await one.add(await found(file))
    expect(await one.backup()).toBe(before)
    await one.add(await found(later))
    expect((await one.list()).find((login) => login.id === id)!.fields).toMatchObject({ name: 'Mine', password: 'new' })
  }
})

test('a line and a part of a card are found again, whatever came or went beside them', async () => {
  const bank = (...lines: [name: string, value: string][]) => item(1, { fields: lines.map(([name, value]) => ({ name, value, type: 0, linkedId: null })) })
  const file = (...items: object[]) => found(JSON.stringify({ items }))
  const card = (more: object) => ({ ...CARD, fields: [], card: { number: '4242', ...more } })
  const one = await device(await file(bank(['Code', 'first'], ['Code', 'second'], ['PIN', '1111']), card({})))
  const [login] = await one.list()
  const pin = Object.keys(login!.fields).find((name) => name.startsWith('line') && name.endsWith('PIN'))!
  await one.set(login!.id, { [pin]: line('PIN', '2222'), [`line ${newLineId()}`]: line('A line of mine', 'x') })
  await one.add(await file(bank(['Code', 'first'], ['Code', 'second'], ['Customer', '77'], ['PIN', '1111']), card({ brand: 'Visa' })))
  await one.add(await file(bank(['Code', 'first'], ['Customer', '78']), card({ number: '5555' })))
  const [login2, card2] = (await one.list()).map(({ fields }) => shows(fields))
  expect(login2!.lines).toEqual([line('Code', 'first'), line('Customer', '78'), line('PIN', '2222'), line('Code', 'second'), line('A line of mine', 'x')])
  expect(card2!.parts).toEqual({ brand: 'Visa', number: '5555' })
  expect((await out(one)).items[1]).toMatchObject({ type: 3, card: { brand: 'Visa', number: '5555' }, fields: [] })
})

// and back out

type Item = Record<string, unknown> & { id: string }
const out = async (one: Awaited<ReturnType<typeof device>>): Promise<{ folders: { id: string, name: string }[], items: Item[] }> =>
  JSON.parse(toBitwarden(await one.list(), await one.folders()))

test('what came from Bitwarden goes back as it was', async () => {
  const one = await device(await found(PLAIN))
  const { folders, items } = await out(one)
  expect(folders).toEqual([EMPTY, WORK].map(({ name }) => ({ id: expect.stringMatching(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/), name })))
  const says = (item: object) => JSON.parse(JSON.stringify(item, (_, value) => (value === null || value === 0 || value?.length === 0 ? undefined : value)))
  for (const before of [SHOP, NOTE, CARD, PERSON, KEY]) {
    const { creationDate: _, revisionDate: __, ...rest } = before
    const uris = LOGIN.uris.map(({ uri, match }) => ({ uri: uri.replace(/^pay/, 'https://pay'), match }))
    const expected = { ...rest, folderId: rest.folderId && folders[1]!.id, ...(before === SHOP && { login: { ...LOGIN, uris } }) }
    expect(says(items.find(({ id }) => id === before.id)!)).toEqual(says(expected))
  }
  expect(await found(toBitwarden(await one.list(), await one.folders())), 'and in again').toEqual(await found(PLAIN))
})

test('a passkey that counted goes on above all that a website has seen of it here, and that file changes nothing here', async () => {
  const one = await device(await found(JSON.stringify({ items: [{ ...SHOP, login: { ...LOGIN, fido2Credentials: [{ ...PASSKEY, counter: '7' }] } }] })))
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_999)
  const file = toBitwarden(await one.list(), await one.folders())
  clock.mockRestore()
  expect(JSON.parse(file).items).toMatchObject([{ login: { fido2Credentials: [{ ...PASSKEY, counter: '1800000000' }] } }])
  const before = await one.backup()
  await one.add(await found(file))
  expect(await one.backup()).toBe(before)
})

test('what was made or changed here goes out whole', async () => {
  const one = await device(await found(PLAIN))
  const lines = [line('Website', 'of my own'), line('PIN', '1', true)].map((line, at) => ({ id: `${at}`, ...line }))
  const [own, empty, gone] = [newId(), newId(), newId()]
  await one.set(own, toFields({ name: 'Own', username: 'me', sites: [{ address: 'https://own.example' }], lines }))
  await one.set(empty, toFields({ type: 'login', name: 'Nothing yet' }))
  await one.set(gone, { name: 'Gone', password: 'old' })
  await one.remove(gone)
  await one.set(CARD.id, { 'line 0 brand': null, 'line 0 expYear': line('Valid until', '2034') })
  await one.set(SHOP.id, { 'line 00 Newsletter': line('Newsletter', 'on Fridays'), reprompt: null, 'site https://forum.example': true })
  await one.set(KEY.id, { 'line 0 privateKey': null })
  const items = Object.fromEntries((await out(one)).items.map((item) => [item.id, item]))
  expect(items[gone]).toBeUndefined()
  expect(items[own]).toMatchObject({
    type: 1,
    fields: [{ name: 'Website', value: 'of my own', type: 0 }, { name: 'PIN', value: '1', type: 1 }],
    login: { username: 'me', password: null, uris: [{ uri: 'https://own.example', match: null }] },
  })
  expect(items[empty]).toMatchObject({ type: 1, name: 'Nothing yet' })
  const { brand: _, ...others } = PARTS
  expect(items[CARD.id]).toMatchObject({ type: 3, card: { ...others, expYear: '2034' }, fields: [{ name: 'Number', value: 'of the bank', type: 0 }] })
  expect(items[CARD.id]!.card).not.toHaveProperty('brand')
  expect(items[SHOP.id]!.fields).toContainEqual({ name: 'Newsletter', value: 'on Fridays', type: 0 })
  expect(items[SHOP.id]).toMatchObject({ reprompt: 0, login: { uris: expect.arrayContaining([{ uri: 'https://forum.example', match: null }]) } })
  expect(items[KEY.id]).toMatchObject({ type: 2, fields: [{ name: 'Fingerprint', type: 0 }, { name: 'Public key', value: 'ssh-ed25519 AAAA', type: 0 }] })
})
