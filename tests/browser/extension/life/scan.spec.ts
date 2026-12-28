import { expect, test } from '@playwright/test'
import encode from 'qr'

import { inBoth, PASSWORD } from './rig'

const KEY = 'otpauth://totp/Shop:ada%40mail.example?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Shop'
/** How a page shows one, and a small one is harder to read. */
const show = (text: string, size: number) => `<h1>Set up two steps</h1><p>Scan this with the app on your phone.</p><img width="${size}" height="${size}" src="data:image/svg+xml,${encodeURIComponent(encode(text, 'svg'))}">`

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
    await openOver(show(KEY, 120))
    await expect.poll(popup.text).toContain('Edit login')
    await popup.press('Scan QR code')
    await expect.poll(popup.text).toContain('Authenticator key added')
    expect(await popup.valueOf('Authenticator key')).toBe(KEY)
    await popup.press('Save')
    await expect.poll(async () => (await ask('list')).value[0].fields.code).toBe(KEY)
  })
})
