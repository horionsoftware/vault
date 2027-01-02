import { useLayoutEffect, useState } from 'preact/hooks'

import { newId } from '../vault/entry'

/**
 * Where the entries of the browser's history lead, such as `login/<id>`. A browser writes its addresses and their states to the disk, and the id of an
 * imported login can be guessed from its site and username. So neither has an id in it, and after a reload the list shows.
 */
const places = new Map<string, string>()
export const placeNow = () => places.get(history.state?.key) ?? location.hash.slice(1)

/** Where the person is. The browser's own way back works. */
export const usePlace = () => {
  const [place, setPlace] = useState(placeNow)
  // at once: a plain effect runs later, and a move before that would be lost
  useLayoutEffect(() => {
    const moved = () => setPlace(placeNow())
    addEventListener('popstate', moved)
    return () => removeEventListener('popstate', moved)
  }, [])
  return place
}

/** `replace` leaves no way back to the place before. */
export const move = (place: string, replace = false) => {
  const key = newId()
  places.set(key, place)
  history[replace ? 'replaceState' : 'pushState']({ key, ours: !replace || history.state?.ours }, '', `#${place.split('/')[0]}`)
  dispatchEvent(new PopStateEvent('popstate'))
}

let goesBack = false
/**
 * To the screen before, or to `parent` for somebody who came by the address itself. What takes a while says where it began (`from`): whoever is elsewhere
 * by then stays there.
 */
export const back = (parent = '', from = placeNow()) => {
  if (goesBack || placeNow() !== from) return
  if (!history.state?.ours) return move(parent, true)
  // the browser does it a moment later, and a second press before that is none of its own
  goesBack = true
  const isBack = () => void (goesBack = false)
  addEventListener('popstate', isBack, { once: true })
  // the last step can have been one of a frame, and then nothing says so here
  setTimeout(isBack, 500)
  history.back()
}
