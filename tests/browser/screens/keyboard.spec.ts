import { expect, type Locator, type Page } from '@playwright/test'

import { field, PASSWORD, press, search, stand, test, title } from '../hands'
import { LOGINS } from '../logins'
import { section, toast } from './rows'

test.use({ baseURL: 'http://localhost:4570', viewport: { width: 390, height: 844 } })

const { bank, cinema, shop } = LOGINS
const ITEMS = { bank: { ...bank, folder: 'Money' }, cinema: cinema!, shop: shop! }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** Goes there by Tab alone, as somebody without a mouse. */
const to = async (page: Page, one: Locator) => {
  // at its end the keyboard would leave the page
  const isBefore = await one.evaluate((one) => !!(one.compareDocumentPosition(document.activeElement!) & Node.DOCUMENT_POSITION_FOLLOWING))
  // Safari on a Mac leaves buttons out of it, unless Option is held
  const isMac = page.context().browser()!.browserType().name() === 'webkit' && process.platform === 'darwin'
  const tab = `${isBefore ? 'Shift+' : ''}${isMac ? 'Alt+' : ''}Tab`
  for (let presses = 0; presses < 60 && !(await one.evaluate((one) => one === document.activeElement)); presses += 1) await page.keyboard.press(tab)
  await expect(one).toBeFocused()
}
const enter = async (page: Page, one: Locator) => {
  await to(page, one)
  await page.keyboard.press('Enter')
}
test('a locked vault is opened, and an item seen, copied and left by keys alone', async ({ page }) => {
  await stand(page, '/?tab', ITEMS)
  await page.evaluate(() => {
    standIn.vault.lock()
    standIn.tell()
  })
  await expect(field(page, 'Main password')).toBeFocused()
  await page.keyboard.type(PASSWORD)
  await page.keyboard.press('Enter')
  await expect(search(page)).toBeFocused()
  await page.keyboard.type('cin')
  await page.keyboard.press('Enter')
  await expect(title(page)).toHaveText('View login')
  await enter(page, button(page, 'Copy, Password'))
  await expect(toast(page)).toHaveText('Password copied')
  await page.keyboard.press('Shift+Tab')
  await enter(page, button(page, 'Back'))
  await expect(search(page)).toBeFocused()
  await expect(section(page, 'Search results')).toContainText('Cinema')
  await press(page, 'Clear')
  await expect(search(page)).toBeFocused()
})
