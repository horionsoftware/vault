import type { Entry } from '../../vault/entry'
import { usernameOf } from '../../vault/kinds'
import { isField, type Kind, kinds } from './fields'

/** Whatever a card or an address can go into. */
export type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
export type Slot = { of: 'card' | 'identity', part: string }
/** What a page can ask for. */
export type Asked = Kind | Slot['of']

const TYPES = ['text', 'email', 'tel', 'number', 'password', 'month', 'checkbox']
export const isControl = (node: unknown): node is Control =>
  node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement || (node instanceof HTMLInputElement && TYPES.includes(node.type))

/** The words of the standard, which many pages use, whatever their language. */
const CARD: Record<string, string> = {
  'cc-name': 'cardholderName', 'cc-number': 'number', 'cc-exp': 'expiry', 'cc-exp-month': 'expMonth', 'cc-exp-year': 'expYear', 'cc-csc': 'code', 'cc-type': 'brand',
}
const PERSON: Record<string, string> = {
  'honorific-prefix': 'title', name: 'fullName', 'given-name': 'firstName', 'additional-name': 'middleName', 'family-name': 'lastName', username: 'username',
  organization: 'company', email: 'email', tel: 'phone', 'tel-national': 'phone', 'street-address': 'address', 'address-line1': 'address1',
  'address-line2': 'address2', 'address-line3': 'address3', 'address-level2': 'city', 'address-level1': 'state', 'postal-code': 'postalCode',
  country: 'country', 'country-name': 'country',
}
/** The rest of the standard. Whatever else stands there is only to keep the browser from filling the field. */
const OTHERS = /^(cc|tel|bday|transaction)-|^(bday|sex|url|photo|impp|language|nickname|honorific-suffix|organization-title|address-level[34]|current-password|one-time-code)$/
const isStandard = (token: string) => token in CARD || token in PERSON || OTHERS.test(token)

/** How a page without them calls its fields: in English, and in German, French, Spanish and Japanese. The first one that fits counts. */
const CARD_WORDS: [part: string, says: RegExp][] = [
  ['code', /\bcv[cv2]|\bcsc\b|security.?code|card.?(verif|code)|pr[üu]f(nummer|ziffer)|cryptogramme|セキュリティ/i],
  ['cardholderName', /(card|\bcc).?(holder|owner|name)|name.?on.?card|karteninhaber|titulaire|sur la carte|titular|名義/i],
  ['brand', /card.?(type|brand)/i],
  // `MM/YY` is one field for both
  ['expMonth', /exp\w*.{0,8}(month|\bmm\b(?! ?[/-] ?[a-z]))|(card|\bcc).?month/i],
  ['expYear', /exp\w*.{0,8}(year|(?<!mm ?[/-] ?)\byy)|(card|\bcc).?year/i],
  ['expiry', /\bexp(iry|iration|ires|\b)|mm ?[/-] ?[a-z]{2}|g[üu]ltig|ablauf|caducidad|有効期限/i],
  ['number', /(card|\bcc).?(num|no\b|nr\b)|credit.?card|^card$|kartennummer|num[ée]ro de (la )?carte|n[úu]mero de (la )?tarjeta|カード番号/i],
]
const PERSON_WORDS: [part: string, says: RegExp][] = [
  ['fullName', /full.?name|nom ?(et|&|\/|,) ?(pr[ée])?nom|vor.{0,2}(und|&|\/) ?nachname|nombre y apellido/i],
  ['title', /salutation|honorific|anrede|civilit[ée]/i],
  ['firstName', /(first|given|fore).?name|\bfname\b|vorname|pr[ée]nom|nombre|(^| )名( |$)/i],
  ['middleName', /middle.?(name|initial)|\bmname\b/i],
  ['lastName', /(last|family|sur).?name|\blname\b|nachname|familienname|apellido|(^| )姓( |$)/i],
  ['company', /company|organi[sz]ation|\bfirma\b|soci[ée]t[ée]|empresa|会社/i],
  ['email', /e.?mail|courriel|correo|メール/i],
  ['phone', /phone|mobile|\btel\b|t[ée]l[ée]fon|\bhandy\b|電話/i],
  ['postalCode', /\bzip|post(al)?.?code|\bplz\b|postleitzahl|c[oó]d(e|igo) postal|郵便/i],
  ['country', /country|\bland\b|\bpays\b|\bpa[ií]s\b/i],
  ['state', /\bstate|province|region|county|bundesland|provincia|都道府県/i],
  ['city', /\bcity|\btown|locality|\b(wohn)?ort\b|\bstadt\b|\bville\b|ciudad|市区町村/i],
  // and not `Address 123 Main Street`, with an example
  ['address3', /address\W?(line)?\W?3\b/i],
  ['address2', /address\W?(line)?\W?2\b|supplement|compl[ée]ment|zusatz|apartment|\bapt\b|\bsuite\b/i],
  ['address1', /address|street|adresse|stra(ß|ss)e|direcci[óo]n|住所/i],
  ['fullName', /your.?name|\bname\b|\bnom\b|氏名|名前/i],
]

