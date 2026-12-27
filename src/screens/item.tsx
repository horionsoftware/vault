import { Copy, ExternalLink, Eye, EyeOff, FolderClosed, PictureInPicture2, Star, Trash2 } from 'lucide-preact'
import type { ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'

import { code } from '../vault/code'
import { type Line, several } from '../vault/entry'
import { isSecret, KINDS, labelOf, wholeAddress, wholeName } from '../vault/kinds'
import type { Item } from '../vault/shown'
import type { Vault } from '../vault/vault'
import { useDelete, useFill } from './fill'
import { timeOf, useHere } from './here'
import { Face, titleOf, typeOf } from './kinds'
import { Clock, Coloured, Press, Screen, useAct, useCopy } from './parts'
import { back } from './place'

export const Part = ({ name, beside, children }: { name: string, beside?: ComponentChildren, children: ComponentChildren }) => (
  <section class="part"><div class="heading"><h2>{name}</h2>{beside}</div><div class="card">{children}</div></section>
)

/** `shows` is how it reads where that is not what is copied. What is `hidden` shows only when somebody asks. */
const Value = ({ label, text = '', shows = text, hidden = false, more }: {
  label: string
  text?: string
  shows?: string
  hidden?: boolean
  more?: ComponentChildren
}) => {
  const copy = useCopy()
  const [isOpen, setOpen] = useState(false)
  if (!text) return null
  return (
    <div class="value">
      <div>
        <span class="label">{label}</span>
        <span class={hidden ? 'code' : undefined}>{!hidden ? shows : isOpen ? <Coloured text={text} /> : <span aria-label="Hidden">••••••••</span>}</span>
      </div>
      {hidden && <Press icon={isOpen ? EyeOff : Eye} label={isOpen ? 'Hide' : 'Show'} of={label} onClick={() => setOpen(!isOpen)} />}
      {more}
      <Press icon={Copy} label="Copy" of={label} onClick={() => void copy(text, label)} />
    </div>
  )
}

const Code = ({ secret }: { secret: string }) => {
  const [now, setNow] = useState<Awaited<ReturnType<typeof code>> | 'none'>()
  useEffect(() => {
    const tick = () => code(secret).then(setNow, () => setNow('none'))
    void tick()
    const timer = setInterval(tick, 500)
    return () => clearInterval(timer)
  }, [secret])
  // another program may have had something else there
  if (now === 'none') return <Value label="Verification code" text={secret} hidden />
  const half = (now?.code.length ?? 0) / 2
  const shows = now && `${now.code.slice(0, half)} ${now.code.slice(half)}`
  return <Value label="Verification code" text={now?.code ?? ' '} shows={shows} more={now && <Clock left={now.left} />} />
}

const Custom = ({ line: { name, value, hidden, type } }: { line: Line }) =>
  type === 'checkbox' ? <label class="check"><input type="checkbox" checked={value === 'true'} disabled />{name}</label>
  : type === 'linked' ? <div><span class="label">{name}</span><div>{labelOf(value)}</div></div>
  : <Value label={name} text={value} hidden={hidden} />

const shortOf = (address: string) => address.replace(/^https:\/\//, '').replace(/^([^/]+)\/$/, '$1')

const Parts = ({ item: { entry } }: { item: Item }) => {
  const { type, parts } = entry
  const part = (name: string) => <Value key={name} label={labelOf(name)} text={parts[name]} hidden={isSecret(name)} />
  const has = (...names: string[]) => names.some((name) => parts[name])
  if (type === 'card') return (
    <Part name={parts.brand && parts.brand !== 'Other' ? `${parts.brand} details` : 'Card details'}>
      {part('cardholderName')}
      {part('number')}
      <Value label="Expiration" text={[parts.expMonth?.padStart(2, '0'), parts.expYear].filter(Boolean).join(' / ')} />
      {part('code')}
    </Part>
  )
  if (type === 'identity') return (
    <>
      {has('title', 'firstName', 'middleName', 'lastName', 'username', 'company') && (
        <Part name="Personal details"><Value label="Name" text={wholeName(parts)} />{part('username')}{part('company')}</Part>
      )}
      {has('ssn', 'passportNumber', 'licenseNumber') && <Part name="Identification">{part('ssn')}{part('passportNumber')}{part('licenseNumber')}</Part>}
      {(has('email', 'phone') || wholeAddress(parts)) && (
        <Part name="Contact info">{part('email')}{part('phone')}<Value label="Address" text={wholeAddress(parts)} /></Part>
      )}
    </>
  )
  // of an import that Vault has no form for
  const known = KINDS[type] ?? Object.keys(parts)
  return has(...known) ? <Part name={typeOf(type).name}>{known.map(part)}</Part> : null
}

export const View = ({ item }: { item: Item }) => {
  const { host: { vault, popOut }, refresh, go } = useHere()
  const { canFill, fill } = useFill()
  const act = useAct()
  const remove = useDelete()
  const { id, deleted, entry, name } = item
  const { type, username, password, code, notes, folder, favourite, sites, lines } = entry
  const passkeys = several<{ creationDate?: string }>(entry, 'passkey')
  const restore = () => act(async () => {
    await vault.restore(id)
    await refresh()
    back('trash')
  })
  const [dates, setDates] = useState<Awaited<ReturnType<Vault['dates']>>>()
  useEffect(() => void vault.dates(id).then(setDates, () => {}), [item])

  return (
    <Screen
      title={titleOf('View', type)}
      back={() => back(deleted ? 'trash' : '')}
      beside={popOut && <Press icon={PictureInPicture2} label="Open in a window" onClick={() => void popOut()} />}
      foot={(
        <>
          {deleted ?
            <button type="button" class="main" onClick={() => void restore()}>Restore</button> :
            <button type="button" class="main" onClick={() => go(`edit/${id}`)}>Edit</button>}
          <Press icon={Trash2} label="Delete" class="icon danger" onClick={() => void remove(item, () => back(deleted ? 'trash' : ''))} />
        </>
      )}
    >
      <div class="stack">
        <div class="card head">
          <div><Face item={item} /><span>{name}</span>{favourite && <Star aria-label="Favorite" fill="currentColor" />}</div>
          <div><FolderClosed aria-hidden />{folder || 'No folder'}</div>
          {!deleted && canFill(entry) && <button type="button" class="main" onClick={() => void fill(item)}>Autofill</button>}
        </div>
        {(username || password || code || passkeys.length > 0) && (
          <Part name="Login credentials">
            <Value label="Username" text={username} />
            <Value label="Password" text={password} hidden />
            {code && <Code secret={code} />}
            {passkeys.map(([id, { creationDate }]) => (
              <div key={id}><span class="label">Passkey</span><div>{creationDate ? `Created ${timeOf(Date.parse(creationDate))}` : 'Kept'}</div></div>
            ))}
          </Part>
        )}
        <Parts item={item} />
        {sites.length > 0 && (
          <Part name="Autofill options">
            {sites.map(({ address }) => (
              <Value
                key={address}
                label="Website"
                text={address}
                shows={shortOf(address)}
                // any other kind of address could run something
                more={/^https?:\/\//.test(address) && (
                  <a class="icon" href={address} target="_blank" rel="noreferrer" title="Open website" onClick={() => void vault.use(id)}><ExternalLink aria-hidden /></a>
                )}
              />
            ))}
          </Part>
        )}
        {notes && <Part name="Additional options"><Value label="Note" text={notes} /></Part>}
        {lines.length > 0 && <Part name="Custom fields">{lines.map((line) => <Custom key={line.id} line={line} />)}</Part>}
        <Part name="Item history">
          <div class="past">
            {dates && <div>Last edited: {timeOf(dates.edited)}</div>}
            {dates && <div>Created: {timeOf(dates.created)}</div>}
            {(!!dates?.before || broughtWith(item).length > 0) && <button type="button" class="quiet" onClick={() => go(`past/${id}`)}>Earlier values</button>}
          </div>
        </Part>
      </div>
    </Screen>
  )
}

/** The passwords of before that came with an import of Bitwarden. */
const broughtWith = ({ entry }: Item) =>
  (entry as { bitwarden?: { passwordHistory?: { password: string, lastUsedDate: string }[] } }).bitwarden?.passwordHistory ?? []

const LABELS: Record<string, string> = { name: 'Name', username: 'Username', password: 'Password', code: 'Authenticator key', notes: 'Note' }

/** What its fields held before. */
export const Past = ({ item }: { item: Item }) => {
  const { host: { vault } } = useHere()
  const [all, setAll] = useState<{ label: string, text: string, hidden: boolean, at: number }[]>()
  useEffect(() => {
    const brought = broughtWith(item).map(({ password, lastUsedDate }) => ({ label: 'Password', text: password, hidden: true, at: Date.parse(lastUsedDate) }))
    void vault.earlier(item.id).then((earlier) => {
      const own = earlier.flatMap(({ field, value, at }) =>
        field.startsWith('line ') ? [{ label: (value as Line).name, text: (value as Line).value, hidden: (value as Line).hidden, at }]
        : LABELS[field] ? [{ label: LABELS[field], text: value as string, hidden: ['password', 'code'].includes(field), at }]
        : [])
      setAll([...own, ...brought].sort((one, other) => other.at - one.at))
    }, () => {})
  }, [item])
  return (
    <Screen title="Earlier values" back={() => back(`item/${item.id}`)}>
      {all?.length === 0 && <p class="none">Nothing yet</p>}
      <ul class="stack">
        {all?.map(({ label, text, hidden, at }) => <li key={`${label} ${at}`} class="card"><Value label={`${label}, ${timeOf(at)}`} text={text} hidden={hidden} /></li>)}
      </ul>
    </Screen>
  )
}
