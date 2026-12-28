import { expect, type Locator, type Page } from '@playwright/test'

import { choose, field, names, open, PASSWORD, press, search, stand, test, title } from '../hands'
import { LOGINS } from '../logins'
import { dialog, kept, pick, section, tick, toast } from './rows'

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
/** Opens a menu, and goes on once its first entry has the keyboard. */
const openMenu = async (page: Page, name: string) => {
  await enter(page, button(page, name))
  await expect(page.getByRole('menuitem').first(), name).toBeFocused()
}

test('every menu opens, turns and closes by keys, and then the keyboard is at its button', async ({ page }) => {
  await stand(page, '/?tab', ITEMS)
  const entries = page.getByRole('menuitem')
  for (const menu of ['Add', 'Folder', 'Type', 'Copy, Bank', 'More, Bank']) {
    await openMenu(page, menu)
    await page.keyboard.press('ArrowUp')
    await expect(entries.last(), menu).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(entries.first(), menu).toBeFocused()
    await page.keyboard.press('End')
    await expect(entries.last(), menu).toBeFocused()
    await page.keyboard.press('Home')
    await expect(entries.first(), menu).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(button(page, menu)).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(entries.first(), menu).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('menu'), 'no menu stays open behind the keyboard').toHaveCount(0)
  }
  await openMenu(page, 'Copy, Bank')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(toast(page)).toHaveText('Password copied')
  await expect(button(page, 'Copy, Bank'), 'ready for the next value').toBeFocused()
})

/** Where each dialog is, what opens it, and what has the keyboard as soon as it is there. */
const DIALOGS: Record<string, [before: (page: Page) => Promise<unknown>, by: string[], inside: string]> = {
  'to delete an item': [async () => {}, ['More, Bank', 'Delete'], 'Cancel'],
  'for a new folder': [async () => {}, ['Add', 'Folder'], 'Name'],
  'for the main password': [async () => {}, ['More, Cinema', 'Edit'], 'Main password'],
  'for a new folder, in a form': [(page) => choose(page, 'More, Bank', 'Edit'), ['New folder'], 'Name'],
  'for a new field': [(page) => choose(page, 'More, Shop', 'Edit'), ['Add field'], 'Field label'],
  'for the name of a field': [(page) => choose(page, 'More, Bank', 'Edit'), ['Edit field, PIN'], 'Field label'],
  'to delete an item, in its form': [(page) => choose(page, 'More, Bank', 'Edit'), ['Delete'], 'Cancel'],
  'for another name of a folder': [(page) => open(page, 'Settings', 'Vault', 'Folders'), ['Edit, Money'], 'Name'],
  'to delete a folder': [(page) => open(page, 'Settings', 'Vault', 'Folders'), ['Delete, Money'], 'Cancel'],
  'to remove the vault': [(page) => open(page, 'Settings', 'Account security'), ['Remove from this device'], 'Cancel'],
  'to delete an item forever': [(page) => open(page, 'Settings', 'Vault', 'Trash (1)'), ['Delete, Phone'], 'Cancel'],
  'to empty the trash': [(page) => open(page, 'Settings', 'Vault', 'Trash (1)'), ['Empty the trash'], 'Cancel'],
}
for (const [name, [before, [first, entry], inside]] of Object.entries(DIALOGS)) {
  test(`the dialog ${name} takes the keyboard, and Escape gives it back`, async ({ page }) => {
    await stand(page, '/?tab', { ...ITEMS, cinema: { ...cinema, reprompt: true }, phone: LOGINS.phone! })
    await page.evaluate(async () => {
      await standIn.vault.remove('phone')
      standIn.tell()
    })
    await expect(names(page), 'before it the rows still move').toHaveCount(3)
    await before(page)
    for (const way of ['Escape', 'Cancel']) {
      await enter(page, button(page, first!))
      if (entry) {
        await expect(page.getByRole('menuitem').first()).toBeFocused()
        for (const all = await page.getByRole('menuitem').allTextContents(); all[0] !== entry; all.shift()) await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
      }
      const asks = dialog(page).getByRole('button', { name: inside }).or(dialog(page).getByLabel(inside, { exact: true }))
      await expect(asks).toBeFocused()
      if (way === 'Escape') await page.keyboard.press('Escape')
      // a form has no such button, and there a press beside it is the other way out
      else if (inside === 'Cancel') await page.keyboard.press('Enter')
      else await page.mouse.click(5, 5)
      await expect(dialog(page)).toHaveCount(0)
      await expect(button(page, first!)).toBeFocused()
    }
  })
}

