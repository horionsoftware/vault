import { type Answer, type Asked, WAY } from './way'

/**
 * Runs in the world of the page itself, before any script of the page, and puts Vault where a website makes or uses a passkey. The page can read and
 * change all of this. So it says only what is wanted, and the background knows by itself which website that is.
 */

/** Throws for anything else, as the browser does. */
const toText = (source: BufferSource) => {
  const { buffer, byteOffset, byteLength } = ArrayBuffer.isView(source) ? source : new DataView(source)
  return new Uint8Array(buffer, byteOffset, byteLength).toBase64({ alphabet: 'base64url', omitPadding: true })
}
const nameOf = (name?: string) => {
  if (name === undefined) throw new TypeError('no name')
  return String(name)
}
const toBytes = (text: string) => Uint8Array.fromBase64(text, { alphabet: 'base64url' }).buffer

/** Nobody hears it where Vault is not there any more. */
const ask = async (asked: Asked, signal?: AbortSignal | null) => {
  // Chrome opens some pages before somebody goes there, and only then it is a page of theirs
  if ('prerendering' in document && document.prerendering) await new Promise((done) => document.addEventListener('prerenderingchange', done, { once: true }))
  signal?.throwIfAborted()
  return new Promise<Answer>((resolve, reject) => {
    const { port1, port2 } = new MessageChannel()
    if (window.dispatchEvent(new MessageEvent(WAY, { cancelable: true, ports: [port2] }))) return resolve({ native: true })
    port1.onmessage = ({ data }) => resolve(data)
    signal?.addEventListener('abort', () => {
      port1.postMessage({ gone: true })
      reject(signal.reason)
    })
    port1.postMessage(asked)
  })
}

const secretsOf = ({ first, second }: AuthenticationExtensionsPRFValues) => ({ first: toText(first), ...(second && { second: toText(second) }) })
const extensionsOf = ({ credProps, prf }: AuthenticationExtensionsClientInputs): AuthenticationExtensionsClientInputsJSON => ({
  credProps,
  prf: prf && {
    eval: prf.eval && secretsOf(prf.eval),
    evalByCredential: prf.evalByCredential && Object.fromEntries(Object.entries(prf.evalByCredential).map(([id, values]) => [id, secretsOf(values)])),
  },
})
const idsOf = (all: PublicKeyCredentialDescriptor[] = []) => [...all].map(({ id, transports, type }) => ({ id: toText(id), type, transports: transports && [...transports] }))

const createOf = ({ challenge, rp, user, pubKeyCredParams, excludeCredentials, extensions }: PublicKeyCredentialCreationOptions): Asked => ({
  create: {
    challenge: toText(challenge),
    rp: { id: rp.id, name: nameOf(rp.name) },
    user: { id: toText(user.id), name: nameOf(user.name), displayName: nameOf(user.displayName) },
    // some websites write the number as text
    pubKeyCredParams: [...pubKeyCredParams].map(({ alg, type }) => ({ alg: Number(alg), type })),
    excludeCredentials: idsOf(excludeCredentials),
    // a browser takes `null` for nothing
    extensions: extensionsOf(extensions ?? {}),
  },
})
const getOf = ({ challenge, rpId, allowCredentials, extensions }: PublicKeyCredentialRequestOptions, isQuiet: boolean): Asked => ({
  get: { challenge: toText(challenge), rpId, allowCredentials: idsOf(allowCredentials), extensions: extensionsOf(extensions ?? {}) },
  isQuiet,
})

/** What a website gets is of the browser's own classes, which some of them look at. */
const like = (one: { prototype: object }, values: object) =>
  Object.create(one.prototype, Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value, enumerable: true, configurable: true }])))

