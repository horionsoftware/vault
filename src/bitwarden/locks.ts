// The locks of a Bitwarden account and of its exports, as https://bitwarden.com/help/bitwarden-security-white-paper/ describes them
import { argon2idAsync } from '@noble/hashes/argon2.js'

import { type Bytes, encode, join, random } from '../vault/file'

/** How slow a main password is on purpose: one of two ways, and a person chooses the numbers. */
export type Slow = { kdfType: number, iterations: number, memory?: number | null, parallelism?: number | null }

/** `open` throws when the text was changed, or locked with another key. */
export type Key = { open: (locked: string) => Promise<Bytes>, lock: (bytes: Bytes) => Promise<string> }

/** AES-256 in CBC mode with the first 32 bytes, and an HMAC over that with the other 32. */
export const keyOf = async (bytes: Bytes): Promise<Key> => {
  const cipher = await crypto.subtle.importKey('raw', bytes.subarray(0, 32), 'AES-CBC', false, ['encrypt', 'decrypt'])
  const seal = await crypto.subtle.importKey('raw', bytes.subarray(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
  return {
    open: async (locked) => {
      const [iv, text, tag] = locked.replace(/^2\./, '').split('|').map((part) => Uint8Array.fromBase64(part)) as [Bytes, Bytes, Bytes]
      if (!(await crypto.subtle.verify('HMAC', seal, tag, join(iv, text)))) throw new Error('locked with another key')
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, cipher, text))
    },
    lock: async (bytes) => {
      const iv = random(16)
      const text = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, cipher, bytes))
      const tag = new Uint8Array(await crypto.subtle.sign('HMAC', seal, join(iv, text)))
      return `2.${[iv, text, tag].map((part) => part.toBase64()).join('|')}`
    },
  }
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
