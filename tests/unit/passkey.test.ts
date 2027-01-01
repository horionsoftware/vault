import { createHash, createPublicKey, generateKeyPairSync, verify } from 'node:crypto'

import { expect, test, vi } from 'vitest'

import { fromText, idOf, make, type Passkey, toText, use } from '../../src/vault/passkey'

// Checks as a website does it, with OpenSSL for the signatures

const ORIGIN = 'https://login.shop.example'
const RP = 'shop.example'
const hash = (...parts: (Uint8Array | string)[]) => parts.reduce((all, part) => all.update(part), createHash('sha256')).digest()
const hex = (text: string) => Uint8Array.fromHex(text).toHex()

/** As much of CBOR as there is in these answers. */
const read = (bytes: Uint8Array) => {
  let at = 0
  const next = (): unknown => {
    const first = bytes[at]!
    at += 1
    const [kind, short] = [first >> 5, first & 31]
    if (short > 24) throw new Error(`a length that needs more than one byte, at ${at}`)
    const count = short < 24 ? short : bytes[at++]!
    const take = () => bytes.slice(at, (at += count))
    if (kind === 0) return count
    if (kind === 1) return -1 - count
    if (kind === 2) return take()
    if (kind === 3) return new TextDecoder().decode(take())
    if (kind === 5) return new Map(Array.from({ length: count }, () => [next(), next()]))
    throw new Error(`nothing for kind ${kind}, at ${at}`)
  }
  const found = next() as Map<unknown, unknown>
  if (at !== bytes.length) throw new Error('something comes after it')
  return found
}

const asked = (extensions?: AuthenticationExtensionsClientInputsJSON) => ({
  challenge: toText(crypto.getRandomValues(new Uint8Array(32))),
  rp: { id: RP, name: 'Shop' },
  user: { id: toText(new TextEncoder().encode('person 1')), name: 'ada@mail.example', displayName: 'Ada' },
  pubKeyCredParams: [{ type: 'public-key' as const, alg: -7 }],
  extensions,
})
const saidIn = (text: string) => new TextDecoder().decode(fromText(text))

/** Whether a website takes this answer to sign in. Throws at whatever is wrong with it. */
const check = ({ response, id, rawId }: AuthenticationResponseJSON, challenge: string, publicKey: string, { flags = 0x1d, count = 0, how = 'sha256' } = {}) => {
  expect(rawId).toBe(id)
  expect(saidIn(response.clientDataJSON)).toBe(`{"type":"webauthn.get","challenge":"${challenge}","origin":"${ORIGIN}","crossOrigin":false}`)
  const said = fromText(response.authenticatorData)
  expect(said.length).toBe(37)
  expect(said.slice(0, 32).toHex()).toBe(hash(RP).toString('hex'))
  expect([said[32], new DataView(said.buffer).getUint32(33)]).toEqual([flags, count])
  const key = createPublicKey({ key: Buffer.from(fromText(publicKey)), format: 'der', type: 'spki' })
  expect(verify(how, Buffer.concat([said, hash(fromText(response.clientDataJSON))]), key, fromText(response.signature)), 'its signature').toBe(true)
}

test('a website can check a new passkey, and every sign-in with it', async () => {
  const options = asked({ credProps: true })
  const { passkey, answer } = await make(options, ORIGIN, true)
  expect(passkey).toMatchObject({ rpId: RP, rpName: 'Shop', userName: 'ada@mail.example', userDisplayName: 'Ada', userHandle: options.user.id, counter: '0', discoverable: 'true' })
  const { response } = answer
  expect(answer).toMatchObject({ id: idOf(passkey), rawId: idOf(passkey), type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: { credProps: { rk: true } } })
  expect(saidIn(response.clientDataJSON)).toBe(`{"type":"webauthn.create","challenge":"${options.challenge}","origin":"${ORIGIN}","crossOrigin":false}`)

  const whole = read(fromText(response.attestationObject))
  expect([...whole.keys()]).toEqual(['fmt', 'attStmt', 'authData'])
  expect([whole.get('fmt'), whole.get('attStmt')]).toEqual(['none', new Map()])
  const said = whole.get('authData') as Uint8Array<ArrayBuffer>
  expect(toText(said)).toBe(response.authenticatorData)
  expect(said.slice(0, 32).toHex()).toBe(hash(RP).toString('hex'))
  expect(said.slice(32, 37).toHex(), 'there, verified, can be on several devices and is, with a new key').toBe('5d00000000')
  expect(said.slice(53, 55).toHex()).toBe('0010')
  expect(toText(said.slice(55, 71))).toBe(idOf(passkey))
  const key = read(said.slice(71))
  expect([...key.keys()]).toEqual([1, 3, -1, -2, -3])
  expect([key.get(1), key.get(3), key.get(-1)]).toEqual([2, -7, 1])
  const [x, y] = [key.get(-2), key.get(-3)] as Uint8Array<ArrayBuffer>[]
  const { publicKey } = response
  expect(createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: toText(x!), y: toText(y!) }, format: 'jwk' }).export({ format: 'der', type: 'spki' }).toString('base64url')).toBe(publicKey)

  // a number in a signature can begin with a zero, or need one more
  for (let times = 0; times < 600; times += 1) {
    const challenge = toText(crypto.getRandomValues(new Uint8Array(32)))
    const signIn = await use(passkey, { challenge }, ORIGIN, true)
    expect(signIn).toMatchObject({ id: idOf(passkey), type: 'public-key', response: { userHandle: options.user.id }, clientExtensionResults: {} })
    check(signIn, challenge, publicKey!)
  }
})

