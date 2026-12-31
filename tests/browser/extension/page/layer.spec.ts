import { expect, test } from '@playwright/test'

import type { Menu, Row } from '../../../../src/extension/menu'
import { MARK, SHUT } from '../../../../src/screens/mark'
import { inBoth, type Rig, STYLE } from './rig'

const form = '<form><input name="email"><input type="password"><button>Sign in</button></form>'
const row = (id: string, name: string, detail: string): Row => ({ id, type: 'login', name, detail })
const menu: Menu = { isShut: false, rows: [row('1', 'Shop', 'ada'), row('2', 'Club', 'eve')] }

/** Keeps what a page hears of these events. */
const ears = (...names: string[]) => `<script>
  heard = []
  for (const name of ${JSON.stringify(names)}) addEventListener(name, ({ type, key }) => heard.push(key ? type + ' ' + key : type), true)
</script>`

/** How many of ours lie over the page: the icon, and the menu with it. */
const has = (page: Rig, count: number) => expect.poll(() => page.evaluate('ours().length')).toBe(count)

const boxOf = (page: Rig, selector: string) => page.evaluate(`box(all('${selector}')[0])`)
/** The icon, from where it belongs: at the end of the room for text or so much further in, and in the middle of the field's height. */
const iconIn = async (page: Rig, selector: string, further = 0) => {
  const [x, y] = await page.evaluate(`((field) => {
    const { right, top, height } = field.getBoundingClientRect()
    const { borderRightWidth, paddingRight } = getComputedStyle(field)
    return [right - parseFloat(borderRightWidth) - parseFloat(paddingRight) - 20 - ${further}, top + height / 2 - 10].map(Math.round)
  })(all('${selector}')[0])`)
  const found = await page.evaluate(`oursAt(${x + 10}, ${y + 10})`)
  return found && [found.left - x, found.top - y, found.width, found.height]
}
const isIn = (page: Rig, selector: string, further?: number) => expect.poll(() => iconIn(page, selector, further)).toEqual([0, 0, 20, 20])
/** The menu, from the lower corner of a field, and how much higher it is than what is in it. */
const menuAt = async (page: Rig, selector: string) => {
  const { left, top, height } = await boxOf(page, selector)
  const found = await page.evaluate(`oursAt(${left + 50}, ${top + height + 30})`)
  return found && [found.left - Math.round(left), found.top - Math.round(top + height), found.width, found.height - await highOf(page)]
}
const highOf = (page: Rig) => page.inFrame('Math.ceil(document.body.firstChild.getBoundingClientRect().height)')
const isUnder = (page: Rig, selector: string, width = 260, left = 0) => expect.poll(() => menuAt(page, selector)).toEqual([left, 4, width, 0])

/** For `peek`: the name that the frame goes by. */
const nameOf = 'frames[0].src.split("#")[1]'

/** Presses the icon in the field with the keyboard. */
const pressIcon = async (page: Rig, press = page.pressAt) => {
  const { left, top, width, height } = await page.evaluate('box(document.activeElement)')
  await press(left + width - 24, top + height / 2)
}
/** What somebody chose in the menu or in the card. */
const chosen = async (page: Rig) => (await page.heard('call')).filter(({ call }) => !['look', 'size', 'end'].includes(call)).map(({ call, given }) => [call, ...given])
/** Presses something that changes nothing here. The frame has seen itself once that counts, and notices from then on that it is covered. */
const isAwake = async (page: Rig, button: string) => {
  await page.choose(button)
  await expect.poll(() => chosen(page)).toHaveLength(1)
}
/** Where the arrows are in the menu, and what a screen reader says there. */
const lit = (page: Rig) => page.inFrame(`document.querySelector('[data-at]').dataset.at + ': ' + document.querySelector('[role=status]').innerText`)

