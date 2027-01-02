import { type Bytes, encode, join, random } from './file'

// The passkeys that people have for websites, as WebAuthn (level 3) wants them. The one that opens the vault is none of these: that is the browser's

/**
 * As a field of a login has it. All but `prf` is what Bitwarden's files have, in which numbers and ticks are text as well. `prf` is the secret behind what
 * a website locks with this passkey: once it is lost, so is all of that.
 */
export type Passkey = {
  credentialId: string
  keyType: string
  keyAlgorithm: string
  keyCurve: string
  keyValue: string
  rpId: string
  userHandle?: string | null
  userName?: string | null
  counter?: string | number
  rpName?: string | null
  userDisplayName?: string | null
  discoverable?: string
  creationDate?: string
  prf?: string
}

/** ES256, the one kind of key that every website takes. */
export const ALGORITHM = -7
/** What made a passkey, for a website that shows that. A name for this program, and not for a person or a device. */
const MAKER = Uint8Array.fromHex('97af1186623a4b6a846c4e17c2e64bb5')
/** Somebody is there, the vault is open to them, it can be on several devices, it is on several, and a new key comes after this. */
const [HERE, VERIFIED, MOVABLE, COPIED, NEW] = [1, 4, 8, 16, 64]

export const toText = (bytes: Bytes) => bytes.toBase64({ alphabet: 'base64url', omitPadding: true })
export const fromText = (text: string) => Uint8Array.fromBase64(text, { alphabet: 'base64url' }) as Bytes
const hash = async (bytes: Bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))

/** Bitwarden writes an id of 16 bytes as a UUID, and any other after `b64.`. */
export const idOf = ({ credentialId }: Pick<Passkey, 'credentialId'>) =>
  credentialId.startsWith('b64.') ? credentialId.slice(4) : toText(Uint8Array.fromHex(credentialId.replaceAll('-', '')))

/**
 * One that counted in another password manager goes on with the clock, which is further every time and on every device, or a website could take it for a copy.
 * The vault keeps no count of its own: each write there has its time, which would say when somebody signed in. Any other passkey says 0 for ever.
 */
export const counted = (passkey: Passkey): Passkey =>
  (Number(passkey.counter) ? { ...passkey, counter: String(Math.floor(Date.now() / 1000)) } : passkey)

const sayAs = async ({ rpId, counter = 0 }: Passkey, isShared: boolean, made?: Bytes) => {
  const said = join(await hash(encode(rpId)), new Uint8Array(5))
  said[32] = HERE | VERIFIED | MOVABLE | (isShared ? COPIED : 0) | (made ? NEW : 0)
  new DataView(said.buffer).setUint32(33, Number(counter))
  return made ? join(said, made) : said
}
const clientData = (type: 'create' | 'get', challenge: string, origin: string) =>
  encode(JSON.stringify({ type: `webauthn.${type}`, challenge, origin, crossOrigin: false }))

/** WebCrypto gives the two numbers of a signature as they are, and a website wants them as ASN.1. */
const toAsn1 = (raw: Bytes) => {
  const half = raw.length / 2
  const numbers = [raw.subarray(0, half), raw.subarray(half)].flatMap((number) => {
    const short = number.subarray(number.findIndex(Boolean))
    const signed = short[0]! > 127 ? [0, ...short] : [...short]
    return [2, signed.length, ...signed]
  })
  return Uint8Array.from([48, numbers.length, ...numbers])
}