test('it says when the vault is on this device alone', async () => {
  const { passkey, answer } = await make(asked(), ORIGIN, false)
  expect(fromText(answer.response.authenticatorData)[32]).toBe(0x4d)
  expect(answer.clientExtensionResults).toEqual({})
  const challenge = toText(new Uint8Array(32))
  check(await use(passkey, { challenge }, ORIGIN, false), challenge, answer.response.publicKey!, { flags: 0x0d })
})

test('what a website locks with it opens again, and with no other', async () => {
  const [first, second] = [toText(new TextEncoder().encode('one')), toText(new TextEncoder().encode('two'))]
  const { passkey, answer } = await make(asked({ prf: { eval: { first, second } } }), ORIGIN, true)
  const { prf } = answer.clientExtensionResults
  expect(prf).toEqual({ enabled: true, results: { first: expect.stringMatching(/^[\w-]{43}$/), second: expect.stringMatching(/^[\w-]{43}$/) } })
  expect(prf!.results!.first).not.toBe(prf!.results!.second)
  const secrets = async (extensions: AuthenticationExtensionsClientInputsJSON, one: Passkey = passkey) =>
    (await use(one, { challenge: first, extensions }, ORIGIN, true)).clientExtensionResults
  expect(await secrets({ prf: { eval: { first, second } } })).toEqual({ prf: { results: prf!.results } })
  expect(await secrets({ prf: { eval: { first: second } } })).toEqual({ prf: { results: { first: prf!.results!.second } } })
  expect(await secrets({ prf: { eval: { first }, evalByCredential: { [idOf(passkey)]: { first: second } } } }), 'what is for this one comes first').toEqual({ prf: { results: { first: prf!.results!.second } } })
  expect(await secrets({ prf: { eval: { first } } }, (await make(asked(), ORIGIN, true)).passkey)).not.toEqual({ prf: { results: { first: prf!.results!.first } } })
  expect((await make(asked({ prf: {} }), ORIGIN, true)).answer.clientExtensionResults).toEqual({ prf: { enabled: true } })
  expect(await secrets({ prf: {} })).toEqual({ prf: {} })
  expect(await secrets({ prf: { eval: { first } } }, { ...passkey, prf: undefined }), 'one from an import has no such secret').toEqual({ prf: {} })
})

test("it gives the secrets of the standard's own example", async () => {
  // WebAuthn level 3, 16.17.1.2
  const { passkey } = await make(asked(), ORIGIN, true)
  const prf = toText(Uint8Array.fromHex('437e065e723a98b2f08f39d8baf7c53ecb3c363c5e5104bdaaf5d5ca2e028154'))
  const [first, second] = ['02', '03'].map((end) => toText(Uint8Array.fromHex(`576562417574686e20505246207465737420766563746f7273${end}`))) as [string, string]
  const { clientExtensionResults } = await use({ ...passkey, prf }, { challenge: first, extensions: { prf: { eval: { first, second } } } }, ORIGIN, true)
  const { results } = clientExtensionResults.prf!
  expect([results!.first, results!.second!].map((text) => fromText(text).toHex())).toEqual([
    hex('3c33e07d202c3b029cc21f1722767021bf27d595933b3d2b6a1b9d5dddc77fae'),
    hex('a62a8773b19cda90d7ed4ef72a80a804320dbd3997e2f663805ad1fd3293d50b'),
  ])
})

test('one from another password manager signs in, also with a longer curve, an id of its own and a count', async () => {
  const long = generateKeyPairSync('ec', { namedCurve: 'P-384' })
  const id = toText(crypto.getRandomValues(new Uint8Array(48)))
  const passkey: Passkey = {
    credentialId: `b64.${id}`, keyType: 'public-key', keyAlgorithm: 'ECDSA', keyCurve: 'P-384', rpId: RP, userHandle: null, counter: '7',
    keyValue: long.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
  }
  const challenge = toText(new Uint8Array(16))
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_999)
  const signIn = await use(passkey, { challenge }, ORIGIN, true)
  clock.mockRestore()
  expect(signIn.id).toBe(id)
  expect(signIn.response).not.toHaveProperty('userHandle')
  check(signIn, challenge, long.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'), { count: 1_800_000_000, how: 'sha384' })
})
