import { ExternalLink } from 'lucide-preact'
import { useState } from 'preact/hooks'

import { SERVERS } from '../bitwarden/servers'
import type { Count } from '../bitwarden/sync'
import type { Bitwarden as Stand } from './host'
import { dayOf, number, timeOf, useHere, WORDS } from './here'
import { Ask, Field, Form, Pick, Screen, Secret, useAct } from './parts'
import { back } from './place'

const SAYS: typeof WORDS = {
  ...WORDS,
  looks: 'Syncing',
  asks: 'Bitwarden waits for your yes',
  password: 'Bitwarden has another master password',
  'signed out': 'Bitwarden does not know this API key',
  newer: 'Update Vault to sync with Bitwarden',
  empty: 'This Bitwarden account has no master password',
  'kept in': 'Firefox has to allow Bitwarden first',
  silent: 'Bitwarden was not reached',
}

const DAY = 86_400_000

/** Over the list, only while the person has to do something about it, or when both went apart a day ago: then Bitwarden is no good in place of the vault. */
export const BitwardenLine = () => {
  const { status: { bitwarden }, go } = useHere()
  const { state, at = 0 } = bitwarden ?? { state: 'done' }
  if (state === 'done' || state === 'looks' || (state === 'silent' && Date.now() - at < DAY)) return null
  return (
    <div class="line">
      <span role="status">{state === 'silent' && at ? `Not synced with Bitwarden since ${dayOf(at)}` : SAYS[state]}</span>
      <button type="button" class="quiet" onClick={() => go('bitwarden')}>Look</button>
    </div>
  )
}

/** The whole account, or what is new of the one that is set. Its key and its main password can both be, and what is left empty stays. */
const Connect = ({ state }: { state?: Stand['state'] }) => {
  const { host: { bitwarden }, refresh } = useHere()
  const [server, setServer] = useState(SERVERS[0]!)
  const [client, setClient] = useState('')
  const [secret, setSecret] = useState('')
  const [password, setPassword] = useState('')
  const connect = async () => {
    const isLet = await bitwarden!.connect({ ...(!state && { server, client: client.trim() }), ...(secret.trim() && { secret: secret.trim() }), ...(password && { password }) })
    if (!isLet) return SAYS['kept in']
    await refresh()
  }
  return (
    <Form button={state ? 'Save' : 'Connect'} atOnce words={{ ...SAYS, password: WORDS.password! }} send={connect}>
      {!state && <Pick label="Server" value={server} set={setServer} from={SERVERS.map((one) => [one, one] as const)} />}
      <a class="button" href={`https://vault.${server}/#/settings/security/security-keys`} target="_blank" rel="noreferrer"><ExternalLink aria-hidden />View API key in Bitwarden</a>
      {!state && <Field label="client_id" autocapitalize="off" value={client} set={setClient} required />}
      <Secret label="client_secret" type="password" value={secret} set={setSecret} required={state !== 'password'} />
      <Secret label="Bitwarden's master password" type="password" autocomplete="new-password" value={password} set={setPassword} required={state !== 'signed out'} />
    </Form>
  )
}

const News = ({ title, of: { made, changed, dropped } }: { title: string, of: Count }) => (
  <div>
    <span class="label">{title}</span>
    <div>{[made && `${made} new`, changed && `${changed} changed`, dropped && `${dropped} to the trash`].filter(Boolean).join(', ') || 'Nothing'}</div>
  </div>
)

/** A Bitwarden account that is kept in step with the vault. */
export const Bitwarden = () => {
  const { host: { bitwarden }, status: { bitwarden: now }, items, refresh, ask, go } = useHere()
  const act = useAct()
  const then = (work: () => Promise<void>) => () => void act(() => work().then(refresh))
  const drop = () => ask((close) => <Ask title="Disconnect Bitwarden?" text="Both keep their items." button="Disconnect" act={() => bitwarden!.drop().then(refresh)} close={close} />)
  const { stuck = {}, apart = 0 } = now?.state === 'done' ? now : {}
  const left = items.filter(({ id }) => stuck[id])
  return (
    <Screen title="Bitwarden" back={() => back('settings/vault')}>
      <div class="stack">
        {now && (
          <div class="card">
            <div>
              <span class="label">{now.email}</span>
              <div role="status">{now.state === 'done' ? (left.length ? `Synced except ${number(left.length, 'item')}` : 'Synced') : now.state === 'asks' ? `${number(now.question.both, 'item')} in both` : SAYS[now.state]}</div>
            </div>
            {now.state === 'asks' && <><News title="Comes into Vault" of={now.question.here} /><News title="Goes to Bitwarden" of={now.question.there} /></>}
            {apart > 0 && <div><span class="label">Only in Bitwarden</span><div>{number(apart, 'item')}</div></div>}
            {now.at !== undefined && <div><span class="label">Last synced</span><div>{timeOf(now.at)}</div></div>}
            {now.state === 'asks' ? <button type="button" class="main" onClick={then(bitwarden!.agree)}>Synchronize</button>
              : !['password', 'signed out', 'looks'].includes(now.state) && <button type="button" onClick={then(bitwarden!.sync)}>Sync now</button>}
          </div>
        )}
        {left.length > 0 && (
          <section class="part">
            <div class="heading"><h2>Not synced</h2></div>
            <ul class="lines">{left.map(({ id, name }) => <li key={id}><button type="button" onClick={() => go(`item/${id}`)}><b>{name}<small>{stuck[id]}</small></b></button></li>)}</ul>
          </section>
        )}
        {(!now || now.state === 'password' || now.state === 'signed out') && <Connect key={now?.state} state={now?.state} />}
        {now && <button type="button" class="danger" onClick={() => void drop()}>Disconnect</button>}
      </div>
    </Screen>
  )
}