/** A list can stand in its label, with all that it has to choose from. */
const labelsOf = (control: Control) => Array.from(control.labels ?? [], (label) => label.textContent.replace(control.textContent, '').trim())
const ownNames = (control: Control) => ['name', 'id', 'aria-label', 'placeholder', 'data-recurly', 'data-stripe'].flatMap((name) => control.getAttribute(name)?.trim() || [])
/** `userId` and `user_id` are two words. */
const words = (control: Control) => [...ownNames(control), ...labelsOf(control)].join(' ').replace(/([a-z])(?=[A-Z])|_/g, '$1 ')

const partIn = (control: Control, standard: Record<string, string>, own: [string, RegExp][]) => {
  const token = control.getAttribute('autocomplete')?.trim().split(/\s+/).at(-1) ?? ''
  return standard[token] ?? (isStandard(token) ? undefined : own.find(([, says]) => says.test(words(control)))?.[0])
}

const isOfCard = (control: Control) => /\bcc-/.test(control.getAttribute('autocomplete') ?? '')

/**
 * Two parts of an address make one, and one beside the name of a new account. An email address needs nothing beside it, such as for a newsletter. A card
 * has a number, or says in the words of the standard that it is one: each part can have a frame of its own.
 */
const slots = (all: Control[], isNew: boolean): Map<Control, Slot> => {
  // a gift card has a number and a code too
  const texts = all.filter((control) => control.type !== 'checkbox' && !/gift/i.test(words(control)))
  const cards = texts.flatMap((control) => {
    const part = partIn(control, CARD, CARD_WORDS)
    return part ? [[control, { of: 'card', part } as Slot] as const] : []
  })
  const hasCard = cards.some(([control, { part }]) => part === 'number' || isOfCard(control))
  const taken = new Map(hasCard ? cards : [])
  // beside the number of a card, these need no further word
  if (hasCard) {
    for (const control of texts) {
      const part = taken.has(control) ? undefined : /\bmonth\b|\bmm\b/i.test(words(control)) ? 'expMonth' : /\byear\b|\byy/i.test(words(control)) ? 'expYear' : undefined
      if (part) taken.set(control, { of: 'card', part })
    }
  }
  const persons = texts.flatMap((control) => {
    const part = taken.has(control) || control.type === 'password' ? undefined : control.type === 'email' ? 'email' : partIn(control, PERSON, PERSON_WORDS)
    return part ? [[control, { of: 'identity', part } as Slot] as const] : []
  })
  const parts = new Set(persons.map(([, { part }]) => part))
  // beside the first name, one that only says name is for the last one
  if (parts.has('firstName') && !parts.has('lastName')) for (const [, slot] of persons) if (slot.part === 'fullName') slot.part = 'lastName'
  return new Map([...taken, ...(isNew || parts.size > 1 || parts.has('email') ? persons : [])])
}

/** What every control of a form is for: first those of a sign-in, and a card or an address in the rest. `isNew`: it makes an account, or a password. */
export const read = (all: Control[]) => {
  const signIn: Map<Control, Kind> = kinds(all.filter(isField))
  const has = (kind: Kind) => [...signIn.values()].includes(kind)
  const isNew = has('newPassword') && !has('password')
  const rest = slots(all.filter((control) => !signIn.has(control)), isNew)
  // what somebody signs in with can be an address of theirs, and most often is where they make an account
  for (const [control, kind] of signIn) {
    if (kind === 'username' && ['text', 'email'].includes(control.type)) rest.set(control, { of: 'identity', part: /mail/i.test(`${control.type} ${words(control)}`) ? 'email' : 'username' })
  }
  return { signIn, rest, isNew }
}
/** Whether a form asks for a card or an identity. A sign-in does not, though the address of an identity can go into it. */
export const asks = ({ signIn, rest, isNew }: ReturnType<typeof read>, of: Slot['of']) => [...rest].some(([control, slot]) => slot.of === of && (isNew || !signIn.has(control)))

