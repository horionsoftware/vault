import { expect, test } from 'vitest'

import { code } from '../../src/vault/code'

test('one-time codes as RFC 6238 has them', async () => {
  const secret = (size: number) => 'GEZDGNBVGY3TQOJQ'.repeat(8).slice(0, Math.ceil((size * 8) / 5))
  for (const [algorithm, size, seconds, expected] of [
    ['SHA1', 20, 59, '94287082'],
    ['SHA1', 20, 1111111109, '07081804'],
    ['SHA256', 32, 1111111109, '68084774'],
    ['SHA512', 64, 20000000000, '47863826'],
  ] as const) {
    expect((await code(`otpauth://totp/x?secret=${secret(size)}&digits=8&algorithm=${algorithm}`, seconds)).code).toBe(expected)
  }
  expect(await code('gezd gnbv gy3t qojq gezd gnbv gy3t qojq', 59)).toEqual({ code: '287082', left: 1 })
  expect((await code('otpauth://totp/x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&period=60', 59)).left).toBe(1)
})

// tests/TestTotp.cpp of github.com/keepassxreboot/keepassxc, which has them from Steam's own app
test('a code of Steam has five letters', async () => {
  const secret = '63BEDWCQZKTQWPESARIERL5DTTQFCJTK'
  for (const text of [`steam://${secret}`, ` STEAM://${secret.toLowerCase()} `, `otpauth://totp/Steam:me?secret=${secret}&digits=5&encoder=steam`]) {
    expect(await code(text, 1511200518), text).toEqual({ code: 'FR8RV', left: 12 })
    expect((await code(text, 1511200714)).code, text).toBe('9P3VP')
  }
})

test('no code for what is no secret', async () => {
  const address = 'otpauth://totp/x?secret=GEZDGNBV'
  for (const nonsense of ['', 'no secret!', 'steam://', 'otpauth://totp/x', `${address}&algorithm=MD5`, `${address}&digits=`, `${address}&period=x`, address.replace('totp', 'hotp')]) {
    await expect(code(nonsense), nonsense).rejects.toThrow()
  }
})