/** The 32 bytes that a website gets for an `input` of its own, each time the same. */
const secretFor = async (prf: string, input: string) => {
  const key = await crypto.subtle.importKey('raw', fromText(prf), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return toText(new Uint8Array(await crypto.subtle.sign('HMAC', key, await hash(join(encode('WebAuthn PRF\0'), fromText(input))))))
}
const secretsFor = async (prf: string, { first, second }: AuthenticationExtensionsPRFValuesJSON) => ({
  first: await secretFor(prf, first),
  ...(second && { second: await secretFor(prf, second) }),
})

/** Makes a passkey, and what the website is told about it. `isShared`: a copy of the vault is somewhere else, too. */
export const make = async (
  { challenge, rp, user, extensions = {} }: PublicKeyCredentialCreationOptionsJSON & { rp: { id: string } },
  origin: string,
  isShared: boolean,
): Promise<{ passkey: Passkey, answer: RegistrationResponseJSON }> => {
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])
  const out = async (format: 'pkcs8' | 'raw' | 'spki', key: CryptoKey) => new Uint8Array(await crypto.subtle.exportKey(format, key))
  const prf = toText(random(32))
  const passkey: Passkey = {
    credentialId: crypto.randomUUID(),
    keyType: 'public-key',
    keyAlgorithm: 'ECDSA',
    keyCurve: 'P-256',
    keyValue: toText(await out('pkcs8', privateKey)),
    rpId: rp.id,
    userHandle: user.id,
    userName: user.name,
    counter: '0',
    rpName: rp.name,
    userDisplayName: user.displayName,
    discoverable: 'true',
    creationDate: new Date().toISOString(),
    prf,
  }
  const id = fromText(idOf(passkey))
  const point = await out('raw', publicKey)
  // COSE's form of the key, and CBOR's of the whole. Each part has the same length every time
  const key = [165, 1, 2, 3, 38, 32, 1, 33, 88, 32, ...point.subarray(1, 33), 34, 88, 32, ...point.subarray(33)]
  const said = await sayAs(passkey, isShared, Uint8Array.from([...MAKER, 0, id.length, ...id, ...key]))
  const whole = [163, 99, ...encode('fmt'), 100, ...encode('none'), 103, ...encode('attStmt'), 160, 104, ...encode('authData'), 88, said.length, ...said]
  const { eval: inputs } = extensions.prf ?? {}
  return {
    passkey,
    answer: {
      id: toText(id),
      rawId: toText(id),
      type: 'public-key',
      authenticatorAttachment: 'platform',
      response: {
        clientDataJSON: toText(clientData('create', challenge, origin)),
        attestationObject: toText(Uint8Array.from(whole)),
        authenticatorData: toText(said),
        publicKey: toText(await out('spki', publicKey)),
        publicKeyAlgorithm: ALGORITHM,
        transports: ['internal', 'hybrid'],
      },
      clientExtensionResults: {
        ...(extensions.credProps && { credProps: { rk: true } }),
        ...(extensions.prf && { prf: { enabled: true, ...(inputs && { results: await secretsFor(prf, inputs) }) } }),
      },
    },
  }
}

/** Signs in with a passkey: what the website gets. */
export const use = async (
  passkey: Passkey,
  { challenge, extensions = {} }: PublicKeyCredentialRequestOptionsJSON,
  origin: string,
  isShared: boolean,
): Promise<AuthenticationResponseJSON> => {
  const { keyValue, keyAlgorithm, keyCurve, userHandle, prf } = passkey
  const id = idOf(passkey)
  const key = await crypto.subtle.importKey('pkcs8', fromText(keyValue), { name: keyAlgorithm, namedCurve: keyCurve }, false, ['sign'])
  const asked = clientData('get', challenge, origin)
  const said = await sayAs(counted(passkey), isShared)
  // an import can bring one of the longer curve
  const how = { name: keyAlgorithm, hash: keyCurve === 'P-384' ? 'SHA-384' : 'SHA-256' }
  const signature = await crypto.subtle.sign(how, key, join(said, await hash(asked)))
  const inputs = extensions.prf?.evalByCredential?.[id] ?? extensions.prf?.eval
  return {
    id,
    rawId: id,
    type: 'public-key',
    authenticatorAttachment: 'platform',
    response: {
      clientDataJSON: toText(asked),
      authenticatorData: toText(said),
      signature: toText(toAsn1(new Uint8Array(signature))),
      ...(userHandle && { userHandle }),
    },
    clientExtensionResults: extensions.prf ? { prf: prf && inputs ? { results: await secretsFor(prf, inputs) } : {} } : {},
  }
}
