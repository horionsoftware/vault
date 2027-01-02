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
  asks: 'Bitwarden waits for your yes',
  password: 'Bitwarden has another master password',
  'signed out': 'Bitwarden does not know this API key',
  newer: 'Update Vault to sync with Bitwarden',
  'kept in': 'Firefox has to allow Bitwarden first',
  silent: 'Bitwarden was not reached',
}

const DAY = 86_400_000

/** Over the list, only while the person has to do something about it, or when both went apart a day ago: then Bitwarden is no good in place of the vault. */
export const BitwardenLine = () => {
  const { status: { bitwarden }, go } = useHere()
  const { state, at = 0 } = bitwarden ?? { state: 'done' }
  if (state === 'done' || (state === 'silent' && Date.now() - at < DAY)) return null
  return (
    <div class="line">
      <span role="status">{state === 'silent' && at ? `Not synced with Bitwarden since ${dayOf(at)}` : SAYS[state]}</span>
      <button type="button" class="quiet" onClick={() => go('bitwarden')}>Look</button>
    </div>
  )
}

/** The whole account, or what is new of the one that is set: its key, or its main password. */
const Connect = ({ state }: { state?: Stand['state'] }) => {
  const { host: { bitwarden }, refresh } = useHere()
  const [server, setServer] = useState(SERVERS[0]!)
  const [client, setClient] = useState('')
  const [secret, setSecret] = useState('')
  const [password, setPassword] = useState('')
  const asks = { all: !state, secret: state !== 'password', password: state !== 'signed out' }
  const connect = async () => {
    const isLet = await bitwarden!.connect({ ...(asks.all && { server, client: client.trim() }), ...(asks.secret && { secret: secret.trim() }), ...(asks.password && { password }) })
    if (!isLet) return SAYS['kept in']
    await refresh()
  }
  return (
    <Form button={state ? 'Save' : 'Connect'} atOnce words={{ ...SAYS, password: WORDS.password! }} send={connect}>
      {asks.all && <Pick label="Server" value={server} set={setServer} from={SERVERS.map((one) => [one, one] as const)} />}
      {asks.secret && (
        <a class="button" href={`https://vault.${server}/#/settings/security/security-keys`} target="_blank" rel="noreferrer"><ExternalLink aria-hidden />View API key in Bitwarden</a>
      )}
      {asks.all && <Field label="client_id" autocapitalize="off" value={client} set={setClient} required />}
      {asks.secret && <Secret label="client_secret" type="password" value={secret} set={setSecret} required />}
      {asks.password && <Secret label="Bitwarden's master password" type="password" autocomplete="new-password" value={password} set={setPassword} required />}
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
  const stuck = now?.state === 'done' ? items.filter(({ id }) => now.stuck.includes(id)) : []
  return (
    <Screen title="Bitwarden" back={() => back('settings/vault')}>
      <div class="stack">
        {now && (
          <div class="card">
            <div>
              <span class="label">{now.email}</span>
              <div role="status">{now.state === 'done' ? 'Synced' : now.state === 'asks' ? `${number(now.question.both, 'item')} in both` : SAYS[now.state]}</div>
            </div>
            {now.state === 'asks' && <><News title="Comes into Vault" of={now.question.here} /><News title="Goes to Bitwarden" of={now.question.there} /></>}
            {now.at !== undefined && <div><span class="label">Last synced</span><div>{timeOf(now.at)}</div></div>}
            {now.state === 'asks' ? <button type="button" class="main" onClick={then(bitwarden!.agree)}>Synchronize</button>
              : now.state !== 'password' && now.state !== 'signed out' && <button type="button" onClick={then(bitwarden!.meet)}>Sync now</button>}
          </div>
        )}
        {stuck.length > 0 && (
          <section class="part">
            <div class="heading"><h2>Not taken by Bitwarden</h2></div>
            <ul class="lines">{stuck.map(({ id, name }) => <li key={id}><button type="button" onClick={() => go(`item/${id}`)}><b>{name}</b></button></li>)}</ul>
          </section>
        )}
        {(!now || now.state === 'password' || now.state === 'signed out') && <Connect key={now?.state} state={now?.state} />}
        {now && <button type="button" class="danger" onClick={() => void drop()}>Disconnect</button>}
      </div>
    </Screen>
  )
}
