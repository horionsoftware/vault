import { FolderClosed, Pencil, Plus, Trash2 } from 'lucide-preact'
import { useState } from 'preact/hooks'

import { useHere } from './here'
import { Ask, Dialog, Field, Form, Press, Screen } from './parts'
import { back } from './place'

/** Makes a folder, or gives the one `before` another name. `then` hears the new one. */
export const FolderName = ({ before, then, close }: { before?: string, then?: (name: string) => void, close: () => void }) => {
  const { host: { vault }, folders, refresh } = useHere()
  const [name, setName] = useState(before ?? '')
  const save = async () => {
    const wanted = name.trim()
    if (!wanted) return 'A folder needs a name'
    if (wanted !== before && folders.includes(wanted)) return 'This folder is there already'
    if (wanted !== before) await vault.setFolder(wanted, before)
    await refresh()
    then?.(wanted)
    close()
  }
  return (
    <Dialog title={before ? 'Edit folder' : 'New folder'} close={close}>
      <Form button="Save" send={save}><Field label="Name" value={name} set={setName} keyboard /></Form>
    </Dialog>
  )
}

export const Folders = () => {
  const { host: { vault }, items, folders, refresh, ask } = useHere()
  const remove = (name: string) =>
    ask((close) => (
      <Ask
        title={`Delete ${name}?`}
        text={items.some(({ entry }) => entry.folder === name) ? 'Its items stay, without a folder.' : undefined}
        button="Delete"
        act={async () => {
          await vault.setFolder(undefined, name)
          await refresh()
        }}
        close={close}
      />
    ))
  return (
    <Screen
      title="Folders"
      back={() => back('settings/vault')}
      beside={<button type="button" class="main" onClick={() => void ask((close) => <FolderName close={close} />)}><Plus aria-hidden />New</button>}
    >
      {!folders.length && <p class="none">No folders</p>}
      <ul class="lines">
        {folders.map((name) => (
          <li key={name}>
            <div><FolderClosed aria-hidden />{name}</div>
            <Press icon={Pencil} label="Edit" of={name} onClick={() => void ask((close) => <FolderName before={name} close={close} />)} />
            <Press icon={Trash2} label="Delete" of={name} class="icon danger" onClick={() => void remove(name)} />
          </li>
        ))}
      </ul>
    </Screen>
  )
}
