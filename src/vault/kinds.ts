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

const SECRET = ['number', 'code', 'ssn', 'passportNumber', 'licenseNumber', 'privateKey', 'accountNumber', 'pin', 'nationalIdentificationNumber']
export const isSecret = (part: string) => SECRET.includes(part)

const LABELS: Record<string, string> = {
  code: 'Security code',
  expMonth: 'Expiry month',
  expYear: 'Expiry year',
  ssn: 'SSN',
  pin: 'PIN',
  iban: 'IBAN',
  city: 'City or town',
  state: 'State or province',
  postalCode: 'Postal code',
  keyFingerprint: 'Fingerprint',
}
/** `firstName` becomes `First name`. */
export const labelOf = (part: string) =>
  LABELS[part] ?? part.replace(/[A-Z]|\d+/g, (found) => ` ${found.toLowerCase()}`).replace(/^./, (letter) => letter.toUpperCase())
