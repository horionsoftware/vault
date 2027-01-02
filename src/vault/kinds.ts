import type { Entry } from './entry'

/** What an item can be beside a login and a note, with its parts in the order of their form. They have the names that Bitwarden's files have for them. */
export const KINDS: Record<string, string[]> = {
  card: ['cardholderName', 'number', 'brand', 'expMonth', 'expYear', 'code'],
  identity: [
    'title', 'firstName', 'middleName', 'lastName', 'username', 'company',
    'ssn', 'passportNumber', 'licenseNumber',
    'email', 'phone',
    'address1', 'address2', 'address3', 'city', 'state', 'postalCode', 'country',
  ],
  sshKey: ['privateKey', 'publicKey', 'keyFingerprint'],
}

const SECRET = [
  'number', 'code', 'ssn', 'passportNumber', 'licenseNumber', 'privateKey',
  // of kinds that an import can bring
  'accountNumber', 'pin', 'iban', 'swiftCode', 'nationalIdentificationNumber',
]
export const isSecret = (part: string) => SECRET.includes(part)

const LABELS: Record<string, string> = {
  code: 'Security code',
  expMonth: 'Expiry month',
  expYear: 'Expiry year',
  ssn: 'SSN',
  pin: 'PIN',
  iban: 'IBAN',
  swiftCode: 'SWIFT code',
  driversLicense: "Driver's license",
  city: 'City or town',
  state: 'State or province',
  postalCode: 'Postal code',
  keyFingerprint: 'Fingerprint',
}
/** `firstName` becomes `First name`. */
export const labelOf = (part: string) =>
  LABELS[part] ?? part.replace(/[A-Z]|\d+/g, (found) => ` ${found.toLowerCase()}`).replace(/^./, (letter) => letter.toUpperCase())

type Parts = Entry['parts']
export const wholeName = ({ title, firstName, middleName, lastName }: Parts) => [title, firstName, middleName, lastName].filter(Boolean).join(' ')
/** What somebody signs in with where a page asks for this `part`. */
export const usernameOf = ({ username, email }: Parts, part: string) => (part === 'username' && username) || email
/** As it stands on a letter. */
export const wholeAddress = ({ address1, address2, address3, city, state, postalCode, country }: Parts) =>
  [address1, address2, address3, [city, state, postalCode].filter(Boolean).join(', '), country].filter(Boolean).join('\n')

/** The first address that a browser can open, of those that count before those that never do. Any other kind could run something. */
export const websiteOf = ({ sites }: Entry) => {
  const open = sites.filter(({ address, rule }) => rule !== 'pattern' && /^https?:\/\//.test(address))
  return (open.find(({ rule }) => rule !== 'never') ?? open[0])?.address
}

/** What a list says of an item under its name. */
export const detailOf = ({ type, username, parts: { brand, number, firstName, lastName, keyFingerprint } }: Entry) =>
  type === 'card' ? [brand, number && `*${number.slice(-4)}`].filter(Boolean).join(', ')
  : type === 'identity' ? [firstName, lastName].filter(Boolean).join(' ')
  : type === 'sshKey' ? keyFingerprint
  : username
