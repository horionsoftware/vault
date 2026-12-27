import { expect, test, vi } from 'vitest'

import { type Choices, CHOICES, make, newPassword, newWords, sixWords, weakness } from '../../src/vault/maker'

test('a new password has every kind of letter, and no letter comes more often than another of its kind', () => {
  const made = Array.from({ length: 4000 }, () => newPassword())
  for (const password of made) expect(password).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*])[a-zA-Z\d!@#$%^&*]{20}$/)
  const counts = Map.groupBy(made.join(''), (letter) => letter)
  expect([...counts.keys()].sort().join('')).toBe('!#$%&*23456789@ABCDEFGHJKLMNPQRSTUVWXYZ^abcdefghijkmnopqrstuvwxyz')
  for (const kind of [/[a-z]/, /[A-Z]/, /\d/, /\W/]) {
    const sizes = [...counts].filter(([letter]) => kind.test(letter)).map(([, all]) => all.length)
    expect(Math.min(...sizes) / Math.max(...sizes), `${kind}`).toBeGreaterThan(0.75) // about 1,200 of each
  }
})

const like = (choices: Partial<Choices['password']>) => newPassword({ ...CHOICES.password, ...choices })

test('its length and what it is made of can be chosen, and no length is too short to end', () => {
  expect(like({ length: 12, signs: false })).toMatch(/^[a-zA-Z2-9]{12}$/)
  expect(like({ length: 300, clear: false, small: false, capital: false, signs: false })).toMatch(/^(?=.*0)(?=.*1)\d{300}$/)
  expect([4, 1, 0, NaN].map((length) => like({ length }).length)).toEqual([4, 4, 4, 4])
  expect(like({ small: false, capital: false, digits: false, signs: false }), 'never of nothing').toMatch(/^[a-z]{20}$/)
})

test('as many digits and signs as asked are in it, each anywhere', () => {
  const made = Array.from({ length: 500 }, () => like({ length: 14, leastDigits: 9, leastSigns: 3 }))
  for (const password of made) {
    expect(password).toHaveLength(14)
    expect(password.replace(/\D/g, '').length).toBeGreaterThan(8)
    expect(password.replace(/\w/g, '').length).toBeGreaterThan(2)
  }
  expect(new Set(made.map((password) => password.search(/\W/))).size, 'the first sign').toBeGreaterThan(5)
  expect(like({ length: 5, leastDigits: 9, leastSigns: 9 })).toHaveLength(20)
})

test('words can have a capital each, one digit and anything between them', async () => {
  expect(await newWords({ count: 4, between: '_', capital: true, digit: false })).toMatch(/^([A-Z][a-z-]+_){3}[A-Z][a-z-]+$/)
  const made = await Promise.all(Array.from({ length: 40 }, () => newWords({ count: 3, between: ' ', capital: false, digit: true })))
  for (const words of made) expect(words.replace(/[^\d]/g, '')).toHaveLength(1)
  expect(new Set(made.map((words) => words.split(' ').findIndex((word) => /\d$/.test(word))))).toEqual(new Set([0, 1, 2]))
})

test('a username is a word, or an address that gets to the person', async () => {
  const like = (username: Partial<Choices['username']>) => make({ ...CHOICES, kind: 'username', username: { ...CHOICES.username, ...username } })
  expect(await like({})).toMatch(/^[a-z-]{3,9}$/)
  expect(await like({ capital: true, digits: true })).toMatch(/^[A-Z][a-z-]{2,8}\d{4}$/)
  expect(await like({ kind: 'plus', email: 'me@shop.example' })).toMatch(/^me\+[a-z\d]{8}@shop\.example$/)
  expect(await like({ kind: 'any', domain: 'shop.example' })).toMatch(/^[a-z\d]{8}@shop\.example$/)
  for (const nothing of [{ kind: 'plus' }, { kind: 'plus', email: '@shop.example' }, { kind: 'any' }] as const) expect(await like(nothing)).toBe('')
})

test('six words, each as likely as the others', async () => {
  const [one, other] = [await sixWords(), await sixWords()]
  expect(one).toMatch(/^([a-z-]{3,9} ){5}[a-z-]{3,9}$/)
  expect(one).not.toBe(other)
  // 2 ** 32 is no multiple of 7,776, so the numbers at its end would favour the first words
  const numbers = [2 ** 32 - 1, 0, 1, 2, 7775, 7776, 2 ** 32 - 2561]
  const drawn = vi.spyOn(crypto, 'getRandomValues').mockImplementation((into) => (into as unknown as Uint32Array).fill(numbers.shift()!) as unknown as typeof into)
  expect(await sixWords()).toBe('abacus abdomen abdominal zoom abacus zoom')
  drawn.mockRestore()
})

test('a main password is long and not a common one', async () => {
  expect(await weakness('elevenchars')).toBe('short')
  expect(await weakness('🐴'.repeat(11)), 'one letter for a person is one letter').toBe('short')
  for (const common of ['qwerty123456', 'Password1234', 'ＱＷＥＲＴＹ123456']) expect(await weakness(common), common).toBe('common')
  for (const fine of ['correct horse battery staple', await sixWords()]) expect(await weakness(fine), fine).toBeUndefined()
})
