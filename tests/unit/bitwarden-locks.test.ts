import { expect, test, vi } from 'vitest'

import { cipherOf, fromCbor, makeKey, toCbor, xaes } from '../../src/bitwarden/cose'
import { type Key, keyOf, mainKey, seal, unseal } from '../../src/bitwarden/locks'
import { type Bytes, encode, random } from '../../src/vault/file'

// Bitwarden's own module (@bitwarden/sdk-internal 0.2.0-main.1277) makes and opens each of these. All is made up, and every byte that is random elsewhere is 1
// where the first ones were asked for, 2 where the next ones were, and so on
const WHO = ['a made up password', 'someone@example.org'] as const
const ITEM_KEY = '404142434445464748494a4b4c4d4e4f505152535455565758595a5b5c5d5e5f606162636465666768696a6b6c6d6e6f707172737475767778797a7b7c7d7e7f'
const OLD = {
  slow: { kdfType: 0, iterations: 600_000 },
  key: '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f',
  id: 'ac4ecffb2e087a59180d1dd19950b8e9',
  locked: '2.AQEBAQEBAQEBAQEBAQEBAQ==|yjdbVUQczATkw063OSMLIxsbLJDXPD+fmOWbG/2GabeYQGdn48kWYgWdpeKX53jDsLhjYctbVTvUt6J+665ppYlns/BWQdiRpu5E+CVfqrQ=|ULqzZ1U1NJJNxAuhwrWQAa0fQm1m5yhYwbQZmZJYcOg=',
  itemKey: '2.AQEBAQEBAQEBAQEBAQEBAQ==|z8bbE36RpJtRsxvOGnsPDyQyMLZzpxJj3NH5gYxVe08EXb0SIfMhshk3Xu0S3Kq1CGcUck/J52Vudb3KnW+zfsayiZ48a3KD+N+/jDmIaQc=|uvsNcff+v72+TkeYBE31ehluyRQN3/7xgYcy/t9HXLY=',
}
const NEW = {
  slow: { kdfType: 1, iterations: 6, memory: 32, parallelism: 4 },
  key: 'a501040250101112131415161718191a1b1c1d1e1f033a00011179048403040506205820202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f01',
  id: '101112131415161718191a1b1c1d1e1f',
  locked: '2.AQEBAQEBAQEBAQEBAQEBAQ==|wlqkFYmUJSY0BNi54rZGF/CPTGtFC7BVW+CyRIUoerY0cKMazxpENtJ0/kiUqtAMNmtwwKNnmz8myHYflFroHMzdE4efG+qMHOba2Lt3WoU=|y9K1wC3fYuGYmQukVexZK1s0d8RilKGk7Y2OO9sEq/E=',
  itemKey: '7.g1g+owE6AAEReQN4ImFwcGxpY2F0aW9uL3guYml0d2FyZGVuLmxlZ2FjeS1rZXkEUBAREhMUFRYXGBkaGxwdHh+hBVgYAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDWFCgErL8nu7HNNAR0nw3qoMdPIlG8YmysI8NupFSVHbHCpzycHqMFexk0rbt2rD4d/2h2SuXueNbmzhKwfl+tJ+0/4cHailCdjmhabQrihOHqQ==',
  folder: '7.g1g/owE6AAEReQN4I2FwcGxpY2F0aW9uL3guYml0d2FyZGVuLnV0ZjgtcGFkZGVkBFAQERITFBUWFxgZGhscHR4foQVYGAICAgICAgICAgICAgICAgICAgICAgICAlgwOyoVjiVkzJmarOJvhFKv7ENxvjTZVzfzlQmNhMgudj7pMlP8Ki0DDTGfohn53cjP',
}
/** The same word under the key of an item: as it is locked now, and as it may be from 2027 on. */
const NAME = '2.AgICAgICAgICAgICAgICAg==|JFgbIT6t4RaTHPPK7C0TsA==|lDkLUv9+yAl0TGcJhCMdWRK+r/fH31P5Hq40y1163ao='
const LATER = '7.g1g/owE6AAERegN4I2FwcGxpY2F0aW9uL3guYml0d2FyZGVuLnV0ZjgtcGFkZGVkBFAOVfnH4nHH2etQdkBYQxMEoQVQAQEBAQEBAQEBAQEBAQEBAVhQs/sQRxJafQnOSn2U1g0wLOpR6rurPTbTBqz9LTdSKU2pls4tRyx5/ZRoZH3ca8YZ4p0ABoHtpDNbeUu/rXuhhZZ1XdN3qhAfn5p9xv1mTMY='
const CONTENT = {
  name: 'Example',
  notes: null,
  typeData: {
    type: 'login', username: 'someone', password: 'made up', passwordRevisionDate: null, uris: [{ uri: 'https://example.org/sign-in', match: null }], totp: null, autofillOnPageLoad: null,
    httpAuthenticationEnabled: false,
  },
}
const SEALED = JSON.stringify({
  format_version: 1,
  wrapped_cek: '2.AwMDAwMDAwMDAwMDAwMDAw==|43iGbpQRvzNCb0pOkm7md3D5PJWxLNGAGepSNFpltvoO3QnVzI1DoYvb5uzm/qvvfnOA8NJ+F6YUqMK5y4HxAIebI7sgQOnaH5YsZ8ml13s=|CnbLfVmDMUkbbr09kghxhZkB5A55Fqhe7e5NkSiB75Q=',
  envelope: 'g1hHpQEDA3gjYXBwbGljYXRpb24veC5iaXR3YXJkZW4uY2Jvci1wYWRkZWQEUAEBAQEBAQEBAQEBAQEBAQE6AAE4gQI6AAE4gAGhBUwEBAQEBAQEBAQEBARY66Yrp2uMOPk18z/mh9Usd9J+3K1q5kX6FtulfaGq1nm1V9tYTrkWYa9mvd9FhRqNncACacaDZHSRR1pC+UUumaBjPVHdZ9p7bnFIvItEQEBi16pMn/8wPCT8p06I+3Kj49b9WGpTonraNPRZq0mkvB9lUHWVJaSYXjsweht9/KHfHGCZDONqMbybcoycpMffy/lfRctajBs77E/BXGeLR03gQtfZaiB92/3eIzmBICjJJJvRZNgb5beSL4M4eKGFeFiKKvmX6/jBOU9k1U+1iLTunzgexSmHgn9ZfeKrGfpVd2adv8I5FytVkbo=',
})
/** The key of that item's content in the other form that their module opens. */
const BARE = '7.g1gcowE6AAERegMYZQRQDlX5x+Jxx9nrUHZAWEMTBKEFUAUFBQUFBQUFBQUFBQUFBQVYYMVwByLI0CKZbgnBR6IQqbo3p4aVMjepqFI3qjYfnthQtij83ZZyDpnGhF/hkMrsNt9QCzOWqcoSzLGFhty/ZIR4PgdyzDu5THitMxDprifz83rm8IoOm7Q05MyMXyXCkQ=='

