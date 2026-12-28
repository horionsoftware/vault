/**
 * The event that leads from our script in the page's own world (`passkeys.ts`) to the one beside it (`page.ts`), which hears it at once. The port in it
 * carries one request and its answer.
 */
export const WAY = 'vault-passkey'

/**
 * What a website wants: a new passkey, one to sign in with, or only to know whether Vault has passkeys. `isQuiet`: it waits until somebody picks one at a
 * field. `gone`: it does not want it any more.
 */
export type Asked = { create: PublicKeyCredentialCreationOptionsJSON } | { get: PublicKeyCredentialRequestOptionsJSON, isQuiet: boolean } | { has: true } | { gone: true }
/** `native`: the browser goes on by itself. `refused` is the name of the error that the website gets. */
export type Answer = { answer: RegistrationResponseJSON | AuthenticationResponseJSON } | { native: true } | { refused: string } | { has: true }
