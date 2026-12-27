import { Copy, History, PictureInPicture2, RefreshCw } from 'lucide-preact'
import { useEffect, useRef, useState } from 'preact/hooks'

import type { Memory } from '../vault/device'
import { type Choices, CHOICES, make } from '../vault/maker'
import { timeOf, useHere } from './here'
import { Part } from './item'
import { Check, Coloured, Corner, Field, Pick, Press, Screen, useAct, useCopy } from './parts'
import { back } from './place'

const KINDS: [Choices['kind'], string][] = [['password', 'Password'], ['words', 'Passphrase'], ['username', 'Username']]
const between = (text: string, least: number, most: number) => Math.min(most, Math.max(least, Math.floor(Number(text)) || least))

/** `take` is for the form that asks for one of these `kinds`, and without it the generator is a tab of its own. */
export const Generator = ({ kinds = ['password', 'words', 'username'], take, leave }: {
  kinds?: Choices['kind'][]
  take?: (made: string) => void
  leave?: () => void
}) => {
  const { host: { vault, popOut }, go, say } = useHere()
  const act = useAct()
  const copy = useCopy()
  const [choices, setChoices] = useState<Choices>()
  const [made, setMade] = useState('')
  // what is typed into a number field is no number yet
  const [typed, setTyped] = useState<{ name: string, text: string }>()
  const last = useRef<Choices>(undefined)

  const show = async (next: Choices) => {
    last.current = next
    setChoices(next)
    const now = await make(next)
    // the words come late the first time, and then never take the place of what was made after them
    if (last.current === next) setMade(now)
  }
  const change = async (to: Partial<Choices>) => {
    const next = { ...choices!, ...to }
    void show(next)
    // also while the one before is still on its way to the disk
    await vault.remember({ choices: next }).catch(() => say('Not saved'))
  }
  useEffect(() => {
    void vault.memory().catch(() => ({ choices: CHOICES })).then(({ choices }) => show(kinds.includes(choices.kind) ? choices : { ...choices, kind: kinds[0]! }))
  }, [])
  if (!choices) return <Screen title="Generator" back={leave}>{null}</Screen>

  const { kind, password, words, username } = choices
  const use = async () => {
    await act(() => vault.keepMade(made))
    if (take) take(made)
    else await copy(made, KINDS.find(([one]) => one === kind)![1])
  }
  /** A number that counts once the person has left its field. */
  const count = (label: string, name: string, value: number, [least, most]: [number, number], set: (value: number) => void) => (
    <div onFocusOut={() => {
      if (typed?.name !== name) return
      setTyped(undefined)
      set(between(typed.text, least, most))
    }}
    >
      <Field
        label={label}
        type="number"
        inputmode="numeric"
        min={least}
        max={most}
        value={typed?.name === name ? typed.text : String(value)}
        set={(text) => {
          const number = Number(text)
          if (Number.isInteger(number) && number >= least && number <= most) {
            setTyped(undefined)
            set(number)
          } else setTyped({ name, text })
        }}
      />
    </div>
  )
  const turn = (name: 'small' | 'capital' | 'digits' | 'signs' | 'clear', shows: string) => (
    <Check name={shows} isOn={password[name]} turn={() => void change({ password: { ...password, [name]: !password[name] } })} />
  )
  const title = !take ? 'Generator' : kind === 'username' ? 'Username generator' : 'Password generator'

  return (
    <Screen
      title={title}
      back={leave}
      beside={take ? popOut && <Press icon={PictureInPicture2} label="Open in a window" onClick={() => void popOut()} /> : <Corner />}
      foot={take && <button type="button" class="main" aria-disabled={!made} onClick={() => made && void use()}>Use this {kind === 'words' ? 'passphrase' : kind}</button>}
    >
      <div class="stack">
        {kinds.length > 1 && (
          <div class="kinds" role="radiogroup" aria-label="Kind">
            {KINDS.filter(([one]) => kinds.includes(one)).map(([one, name]) => (
              <label key={one}><input type="radio" name="kind" checked={kind === one} onChange={() => void change({ kind: one })} />{name}</label>
            ))}
          </div>
        )}
        <div class="made">
          <output class="code"><Coloured text={made} /></output>
          <Press icon={RefreshCw} label="Generate" onClick={() => void show(choices)} />
          <Press icon={Copy} label="Copy" aria-disabled={!made} onClick={() => made && void act(() => vault.keepMade(made)).then(() => copy(made, 'It'))} />
        </div>
        {kind === 'password' && (
          <Part name="Options">
            {count('Length', 'length', password.length, [5, 128], (length) => void change({ password: { ...password, length } }))}
            <div>
              <span class="label">Include</span>
              <div class="checks">{turn('capital', 'A-Z')}{turn('small', 'a-z')}{turn('digits', '0-9')}{turn('signs', '!@#$%^&*')}</div>
            </div>
            <div class="pair">
              {count('Minimum numbers', 'digits', password.leastDigits, [0, 9], (leastDigits) => void change({ password: { ...password, leastDigits, digits: leastDigits > 0 || password.digits } }))}
              {count('Minimum special', 'signs', password.leastSigns, [0, 9], (leastSigns) => void change({ password: { ...password, leastSigns, signs: leastSigns > 0 || password.signs } }))}
            </div>
            {turn('clear', 'Avoid ambiguous characters')}
          </Part>
        )}
        {kind === 'words' && (
          <Part name="Options">
            {count('Number of words', 'words', words.count, [3, 20], (count) => void change({ words: { ...words, count } }))}
            <Field label="Word separator" value={words.between} maxLength={1} set={(between) => void change({ words: { ...words, between } })} />
            <div>
              <Check name="Capitalize" isOn={words.capital} turn={() => void change({ words: { ...words, capital: !words.capital } })} />
              <Check name="Include number" isOn={words.digit} turn={() => void change({ words: { ...words, digit: !words.digit } })} />
            </div>
          </Part>
        )}
        {kind === 'username' && (
          <Part name="Options">
            <Pick
              label="Type"
              value={username.kind}
              set={(kind) => void change({ username: { ...username, kind: kind as Choices['username']['kind'] } })}
              from={[['word', 'Random word'], ['plus', 'Plus addressed email'], ['any', 'Catch-all email']]}
            />
            {username.kind === 'word' && (
              <div>
                <Check name="Capitalize" isOn={username.capital} turn={() => void change({ username: { ...username, capital: !username.capital } })} />
                <Check name="Include number" isOn={username.digits} turn={() => void change({ username: { ...username, digits: !username.digits } })} />
              </div>
            )}
            {username.kind === 'plus' && <Field label="Your email" inputmode="email" value={username.email} set={(email) => void change({ username: { ...username, email: email.trim() } })} />}
            {username.kind === 'any' && <Field label="Your domain" inputmode="url" value={username.domain} set={(domain) => void change({ username: { ...username, domain: domain.trim() } })} />}
          </Part>
        )}
        {!take && <ul class="lines"><li><button type="button" onClick={() => go('made')}><History aria-hidden />Generator history</button></li></ul>}
      </div>
    </Screen>
  )
}

export const GeneratorTab = () => <Generator />

export const Made = () => {
  const { host: { vault }, say } = useHere()
  const copy = useCopy()
  const act = useAct()
  const [made, setMade] = useState<Memory['made']>()
  useEffect(() => void vault.memory().then(({ made }) => setMade(made), () => {}), [])
  const clear = () => act(async () => {
    await vault.remember({ made: [] })
    setMade([])
    say('Cleared')
  })
  return (
    <Screen
      title="Generator history"
      back={() => back('generator')}
      foot={!!made?.length && <button type="button" onClick={() => void clear()}>Clear history</button>}
    >
      {made?.length === 0 && <p class="none">Nothing yet</p>}
      <ul class="stack">
        {made?.map(({ value, at }) => (
          <li key={at} class="card">
            <div class="value">
              <div><span class="code"><Coloured text={value} /></span><span class="label">{timeOf(at)}</span></div>
              <Press icon={Copy} label="Copy" onClick={() => void copy(value, 'It')} />
            </div>
          </li>
        ))}
      </ul>
    </Screen>
  )
}