const text = (bytes: Bytes) => new TextDecoder().decode(bytes)
const keyIn = (hex: string) => keyOf(Uint8Array.fromHex(hex))
/** What comes of some work where the first random bytes all are that number, the next ones one more, and so on. */
const made = async (number: number, work: () => Promise<string>) => {
  const random = vi.spyOn(crypto, 'getRandomValues').mockImplementation((bytes) => (bytes as unknown as Uint8Array).fill(number++) as never)
  return work().finally(() => random.mockRestore())
}

test('both kinds of accounts open, and what is locked for them is what Bitwarden locks', async () => {
  const item = await keyIn(ITEM_KEY)
  for (const { slow, key, id, locked, itemKey, folder } of [{ ...OLD, folder: undefined }, NEW]) {
    const main = await mainKey(...WHO, slow)
    expect((await main.open(locked, 'key')).toHex()).toBe(key)
    const account = await keyIn(key)
    expect(account.id).toBe(id)
    expect((await account.open(itemKey, 'key')).toHex()).toBe(ITEM_KEY)
    expect(await made(1, () => main.lock(Uint8Array.fromHex(key)))).toBe(locked)
    expect(await made(folder ? 3 : 1, () => account.lock(Uint8Array.fromHex(ITEM_KEY)))).toBe(itemKey)
    if (!folder) continue
    expect(text(await account.open(folder))).toBe('Example')
    expect(await made(2, () => account.lock('Example'))).toBe(folder)
  }
  expect([text(await item.open(NAME)), text(await item.open(LATER))]).toEqual(['Example', 'Example'])
  expect(await made(2, () => item.lock('Example'))).toBe(NAME)
  for (const own of [{}, { wrapped_cek: BARE }]) expect(await unseal(JSON.stringify({ ...JSON.parse(SEALED), ...own }), item)).toEqual(CONTENT)
  expect(await made(1, () => seal(CONTENT, item))).toBe(SEALED)
})

