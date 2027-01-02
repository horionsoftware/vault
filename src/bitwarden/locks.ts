// The locks of a Bitwarden account and of its exports, as https://bitwarden.com/help/bitwarden-security-white-paper/ describes them
import { argon2idAsync } from '@noble/hashes/argon2.js'

import { type Bytes, encode, join, random } from '../vault/file'
import { type Cipher, cipherOf, fromCbor, GCM, type Kind, long, makeBox, makeKey, openBox, toCbor, XAES } from './cose'

/** How slow a main password is on purpose: one of two ways, and a person chooses the numbers. */
export type Slow = { kdfType: number, iterations: number, memory?: number | null, parallelism?: number | null }

/** `open` throws when the text was changed, or locked with another key. */
export type Key = {
  /** What Bitwarden calls it. */
  id: string
  /** The one of an account since November 2026, where each item is one sealed piece. */
  isNew: boolean
  open: (locked: string, kind?: Kind) => Promise<Bytes>
  /** A text, or the bytes of another key. */
  lock: (what: string | Bytes) => Promise<string>
  /** 64 bytes, always the same for that text, which nobody finds out without this key. */
  derive: (text: string) => Promise<Bytes>
}

const deriver = (bytes: Bytes) => async (text: string) => {
  const key = await crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encode(text)))
}
/** With a mark at its start, if it has one: whatever was locked comes back letter by letter. */
export const textIn = (bytes: Bytes) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)

const boxIn = (locked: string) => Uint8Array.fromBase64(locked.replace(/^7\./, ''))

/** AES-256 in CBC mode with the first 32 bytes, and an HMAC over that with the other 32. */
const oldKey = async (bytes: Bytes): Promise<Key> => {
  const cipher = await crypto.subtle.importKey('raw', bytes.subarray(0, 32), 'AES-CBC', false, ['encrypt', 'decrypt'])
  const seal = await crypto.subtle.importKey('raw', bytes.subarray(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
  // its sum in the form of RFC 9679
  const id = new Uint8Array(await crypto.subtle.digest('SHA-256', join(new Uint8Array([0xa2, 1, 4, 0x20, 0x58, 64]), bytes)), 0, 16).toHex()
  const open = async (iv: Bytes, text: Bytes, tag: Bytes, said: Bytes) => {
    if (!(await crypto.subtle.verify('HMAC', seal, tag, said))) throw new Error('locked with another key')
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, cipher, text))
  }
  // Bitwarden's programs open this form with such a key as well, and may lock so after February 2027
  const boxes: Cipher = {
    id,
    algorithm: -70011,
    length: 16,
    run: (_, iv, locked, beside) => {
      const text = locked.slice(0, -32)
      const said = [encode('bitwarden.aes256-cbc-hmac-sha256-aead.v1'), iv, long(text.length), text, long(beside.length), beside]
      return open(iv, text, locked.slice(-32), said.reduce((all, part) => join(all, part)))
    },
  }
  return {
    id,
    isNew: false,
    open: async (locked, kind = 'text') => {
      if (locked.startsWith('7.')) return openBox(boxIn(locked), kind, boxes)
      const [iv, text, tag] = locked.replace(/^2\./, '').split('|').map((part) => Uint8Array.fromBase64(part)) as [Bytes, Bytes, Bytes]
      return open(iv, text, tag, join(iv, text))
    },
    lock: async (what) => {
      const iv = random(16)
      const text = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, cipher, typeof what === 'string' ? encode(what) : what))
      const tag = new Uint8Array(await crypto.subtle.sign('HMAC', seal, join(iv, text)))
      return `2.${[iv, text, tag].map((part) => part.toBase64()).join('|')}`
    },
    derive: deriver(bytes),
  }
}

const newKey = (bytes: Bytes): Key => {
  const cipher = cipherOf(bytes)
  if (cipher.algorithm !== XAES) throw new Error('a key of another kind')
  return {
    id: cipher.id,
    isNew: true,
    open: async (locked, kind = 'text') => openBox(boxIn(locked), kind, cipher),
    lock: async (what) => `7.${(await (typeof what === 'string' ? makeBox(encode(what), 'text', cipher) : makeBox(what, 'key', cipher))).toBase64()}`,
    derive: deriver(bytes),
  }
}

/** Throws when it is of a kind that is not known here. */
export const keyOf = async (bytes: Bytes): Promise<Key> => (bytes.length === 64 ? oldKey(bytes) : newKey(bytes))

/** An item in one piece, under its `key`. Its content is locked with one more key, which is never used again. */
export const seal = async (content: object, key: Key) => {
  const own = makeKey(GCM, [4])
  return JSON.stringify({
    format_version: 1,
    wrapped_cek: await key.lock(own),
    envelope: (await makeBox(toCbor({ version: '1', content }), 'item', cipherOf(own))).toBase64(),
  })
}
export const unseal = async (data: string, key: Key) => {
  const { format_version: format, wrapped_cek: own, envelope } = JSON.parse(data)
  const { version, content } = fromCbor(await openBox(Uint8Array.fromBase64(envelope), 'item', cipherOf(await key.open(own, 'key'))))
  if (format !== 1 || version !== '1') throw new Error('an item in another form')
  return content
}

const stretch = async (password: string, salt: Bytes, { kdfType, iterations, memory, parallelism }: Slow): Promise<Bytes> => {
  if (kdfType === 0) {
    const key = await crypto.subtle.importKey('raw', encode(password), 'PBKDF2', false, ['deriveBits'])
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256))
  }
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', salt))
  // the page goes on meanwhile: the largest numbers that Bitwarden allows take minutes
  return new Uint8Array(await argon2idAsync(encode(password), hash, { m: memory! * 1024, t: iterations, p: parallelism!, dkLen: 32 }))
}

/** The key that a main password is. */
export const mainKey = async (password: string, salt: string, slow: Slow) => {
  const main = await crypto.subtle.importKey('raw', await stretch(password, encode(salt), slow), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  // the second half of HKDF (RFC 5869, "expand") without the first
  const [aes, mac] = await Promise.all(['enc', 'mac'].map(async (part) => new Uint8Array(await crypto.subtle.sign('HMAC', main, encode(`${part}\x01`)))))
  return keyOf(join(aes!, mac!))
}
