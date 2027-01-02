import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import type { Item } from '../vault/shown'

/** So many rows come and go at once, and three times as many are ready above and below those that show. */
const SOME = 5

/**
 * The rows of a list that can have thousands. Only those near the ones that show are in the page, or every change would draw them all and hold up what
 * somebody does meanwhile. So that the keyboard gets everywhere, the first two and the last one always are, and the row that somebody was in with its
 * neighbours.
 */
export const Long = ({ items, chosen, children }: { items: Item[], chosen?: Item, children: (item: Item) => ComponentChildren }) => {
  const list = useRef<HTMLUListElement>(null)
  const [last, setLast] = useState('')
  const [from, setFrom] = useState(0)
  const [to, setTo] = useState(5 * SOME)
  const look = () => {
    if (!list.current) return
    const own = list.current.getBoundingClientRect()
    const shows = list.current.closest('.body')!.getBoundingClientRect()
    const height = own.height / items.length
    if (!height) return // in a section that is closed
    setFrom(Math.floor((shows.top - own.top) / height / SOME - 3) * SOME)
    setTo(Math.ceil((shows.bottom - own.top) / height / SOME + 3) * SOME)
  }
  // whatever changed can have moved it
  useLayoutEffect(look)
  useEffect(() => {
    const body = list.current!.closest('.body')!
    body.addEventListener('scroll', look)
    // the window or the text got another size. Not at once: WebKit takes it for a circle when that changes the page
    const sizes = new ResizeObserver(() => void setTimeout(look))
    sizes.observe(body)
    return () => {
      body.removeEventListener('scroll', look)
      sizes.disconnect()
    }
  }, [items.length])

  const here = items.findIndex(({ id }) => id === last)
  const isReady = (at: number) => (from <= at && at < to) || at < 2 || at === items.length - 1 || Math.abs(at - here) < 2
  return (
    <ul ref={list} class="rows long" style={{ '--count': items.length }}>
      {items.map((item, at) => isReady(at) && (
        <li
          key={item.id}
          class={item === chosen ? 'chosen' : undefined}
          style={{ '--at': at }}
          aria-posinset={at + 1}
          aria-setsize={items.length}
          onFocusIn={() => setLast(item.id)}
        >
          {children(item)}
        </li>
      ))}
    </ul>
  )
}
