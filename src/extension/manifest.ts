import { description, version } from '../../package.json'
import { SERVERS } from '../bitwarden/servers'
import { SENT } from './sent'

const everywhere = ['*://*/*']
const icons = Object.fromEntries([16, 32, 48, 128].map((size) => [size, `icon-${size}.png`]))

export const manifest = (browser: 'chrome' | 'firefox') => ({
  manifest_version: 3,
  // in the stores and in the browser's list, where other extensions are called Vault too. Its own screens say Vault
  name: 'FKN Vault',
  description,
  version,
  icons,
  // Firefox puts the button beside the address by itself when asked, Chrome leaves that to the person
  action: { default_popup: 'popup.html', default_icon: icons, ...(browser === 'firefox' && { default_area: 'navbar' }) },
  // Firefox on Linux opens its downloads with the first one, and Ctrl+Shift+U never gets out of a field there. On a Mac both take Ctrl for Command
  commands: {
    _execute_action: { suggested_key: { default: 'Ctrl+Shift+Y', ...(browser === 'firefox' && { linux: 'Alt+Shift+Y' }) } },
    login: { suggested_key: { default: 'Ctrl+Shift+L' }, description: 'Autofill the last used login' },
    card: { description: 'Autofill the last used card' },
    identity: { description: 'Autofill the last used identity' },
    make: { suggested_key: { default: 'Ctrl+Shift+9' }, description: 'Generate and copy a password' },
    lock: { description: 'Lock Vault' },
  },
  permissions: [
    'storage', 'unlimitedStorage', 'alarms', 'scripting', 'activeTab', 'publicSuffix', 'contextMenus', 'clipboardWrite', 'clipboardRead',
    ...(browser === 'chrome' ? ['identity', 'idle', 'favicon', 'offscreen'] : ['tabHide']),
  ],
  optional_permissions: ['privacy'],
  host_permissions: everywhere,
  background: {
    type: 'module',
    ...(browser === 'chrome' ? { service_worker: 'background.js' } : { scripts: ['background.js'] }),
  },
  content_scripts: [
    { matches: everywhere, exclude_matches: ['https://vault.fkn.app/*'], js: ['page.js'], run_at: 'document_start', all_frames: true },
    // in the world of the page, where it makes and uses passkeys. Not for those that lead to somebody's copy at FKN: once they are only in there, nobody gets to it
    { matches: ['https://*/*', 'http://*.localhost/*'], exclude_matches: ['https://vault.fkn.app/*', 'https://fkn.app/*'], js: ['passkeys.js'], run_at: 'document_start', world: 'MAIN' as const },
    // FKN's library does not work in the world that Firefox gives the scripts of an extension
    { matches: ['https://vault.fkn.app/carry/*'], js: ['carry.js'], run_at: 'document_start', ...(browser === 'firefox' && { world: 'MAIN' as const }) },
  ],
  // the menu and the card in a web page. Chrome gives it another address each time, so that no website finds out who has Vault
  web_accessible_resources: [{ resources: ['inside.html'], matches: everywhere, ...(browser === 'chrome' && { use_dynamic_url: true }) }],
  content_security_policy: {
    extension_pages: [
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; form-action 'none'; base-uri 'none'",
      // for somebody who keeps their account there in step
      `connect-src 'self' ${SERVERS.map((server) => `https://api.${server} https://identity.${server}`).join(' ')}`,
    ].join('; '),
  },
  // both have the browser's list of domains (publicSuffix) from these versions on
  ...(browser === 'chrome' ?
    // messages carry bytes as they are, which Firefox does anyway
    { minimum_chrome_version: '153', message_serialization: 'structured_clone' } :
    { browser_specific_settings: { gecko: {
      id: 'vault@fkn.app',
      strict_min_version: '153.0',
      data_collection_permissions: { required: ['none'], optional: SENT },
    } } }),
})
