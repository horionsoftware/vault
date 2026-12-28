import { expect, test } from '@playwright/test'
import encode from 'qr'

import { inBoth, PASSWORD } from './rig'

const KEY = 'otpauth://totp/Shop:ada%40mail.example?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Shop'
/** How a page shows one, and a small one is harder to read. */
const show = (text: string, size: number) =>
  `<img width="${size}" height="${size}" style="image-rendering: pixelated" src="data:image/gif;base64,${Buffer.from(encode(text, 'gif', { scale: 1 })).toString('base64')}">`

inBoth((rig) => {
  test('the key for verification codes comes out of a QR code on the page', async () => {
    const { ask, popup, pressButton, visit } = rig()
    await ask('create', PASSWORD)
    await ask('set', 'one', { name: 'Shop', username: 'ada' })
    const openOver = async (html: string) => pressButton((await visit(html)).url)
    await openOver('<h1>Nothing here</h1>')
    await expect.poll(popup.text).toContain('Shop')
    await popup.press('Shop', 'Shop')
    await popup.press('Edit')
    await popup.press('Scan QR code')
    await expect.poll(popup.text).toContain('No QR code found')
    await popup.close()
    // it goes on where it was left
    await openOver(`<h1>Set up two steps</h1><p>Get the app, and scan this with it.</p>${show('https://shop.example/app', 160)}<br>${show(KEY, 120)}`)
    await expect.poll(popup.text).toContain('Edit login')
    await popup.press('Scan QR code')
    await expect.poll(popup.text).toContain('Authenticator key added')
    expect(await popup.valueOf('Authenticator key')).toBe(KEY)
    await popup.press('Save')
    await expect.poll(async () => (await ask('list')).value[0].fields.code).toBe(KEY)
  })
})