test('half of all keys need one more step, and the standard has an example of both halves', async () => {
  const [iv, plain] = [encode('ABCDEFGHIJKLMNOPQRSTUVWX'), encode('XAES-256-GCM')]
  for (const [byte, beside, locked] of [
    [1, '', 'ce546ef63c9cc60765923609b33a9a1974e96e52daf2fcf7075e2271'],
    [3, 'c2sp.org/XAES-256-GCM', '986ec1832593df5443a179437fd083bf3fdb41abd740a21f71eb769d'],
  ] as const) {
    const key = new Uint8Array(32).fill(byte)
    expect((await xaes(key, 'encrypt', iv, plain, encode(beside))).toHex()).toBe(locked)
    expect(text(await xaes(key, 'decrypt', iv, Uint8Array.fromHex(locked), encode(beside)))).toBe('XAES-256-GCM')
  }
})

test('texts of any length open again, and say less of it than an old lock does', async () => {
  const account = await keyIn(NEW.key)
  const sizes = new Set<number>()
  for (let length = 0; length < 100; length += 1) {
    const locked = await account.lock('é'.repeat(length))
    expect(text(await account.open(locked))).toBe('é'.repeat(length))
    sizes.add(locked.length)
    const item = await keyOf(random(64))
    expect(await unseal(await seal({ name: 'x'.repeat(length) }, item), item)).toEqual({ name: 'x'.repeat(length) })
  }
  expect(sizes.size).toBe(7)
})

test('nothing opens that was changed, or locked with another key', async () => {
  const [old, now, item] = [await keyIn(OLD.key), await keyIn(NEW.key), await keyIn(ITEM_KEY)]
  const others = [await keyOf(random(64)), await keyOf(makeKey(-70010, [3, 4, 5, 6]))]
  const opens = (key: Key, locked: string) => Promise.any([key.open(locked), key.open(locked, 'key')]).then(() => true, () => false)
  for (const [key, locked] of [[old, OLD.itemKey], [now, NEW.itemKey], [now, NEW.folder], [item, NAME], [item, LATER], [item, BARE]] as const) {
    expect(await opens(key, locked)).toBe(true)
    for (const other of [...others, old, now, item].filter((one) => one !== key)) expect(await opens(other, locked)).toBe(false)
    const [kind, body] = [locked.slice(0, 2), locked.slice(2)]
    for (let at = 3; at < body.length - 3; at += 11) {
      const changed = `${body.slice(0, at)}${body[at] === 'A' ? 'B' : 'A'}${body.slice(at + 1)}`
      expect(await opens(key, kind + changed), `${locked} at ${at}`).toBe(false)
    }
  }
  await expect(unseal(SEALED, others[0]!)).rejects.toThrow()
})

