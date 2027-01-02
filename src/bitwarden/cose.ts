// New accounts at Bitwarden have most things locked in the form of COSE (RFC 9052), which is written in CBOR (RFC 8949). Here is as much of both as is in them
import { type Bytes, encode, join, random } from '../vault/file'

const unknown = (): never => {
  throw new Error('a form that is not known here')
}

/** A number in 8 bytes. */
export const long = (number: number) => {
  const bytes = new Uint8Array(8)
  new DataView(bytes.buffer).setBigUint64(0, BigInt(number))
  return bytes
}

/** What the numbers 20 to 22 stand for there. */
const WORDS = [false, true, null]

/**
 * A map comes as an object when all its names are text, and else as a `Map`. Any other form is refused, so that whatever comes in can go back out and says the
 * same.
 */
export const fromCbor = (bytes: Bytes): any => {
  let at = 0
  const take = (length: number) => bytes.slice(at, (at += length))
  const next = (): unknown => {
    const [first = unknown()] = take(1)
    const [kind, short] = [first >> 5, first & 31]
    if (kind === 7) return short > 19 && short < 23 ? WORDS[short - 20] : unknown()
    const count = short < 24 ? short : short < 28 ? take(2 ** (short - 24)).reduce((all, byte) => all * 256 + byte, 0) : unknown()
    if (kind > 5 || !Number.isSafeInteger(count)) unknown()
    if (kind === 0) return count
    if (kind === 1) return -1 - count
    if (kind === 2) return take(count)
    if (kind === 3) return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(take(count))
    if (kind === 4) return Array.from({ length: count }, next)
    const all = Array.from({ length: count }, () => [next(), next()] as const)
    return all.every(([name]) => typeof name === 'string') ? Object.fromEntries(all) : new Map(all)
  }
  const value = next()
  return at === bytes.length ? value : unknown()
}

const start = (kind: number, count: number) => {
  const size = [0, 1, 2, 3].find((power) => count < 256 ** 2 ** power)!
  return count < 24 ? [(kind << 5) | count] : [(kind << 5) | (24 + size), ...long(count).subarray(8 - 2 ** size)]
}
const write = (value: unknown): number[] => {
  if (WORDS.includes(value as null)) return [0xf4 + WORDS.indexOf(value as null)]
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value < 0 ? start(1, -1 - value) : start(0, value)
  if (value instanceof Uint8Array) return [...start(2, value.length), ...value]
  if (typeof value === 'string') return [...start(3, encode(value).length), ...encode(value)]
  if (Array.isArray(value)) return [...start(4, value.length), ...value.flatMap(write)]
  if (typeof value !== 'object') return unknown()
  const all = (value instanceof Map ? [...value] : Object.entries(value!)).filter(([, one]) => one !== undefined)
  return [...start(5, all.length), ...all.flat().flatMap(write)]
}
/** A name with nothing behind it is left out, as in JSON. */
export const toCbor = (value: unknown) => Uint8Array.from(write(value))

/** Fills up to that size, with at least one byte. Each of them says how many they are. */
export const pad = (bytes: Bytes, size: number) => {
  const count = Math.max(size - bytes.length, 1)
  return join(bytes, new Uint8Array(count).fill(count))
}
const unpad = (bytes: Bytes) => {
  const count = bytes.at(-1)
  return count && count <= bytes.length ? bytes.slice(0, -count) : unknown()
}

/** What one key does. `beside` stays readable, but nothing opens once it was changed. */
export type Cipher = {
  id: string
  algorithm: number
  /** Of its `iv`. */
  length: number
  run: (use: 'encrypt' | 'decrypt', iv: Bytes, bytes: Bytes, beside: Bytes) => Promise<Bytes>
}

