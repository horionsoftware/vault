import { expect, test } from 'vitest'

import { manifest } from '../../src/extension/manifest'

const [chrome, firefox] = [manifest('chrome'), manifest('firefox')]

test('each browser gets the background it knows', () => {
  expect(chrome.background).toEqual({ type: 'module', service_worker: 'background.js' })
  expect(firefox.background).toEqual({ type: 'module', scripts: ['background.js'] })
})

test('it asks for no more than it needs', () => {
  const both = ['storage', 'unlimitedStorage', 'alarms', 'scripting', 'activeTab', 'publicSuffix', 'contextMenus', 'clipboardWrite', 'clipboardRead']
  expect(chrome.permissions).toEqual([...both, 'identity', 'idle', 'favicon', 'offscreen'])
  expect(firefox.permissions).toEqual([...both, 'tabHide'])
  for (const one of [chrome, firefox]) {
    expect([one.host_permissions, one.optional_permissions]).toEqual([['*://*/*'], ['privacy']])
  }
  // nothing leaves before somebody uses Sync
  const data_collection_permissions = { required: ['none'], optional: ['authenticationInfo', 'personallyIdentifyingInfo', 'financialAndPaymentInfo'] }
  expect(firefox).toMatchObject({ browser_specific_settings: { gecko: { data_collection_permissions } } })
})

test('a website can show one page of it and call none, and its pages reach nobody but Bitwarden', () => {
  expect(chrome.web_accessible_resources).toEqual([{ resources: ['inside.html'], matches: ['*://*/*'], use_dynamic_url: true }])
  expect(firefox.web_accessible_resources).toEqual([{ resources: ['inside.html'], matches: ['*://*/*'] }])
  for (const one of [chrome, firefox]) {
    expect(one).not.toHaveProperty('externally_connectable')
    expect(one.content_security_policy).toEqual({
      extension_pages: "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; form-action 'none'; base-uri 'none'; "
        + "connect-src 'self' https://api.bitwarden.com https://identity.bitwarden.com https://api.bitwarden.eu https://identity.bitwarden.eu",
    })
  }
})

test('the keys are those of Bitwarden, and a browser takes four of them at most', () => {
  const keys = Object.entries(chrome.commands).flatMap(([name, command]) => ('suggested_key' in command ? [[name, command.suggested_key.default]] : []))
  expect(keys).toEqual([['_execute_action', 'Ctrl+Shift+Y'], ['login', 'Ctrl+Shift+L'], ['make', 'Ctrl+Shift+9']])
})

test('its scripts stay away from its own website, and those for passkeys also from FKN, whose passkey leads to the copy there', () => {
  for (const { content_scripts: [page, passkeys, ...others] } of [chrome, firefox]) {
    expect(page).toMatchObject({ js: ['page.js'], exclude_matches: ['https://vault.fkn.app/*'] })
    expect(passkeys).toMatchObject({ js: ['passkeys.js'], world: 'MAIN', exclude_matches: ['https://vault.fkn.app/*', 'https://fkn.app/*'] })
    expect(passkeys).not.toHaveProperty('all_frames')
    expect(others).toMatchObject([{ js: ['carry.js'], matches: ['https://vault.fkn.app/carry/*'] }])
  }
})
