import { CreditCard, FileText, Globe, IdCard, KeyRound, type LucideIcon, StickyNote } from 'lucide-preact'

import type { Entry } from '../vault/entry'
import { labelOf, wholeAddress } from '../vault/kinds'
import type { Item } from '../vault/shown'
import { useHere } from './here'

/** What somebody can make, in the order of the menus. */
export const TYPES: Record<string, { name: string, icon: LucideIcon }> = {
  login: { name: 'Login', icon: Globe },
  card: { name: 'Card', icon: CreditCard },
  identity: { name: 'Identity', icon: IdCard },
  note: { name: 'Note', icon: StickyNote },
  sshKey: { name: 'SSH key', icon: KeyRound },
}
/** An import can bring others. */
export const typeOf = (type: string) => TYPES[type] ?? { name: labelOf(type), icon: FileText }
/** Such as `View login`. */
export const titleOf = (does: string, type: string) => {
  const { name } = typeOf(type)
  return `${does} ${name.startsWith('SSH') ? name : name.toLowerCase()}`
}

/** The first address that a browser can open, of those that count before those that never do. Any other kind could run something. */
export const websiteOf = ({ sites }: Entry) => {
  const open = sites.filter(({ address, rule }) => rule !== 'pattern' && /^https?:\/\//.test(address))
  return (open.find(({ rule }) => rule !== 'never') ?? open[0])?.address
}

export const Face = ({ item: { entry } }: { item: Item }) => {
  const { host: { iconOf }, settings: { icons } } = useHere()
  const { icon: Icon } = typeOf(entry.type)
  const website = websiteOf(entry)
  return <span class="kind">{icons && iconOf && website ? <img src={iconOf(website)} alt="" /> : <Icon aria-hidden />}</span>
}

type Value = { what: string, text: string }
/** What can be copied of an item from the list. */
export const copiesOf = ({ type, username, password, code, notes, parts }: Entry): Value[] => {
  const part = (name: string) => ({ what: labelOf(name), text: parts[name] })
  const all: Record<string, { what: string, text?: string }[]> = {
    login: [{ what: 'Username', text: username }, { what: 'Password', text: password }, { what: 'Verification code', text: code }],
    card: [part('number'), part('code')],
    identity: [part('username'), part('email'), part('phone'), { what: 'Address', text: wholeAddress(parts) }],
    note: [{ what: 'Note', text: notes }],
    sshKey: [part('privateKey'), part('publicKey'), part('keyFingerprint')],
  }
  return (all[type] ?? Object.keys(parts).map(part)).filter((value): value is Value => !!value.text)
}
