import { ArrowLeftRight, Bell, ChevronRight, Download, FileLock2, FolderClosed, Info, LockKeyhole, type LucideIcon, Palette, RotateCcw, ShieldCheck, TextCursorInput, Trash2, Upload, Vault as Safe } from 'lucide-preact'
import type { ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'

import { version } from '../../package.json'
import { toBitwarden } from '../vault/bitwarden'
import { type Rule, RULES } from '../vault/entry'
import type { Bytes } from '../vault/file'
import { readExport } from '../vault/import'
import type { Fields } from '../vault/items'
import type { Item } from '../vault/shown'
import { addressOf, hostOf } from '../vault/tidy'
import { RULE_NAMES } from './edit'
import { useConfirm, useDelete } from './fill'
import { FILE_WORDS, number, useHere, whyOf } from './here'
import type { Host, Settings as Choices } from './host'
import { Face } from './kinds'
import { Long } from './long'
import { Ask, Check, Choose, Corner, Dialog, download, Field, Form, Pick, Press, Refusal, Screen, Secret, useAct, useWork } from './parts'
import { forgetPasskey, makePasskey } from './passkey'
import { back } from './place'
import { NewPassword, Remove } from './start'

/** Such as `2026-12-22`, which is how Sweden writes a day. */
const today = () => new Date().toLocaleDateString('sv')

export const Go = ({ icon: Icon, to, children }: { icon?: LucideIcon, to: string, children: ComponentChildren }) => {
  const { go } = useHere()
  return <li><button type="button" onClick={() => go(to)}>{Icon && <Icon aria-hidden />}<b>{children}</b><ChevronRight aria-hidden /></button></li>
}

export const Settings = () => {
  const { host: { shortcut } } = useHere()
  return (
    <Screen title="Settings" beside={<Corner />}>
      <ul class="lines">
        <Go icon={ShieldCheck} to="settings/security">Account security</Go>
        <Go icon={TextCursorInput} to="settings/autofill">Autofill</Go>
        {shortcut && <Go icon={Bell} to="settings/notifications">Notifications</Go>}
        <Go icon={Safe} to="settings/vault">Vault</Go>
        <Go icon={Palette} to="settings/appearance">Appearance</Go>
        <Go icon={Info} to="settings/about">About</Go>
      </ul>
    </Screen>
  )
}

const Inner = ({ title, children }: { title: string, children: ComponentChildren }) => (
  <Screen title={title} back={() => back('settings')}><div class="stack">{children}</div></Screen>
)
/** A choice that is on or off. */
const Turn = ({ name, of }: { name: string, of: keyof { [Name in keyof Choices as Choices[Name] extends boolean ? Name : never]: true } }) => {
  const { settings, choose } = useHere()
  return <Check name={name} isOn={settings[of]} turn={() => void choose({ [of]: !settings[of] })} />
}
const NewPin = ({ close }: { close: () => void }) => {
  const { host: { pin }, refresh } = useHere()
  const [text, setText] = useState('')
  const save = async () => {
    if (text.length < 4) return 'At least 4 characters'
    await pin!.set(text)
    await refresh()
    close()
  }
  return (
    <Dialog title="Unlock with a PIN" close={close}>
      <Form button="Save" send={save}><Secret label="PIN" type="password" autocomplete="new-password" value={text} set={setText} keyboard /></Form>
    </Dialog>
  )
}

export const Security = () => {
  const { host, status, settings, choose, refresh, ask } = useHere()
  const { vault, openTab, shortcut, pin, hearsLock } = host
  const act = useAct()
  const turnPin = () => (status.pin ? act(() => pin!.set().then(refresh)) : ask((close) => <NewPin close={close} />))
  const turnPasskey = async () => {
    if (status.passkey) {
      await vault.dropPasskey()
      forgetPasskey(status.passkey.id)
    } else {
      const made = await makePasskey()
      if (made === 'cannot') return 'This passkey cannot open the vault'
      if (made) await vault.keepPasskey(made)
    }
    await refresh()
  }
  return (
    <Inner title="Account security">
      <div class="card">
        <div>
          {pin && <Check name="Unlock with a PIN" isOn={!!status.pin} turn={() => void turnPin()} />}
          {/* the browser closes a popup when it asks for a passkey */}
          <Check name="Unlock with a passkey" isOn={!!status.passkey} turn={() => void (openTab && !status.passkey ? openTab('#settings/security') : act(turnPasskey))} />
        </div>
        <Pick
          label="Lock"
          value={String(settings.lockAfter || '')}
          set={(value) => void choose({ lockAfter: value === 'computer' ? value : Number(value) })}
          from={[
            ['1', 'After 1 minute'], ['5', 'After 5 minutes'], ['15', 'After 15 minutes'], ['30', 'After 30 minutes'], ['60', 'After 1 hour'], ['240', 'After 4 hours'],
            ...(hearsLock ? [['computer', 'When the computer locks'] as const] : []),
            ['', shortcut ? 'When the browser closes' : 'When this tab closes'],
          ]}
        />
      </div>
      <ul class="lines">
        <Go icon={LockKeyhole} to="password">Main password</Go>
        <li><button type="button" class="danger" onClick={() => void ask((close) => <Remove close={close} />)}><Trash2 aria-hidden /><b>Remove from this device</b></button></li>
      </ul>
    </Inner>
  )
}

/** Sites that are left out of something. */
const Sites = ({ name, of }: { name: string, of: 'never' | 'blocked' }) => {
  const { settings, choose } = useHere()
  const [site, setSite] = useState('')
  const add = async () => {
    const address = addressOf(site.trim())
    if (!hostOf(address)) return 'Not a website'
    const { origin, hostname } = new URL(address)
    await choose({ [of]: [...new Set([...settings[of], of === 'never' ? origin : hostname])] })
    setSite('')
  }
  return (
    <section class="part">
      <div class="heading"><h2>{name}</h2></div>
      <ul class="lines">
        {settings[of].map((one) => (
          <li key={one}>
            <div>{one.replace(/^https?:\/\//, '')}</div>
            <Press icon={Trash2} label="Remove" of={one} class="icon danger" onClick={() => void choose({ [of]: settings[of].filter((other) => other !== one) })} />
          </li>
        ))}
      </ul>
      <Form button="Add" send={add}><Field label="Website" inputmode="url" autocapitalize="off" value={site} set={setSite} /></Form>
    </section>
  )
}

export const Autofill = () => {
  const { host: { shortcut, saving, openTab }, settings, choose } = useHere()
  const act = useAct()
  const [keys, setKeys] = useState<string>()
  const [isOff, setOff] = useState(false)
  useEffect(() => {
    void shortcut?.read().then(setKeys)
    void saving?.read().then(setOff)
  }, [])
  const turnSaving = async () => {
    await saving!.turn(!isOff)
    setOff(await saving!.read())
  }
  return (
    <Inner title="Autofill">
      {shortcut && (
        <div class="card">
          <Pick
            label="In the fields of a page"
            value={settings.menu}
            set={(menu) => void choose({ menu: menu as Choices['menu'] })}
            from={[['menu', 'Suggestions'], ['icon', 'Suggestions after a press on the icon'], ['nothing', 'Nothing']]}
          />
          <div>
            <Turn name="Suggest cards" of="cards" />
            <Turn name="Suggest identities" of="identities" />
            {/* the browser closes a popup when it asks for a permission */}
            {saving && <Check name={saving.name} isOn={isOff} turn={() => void (openTab && !isOff ? openTab('#settings/autofill') : act(turnSaving))} />}
          </div>
        </div>
      )}
      {shortcut && (
        <div class="card">
          <div class="value">
            <div><span class="label">Keyboard shortcut</span><span>{keys || 'Not set'}</span></div>
            {shortcut.change && <button type="button" onClick={() => void act(shortcut.change!)}>Change</button>}
          </div>
          <div>
            <Turn name="Show in the right-click menu" of="rightClick" />
            <Turn name="Copy the verification code after a fill" of="copyCode" />
          </div>
          <Pick
            label="Clear the clipboard"
            value={String(settings.clear)}
            set={(value) => void choose({ clear: Number(value) })}
            from={[
              ['10', 'After 10 seconds'], ['20', 'After 20 seconds'], ['30', 'After 30 seconds'], ['60', 'After 1 minute'], ['120', 'After 2 minutes'], ['300', 'After 5 minutes'],
              ['0', 'Never'],
            ]}
          />
        </div>
      )}
      <div class="card">
        <Pick label="Default match detection" value={settings.rule} set={(rule) => void choose({ rule: rule as Rule })} from={RULES.map((rule) => [rule, RULE_NAMES[rule]] as const)} />
      </div>
      {shortcut && <Sites name="Blocked websites" of="blocked" />}
    </Inner>
  )
}

export const Notifications = () => (
  <Inner title="Notifications">
    <div class="card">
      <div>
        <Turn name="Ask to save a new login" of="offers" />
        <Turn name="Ask to update a login" of="updates" />
        <Turn name="Ask to save and use passkeys" of="passkeys" />
      </div>
    </div>
    <Sites name="Excluded websites" of="never" />
  </Inner>
)

export const Appearance = () => {
  const { host: { iconOf, shortcut }, settings, choose } = useHere()
  return (
    <Inner title="Appearance">
      <div class="card">
        <Pick
          label="Theme"
          value={settings.theme ?? ''}
          set={(theme) => void choose({ theme: (theme || undefined) as Choices['theme'] })}
          from={[['', 'System'], ['light', 'Light'], ['dark', 'Dark']]}
        />
        {iconOf && <Turn name="Website icons" of="icons" />}
        {shortcut && <Turn name="Number of suggestions on the button" of="count" />}
      </div>
    </Inner>
  )
}

export const About = () => (
  <Inner title="About">
    <div class="card"><div><span class="label">Version</span><div>{version}</div></div></div>
    <ul class="lines">
      {[['Privacy', 'https://vault.fkn.app/privacy/'], ['Source code', 'https://github.com/horionsoftware/vault']].map(([name, to]) => (
        <li key={to}><a href={to} target="_blank" rel="noreferrer"><b>{name}</b><ChevronRight aria-hidden /></a></li>
      ))}
    </ul>
  </Inner>
)

export const Kept = () => {
  const { host: { vault, bitwarden }, items } = useHere()
  const act = useAct()
  const save = () => act(async () => download(`vault-${today()}.vault`, (await vault.backup())!))
  const deleted = items.filter(({ deleted }) => deleted).length
  return (
    <Inner title="Vault">
      <ul class="lines">
        <Go icon={FolderClosed} to="folders">Folders</Go>
        <Go icon={Download} to="import">Import</Go>
        <Go icon={Upload} to="export">Export</Go>
        <li><button type="button" onClick={() => void save()}><FileLock2 aria-hidden /><b>Save a backup</b></button></li>
        <Go icon={Trash2} to="trash">Trash{deleted > 0 && ` (${deleted})`}</Go>
        <Go icon={RotateCcw} to="sync">Sync</Go>
        {bitwarden && <Go icon={ArrowLeftRight} to="bitwarden">Bitwarden</Go>}
      </ul>
    </Inner>
  )
}

export const Export = () => {
  const { host: { vault }, folders } = useHere()
  const [password, setPassword] = useState('')
  const save = async () => {
    await vault.check(password)
    download(`vault-${today()}.json`, toBitwarden(await vault.list(), folders))
    back('settings/vault', 'export')
  }
  return (
    <Screen title="Export" back={() => back('settings/vault')}>
      <Form button="Export" send={save}>
        <p>This file is not locked.</p>
        <Field label="Main password" type="password" autocomplete="current-password" value={password} set={setPassword} keyboard />
      </Form>
    </Screen>
  )
}

export const MainPassword = () => {
  const { host: { vault }, refresh, say } = useHere()
  const save = async (password: string) => {
    await vault.changePassword(password)
    await refresh()
    say('Main password changed')
    back('settings/security', 'password')
  }
  return <Screen title="Main password" back={() => back('settings/security')}><NewPassword button="Save" save={save} /></Screen>
}

const isLogin = (fields: Fields) => !fields.kind
/** What to do with a file that there is another way for. */
const OTHERWISE = {
  account: 'This file only opens in Bitwarden. Export it again with a password.',
  list: 'Export it as .json',
  archive: 'Export it as .json, without the attachments',
  zip: 'Unpack it, or export it as .csv',
}
export const Import = () => {
  const { host: { vault, steps }, status, refresh, go } = useHere()
  const { said, run } = useWork(FILE_WORDS)
  const [file, setFile] = useState<Bytes>()
  const [asks, setAsks] = useState(false)
  const [password, setPassword] = useState('')
  const [found, setFound] = useState<Record<string, Fields> | 'backup'>()
  const [isDone, setDone] = useState(false)
  const up = () => back('settings/vault')

  const open = async (file: Bytes, password?: string) => {
    setFile(file)
    try {
      const inside = await readExport(file, password)
      if (typeof inside === 'string' && inside !== 'backup') return OTHERWISE[inside]
      setAsks(false)
      setFound(inside)
    } catch (error) {
      if (whyOf(error) !== 'password' || password !== undefined) throw error
      setAsks(true)
    }
  }
  const take = async () => {
    if (found === 'backup') {
      try {
        await vault.bringBack(file!, asks ? password : undefined)
      } catch (error) {
        if (whyOf(error) !== 'other') throw error
        // a backup of another vault, which has a main password of its own
        return setAsks(true)
      }
    } else await vault.add(found!)
    await refresh()
    setDone(true)
  }

  return (
    <Screen title="Import" back={up}>
      {isDone ? (
        <div class="stack">
          {found !== 'backup' && <p>Now delete the file</p>}
          {/* whoever sets up a browser goes on there */}
          <button type="button" class="main" onClick={() => go(steps && !status.shared ? 'ready' : '')}>Done</button>
        </div>
      ) : found || asks ? (
        <Form button={found ? 'Import' : 'Open'} words={FILE_WORDS} send={found ? take : () => open(file!, password)}>
          {asks && <Field label="Its password" type="password" autocomplete="current-password" value={password} set={setPassword} keyboard />}
          {found && !asks && <p>{found === 'backup' ? 'A backup' : number(Object.values(found).filter(isLogin).length, 'item')}</p>}
        </Form>
      ) : (
        <div class="stack">
          <p>From Bitwarden's extension: Settings &gt; Vault options &gt; Export, as .json. With or without a password. Once more for each shared vault.</p>
          <p>From a browser or another password manager: its export as .csv.</p>
          <p>Or a backup of Vault.</p>
          <Choose button="Choose a file" take={(file) => void run(() => open(file))} />
          <Refusal>{said}</Refusal>
        </div>
      )}
    </Screen>
  )
}

export const Trash = () => {
  const { host: { vault }, items, refresh, go, ask, say } = useHere()
  const act = useAct()
  const confirm = useConfirm()
  const remove = useDelete()
  const deleted = items.filter(({ deleted }) => deleted)
  const restore = ({ id }: Item) => act(async () => {
    await vault.restore(id)
    await refresh()
    say('Restored')
  })
  const empty = () => ask((close) => (
    <Ask
      title={`Delete ${number(deleted.length, 'item')} forever?`}
      button="Delete"
      act={async () => {
        for (const { id } of deleted) await vault.erase(id)
        await refresh()
      }}
      close={close}
    />
  ))
  return (
    <Screen
      title="Trash"
      back={() => back('settings/vault')}
      foot={deleted.length > 0 && <button type="button" class="danger" onClick={() => void empty()}>Empty the trash</button>}
    >
      {!deleted.length && <p class="none">Nothing in the trash</p>}
      <Long items={deleted}>
        {(item) => (
          <>
            <button type="button" class="row" onClick={async () => (await confirm(item.entry)) && go(`item/${item.id}`)}>
              <Face item={item} />
              <span><b>{item.name}</b>{item.detail && <small>{item.detail}</small>}</span>
            </button>
            <Press icon={RotateCcw} label="Restore" of={item.name} onClick={() => void restore(item)} />
            <Press icon={Trash2} label="Delete" of={item.name} class="icon danger" onClick={async () => (await confirm(item.entry)) && remove(item)} />
          </>
        )}
      </Long>
    </Screen>
  )
}

/** The end of setup in the extension's tab. */
export const Ready = () => {
  const { host, status, go } = useHere()
  const { said, run } = useWork()
  const [steps, setSteps] = useState<Awaited<ReturnType<NonNullable<Host['steps']>>>>([])
  // some of them are done in the browser's own windows, which tell nobody
  useEffect(() => {
    const look = () => void host.steps?.().then(setSteps)
    look()
    const timer = setInterval(look, 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <Screen title="Vault">
      <div class="stack">
        <ul class="lines">
          {steps.map(({ name, start }) => (
            <li key={name}>{start ? <button type="button" onClick={() => void run(start)}><b>{name}</b><ChevronRight aria-hidden /></button> : <div><b>{name}</b></div>}</li>
          ))}
          <Go to="import">Import from Bitwarden or a browser</Go>
          {!status.shared && <Go to="sync">Sync</Go>}
        </ul>
        <Refusal>{said}</Refusal>
        <button type="button" class="main" onClick={() => go('')}>Done</button>
      </div>
    </Screen>
  )
}