const toCredential = (answer: RegistrationResponseJSON | AuthenticationResponseJSON): PublicKeyCredential => {
  const { response, clientExtensionResults: { prf, ...others } } = answer
  const { results } = prf ?? {}
  const given = {
    ...others,
    ...(prf && { prf: { ...prf, ...(results && { results: { first: toBytes(results.first), ...(results.second && { second: toBytes(results.second) }) } }) } }),
  }
  const own = 'attestationObject' in response ?
    like(AuthenticatorAttestationResponse, {
      clientDataJSON: toBytes(response.clientDataJSON),
      attestationObject: toBytes(response.attestationObject),
      getAuthenticatorData: () => toBytes(response.authenticatorData),
      getPublicKey: () => toBytes(response.publicKey!),
      getPublicKeyAlgorithm: () => response.publicKeyAlgorithm,
      getTransports: () => response.transports,
    }) :
    like(AuthenticatorAssertionResponse, {
      clientDataJSON: toBytes(response.clientDataJSON),
      authenticatorData: toBytes(response.authenticatorData),
      signature: toBytes(response.signature),
      userHandle: response.userHandle ? toBytes(response.userHandle) : null,
    })
  return like(PublicKeyCredential, {
    id: answer.id,
    rawId: toBytes(answer.rawId),
    type: answer.type,
    authenticatorAttachment: answer.authenticatorAttachment,
    response: own,
    getClientExtensionResults: () => given,
    toJSON: () => answer,
  })
}

/** What the website gets of an answer. The browser goes on by itself where Vault has none, or the person wants another one. */
const end = (came: Answer, native: () => Promise<Credential | null>) => {
  if ('refused' in came) throw new DOMException('The operation either timed out or was not allowed.', came.refused)
  return 'answer' in came ? toCredential(came.answer) : native()
}

const start = () => {
  const { create, get } = CredentialsContainer.prototype

  CredentialsContainer.prototype.create = async function (options) {
    const native = () => create.call(this, options)
    const { publicKey, signal, mediation } = (options ?? {}) as CredentialCreationOptions & { mediation?: string }
    // what is not as it has to be is for the browser, which says so in its own words
    const asked = publicKey && !signal?.aborted && mediation !== 'conditional' && attempt(() => createOf(publicKey))
    return asked ? end(await ask(asked, signal), native) : native()
  }

  CredentialsContainer.prototype.get = async function (options) {
    const native = () => get.call(this, options)
    const { publicKey, signal, mediation } = options ?? {}
    const isQuiet = mediation === 'conditional'
    const asked = publicKey && !signal?.aborted && mediation !== 'silent' && attempt(() => getOf(publicKey, isQuiet))
    if (!asked) return native()
    if (!isQuiet) return end(await ask(asked, signal), native)
    // it waits until somebody picks one at a field: one of Vault, or one of the browser. The other one ends then
    const over = new AbortController()
    const both = AbortSignal.any([over.signal, ...(signal ? [signal] : [])])
    const theirs = get.call(this, { ...options, signal: both })
    const ours = ask(asked, both).then((answer) => end(answer, () => theirs))
    return Promise.any([ours, theirs]).catch(({ errors }: AggregateError) => { throw errors[0] }).finally(() => over.abort())
  }

  const { isUserVerifyingPlatformAuthenticatorAvailable: isThere, getClientCapabilities: can } = PublicKeyCredential
  const isHere = async () => 'has' in (await ask({ has: true }))
  PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = async () => (await isHere()) || isThere.call(PublicKeyCredential)
  if (can) {
    const here = { conditionalGet: true, passkeyPlatformAuthenticator: true, userVerifyingPlatformAuthenticator: true, 'extension:credProps': true, 'extension:prf': true }
    PublicKeyCredential.getClientCapabilities = async () => ({ ...(await can.call(PublicKeyCredential)), ...((await isHere()) && here) })
  }
}

const attempt = <T>(work: () => T) => {
  try {
    return work()
  } catch {
    return undefined
  }
}

// Not on http, but for a computer's own. What was put here before an update of Vault goes on, and finds the new script beside it
if ('PublicKeyCredential' in window && !(WAY in CredentialsContainer.prototype.get)) {
  start()
  Object.defineProperty(CredentialsContainer.prototype.get, WAY, { value: true })
}