export type Kind = 'text' | 'item' | 'key'
/** What can be locked, what stands beside it, and how much of its length is hidden. */
const KINDS: Record<Kind, { type: string, more: [name: number, value: number][], size?: (length: number) => number }> = {
  text: { type: 'application/x.bitwarden.utf8-padded', more: [], size: (length) => length - (length % 32) + 32 },
  item: { type: 'application/x.bitwarden.cbor-padded', more: [[-80002, 2], [-80001, 1]], size: () => 64 },
  key: { type: 'application/x.bitwarden.legacy-key', more: [] },
}
/** A key that is not filled up (RFC 9052 has this number for it). Bitwarden's programs open it as well, and may lock so after February 2027. */
const BARE_KEY = 101
const besideOf = (about: Bytes) => toCbor(['Encrypt0', about, new Uint8Array()])

export const makeBox = async (bytes: Bytes, kind: Kind, { id, algorithm, length, run }: Cipher) => {
  const { type, more, size } = KINDS[kind]
  const about = toCbor(new Map<number, unknown>([[1, algorithm], [3, type], [4, Uint8Array.fromHex(id)], ...more]))
  const iv = random(length)
  return toCbor([about, new Map([[5, iv]]), await run('encrypt', iv, size ? pad(bytes, size(bytes.length)) : bytes, besideOf(about))])
}
/** Opens only what was locked as that `kind`, or a text that somebody knows could stand in the place of a key. */
export const openBox = async (box: Bytes, kind: Kind, { id, algorithm, run }: Cipher) => {
  const [about, open, locked] = fromCbor(box)
  const says = fromCbor(about)
  if (says.get(1) !== algorithm || says.get(4).toHex() !== id) throw new Error('locked with another key')
  const { type, more, size } = KINDS[kind]
  const isBare = kind === 'key' && says.get(3) === BARE_KEY
  if ((!isBare && says.get(3) !== type) || more.some(([name, value]) => (says.get(name) ?? value) !== value)) unknown()
  const bytes = await run('decrypt', open.get(5), locked, besideOf(about))
  return isBare ? pad(bytes, 65) : size ? unpad(bytes) : bytes
}

const gcm = async (secret: Bytes, use: 'encrypt' | 'decrypt', iv: Bytes, bytes: Bytes, additionalData: Bytes) => {
  const key = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, [use])
  return new Uint8Array(await crypto.subtle[use]({ name: 'AES-GCM', iv, additionalData }, key, bytes))
}
/** The same with another key for each `iv`: https://c2sp.org/XAES-256-GCM */
export const xaes: typeof gcm = async (secret, use, iv, bytes, beside) => {
  const key = await crypto.subtle.importKey('raw', secret, 'AES-CBC', false, ['encrypt'])
  // a single block. WebCrypto has no other way to it
  const block = async (one: Bytes) => new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: new Uint8Array(16) }, key, one), 0, 16)
  const first = await block(new Uint8Array(16))
  const mask = first.map((byte, at) => (byte << 1) | ((first[at + 1] ?? 0) >> 7))
  if (first[0]! > 127) mask[15]! ^= 0x87
  const half = (count: number) => block(Uint8Array.from([0, count, 0x58, 0, ...iv.subarray(0, 12)], (byte, at) => byte ^ mask[at]!))
  return gcm(join(await half(1), await half(2)), use, iv.subarray(12), bytes, beside)
}

/** The numbers of both there. */
export const [GCM, XAES] = [3, -70010]
const CIPHERS = { [GCM]: { length: 12, run: gcm }, [XAES]: { length: 24, run: xaes } }

/** A key that says itself what it is for. It is never as long as an old one, which has 64 bytes. */
export const makeKey = (algorithm: number, uses: number[]) =>
  pad(toCbor(new Map<number, unknown>([[1, 4], [2, random(16)], [3, algorithm], [4, uses], [-1, random(32)]])), 65)
export const cipherOf = (key: Bytes): Cipher => {
  const says = fromCbor(unpad(key))
  const [id, algorithm, secret] = [says.get(2), says.get(3), says.get(-1)]
  const { length, run } = CIPHERS[algorithm] ?? unknown()
  if (says.get(1) !== 4 || id.length !== 16 || secret.length !== 32) unknown()
  return { id: id.toHex(), algorithm, length, run: (...all) => run(secret, ...all) }
}
