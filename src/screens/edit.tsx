import { CircleMinus, FolderPlus, Pencil, PictureInPicture2, Plus, RefreshCw, ScanQrCode, Settings2, Star, Trash2 } from 'lucide-preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'

import { changes, type Entry, type Line, newLineId, RULES, type Rule, several, type Site, toEntry, toFields } from '../vault/entry'
import { isSecret, KINDS, labelOf } from '../vault/kinds'
import type { Item } from '../vault/shown'
import { addressOf, hostOf } from '../vault/tidy'
import { useDelete, useFill } from './fill'
import { FolderName } from './folders'
import { Generator } from './generator'
import { timeOf, useHere } from './here'
import type { Draft } from './host'
import { Part } from './item'
import { titleOf, typeOf } from './kinds'
import { Area, Check, Dialog, Field, Pick, Press, Refusal, Screen, Secret, useWork } from './parts'
import { back, placeNow } from './place'

export const RULE_NAMES: Record<Rule, string> = {
  domain: 'Base domain',
  host: 'Host',
  start: 'Starts with',
  exact: 'Exact',
  pattern: 'Regular expression',
  never: 'Never',
}

const BRANDS: [name: string, RegExp][] = [
  ['Visa', /^4/],
  ['Mastercard', /^(5[1-5]|2[2-7])/],
  ['American Express', /^3[47]/],
  ['Diners Club', /^3[068]/],
  ['JCB', /^35/],
  ['UnionPay', /^62/],
  ['RuPay', /^(60[^1]|81|82|508)/],
  ['Discover', /^6(01|4|5)/],
  ['Maestro', /^(5|6)/],
  ['Other', /$^/],
]
const MONTHS = Array.from({ length: 12 }, (_, at) => [String(at + 1), `${String(at + 1).padStart(2, '0')} - ${new Date(2026, at).toLocaleDateString('en-GB', { month: 'long' })}`] as const)
const TITLES = ['Mr', 'Mrs', 'Ms', 'Mx', 'Dr']
const NONE = ['', 'Select'] as const
/** With what an import brought and no list has. */
const listOf = (names: string[], value = '') => [NONE, ...[...names, ...(value && !names.includes(value) ? [value] : [])].map((name) => [name, name] as const)]

const isAddress = ({ address, rule }: Site) => rule === 'pattern' || !!hostOf(addressOf(address.trim()))
/** What the person typed as the vault keeps it: whoever wants a thing gone empties its field. */
const tidied = ({ sites, parts, lines, ...others }: Entry): Entry => ({
  ...(Object.fromEntries(Object.entries(others).filter(([, value]) => value !== '' && value !== false)) as Omit<Entry, 'sites' | 'parts' | 'lines'>),
  sites: sites.filter(({ address }) => address.trim()).map((site) => ({ ...site, address: site.rule === 'pattern' ? site.address.trim() : addressOf(site.address.trim()) })),
  parts: Object.fromEntries(Object.entries(parts).filter(([, value]) => value)),
  lines: lines.filter(({ name, value }) => name || value),
})

const KINDS_OF_LINE = [['text', 'Text'], ['hidden', 'Hidden'], ['checkbox', 'Checkbox'], ['linked', 'Linked']] as const
type KindOfLine = (typeof KINDS_OF_LINE)[number][0]

/** Asks what a new field is, or for another name of one that is there. */
const LineName = ({ line, set, close }: { line?: Line, set: (name: string, kind: KindOfLine) => void, close: () => void }) => {
  const [name, setName] = useState(line?.name ?? '')
  const [kind, setKind] = useState<KindOfLine>('text')
  return (
    <Dialog title={line ? 'Edit field' : 'Add field'} close={close}>
      <form
        autocomplete="off"
        onSubmit={(event) => {
          event.preventDefault()
          set(name, kind)
          close()
        }}
      >
        {!line && <Pick label="Field type" value={kind} set={(kind) => setKind(kind as KindOfLine)} from={KINDS_OF_LINE.slice()} />}
        <Field label="Field label" value={name} set={setName} keyboard />
        <div class="two"><button class="main">{line ? 'Save' : 'Add'}</button><button type="button" onClick={close}>Cancel</button></div>
      </form>
    </Dialog>
  )
}