const plain = (text: string) => text.normalize('NFKD').replace(/[\p{M}\s.]/gu, '').toLowerCase()
/** In English and in the language of the page, which can have any text for that. */
const inWords = (say: (language: string) => string | undefined) =>
  ['en', document.documentElement.lang || 'en'].flatMap((language) => {
    try {
      return say(language) ?? []
    } catch {
      return []
    }
  })
/** Such as `GB`, `United Kingdom` and what the language of the page says. */
const countryNames = (country: string) =>
  /^[a-z]{2}$/i.test(country) ? [country, ...inWords((language) => new Intl.DisplayNames([language], { type: 'region' }).of(country.toUpperCase()))] : [country]
const monthNames = (month: string) => {
  const name = (style: 'long' | 'short') => inWords((language) => new Date(2000, Number(month) - 1).toLocaleDateString(language, { month: style }))
  return [month, String(Number(month)), ...name('long'), ...name('short')]
}

/** The option of a list that says the same. */
const optionFor = ({ options }: HTMLSelectElement, part: string, value: string) => {
  const names = part === 'country' ? countryNames(value) : part === 'expMonth' ? monthNames(value) : part === 'expYear' ? [value, value.slice(-2)] : [value]
  const wanted = names.map(plain)
  const says = ({ value, text }: HTMLOptionElement) => [value, text, ...(part === 'country' ? countryNames(value) : [])].map(plain)
  return Array.from(options).find((option) => says(option).some((one) => one && wanted.includes(one))) ??
    // such as `04 - April`
    Array.from(options).find(({ text }) => part === 'expMonth' && Number.parseInt(text) === Number(value))
}

/** What goes into a control, in the form that it asks for. */
const textFor = (control: Control, part: string, parts: Entry['parts']) => {
  const { firstName, middleName, lastName, expMonth = '', expYear = '', number, address1, address2, address3 } = parts
  if (part === 'fullName') return [firstName, middleName, lastName].filter(Boolean).join(' ')
  if (part === 'address') return [address1, address2, address3].filter(Boolean).join(control instanceof HTMLTextAreaElement ? '\n' : ', ')
  if (part === 'number') return number?.replace(/[\s-]/g, '')
  if (part === 'expMonth') return expMonth && expMonth.padStart(2, '0')
  if (part === 'expYear') return control instanceof HTMLInputElement && (control.maxLength === 2 || /^yy$/i.test(control.placeholder)) ? expYear.slice(-2) : expYear
  if (part === 'expiry') {
    if (!expMonth || !expYear) return undefined
    // read as an attribute, since Firefox (159) has no such field, and shows one for a text
    if (control.getAttribute('type') === 'month') return `${expYear}-${expMonth.padStart(2, '0')}`
    const [, year] = /mm ?[/-] ?([a-z]+)/i.exec(words(control)) ?? []
    const isLong = year ? year.length > 2 : (control as HTMLInputElement).maxLength === 7
    return `${expMonth.padStart(2, '0')}/${isLong ? expYear : expYear.slice(-2)}`
  }
  return part === 'username' ? usernameOf(parts, part) : parts[part]
}

const pick = (control: HTMLSelectElement, part: string, value: string) => {
  const option = optionFor(control, part, value)
  if (!option) return false
  control.value = option.value
  for (const name of ['input', 'change']) control.dispatchEvent(new Event(name, { bubbles: true }))
  return true
}

/** Puts a card or an identity into the controls of a form. `type` types a text. Answers the parts that got one. */
export const fillParts = (found: Map<Control, Slot>, of: Slot['of'], parts: Entry['parts'], type: (control: HTMLInputElement | HTMLTextAreaElement, text: string) => boolean) =>
  [...found].flatMap(([control, slot]) => {
    const text = slot.of === of ? textFor(control, slot.part, parts) : undefined
    return text && (control instanceof HTMLSelectElement ? pick(control, slot.part, text) : type(control, text)) ? [slot.part] : []
  })

/** A field that a person named after one of the page. */
export type Custom = { name: string, value: string }
/** The control that is called like it, by its own name or by its label. */
export const controlFor = (all: Control[], { name }: Custom) =>
  name ? all.find((control) => [...ownNames(control), ...labelsOf(control)].some((own) => plain(own) === plain(name))) : undefined
export const fillCustom = (control: Control, { value }: Custom, type: (control: HTMLInputElement | HTMLTextAreaElement, text: string) => boolean) => {
  if (control instanceof HTMLSelectElement) return pick(control, '', value)
  if (control.type !== 'checkbox') return type(control, value)
  if ((control as HTMLInputElement).checked !== /^(true|yes|y|1|✓)$/i.test(value)) control.click()
  return true
}