test('a tick for the PIN gets the keyboard back from its dialog', async ({ page }) => {
  await stand(page, '/?tab', {})
  await open(page, 'Settings', 'Account security')
  const pin = tick(page, 'Unlock with a PIN')
  await to(page, pin)
  await page.keyboard.press('Space')
  await expect(field(page, 'PIN')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(pin).toBeFocused()
  await page.keyboard.press('Space')
  await expect(field(page, 'PIN')).toBeFocused()
  await page.keyboard.type('2468')
  await page.keyboard.press('Enter')
  await expect(pin).toBeChecked()
  await expect(pin).toBeFocused()
})

test('a dialog opens also while the browser has not said yet that the one before is closed', async ({ page }) => {
  await stand(page, '/?tab', {})
  await open(page, 'Settings', 'Account security')
  const pin = tick(page, 'Unlock with a PIN')
  await pin.click()
  await expect(field(page, 'PIN')).toBeFocused()
  await pin.evaluate((pin: HTMLElement) => {
    document.querySelector('dialog')!.close()
    pin.click()
  })
  await expect(field(page, 'PIN')).toBeFocused()
})

test('a filter is chosen and taken back by keys, and the search is next to it', async ({ page }) => {
  await stand(page, '/?tab', ITEMS)
  await openMenu(page, 'Folder')
  await page.keyboard.press('Enter')
  await expect(names(page)).toHaveText(['Bank'])
  const chosen = button(page, 'Folder: Money')
  await expect(chosen).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(names(page)).toHaveCount(3)
  await expect(page.getByRole('menu'), 'the same press does not open it again').toHaveCount(0)
  await expect(button(page, 'Folder')).toBeFocused()
  await openMenu(page, 'Type')
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await expect(names(page)).toHaveCount(0)
  await page.keyboard.type('ci')
  await expect(search(page), 'typing goes to the search from anywhere').toHaveValue('ci')
})

test('after something went from the list the keyboard is still in it', async ({ page }) => {
  await stand(page, '/?tab', ITEMS)
  await openMenu(page, 'More, Bank')
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Enter')
  await expect(names(page)).toHaveText(['Cinema', 'Shop'])
  await page.keyboard.type('sh')
  await expect(search(page)).toHaveValue('sh')
})

test('a whole new login by keys alone', async ({ page }) => {
  await stand(page, '/?tab', ITEMS)
  await expect(search(page)).toBeFocused()
  await openMenu(page, 'Add')
  await page.keyboard.press('Enter')
  await expect(field(page, 'Item name')).toBeFocused()
  await page.keyboard.type('Bakery')
  await page.keyboard.press('Shift+Tab')
  await expect(button(page, 'Favorite')).toBeFocused()
  await page.keyboard.press('Space')
  await to(page, pick(page, 'Folder'))
  await page.keyboard.type('M')
  await to(page, field(page, 'Username'))
  await page.keyboard.type('ada')
  await enter(page, button(page, 'Generate, Password'))
  await expect(title(page)).toHaveText('Password generator')
  await enter(page, button(page, 'Use this password'))
  await expect(title(page)).toHaveText('New login')
  await to(page, field(page, 'Website'))
  await page.keyboard.type('bakery.example')
  await enter(page, button(page, 'Match detection, bakery.example'))
  await to(page, field(page, 'Match detection'))
  await page.keyboard.type('H')
  await enter(page, button(page, 'Add website'))
  await expect(field(page, 'Website 2')).toBeFocused()
  await page.keyboard.type('rye.example')
  await to(page, field(page, 'Ask for the main password'))
  await page.keyboard.press('Space')
  await enter(page, button(page, 'Add field'))
  await expect(field(page, 'Field label')).toBeFocused()
  await page.keyboard.type('Member')
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.type('C')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(field(page, 'Member'), 'the new field has it').toBeFocused()
  await page.keyboard.press('Space')
  await page.keyboard.press('Shift+Tab')
  await enter(page, button(page, 'Save'))
  await expect(title(page)).toHaveText('View login')
  await expect(title(page), 'whoever hears it knows where they are').toBeFocused()
  const { bank: _, cinema: __, shop: ___, ...made } = await kept(page)
  const [{ password, ...login }] = Object.values(made) as [Record<string, unknown>]
  expect(password).toHaveLength(20)
  expect(login).toEqual({
    type: 'login', name: 'Bakery', folder: 'Money', favourite: true, username: 'ada', reprompt: true, 'site https://bakery.example': 'host', 'site https://rye.example': true,
    [Object.keys(login).find((name) => name.startsWith('line '))!]: { name: 'Member', value: 'true', hidden: false, type: 'checkbox' },
  })
})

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