inBoth((rig, name) => {
  test.beforeEach(async () => {
    await rig().open('')
    await rig().forget()
    await rig().give({ shows: { opens: true, isShut: false }, menu })
  })

  test('icon and menu are at the field that has the keyboard, and gone without a trace after', async () => {
    const page = rig()
    await page.open(`<p>Shop</p>${form}<script>
      changes = 0
      new MutationObserver((all) => { changes += all.length }).observe(document, { subtree: true, childList: true, attributes: true })
      addEventListener('focusin', (event) => event.stopImmediatePropagation(), true)
    </script>`)
    const before = await page.evaluate('document.documentElement.outerHTML')
    await page.press('input')
    await isIn(page, 'input')
    await isUnder(page, 'input')
    expect(await page.evaluate('[...document.body.children].slice(-2).every((last) => ours().includes(last))')).toBe(true)
    await page.key('Tab')
    await isIn(page, '[type=password]')
    await isUnder(page, '[type=password]')
    await page.press('p')
    await has(page, 0)
    expect(await page.evaluate('document.documentElement.outerHTML')).toBe(before)
    // each of them came and went once for each field
    expect(await page.evaluate('changes')).toBe(8)
  })

  /** Keeps the name of the field that has the keyboard each time that one of ours comes. */
  const watch = `<script>
    shown = []
    new MutationObserver((all) => { for (const { addedNodes } of all) if (addedNodes.length) shown.push(document.activeElement.name) }).observe(document.body, { childList: true })
  </script>`

  test('shows what the background allows: nothing, or the icon alone until somebody presses it', async () => {
    const page = rig()
    await page.forget()
    await page.open(`<form><input name="user"><input type="password" name="password"></form>${watch}`)
    await page.press('input')
    await expect.poll(() => page.heard('field')).toHaveLength(1)
    await page.give({ shows: { opens: false, isShut: false }, menu })
    await page.key('Tab')
    await isIn(page, '[name=password]')
    for (const key of ['a', 'Backspace']) await page.key(key)
    expect(await page.evaluate('shown')).toEqual(['password'])
    await pressIcon(page)
    await isUnder(page, '[name=password]')
  })

  test('comes at no field that is none of our business, and leaves the icon out of the boxes of a code', async () => {
    const page = rig()
    const hidden = '<div style="visibility: hidden"><input type="password"></div>'
    const others = `<form><input name="q"></form><form><input type="tel" name="phone"><button>Call me</button>${hidden}</form><input name="city">`
    await page.open(`${'<input name="box" maxlength="1" style="width: 40px">'.repeat(6)}${others}<form><input name="user"><input type="password"></form>${watch}`)
    await page.press('input')
    await isUnder(page, 'input')
    expect(await page.evaluate('(({ left, top }) => Array.from({ length: 40 }, (_, x) => oursAt(left + x, top + 19)).some((found) => found))(box(all("input")[0]))')).toBe(false)
    for (const other of ['q', 'phone', 'city', 'user']) await page.press(`[name=${other}]`)
    await isIn(page, '[name=user]')
    expect([...new Set(await page.evaluate('shown'))]).toEqual(['box', 'user'])
  })

  test('comes at a field for a card only once somebody has touched the page, which can move the keyboard by itself', async () => {
    const page = rig()
    await page.open(`<p>Shop</p><input autocomplete="cc-number"><form><input name="user"><input type="password"></form><script>
      const move = () => all('input').slice(0, 2).forEach((field) => field.focus())
      move()
      onclick = move
    </script>`)
    const said = async () => (await page.heard('field')).map(({ field }) => field)
    await expect.poll(said).toEqual(['username'])
    await page.press('p')
    await expect.poll(said).toEqual(['username', 'card', 'username'])
  })

  test('the menu is as wide as its field, wider than a narrow one, and never outside of the window', async () => {
    const page = rig()
    await page.open(['width: 420px', 'width: 90px', 'width: 90px; margin-left: auto'].map((style) => `<input type="password" style="${style}">`).join(''))
    await page.press('input')
    for (const [at, [width, left]] of [[420, 0], [260, 0], [260, -164]].entries()) {
      await isUnder(page, `input:nth-of-type(${at + 1})`, width, left)
      await page.key('Tab')
    }
  })

  test('a long list goes along with the arrows, and its last row takes a press', async () => {
    const page = rig()
    await page.give({ menu: { isShut: false, rows: Array.from({ length: 20 }, (_, at) => row(String(at), `Shop ${at}`, 'ada')) } })
    await page.open(form)
    await page.press('input')
    const { top } = await boxOf(page, 'input')
    const isAt = (further: number) => expect.poll(() => page.evaluate(`oursAt(100, ${top + 100})`)).toEqual({ left: 10, top: top + 42 + further, width: 260, height: 320 })
    await isAt(0)
    for (const key of ['ArrowDown', 'ArrowUp']) await page.key(key)
    await expect.poll(() => lit(page)).toBe('row: Shop 19')
    await expect.poll(() => page.inFrame('document.querySelector("[data-at]").getBoundingClientRect().bottom <= innerHeight')).toBe(true)
    // once it has moved it takes no press for a moment, in which Chrome says again whether it is seen
    await page.evaluate('void (all("form")[0].style.transform = "translateY(30px)")')
    await isAt(30)
    await page.choose('Shop 19')
    await expect.poll(() => chosen(page)).toEqual([['pick', '19']])
  })

  test('the menu opens above a field with too little room under it, and not at all where there is none on either side', async () => {
    const page = rig()
    const open = async (style: string) => {
      await page.open(`<input type="password" style="position: fixed; left: 10px; margin: 0; ${style}">${ears('keydown')}`)
      await page.press('input')
      await isIn(page, 'input')
    }
    for (const [style, room] of [['bottom: 40px', 1000], ['top: 90px; height: calc(100vh - 170px)', 82]] as const) {
      await open(style)
      const { top } = await boxOf(page, 'input')
      await expect.poll(() => page.evaluate(`oursAt(100, ${top - 30})`), style).toBeTruthy()
      const height = Math.min(await highOf(page), room)
      expect(await page.evaluate(`oursAt(100, ${top - 30})`), style).toEqual({ left: 10, top: top - 4 - height, width: 260, height })
    }
    await open('top: 30px; height: calc(100vh - 60px)')
    await page.key('ArrowDown')
    expect(await page.evaluate('[heard, ours().length]')).toEqual([['keydown ArrowDown'], 1])
    await pressIcon(page)
    await expect.poll(() => page.heard('open')).toHaveLength(1)
  })

  test('both stay with a field that moves', async () => {
    const page = rig()
    await page.open(`<div style="height: 300px; overflow: auto"><p id="above"></p>${form}<p style="height: 3000px"></p></div><p style="height: 3000px"></p>`)
    await page.press('input')
    await isUnder(page, 'input')
    for (const move of ['above.style.height = "90px"', 'scrollTo(0, 30)', 'all("div")[0].scrollTop = 40', 'all("form")[0].style.transform = "translate(50px, 20px)"']) {
      const before = await boxOf(page, 'input')
      await page.evaluate(`void (${move})`)
      expect(await boxOf(page, 'input'), move).not.toEqual(before)
      await isIn(page, 'input')
      await isUnder(page, 'input')
    }
    for (const [zoom, width] of [[0.8, 260], [2.5, 650]]) {
      await page.evaluate(`void (document.documentElement.style.zoom = ${zoom})`)
      await isIn(page, 'input')
      await isUnder(page, 'input', width)
    }
  })

  test('the icon stands beside a button of the page, and neither is seen while something hides the field', async () => {
    const page = rig()
    const style = `${STYLE}<style>
      div { position: relative; width: 280px }
      button { position: absolute; right: 27px; top: 7px; width: 24px; height: 24px; z-index: 2 }
      [for] { position: absolute; inset: 0; z-index: 1 }
      i { position: absolute; left: 10px; top: 5px; width: 30px; height: 30px; z-index: 2 }
    </style>`
    const field = '<input type="password" id="password"><button type="button">o</button>'
    const inside = `<template shadowrootmode="open">${style}<div>${field}</div></template>`
    for (const html of [field, `<label>${field}</label>`, `<label for="password"></label>${field}`, `<i></i>${field}`, inside]) {
      await page.open(`${style}<div>${html}</div>`)
      await page.press('input')
      await isIn(page, 'input', 40)
    }
    await isUnder(page, 'input')
    await page.evaluate(`void document.body.insertAdjacentHTML('beforeend', '<p style="position: fixed; inset: 0; margin: 0; z-index: 9">This site uses cookies</p>')`)
    await expect.poll(async () => [await iconIn(page, 'input', 40), await menuAt(page, 'input')]).toEqual([null, null])
    await page.evaluate(`all('p')[0].remove()`)
    await isIn(page, 'input', 40)
  })

  test('a letter closes the menu, and an empty field opens it again', async () => {
    const page = rig()
    await page.open(form)
    await page.press('input')
    await isUnder(page, 'input')
    await page.key('a')
    await has(page, 1)
    await isIn(page, 'input')
    await page.key('Backspace')
    await isUnder(page, 'input')
  })

  test('the icon opens the menu in a filled field and closes it again, and the page hears nothing of that', async () => {
    const page = rig()
    await page.open(`<p>Shop</p>${form.replace('<input', '<input value="ada"')}${ears('pointerdown', 'mousedown', 'touchstart', 'pointerup', 'mouseup', 'touchend', 'click', 'blur', 'focus')}`)
    await page.press('input')
    await isIn(page, 'input')
    expect(await page.evaluate('ours().length')).toBe(1)
    await page.evaluate('heard = []')
    for (const press of [page.pressAt, page.touchAt]) {
      await pressIcon(page, press)
      await isUnder(page, 'input')
      await pressIcon(page, press)
      await has(page, 1)
    }
    expect(await page.evaluate('[heard, document.activeElement.name]')).toEqual([[], 'email'])
    // it does hear both of them elsewhere
    const [left, top] = await page.evaluate('middle("p")')
    await page.touchAt(left, top)
    await expect.poll(() => page.evaluate('heard')).toEqual(expect.arrayContaining(['touchstart', 'touchend', 'click']))
  })

  test('the page cannot open the menu by itself', async () => {
    const page = rig()
    await page.give({ shows: { opens: false, isShut: false } })
    await page.open(form)
    await page.press('input')
    await isIn(page, 'input')
    await page.evaluate(`['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map((name) => ours()[0].dispatchEvent(new MouseEvent(name, { bubbles: true, composed: true })))`)
    await page.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`)
    expect(await page.evaluate('ours().length')).toBe(1)
    await pressIcon(page)
    await isUnder(page, 'input')
  })

  // Proton's sign-in has a frame that repeats all that happens in the page
  test('a frame that only says that somebody is in its field takes no menu away', async () => {
    const page = rig()
    const says = `<script>setInterval(() => document.querySelector('input').dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true })), 50)</script>`
    await page.open(`${form}<iframe src="${page.address(form + says, { host: 'bank.example', path: '/frame' })}"></iframe>`)
    await page.press('input')
    await isUnder(page, 'input')
    await page.evaluate('new Promise((done) => setTimeout(done, 400))')
    expect((await page.heard('field')).map(({ field }) => field)).toEqual(['username'])
  })

  test('the arrows and Enter are for the menu once Down has reached it, and the page hears none of them', async () => {
    const page = rig()
    await page.open(`${form}${ears('keydown', 'keypress', 'keyup', 'submit', 'blur')}<script>addEventListener('submit', (event) => event.preventDefault())</script>`)
    await page.press('input')
    await page.type('ada')
    await page.evaluate('heard = []')
    await page.key('ArrowDown')
    await isUnder(page, 'input')
    expect(await page.evaluate('heard')).toEqual([])
    for (const key of ['ArrowUp', 'ArrowLeft', 'ArrowRight']) await page.key(key)
    expect(await page.evaluate('heard')).toEqual(['ArrowUp', 'ArrowLeft', 'ArrowRight'].flatMap((key) => [`keydown ${key}`, `keyup ${key}`]))

    await page.evaluate('heard = []')
    const steps = [['ArrowDown', 'row: Shop'], ['ArrowDown', 'row: Club'], ['ArrowDown', 'row: Shop'], ['ArrowUp', 'row: Club'], ['ArrowRight', 'end: View'], ['ArrowLeft', 'row: Club'], ['ArrowRight', 'end: View']] as const
    for (const [key, at] of steps) {
      await page.key(key)
      await expect.poll(() => lit(page)).toBe(at)
    }
    await page.key('Enter')
    await expect.poll(() => chosen(page)).toEqual([['view', '2']])
    for (const key of ['ArrowDown', 'Enter']) await page.key(key)
    await expect.poll(() => chosen(page)).toEqual([['view', '2'], ['pick', '1']])
    await has(page, 1)
    expect(await page.evaluate('[heard, document.activeElement.name]')).toEqual([[], 'email'])
    // nor did our own script take one of them for the end of a sign-in
    expect(await page.heard('typed')).toEqual([])
    await page.key('Enter')
    expect(await page.evaluate('heard')).toEqual(['keydown Enter', 'keypress Enter', 'submit', 'keyup Enter'])
  })

  test('Escape closes the menu and nothing else, and Down opens it again', async () => {
    const page = rig()
    await page.open(`<dialog id="around">${form}</dialog>${ears('keydown', 'keyup')}<script>around.showModal()</script>`)
    await page.press('input')
    await isUnder(page, 'input')
    for (const [key, count] of [['Escape', 1], ['ArrowDown', 2], ['Escape', 1]] as const) {
      await page.key(key)
      expect(await page.evaluate('[ours().length, heard, around.open]'), key).toEqual([count, [], true])
    }
    await page.key('Escape')
    await expect.poll(() => page.evaluate('around.open')).toBe(false)
  })

  test('a press on the field that somebody is in opens it again, as long as nothing stands in there', async () => {
    const page = rig()
    await page.open(form)
    await page.press('input')
    await isUnder(page, 'input')
    await page.key('Escape')
    await has(page, 1)
    await page.press('input')
    await isUnder(page, 'input')
    await page.type('a')
    await has(page, 1)
    await page.press('input')
    await page.evaluate('new Promise((done) => setTimeout(done, 200))')
    await has(page, 1)
  })

  test('Tab goes to neither of them', async () => {
    const page = rig()
    // they stand right behind the last field, and are gone soon after it has lost the keyboard
    await page.open(`<button>Shop</button><input type="password"><script>
      went = new Set()
      const look = () => {
        went.add(ours().includes(document.activeElement) ? 'ours' : document.activeElement.localName)
        requestAnimationFrame(look)
      }
      look()
    </script>`)
    await page.press('input')
    await isUnder(page, 'input')
    await page.key('Tab')
    await has(page, 0)
    expect(await page.evaluate('[...went]')).not.toContain('ours')
  })

  for (const [kind, tag, show] of [['dialog', '<dialog id="around">', 'showModal'], ['popover', '<div id="around" popover>', 'showPopover']]) {
    test(`can be pressed in a ${kind}, which stays open`, async () => {
      const page = rig()
      await page.open(`<style>#around { transform: translate(40px, 30px); overflow: hidden }</style>${tag}${form}<script>
        around.${show}()
        addEventListener('pointerdown', ({ target }) => { if (!all('form')[0].contains(target)) around.remove() }, true)
      </script>`)
      await page.press('input')
      await isIn(page, 'input')
      // with the menu open, nothing else of a page lies above it in Firefox, and what the field is in would be gone
      const isPopup = name === 'firefox' && kind === 'popover'
      if (!isPopup) {
        await page.choose('Shop')
        await expect.poll(() => chosen(page)).toEqual([['pick', '1']])
        await has(page, 1)
      }
      await pressIcon(page)
      await (isPopup ? expect.poll(() => page.heard('open')).toHaveLength(1) : isUnder(page, 'input'))
      expect(await page.evaluate('all("#around:is(:modal, :popover-open)").length')).toBe(1)
    })
  }

  test('takes no press in the first moment after it came or moved, since that is meant for what was there', async () => {
    const page = rig()
    await page.open(`<p id="above"></p>${form}<script>
      wait = async (x, y) => {
        const began = performance.now()
        while (!oursAt(x, y)) await new Promise(requestAnimationFrame)
        return performance.now() - began
      }
      came = new Promise((done) => addEventListener('focusin', () => done(wait(100, 100)), { once: true }))
    </script>`)
    await page.press('input')
    expect(await page.evaluate('came')).toBeGreaterThan(450)
    expect(await page.evaluate('(above.style.height = "150px", wait(100, 240))')).toBeGreaterThan(450)
    // in Firefox it is not seen as long as a menu is open
    await page.key('Escape')
    await page.give({ card: { isShut: true } })
    const card = page.evaluate('wait(innerWidth - 100, 40)')
    await page.tell({ card: 'card' })
    expect(await card).toBeGreaterThan(450)
  })

  const cover = `void (() => {
    const cover = Object.assign(document.createElement('p'), { id: 'cover', popover: 'manual' })
    cover.style.cssText = 'inset: 0; width: 100vw; height: 100vh; margin: 0; pointer-events: none'
    document.body.append(cover)
    cover.showPopover()
  })()`
  // Firefox (159) does not say what is covered
  if (name === 'chrome') {
    test('the menu closes as soon as something of the page lies over it', async () => {
      const page = rig()
      await page.open(form)
      await page.press('input')
      await isAwake(page, 'View, Shop')
      await page.evaluate(cover)
      await has(page, 1)
    })

    test('a press under something of the page fills in nothing and asks for the popup, in the moment before the menu closes', async () => {
      const page = rig()
      await page.give({ stays: true })
      await page.open(form)
      await page.press('input')
      await isAwake(page, 'View, Shop')
      await page.evaluate(cover)
      await expect.poll(async () => (await page.heard('call')).at(-1)).toEqual({ call: 'end', given: ['away'] })
      await page.inFrame(`void addEventListener('click', () => { document.title = 'pressed' })`)
      await page.choose('View, Shop')
      for (const key of ['ArrowDown', 'Enter', 'ArrowDown']) await page.key(key)
      await expect.poll(async () => [await page.inFrame('document.title'), await lit(page)]).toEqual(['pressed', 'row: Club'])
      await expect.poll(() => chosen(page)).toEqual([['view', '1'], ['view', '1']])
    })
  } else {
    test('nothing of the page is seen over the menu as long as that is open', async () => {
      const page = rig()
      await page.open(form)
      await page.press('input')
      await isUnder(page, 'input')
      await page.evaluate(cover)
      const shows = () => page.evaluate('getComputedStyle(document.getElementById("cover")).display')
      expect(await shows()).toBe('none')
      await page.key('Escape')
      await expect.poll(shows).toBe('block')
    })
  }

  test('the page finds nothing but two elements without a name, and gets nothing out of them', async () => {
    const page = rig()
    await page.open(`${form}${ears('message')}<script>known = new Set(all('*'))</script>`)
    await page.press('input')
    await isUnder(page, 'input')
    // goes into the frame as a message
    await page.key('ArrowDown')
    await expect.poll(() => lit(page)).toBe('row: Shop')
    expect(await page.evaluate(`({
      found: all('*').filter((one) => !known.has(one)).map(({ outerHTML, shadowRoot }) => [outerHTML, shadowRoot]),
      frames: window.length,
      loaded: performance.getEntriesByType('resource').map(({ name }) => new URL(name).protocol).filter((protocol) => protocol !== 'http:'),
      text: document.body.innerText,
      heard,
    })`)).toEqual({ found: Array(2).fill(['<div style="display: contents !important;"></div>', null]), frames: 0, loaded: [], text: 'Sign in', heard: [] })
  })

  test('opens in a page that lets in only the frames that agree to it', async () => {
    const page = rig()
    await page.open(form, { host: 'shop.localhost', path: '/alone' })
    await page.press('input')
    await isIn(page, 'input')
    await isUnder(page, 'input')
    await isAwake(page, 'View, Shop')
  })

  test('are drawn in a page that forbids styles, images and frames', async () => {
    const page = rig()
    await page.open(form, { path: '/strict' })
    await page.press('input')
    await isIn(page, 'input')
    await isUnder(page, 'input')
    expect(await page.peek('[...icon.querySelectorAll("path")].filter((path) => path.getBoundingClientRect().width).length')).toBe(MARK.length)
  })

  test('change nothing in the layout of the page, whose own styles do not reach them', async () => {
    const page = rig()
    const style = `<style>
      * { margin: 3px; position: relative }
      :first-child { padding: 20px }
      :not(:defined) { display: none !important; visibility: hidden }
      ::backdrop { background: red }
      main { position: fixed; inset: 0; z-index: 2147483647 }
      dialog { display: grid; gap: 9px }
    </style>`
    for (const html of [`<main>${form}</main>`, `<dialog>${form}</dialog><script>all('dialog')[0].showModal()</script>`]) {
      await page.open(style + html)
      // a dialog that opens gives its first field the keyboard
      await page.evaluate('document.activeElement.blur()')
      await has(page, 0)
      const layout = 'all("body, body *").filter((one) => !ours().includes(one)).map(box)'
      const before = await page.evaluate(layout)
      await page.press('input')
      await isIn(page, 'input')
      await isUnder(page, 'input')
      expect(await page.evaluate(layout)).toEqual(before)
    }
  })

  test('follow the keyboard inside of a shadow root', async () => {
    const page = rig()
    await page.open(`<div><template shadowrootmode="open">${STYLE}${form}</template></div>`)
    for (const [does, selector] of [[() => page.press('input'), 'input'], [() => page.key('Tab'), '[type=password]']] as const) {
      await does()
      await isIn(page, selector)
      await isUnder(page, selector)
    }
  })

  test('the icon has a name, and its own colours where the system sets those of a page', async () => {
    const page = rig()
    await page.forceColours(true)
    try {
      await page.open(form)
      await page.press('input')
      await isIn(page, 'input')
      const colours = '[...icon.querySelectorAll("path")].map((path) => getComputedStyle(path).fill)'
      expect(await page.peek(`[icon.ariaLabel, ...new Set(${colours})]`)).toEqual(['Vault', 'rgb(21, 24, 28)', 'rgb(236, 238, 241)', 'rgb(249, 170, 64)', 'rgb(69, 114, 181)', 'rgb(81, 187, 141)'])
      expect(await page.evaluate('matchMedia("(forced-colors: active)").matches')).toBe(true)
    } finally {
      await page.forceColours(false)
    }
  })

  test('the icon has a lock while the vault is locked, and the menu follows what changes in the vault', async () => {
    const page = rig()
    const drawn = () => page.peek('[...icon.querySelectorAll("path")].map((path) => path.getAttribute("d"))')
    const says = () => page.inFrame('document.body.innerText')
    await page.give({ shows: { opens: true, isShut: true }, menu: { isShut: true, rows: [] } })
    await page.open(form)
    await page.press('input')
    await isUnder(page, 'input')
    expect([await drawn(), await says()]).toEqual([SHUT.map(([path]) => path), expect.stringContaining('Unlock Vault')])
    await page.give({ menu })
    await page.tell({ again: true, isShut: false })
    await expect.poll(says).toContain('ada')
    expect(await drawn()).toEqual(MARK.map(([path]) => path))
    await page.give({ menu: { isShut: false, rows: [row('3', 'Bank', 'joe')] } })
    await page.tell({ again: true, isShut: false })
    await expect.poll(says).toContain('joe')
    await isUnder(page, 'input')
  })

  test('a menu that takes the place of another one goes by nothing that this one still says late', async () => {
    const page = rig()
    await page.give({ shows: { opens: true, isShut: true }, menu: { isShut: true, rows: [] } })
    await page.open(form)
    await page.press('input')
    await isUnder(page, 'input')
    const before = await page.peek(nameOf)
    await page.give({ menu, waits: true })
    await page.tell({ again: true, isShut: false })
    // it has looked again as well, and then nobody sees it any more
    await page.tell({ token: before, height: 158 })
    await page.tell({ token: before, end: 'away' })
    expect(await page.peek('frames.map(({ style }) => style.visibility)')).toEqual(['hidden'])
    await page.give({ waits: false })
    await expect.poll(() => page.inFrame('document.body.innerText')).toContain('ada')
    await isUnder(page, 'input')
  })

  test('each row asks for what it says', async () => {
    const page = rig()
    const rows: [menu: Partial<Menu>, button: string, asks: unknown[]][] = [
      [{ isShut: true }, 'Unlock Vault', ['unlock']],
      [menu, 'Club', ['pick', '2']],
      [menu, 'View, Club', ['view', '2']],
      [{ made: 'tulip-9-lamp' }, 'Fill generated password', ['take', 'tulip-9-lamp']],
      [{ rows: [{ ...row('4', 'Mail', ''), code: { code: '492118', left: 20 } }] }, 'Mail', ['pick', '4']],
      [{ makes: 'login' }, 'New login', ['add']],
      [{ makes: 'card' }, 'New card', ['add']],
    ]
    for (const [at, [menu, button, asks]] of rows.entries()) {
      await page.give({ menu: { isShut: false, rows: [], ...menu } })
      await page.open(form)
      await page.press('input')
      await page.choose(button)
      await expect.poll(async () => (await chosen(page)).slice(at), button).toEqual([asks])
    }
  })

  test('a made password can be another one, and a code is a new one when its time is over', async () => {
    const page = rig()
    const says = () => page.inFrame('document.body.innerText')
    await page.give({ menu: { isShut: false, rows: [], made: 'tulip-9-lamp' } })
    await page.open(form)
    await page.press('input')
    await expect.poll(says).toContain('tulip-9-lamp')
    await page.give({ menu: { isShut: false, rows: [], made: 'river-4-moon' } })
    await page.choose('Another one')
    await expect.poll(says).toContain('river-4-moon')

    const code = (code: string, left: number) => ({ menu: { isShut: false, rows: [{ ...row('4', 'Mail', ''), code: { code, left } }] } })
    await page.give(code('492118', 1))
    await page.key('Tab')
    await expect.poll(says).toContain('492 118')
    await page.give(code('775786', 30))
    await expect.poll(says).toContain('775 786')
  })

  test('the card makes way for a menu, and is back with the next order once that is closed', async () => {
    const page = rig()
    const shows = () => page.peek('frames.filter((frame) => frame.checkVisibility()).map((frame) => frame.offsetWidth)')
    await page.give({ card: { isShut: false, login: row('5', 'shop.example', 'ada'), folders: [], updates: [] } })
    await page.open(form.replace('<form', '<form style="padding: 60px 0 0 calc(100vw - 420px)"'))
    await page.tell({ card: 'card' })
    await isAwake(page, 'Edit')
    // the field lies under the card
    await page.evaluate('all("input")[0].focus()')
    await expect.poll(shows).toEqual([260])
    await page.tell({ card: 'card' })
    expect(await shows()).toEqual([260])
    await page.key('Escape')
    await page.tell({ card: 'card' })
    await expect.poll(shows).toEqual([380])
  })

  test('the card comes at the top right with the first order for it, again when the page has lost it, and goes with the order for none', async () => {
    const page = rig()
    await page.give({ card: { isShut: false, login: row('5', 'shop.example', 'ada'), folders: [], updates: [] } })
    await page.open(form)
    const place = async () => {
      const found = await page.evaluate('oursAt(document.documentElement.clientWidth - 100, 40)')
      return found && [(await page.evaluate('document.documentElement.clientWidth')) - found.left - found.width, found.top, found.width, found.height - await highOf(page)]
    }
    for (let times = 0; times < 3; times += 1) await page.tell({ card: 'card' })
    await expect.poll(place).toEqual([12, 12, 380, 0])
    expect(await page.evaluate('ours().length')).toBe(1)
    for (const lose of [() => page.open(form), () => page.evaluate('document.body.replaceChildren()')]) {
      const before = await page.peek(nameOf)
      await lose()
      await page.tell({ card: 'card' })
      await expect.poll(place).toEqual([12, 12, 380, 0])
      await page.tell({ token: before, end: 'away' })
      expect(await page.evaluate('ours().length'), 'that was late').toBe(1)
    }
    await page.choose('Edit')
    await expect.poll(() => chosen(page)).toEqual([['edit']])
    await page.tell({ card: null })
    await has(page, 0)
  })

  test('Escape closes a card that the website waits for from the moment that it has the keyboard', async () => {
    const page = rig()
    await page.give({ card: { isShut: true }, waits: true })
    await page.open(form)
    await page.tell({ card: 'card', isAsked: true })
    const pressAtOnce = `!!(onfocus = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))`
    await expect.poll(() => page.inFrame(pressAtOnce)).toBe(true)
    await page.give({ waits: false })
    await expect.poll(() => chosen(page)).toEqual([['decline']])
  })
})
