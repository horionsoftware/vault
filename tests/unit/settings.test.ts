import { expect, test, vi } from 'vitest'

import { settings } from '../../src/extension/settings'
import { SETTINGS } from '../../src/screens/host'

test('a choice that is taken back is gone', async () => {
  const kept: Record<string, unknown> = {}
  const local = {
    get: async () => ({ ...kept }),
    // as Chromium does it
    set: async (values: object) => void Object.assign(kept, JSON.parse(JSON.stringify(values))),
    remove: async (names: string[]) => { for (const name of names) delete kept[name] },
  }
  vi.stubGlobal('chrome', { storage: { local } })
  await settings.write({ lockAfter: 15, menu: 'icon' })
  expect(await settings.read()).toEqual({ ...SETTINGS, lockAfter: 15, menu: 'icon' })
  await settings.write({ lockAfter: undefined })
  expect(await settings.read()).toEqual({ ...SETTINGS, menu: 'icon' })
})
