import { render } from 'preact'

import { App } from '../screens/app'
import type { Left } from '../screens/host'
import { move, placeNow } from '../screens/place'
import { beside } from './beside'
import { background, host } from './host'
import { left, openWindow } from './left'

// first of all, since the background may lock the vault while this waits
const was = await left.read()
if (was.place) move(was.place, true)
const leave = (change: Left) => void left.write(Object.assign(was, change))
for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => leave({}), true)

/** A popup in a window of its own says in its address which tab it is for, and whether it `stays` there after a fill. */
const [asked, stays] = location.search.slice(1).split('&')
const tab = asked ? await chrome.tabs.get(Number(asked)).catch(() => undefined) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0]

/** The tab's address says which page the popup is beside. */
const openTab = async (place: string) => {
  // after a passkey it goes on here
  await left.write({ ...was, place: placeNow() })
  const { windowId } = await chrome.tabs.create({ url: `tab.html?${asked || tab?.id}${place}` })
  // not in front yet when this popup is a window of its own, and Firefox lets only the tab in front ask for a passkey
  await chrome.windows.update(windowId, { focused: true })
  close()
}
const popOut = async () => {
  await openWindow(tab?.id, true)
  close()
}

/** Beside a private window nothing is written to the disk by itself: neither what somebody used nor what the generator made, which only waits in memory. */
const quiet = { use: async () => {}, keepMade: (made: string) => background.keepMade(made, true) }
const vault: typeof host.vault = tab?.incognito ? Object.assign(Object.create(host.vault), quiet) : host.vault

render(<App host={{ ...host, vault, openTab, popOut: asked === '' ? popOut : undefined, left: was, leave, page: await beside(tab, !!stays) }} />, document.getElementById('app')!)

// Firefox does not always hand the keyboard to a popup that was opened by a script. Asked again it does: 18 times of 18, against 10
if (import.meta.env.MODE === 'firefox') {
  for (const later of [60, 150, 300]) {
    setTimeout(() => {
      focus()
      if (document.activeElement instanceof HTMLElement) document.activeElement.focus()
    }, later)
  }
}
