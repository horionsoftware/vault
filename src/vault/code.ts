const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
/** Steam writes its codes with five of these. */
const STEAM = '23456789BCDFGHJKMNPQRTVWXY'

const fromBase32 = (text: string) => {
  const letters = [...text.toUpperCase().replace(/[\s=-]/g, '')]
  if (!letters.length || letters.some((letter) => !LETTERS.includes(letter))) throw new Error('not a secret for one-time codes')
  const bits = letters.map((letter) => LETTERS.indexOf(letter).toString(2).padStart(5, '0')).join('')
  return Uint8Array.from(bits.match(/.{8}/g) ?? [], (byte) => parseInt(byte, 2))
}

/**
 * A one-time code (RFC 6238) and how many seconds it has left. `secret` is Base32 text, with `steam://` before it for a code of Steam, or a whole
 * `otpauth://totp/` address. Throws for anything else.
 */
export const code = async (secret: string, seconds = Date.now() / 1000) => {
  const text = secret.trim()
  const given =
    /^otpauth:\/\/totp\//i.test(text) ? new URL(text).searchParams
    : new URLSearchParams(/^steam:\/\//i.test(text) ? { secret: text.slice(8), encoder: 'steam' } : { secret })
  const [digits, period] = [Number(given.get('digits') ?? 6), Number(given.get('period') ?? 30)]
  if (!digits || !period) throw new Error('not a secret for one-time codes')
  const hash = (given.get('algorithm') ?? 'SHA1').toUpperCase().replace(/^SHA-?/, 'SHA-')
  const key = await crypto.subtle.importKey('raw', fromBase32(given.get('secret') ?? ''), { name: 'HMAC', hash }, false, ['sign'])
  const count = new DataView(new ArrayBuffer(8))
  count.setBigUint64(0, BigInt(Math.floor(seconds / period)))
  const answer = new DataView(await crypto.subtle.sign('HMAC', key, count))
  const number = answer.getUint32(answer.getUint8(answer.byteLength - 1) & 15) & 0x7fffffff
  const letters = Array.from({ length: 5 }, (_, at) => STEAM[Math.floor(number / STEAM.length ** at) % STEAM.length])
  return {
    code: given.get('encoder') === 'steam' ? letters.join('') : String(number % 10 ** digits).padStart(digits, '0'),
    left: period - (Math.floor(seconds) % period),
  }
}
