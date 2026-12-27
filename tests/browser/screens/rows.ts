import type { Locator, Page } from '@playwright/test'

/** Every call that left the screens. */
export const calls = (page: Page) => page.evaluate(() => standIn.calls)
/** What is in the vault and not in its trash, by the ids. */
export const kept = (page: Page) =>
  page.evaluate(async () => Object.fromEntries((await standIn.vault.list()).filter(({ deleted }) => !deleted).map(({ id, fields }) => [id, fields])))

/** One of the list, such as `Favorites`. */
export const section = (page: Page, name: string) => page.locator('.group', { has: page.getByRole('heading', { name, exact: true }) })
export const namesIn = (page: Page, name: string) => section(page, name).locator('.row b')
/** An item can stand in two sections, and has its menus in both. */
export const chooseIn = async (within: Locator, menu: string, name: string) => {
  await within.getByRole('button', { name: menu, exact: true }).click()
  await within.getByRole('menuitem', { name, exact: true }).click()
}

/** A list to choose from. The button of a filter can have the same name. */
export const pick = (page: Page, label: string) => page.getByRole('combobox', { name: label, exact: true })
/** To tick. A dialog can have the same name. */
export const tick = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true })
/** One that is closed is gone from the page a moment later, and only then can the next one open. */
export const dialog = (page: Page) => page.locator('dialog')
export const answer = (page: Page, button: string) => dialog(page).getByRole('button', { name: button, exact: true }).click()
/** Where an item asks for the main password once more. */
export const again = (page: Page) => dialog(page).getByLabel('Main password')
/** What the screens say for a moment. */
export const toast = (page: Page) => page.locator('.toast')
/** What the view of an item says: each label with its value. */
export const values = (page: Page) =>
  page.locator('main .value > div').evaluateAll((all) => Object.fromEntries(all.map((one) => [...one.children].map(({ textContent }) => textContent!))) as Record<string, string>)
