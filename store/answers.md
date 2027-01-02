# What the stores ask

For the first version, which Chrome and Edge take only by hand. Mozilla gets the description and the notes from
[`scripts/release.mjs`](../scripts/release.mjs), and does not ask for the reasons of the permissions.

| Field | Answer |
| --- | --- |
| Name | FKN Vault, which comes from the package |
| Publisher | FKN, whose [accounts](../docs/release.md#once-before-the-first-release) they are |
| Description | [description.txt](./description.txt) |
| Test instructions, notes for certification | [notes.txt](./notes.txt). Where there is room for little, only its steps 1 to 4. There is no login to give: Vault works without an account, and anybody can make one for Sync |
| Language | English |
| Category | Chrome: Privacy & Security. Edge: Productivity |
| Website | https://vault.fkn.app |
| Support | https://github.com/horionsoftware/vault/issues |
| Privacy policy | https://vault.fkn.app/privacy/ |
| Remote code | No |
| Mature content | No |
| Who can see it, and where | Everybody, in all regions, for free |
| Search terms (Edge) | password manager, passwords, passkeys, logins, one-time codes |

## Single purpose

Vault is a password manager: it keeps a person's logins, passkeys, cards and addresses in a locked file, on their other devices too if they use Sync, and in
step with their Bitwarden account if they connect one. On websites it offers to save a login, fills in the logins, cards and addresses, and makes and uses
the passkeys.

## Permissions

- **`storage`**: Keeps the settings. The session storage, which is only in memory, has the key while the vault is open, the key locked with a PIN if
  the person chose one, what was typed to sign in and waits to be saved, edits that are not saved yet, where the popup was left and what was searched
  for in it, a hash of what was copied last, what the generator made in a private window, locked like the file, and the address of an open page whose
  field had the menu or that waits for a passkey, with what it asked.
- **`unlimitedStorage`**: Keeps the browser from clearing the locked file when the disk is nearly full.
- **`alarms`**: Locks the vault after the time that the person chose, forgets a sign-in after five minutes when nobody saved it, clears what was
  copied, tries again to sync what was not sent, and looks for changes in the Bitwarden account of a person who connected one.
- **`idle`**: Locks the vault when the computer is locked, if the person chose that or a time after which it locks.
- **`scripting`**: Looks which fields of a page are for a login, a card or an address, and fills them in when the person asks for it. Also starts Vault
  in the tabs that were open before it was installed or updated.
- **`activeTab`**: Takes a picture of the page in front when the person presses "Scan QR code" in the form of a login, to read the key for verification
  codes in it. The picture is not kept. Chrome allows it only with this permission or with `<all_urls>`, which Vault does not ask for.
- **`contextMenus`**: Puts Vault into the menu of a right click, to fill in an item, to copy a username, a password or a code, and to make a password.
- **`clipboardWrite`**: Copies what the person asks for by a right click or a key, and the verification code of a login that was just filled in.
- **`clipboardRead`**: Clears what Vault has copied, after five minutes or the time that the person chose, or when the vault locks, and only if it is
  still there. Also looks right after a copy whether it has arrived. Nothing of what it reads is kept.
- **`favicon`**: Shows the icon of a website beside its login, out of those that the browser has already. No website is asked for one.
- **`offscreen`**: The background of an extension cannot read the clipboard in this browser, and before version 157 not write to it. So a page that
  nobody sees does both.
- **`publicSuffix`**: Tells which addresses belong to the same site, so that a login is offered only there, and a website gets only passkeys of its
  own.
- **`identity`**: Asks FKN with the person's own sign-in there, without showing a window, when they use Sync. FKN answers websites, and of all
  extensions only FKN WebExtension, so https://vault.fkn.app/carry/ opens for that and carries the locked file.
- **`tabHide`**: Does the same as `identity` in a browser that has no such window, in a hidden tab.
- **`privacy`**, asked for later: Turns off the browser's own password saving when the person presses that in the setup or in the
  settings, where the same press brings it back.
- **`*://*/*`**, all sites: People have logins on any site. Vault looks for fields for logins, cards and addresses in every page, shows its icon and a
  menu at them, fills them in on a press and offers to save a login that was typed. It also offers to save and use passkeys where a website asks for one.
  Its button shows how many logins there are for the page in front. Of a person who connected a Bitwarden account it also reads and changes the items there.

## Data

Tick these four, and nothing else:

- **Personally identifiable information**: usernames, and the names, addresses, email addresses, phone numbers, and
  social security, passport and licence numbers of identities.
- **Financial and payment information**: cards.
- **Authentication information**: passwords, verification codes, passkeys and SSH keys.
- **Website content**: the picture of the page for "Scan QR code", which is not kept.

Also tick the three sentences below them:

- The data is not sold or given to others, outside of the approved use cases.
- It is used for nothing but the single purpose.
- It is not used to judge whether somebody can pay, nor for lending.

It has to be declared although it is locked before it leaves the device, and also what never leaves it:
[Chrome's questions 3 and 4](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq).

**Web history** stays out: the store explains it to people as "the list of web pages a user has visited", and Vault keeps no such list. It reads the
address of the open page, to know which logins fit. If Chrome's reviewer wants it ticked for that, tick it.

Mozilla counts only what leaves the browser: its manifest names the first three as optional, and Firefox asks for them when somebody starts Sync.
What leaves has the addresses of saved logins, and no visits, so it is no browsing activity there.

## Pictures

This makes all of them in `build/pictures`, on made-up logins:

```sh
npm run build && node scripts/pictures.mjs
```

| Picture | Size | For |
| --- | --- | --- |
| `icon.png`, with an empty margin | 128 x 128 | Chrome |
| `logo.png` | 300 x 300 | Edge |
| `menu.png`, the logins of a site under its field | 1280 x 800 | Chrome (one to five of them), Edge (up to six), Mozilla (if wanted) |
| `made.png`, a made password at a new account | 1280 x 800 | the same |
| `save.png`, "Save login" | 1280 x 800 | the same |
| `list.png`, the popup | 1280 x 800 | the same |
| `item.png`, a login with its verification code | 1280 x 800 | the same |

The two tiles (440 x 280 and 1400 x 560) can stay away.
