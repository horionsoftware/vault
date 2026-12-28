import { toFields } from '../../src/vault/entry'
import type { Fields } from '../../src/vault/items'

/** One of each other kind. */
export const OTHERS: Record<string, Fields> = {
  card: toFields({
    type: 'card',
    name: 'Debit card',
    parts: { cardholderName: 'Ada Byron', number: '4111111111111111', brand: 'Visa', expMonth: '4', expYear: '2029', code: '731' },
  }),
  me: toFields({
    type: 'identity',
    name: 'Me',
    parts: {
      title: 'Ms', firstName: 'Ada', lastName: 'Byron', username: 'ada', company: 'Engines', passportNumber: 'P1234567',
      email: 'ada@mail.example', phone: '+44 7700 900123', address1: '12 Garden Street', city: 'Harbor', postalCode: 'HB1 2CD', country: 'Nowhere',
    },
  }),
  server: toFields({
    type: 'sshKey',
    name: 'Server',
    parts: {
      privateKey: '-----BEGIN OPENSSH PRIVATE KEY-----\nmade up, and no key at all\n-----END OPENSSH PRIVATE KEY-----',
      publicKey: 'ssh-ed25519 AAAAmadeup ada@attic',
      keyFingerprint: 'SHA256:made/up/and/no/key/at/all',
    },
  }),
}