/** The form of an item. Without an `item` its draft says what it makes. */
export const Edit = ({ id, item }: { id: string, item?: Item }) => {
  const { host: { vault, page, popOut }, folders, settings, draft, keep, refresh, go, ask, say } = useHere()
  const { group, fill } = useFill()
  const { busy, said, run } = useWork()
  const remove = useDelete()
  const form = useRef<HTMLFormElement>(null)
  const [{ before, after }, show] = useState((): Draft[number] => {
    const start = item?.entry ?? toEntry({ type: 'login' })
    return draft.find((one) => one.id === id) ?? { id, before: start, after: start }
  })
  const [makes, setMakes] = useState<'username' | 'password'>()
  /** The site whose rule shows, and the one that is no address. */
  const [open, setOpen] = useState(-1)
  const [wrong, setWrong] = useState<string>()
  // fields that come later get the keyboard
  const [grows, setGrows] = useState(false)

  const put = (after: Entry) => {
    const next = { id, before, after, origin: page && new URL(page.href).origin }
    show(next)
    void keep(id, next)
    setWrong(undefined)
  }
  const set = (to: Partial<Entry>) => put({ ...after, ...to })
  const { type, name = '', folder = '', favourite, username = '', password = '', code = '', notes = '', reprompt, sites, parts, lines } = after
  const login = type === 'login'
  const passkeys = several<{ creationDate?: string }>(after, 'passkey')
  useLayoutEffect(() => {
    // a page can wait for its new password already
    if (!item) void keep(id, { id, before, after, origin: page && new URL(page.href).origin })
  }, [])

  // somebody can type on, or go, while the page is looked at
  const latest = useRef(after)
  latest.current = after
  const scan = async () => {
    const found = await page!.scan().catch(() => null)
    if (!form.current) return
    if (!found) return say(found === null ? 'Open Vault with its button to scan' : 'No QR code found')
    put({ ...latest.current, code: found })
    say(code ? 'Authenticator key replaced' : 'Authenticator key added')
  }

  const save = async () => {
    const entry = tidied(after)
    if (!name.trim()) {
      setWrong('name')
      form.current!.querySelector('input')!.focus()
      return
    }
    const bad = sites.findIndex((site) => site.address.trim() && !isAddress(site))
    if (bad >= 0) {
      setWrong(`site ${bad}`)
      form.current!.querySelectorAll<HTMLInputElement>('[inputmode=url]')[bad]!.focus()
      return
    }
    // a field that somebody took away while the form was open is an empty one
    await vault.set(id, item ? changes(before, entry) : toFields(entry))
    await refresh()
    // not before the item is known, or the list would show for a moment
    await keep(id)
    say(item ? 'Saved' : `${typeOf(type).name} added`)
    // a page that waits for the login that was just made, which has no password from before. A popup in a window of its own stays after that
    if (login && !item && page && group(entry) !== 'other' && (await page.kinds()).some((kind) => /assword/.test(kind))) await fill({ id, entry }, '')
    // beside the list the person can be at another item by now
    if (placeNow() !== `edit/${id}`) return
    if (item) back(`item/${id}`)
    else go(`item/${id}`, true)
  }
  const cancel = async () => {
    await keep(id)
    back(item ? `item/${id}` : '')
  }

  const part = (name: string, more: Partial<Parameters<typeof Field>[0]> = {}) => {
    const given = { label: labelOf(name), value: parts[name] ?? '', set: (value: string) => set({ parts: { ...parts, [name]: value } }), ...more }
    return isSecret(name) ? <Secret key={name} {...given} /> : <Field key={name} {...given} />
  }
  const setNumber = (number: string) => {
    const known = BRANDS.find(([, begins]) => begins.test(number.replace(/\D/g, '')))?.[0]
    set({ parts: { ...parts, number, ...(known && { brand: known }) } })
  }
  const addLine = () => ask((close) => (
    <LineName
      set={(name, kind) => {
        setGrows(true)
        const value = kind === 'checkbox' ? 'false' : kind === 'linked' ? linkable[0]! : ''
        set({ lines: [...lines, { id: newLineId(), name, value, hidden: kind === 'hidden', ...((kind === 'checkbox' || kind === 'linked') && { type: kind }) }] })
      }}
      close={close}
    />
  ))
  const linkable = login ? ['username', 'password'] : KINDS[type] ?? ['name']

  if (makes) return (
    <Generator
      kinds={makes === 'username' ? ['username'] : ['password', 'words']}
      take={(made) => {
        set({ [makes]: made })
        setMakes(undefined)
      }}
      leave={() => setMakes(undefined)}
    />
  )
  return (
    <Screen
      title={titleOf(item ? 'Edit' : 'New', type)}
      back={() => void cancel()}
      beside={popOut && <Press icon={PictureInPicture2} label="Open in a window" onClick={() => void popOut()} />}
      foot={(
        <>
          <button class="main" form="edit" aria-disabled={busy}>Save</button>
          <button type="button" onClick={() => void cancel()}>Cancel</button>
          {item && (
            <Press
              icon={Trash2}
              label="Delete"
              class="icon danger"
              onClick={() => void remove(item, () => {
                void keep(id)
                go('', true)
              })}
            />
          )}
        </>
      )}
    >
      <form
        id="edit"
        ref={form}
        autocomplete="off"
        onSubmit={(event) => {
          event.preventDefault()
          void run(save)
        }}
      >
        {said && <Refusal>{said}</Refusal>}
        <Part
          name="Item details"
          beside={(
            <Press
              icon={Star}
              label="Favorite"
              aria-pressed={!!favourite}
              class={favourite ? 'icon on' : 'icon'}
              onClick={() => set({ favourite: !favourite })}
            />
          )}
        >
          <Field label="Item name" value={name} set={(name) => set({ name })} wrong={wrong === 'name' ? 'It needs a name' : undefined} keyboard={!item} />
          <Pick
            label="Folder"
            value={folder}
            set={(folder) => set({ folder })}
            from={[['', 'No folder'], ...[...new Set([...folders, ...(folder ? [folder] : [])])].map((name) => [name, name] as const)]}
            beside={<Press icon={FolderPlus} label="New folder" onClick={() => void ask((close) => <FolderName then={(folder) => set({ folder })} close={close} />)} />}
          />
        </Part>
        {login && (
          <Part name="Login credentials">
            <Field
              label="Username"
              autocapitalize="off"
              value={username}
              set={(username) => set({ username })}
              beside={<Press icon={RefreshCw} label="Generate" of="Username" onClick={() => setMakes('username')} />}
            />
            <Secret
              label="Password"
              value={password}
              set={(password) => set({ password })}
              beside={<Press icon={RefreshCw} label="Generate" of="Password" onClick={() => setMakes('password')} />}
            />
            {passkeys.map(([passkey, { creationDate }]) => (
              <div key={passkey} class="value">
                <div><span class="label">Passkey</span><span>{creationDate ? `Created ${timeOf(Date.parse(creationDate))}` : 'Kept'}</span></div>
                <Press
                  icon={CircleMinus}
                  label="Remove"
                  of="Passkey"
                  class="icon danger"
                  onClick={() => put(Object.fromEntries(Object.entries(after).filter(([name]) => name !== `passkey ${passkey}`)) as Entry)}
                />
              </div>
            ))}
            <Secret
              label="Authenticator key"
              value={code}
              set={(code) => set({ code })}
              beside={page && <Press icon={ScanQrCode} label="Scan QR code" onClick={() => void run(scan)} />}
            />
          </Part>
        )}
        {type === 'card' && (
          <Part name="Card details">
            {part('cardholderName')}
            {part('number', { inputmode: 'numeric', set: setNumber })}
            <Pick label="Brand" value={parts.brand ?? ''} set={(brand) => set({ parts: { ...parts, brand } })} from={listOf(BRANDS.map(([name]) => name), parts.brand)} />
            <div class="pair">
              <Pick label="Expiration month" value={parts.expMonth ?? ''} set={(expMonth) => set({ parts: { ...parts, expMonth } })} from={[NONE, ...MONTHS]} />
              {part('expYear', { label: 'Expiration year', inputmode: 'numeric' })}
            </div>
            {part('code', { inputmode: 'numeric' })}
          </Part>
        )}
        {type === 'identity' && (
          <>
            <Part name="Personal details">
              <Pick label="Title" value={parts.title ?? ''} set={(title) => set({ parts: { ...parts, title } })} from={listOf(TITLES, parts.title)} />
              {['firstName', 'middleName', 'lastName', 'username', 'company'].map((name) => part(name))}
            </Part>
            <Part name="Identification">{['ssn', 'passportNumber', 'licenseNumber'].map((name) => part(name))}</Part>
            <Part name="Contact info">{part('email', { inputmode: 'email' })}{part('phone', { inputmode: 'tel' })}</Part>
            <Part name="Address">{['address1', 'address2', 'address3', 'city', 'state', 'postalCode', 'country'].map((name) => part(name))}</Part>
          </>
        )}
        {type === 'sshKey' && (
          <Part name="SSH key">
            <Area label="Private key" secret value={parts.privateKey ?? ''} set={(privateKey) => set({ parts: { ...parts, privateKey } })} />
            {part('publicKey')}
            {part('keyFingerprint')}
          </Part>
        )}
        {!login && !KINDS[type] && Object.keys(parts).length > 0 && <Part name={typeOf(type).name}>{Object.keys(before.parts).map((name) => part(name))}</Part>}
        {login && (
          <Part name="Autofill options">
            {sites.map((site, at) => (
              <div key={at} class="stack">
                <Field
                  label={at ? `Website ${at + 1}` : 'Website'}
                  wrong={wrong === `site ${at}` ? 'Not a website' : undefined}
                  inputmode="url"
                  autocapitalize="off"
                  value={site.address}
                  set={(address) => set({ sites: sites.with(at, { ...site, address }) })}
                  keyboard={grows}
                  beside={(
                    <>
                      <Press icon={Settings2} label="Match detection" of={site.address} aria-expanded={open === at} onClick={() => setOpen(open === at ? -1 : at)} />
                      <Press icon={CircleMinus} label="Remove" of={site.address || 'Website'} class="icon danger" onClick={() => set({ sites: sites.toSpliced(at, 1) })} />
                    </>
                  )}
                />
                {open === at && (
                  <Pick
                    label="Match detection"
                    value={site.rule ?? ''}
                    set={(rule) => set({ sites: sites.with(at, { address: site.address, ...(rule && { rule: rule as Rule }) }) })}
                    from={[['', `Default (${RULE_NAMES[settings.rule]})`], ...RULES.map((rule) => [rule, RULE_NAMES[rule]] as const)]}
                  />
                )}
              </div>
            ))}
            <button
              type="button"
              class="quiet add"
              onClick={() => {
                setGrows(true)
                set({ sites: [...sites, { address: '' }] })
              }}
            >
              <Plus aria-hidden />Add website
            </button>
          </Part>
        )}
        <Part name="Additional options">
          <Area label="Notes" value={notes} set={(notes) => set({ notes })} />
          <Check name="Ask for the main password" isOn={!!reprompt} turn={() => set({ reprompt: !reprompt })} />
          {!lines.length && <button type="button" class="quiet add" onClick={() => void addLine()}><Plus aria-hidden />Add field</button>}
        </Part>
        {lines.length > 0 && (
          <Part name="Custom fields">
            {lines.map((line, at) => {
              const change = (to: Partial<Line>) => set({ lines: lines.with(at, { ...line, ...to }) })
              const given = { label: line.name || 'Field', value: line.value, set: (value: string) => change({ value }), keyboard: grows }
              return (
                <div key={line.id} class="row-end">
                  <div>
                    {line.type === 'checkbox' ? <Check name={line.name} isOn={line.value === 'true'} turn={() => change({ value: String(line.value !== 'true') })} keyboard={grows} />
                      : line.type === 'linked' ? <Pick {...given} from={[...new Set([...linkable, line.value])].map((name) => [name, labelOf(name)] as const)} />
                      : line.hidden ? <Secret {...given} />
                      : <Field {...given} />}
                  </div>
                  <Press icon={Pencil} label="Edit field" of={line.name} onClick={() => void ask((close) => <LineName line={line} set={(name) => change({ name })} close={close} />)} />
                  <Press icon={CircleMinus} label="Remove" of={line.name || 'Field'} class="icon danger" onClick={() => set({ lines: lines.toSpliced(at, 1) })} />
                </div>
              )
            })}
            <button type="button" class="quiet add" onClick={() => void addLine()}><Plus aria-hidden />Add field</button>
          </Part>
        )}
      </form>
    </Screen>
  )
}
