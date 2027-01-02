import type { Fkn } from '../../../src/vault/device'
import type { Bitwarden } from '../../../src/screens/host'
import { type Reach, Unreached, type Vault } from '../../../src/vault/vault'
import { account, computer } from '../../fakes'

/** A test changes what is beside the screens through this. */
const standIn = {
  /** The FKN account, and another device of somebody. */
  mine: account(),
  computer: () => computer().window(),
  /** Whose account it is. */
  name: 'Ben',
  /** Why FKN cannot be asked, or nothing when it can. */
  why: 'signed out' as Unreached['why'] | undefined,
  /** What `signIn` makes of it. */
  whyThen: undefined as Unreached['why'] | undefined,
  /** The account has no room for a vault. */
  isFull: false,
  /** FKN answers after this. */
  wait: Promise.resolve(),
  /** How a Bitwarden account stands, and after the next press. Or what that press hears instead. */
  bitwarden: undefined as Bitwarden | undefined,
  next: undefined as Bitwarden | 'no' | Error | undefined,
  /** Has the screens look again, as after a change in another window. */
  tell: () => {},
  /** Every call that leaves the screens. */
  calls: [] as unknown[][],
  /** How many icons of websites were drawn, and with them their rows. */
  drawn: 0,
  /** Whether the page takes what is filled in, or the site of a frame that the person has to agree to first. */
  fills: true as boolean | string,
  /** A picture of the page as a data address, or nothing when the browser gives none. */
  shows: undefined as string | undefined | Promise<string | undefined>,
  steps: ["Turn off Chrome's password saving", 'Pin Vault'],
  vault: undefined as unknown as Vault,
}
type StandIn = typeof standIn
declare global {
  var standIn: StandIn
}
globalThis.standIn = standIn

export const reach: Reach = async (work) => {
  await standIn.wait
  if (standIn.why) throw new Unreached(standIn.why)
  const signOut = async () => {
    standIn.calls.push(['signOut'])
    standIn.why = 'signed out'
  }
  const write: Fkn['write'] = async (...given) => {
    if (standIn.isFull) throw new Unreached('full')
    return standIn.mine.fkn.write(...given)
  }
  return work({ ...standIn.mine.fkn, write, name: async () => standIn.name, signOut })
}

export const signIn = async () => {
  standIn.calls.push(['signIn'])
  await standIn.wait
  // where FKN does not answer, nobody can be asked
  if (standIn.whyThen === 'silent') throw new Unreached('silent')
  standIn.why = standIn.whyThen
  return !standIn.why
}
