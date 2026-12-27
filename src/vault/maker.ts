import { encode, nameOf } from './file'

const SETS = { small: 'abcdefghijklmnopqrstuvwxyz', capital: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', digits: '0123456789', signs: '!@#$%^&*' }
const ALIKE = /[lIO01]/g

/** What the generator makes, as the person left it. */
export type Choices = {
  kind: 'password' | 'words' | 'username'
  /** `clear` leaves out the letters that look alike. */
  password: Record<keyof typeof SETS | 'clear', boolean> & { length: number, leastDigits: number, leastSigns: number }
  words: { count: number, between: string, capital: boolean, digit: boolean }
  /** `plus` puts something behind the name in an address of the person, and `any` before a domain that takes every name. */
  username: { kind: 'word' | 'plus' | 'any', capital: boolean, digits: boolean, email: string, domain: string }
}

export const CHOICES: Choices = {
  kind: 'password',
  password: { length: 20, small: true, capital: true, digits: true, signs: true, clear: true, leastDigits: 1, leastSigns: 1 },
  words: { count: 6, between: '-', capital: false, digit: false },
  username: { kind: 'word', capital: false, digits: false, email: '', domain: '' },
}

/** None is more likely than another: a number past the last whole round is drawn again. */
const below = (end: number): number => {
  const number = crypto.getRandomValues(new Uint32Array(1))[0]!
  return number < 2 ** 32 - (2 ** 32 % end) ? number % end : below(end)
}
const pick = (from: ArrayLike<string>) => from[below(from.length)]!
const times = <T>(count: number, make: () => T) => Array.from({ length: count }, make)

/** As long as asked, or longer when that much has to be in it. */
export const newPassword = ({ length, clear, leastDigits, leastSigns, ...has }: Choices['password'] = CHOICES.password) => {
  const least = { small: 1, capital: 1, digits: leastDigits, signs: leastSigns }
  const names = (Object.keys(SETS) as (keyof typeof SETS)[]).filter((name) => has[name])
  const sets = (names.length ? names : ['small' as const]).map((name) => ({ letters: clear ? SETS[name].replace(ALIKE, '') : SETS[name], least: least[name] }))
  const needed = sets.flatMap(({ letters, least }) => times(least, () => letters))
  const any = sets.map(({ letters }) => letters).join('')
  // the length of an emptied field is NaN, which is not above anything
  const rest = length > needed.length ? times(length - needed.length, () => any) : []
  // each place gets one of those that are left
  const left = [...needed, ...rest]
  return times(left.length, () => pick(left.splice(below(left.length), 1)[0]!)).join('')
}

/** The first line of a list says where it comes from. */
const linesOf = (list: string) => list.trim().split('\n').slice(1)
const wordsOf = async (count: number, capital: boolean) => {
  const all = linesOf((await import('./words.txt?raw')).default)
  return times(count, () => pick(all)).map((word) => (capital ? word[0]!.toUpperCase() + word.slice(1) : word))
}

/** Words out of 7,776, and a digit after one of them. */
export const newWords = async ({ count, between, capital, digit }: Choices['words'] = CHOICES.words) => {
  const words = await wordsOf(count, capital)
  const lucky = digit ? below(count) : -1
  return words.map((word, at) => (at === lucky ? word + below(10) : word)).join(between)
}
/** For a main password, which has to be typed. */
export const sixWords = () => newWords({ ...CHOICES.words, between: ' ' })

const newUsername = async ({ kind, capital, digits, email, domain }: Choices['username']) => {
  if (kind === 'word') return [...(await wordsOf(1, capital)), ...times(digits ? 4 : 0, () => below(10))].join('')
  const some = times(8, () => pick(SETS.small + SETS.digits)).join('')
  const at = email.lastIndexOf('@')
  return kind === 'any' ? domain && `${some}@${domain}` : at > 0 ? `${email.slice(0, at)}+${some}${email.slice(at)}` : ''
}

/** Empty while the person has not said for which address. */
export const make = async (choices: Choices) =>
  choices.kind === 'password' ? newPassword(choices.password) : choices.kind === 'words' ? newWords(choices.words) : newUsername(choices.username)

/** Why a main password will not do: under 12 letters, or one of the 2,000 most common ones that are long enough. */
export const weakness = async (password: string): Promise<'short' | 'common' | undefined> => {
  const typed = password.normalize('NFKC').toLowerCase()
  if ([...typed].length < 12) return 'short'
  const common = linesOf((await import('./common.txt?raw')).default)
  return common.includes((await nameOf(encode(typed))).slice(0, 8)) ? 'common' : undefined
}