test('a text that somebody knows never stands for a key, nor a key for a text', async () => {
  const words = 'the name of a folder that somebody else has thought of, 64 long.'
  for (const [key, locked] of [[await keyIn(NEW.key), NEW.itemKey], [await keyIn(ITEM_KEY), BARE]] as const) {
    await key.open(locked, 'key')
    for (const kind of ['text', 'item'] as const) await expect(key.open(locked, kind)).rejects.toThrow()
  }
  const account = await keyIn(NEW.key)
  const name = await account.lock(words)
  expect(text(await account.open(name))).toBe(words)
  for (const kind of ['key', 'item'] as const) await expect(account.open(name, kind)).rejects.toThrow()
})

test('a key or an item in a form that is not known is refused, and not guessed', async () => {
  for (const key of [random(32), random(65), makeKey(3, [4]), makeKey(-70000, [3, 4, 5, 6])]) await expect(keyOf(key)).rejects.toThrow()
  const named = fromCbor(makeKey(-70010, [3]).slice(0, -1))
  for (const [name, value] of [[1, 2], [2, random(15)], [-1, random(31)]] as const) {
    const bytes = toCbor(new Map(named).set(name, value))
    await expect(keyOf(new Uint8Array([...bytes, 1]))).rejects.toThrow()
  }

  /** A content that is locked as it should be, and says something else of itself. */
  const box = async (about: [number, unknown][], content: unknown = { version: '1', content: {} }) => {
    const own = makeKey(3, [4])
    const cipher = cipherOf(own)
    const head = toCbor(new Map<number, unknown>([[1, 3], [3, 'application/x.bitwarden.cbor-padded'], [4, Uint8Array.fromHex(cipher.id)], ...about]))
    const iv = random(12)
    const locked = await cipher.run('encrypt', iv, new Uint8Array([...toCbor(content), 1]), toCbor(['Encrypt0', head, new Uint8Array()]))
    return { format_version: 1, wrapped_cek: await item.lock(own), envelope: toCbor([head, new Map([[5, iv]]), locked]).toBase64() }
  }
  const item = await keyOf(random(64))
  const open = (all: object) => unseal(JSON.stringify(all), item)
  // an item says what it is since a while, and not every one does
  for (const about of [[], [[-80002, 2], [-80001, 1]]] as [number, unknown][][]) expect(await open(await box(about))).toEqual({})
  for (const wrong of [
    await box([[-80002, 1], [-80001, 1]]), await box([[-80002, 2], [-80001, 2]]), await box([[3, 'application/x.bitwarden.other']]), await box([[3, undefined]]), await box([[1, -70010]]),
    { ...(await box([])), format_version: 2 }, await box([], { version: '2', content: {} }), {},
  ]) await expect(open(wrong), JSON.stringify(wrong)).rejects.toThrow()
})

test('what was read can be written again and says the same, and all else is refused', () => {
  const all = { text: '\ufeffé', numbers: [0, 23, 24, 255, 256, 65_536, 2 ** 32, 2 ** 53 - 1, -1, -70_010], yes: true, no: false, nothing: null, bytes: random(300), empty: [{}, [], ''], other: new Map<unknown, unknown>([[1, 'a'], ['b', -1]]) }
  expect(fromCbor(toCbor(all))).toEqual(all)
  expect(fromCbor(toCbor({ a: undefined, b: 1 }))).toEqual({ b: 1 })
  for (const value of [0.5, 2 ** 53, () => {}, [undefined]]) expect(() => toCbor(value)).toThrow()
  // no value, half a number, a tag, lists, maps, bytes and text without an end, too high a number, and too much or too little of it
  for (const bytes of ['f7', 'f93800', 'c000', '9fff', 'bfff', '5f4101ff', '7f6161ff', '1bffffffffffffffff', '1c', '0000', '19', '4201', '8200', '61ff', '']) expect(() => fromCbor(Uint8Array.fromHex(bytes)), bytes).toThrow()
})
