# The vault file, format 1

One file holds a whole vault. This page is all another program needs to read it. [`example.vault`](./example.vault) is a real one, and
[`example.json`](./example.json) has its main password, its key and what is inside.

## The file

```
<header, one line of JSON>\n<locked body>
```

- **The header line** is UTF-8 JSON without line breaks, at most 4096 bytes with its `\n`.
- **The locked body** is everything after it, up to the end of the file.

Bytes inside JSON are written as lower case hexadecimal text.

## Locking

There is one way to lock something: a **key** of 32 bytes, some **text**, and some **extra** bytes that stay readable. The result is

```
12 random bytes (the nonce) | the text under AES-256-GCM | its 16 byte tag
```

with `extra` as the additional data of AES-GCM. Opening it needs the same key and the same extra bytes.

## The header

```json
{ "format": 1, "vault": "<name>", "password": { "stamp": [1766400000000, "<writer>"], "salt": "<16 bytes>", "locked": "<60 bytes>" } }
```

- **`format`**: a higher number is a newer format. A program that does not know it says so, and never writes over that file by itself.
- **`vault`**: the vault's name, the first 16 bytes of the SHA-256 of its key. Two files with the same name are copies of one vault.
- **`password`**: the vault's key, locked with a key that is made from the main password, without extra bytes. The [stamp](#stamps) says when
  that password was set.

**From the main password to a key:** the password in Unicode form NFKC, as UTF-8, not trimmed. Then Argon2id, version 1.3, with this
`salt`, 64 MiB of memory (65536 blocks of 1 KiB), 3 passes, 1 lane, and 32 bytes out. These numbers belong to format 1.

**The vault's key** is 32 random bytes, made once. A new main password locks that same key again, with a new salt and a new stamp.

## The body

The body is locked with the vault's key. Its extra bytes are the header line, `\n` included. The text is UTF-8 JSON, and spaces after it fill it
up to a multiple of 4096 bytes, so that the size of the file says little.

```json
{
  "items": {
    "<id>": {
      "password": [[1766400000000, "<writer>", "the newest"], [1766300000000, "<writer>", "the one before"]]
    },
    "<id of an erased item>": {
      "erased": [[1766200000000, "<writer>"], [1766100000000, "<writer>"]]
    }
  }
}
```

Every login, note, card, identity and SSH key is an item, under an id that never changes. An item has fields, and a field has its last ten values, the newest first. Each
value comes after its [stamp](#stamps), a number and a writer.

- **`null`** as a value says that the field was taken away.
- **The field `erased`** has the stamps of all that was erased of the item for good, without a value, as many as there are. Nothing else stays but the
  id. For an item from a CSV file that is a hash of its website, or of its name where it has none, and of its username. Or of all that was in it, the
  password too, when others in the file shared those.

An item shows the newest value of each field, and nothing where that is `null`. An item is shown nowhere once nothing but
`deleted`, `type`, `folder` and `favourite` is left of it: a device that had not heard that it was erased can have written those.

| Field | Value |
| --- | --- |
| `type` | what it is: `login`, `note`, `card`, `identity`, `sshKey`, or another one that an import brought. Without it an item is a login when it has a username, a password, a code, a passkey or a web address, and else a note |
| `name`, `username`, `password`, `notes`, `folder` | text |
| `code` | the secret of the one-time codes: Base32 text, a whole `otpauth://totp/` address, `steam://` and Base32 text for the codes of Steam, or what else another program had there |
| `favourite` | `true` |
| `reprompt` | `true`: an app asks for the main password before it opens the item, shows a code of it, fills it in or signs in with a passkey of it. The value is locked no better than the others |
| `deleted` | `true`: the item stands under the deleted ones, until somebody restores or erases it |
| `site <address>` | one field for each web address. `true`, or the rule for the pages that it stands for: `domain`, `host`, `start` (what begins like it), `exact`, `pattern` (it is a regular expression) or `never` |
| `line <id>` | `{ "name", "value", "hidden", "type" }`, one field for each further line, in the order of their ids. `type` is missing for text. `checkbox` has the value `true` or `false`, and `linked` the name of what goes into the field of a web page that is called like the line |
| `line 0 <part>` | the same for a part of a card, an identity or a key, see below |
| `passkey <id>` | a passkey for a website as Bitwarden's JSON export has it, one field for each. One that Vault made has `prf` as well, see below |
| `bitwarden` | what else such an export had for an item, for the way back |

The parts have the names of Bitwarden's JSON export. A card: `cardholderName`, `number`, `brand`, `expMonth`, `expYear`, `code`. An identity: `title`,
`firstName`, `middleName`, `lastName`, `username`, `company`, `ssn`, `passportNumber`, `licenseNumber`, `email`, `phone`, `address1`, `address2`,
`address3`, `city`, `state`, `postalCode`, `country`. A key: `privateKey`, `publicKey`, `keyFingerprint`. A program that knows nothing of them shows them
as further lines.

The `prf` of a passkey is a secret of 32 random bytes, in base64url without padding. A website that locks something with a passkey gets HMAC-SHA-256 of the SHA-256 of
`WebAuthn PRF`, a zero byte and its own input, under that secret ([WebAuthn level 3](https://www.w3.org/TR/webauthn-3/#prf-extension)). Once it is lost, so
is what the website has locked with it.

The `counter` of a passkey is `0` for one that Vault made, and else stays as it came from a file. Where it is above 0, a website gets the clock in seconds
since 1970 at each sign-in, and so does an export: that is further every time and on every device, and the file does not say when somebody signed in.

The item `folders` is none of the list. It has the field `kind` with the value `folders`, and a field `folder <name>` with the value `true` for each folder,
so that a folder without an item stays, too. A `/` in a name puts one folder into another.

The item `bitwarden` is none of the list either, and its `kind` is `bitwarden`. It is there when somebody keeps a Bitwarden account in step with the vault:

| Field | Value |
| --- | --- |
| `server` | such as `bitwarden.com` |
| `client`, `secret` | the API key of the account, which signs in |
| `password` | the main password of the account, which opens it |
| `email` | of the account, to show whose it is |
| `device` | a random name for this connection. Another one is another connection, and what a device noted of the one before counts no more |
| `since` | when the person agreed, in milliseconds. Before that nothing is written on either side. It is taken away when two vaults are put together |
| `pair <id>` | the id that the item `<id>` has there, where it is another one |

An item that is made there gets a key out of its id here: HMAC-SHA-512 of `FKN Vault item <id>` under the key of the account, in the bytes that Bitwarden has
for that one. So each device knows it again, also when the answer was lost or the connection is another one. A backup does not bring this item back.

What a login can have several of is one field for each, so that two devices can add one at the same time and both stay.

A program keeps what it does not know: any other field, and any item with a field `kind`, which is not shown. Everything else that
is new, such as another name in the header or beside `items`, needs a new format number.

## Stamps

A stamp is a number and a writer. They are ordered by the number, then by the text of the writer.

- **The number** is the clock in milliseconds since 1970, or one more than the highest one that the field or `erased` has, if that is higher. So a clock that
  is behind never makes an old value win. The main password counts in the same way.
- **What comes from a file,** an import or a backup, counts in seconds in place of milliseconds. So a later file goes above an earlier one, and no
  file goes above what was typed on another device.
- **The writer** is a random text of 8 hexadecimal digits, which a program draws anew for every change. So no two changes ever have the same
  stamp, and it says nothing about a person's devices.

## Merging two copies

1. The `password` with the higher stamp stays.
2. For each item, `erased` gets all stamps that stand alone in either copy, each once, the newest first.
3. For each other field of it, put both lists and `erased` together and order them by stamp, the newest first. Of two with the same stamp one stays, the
   erased one if there is one. Keep the first ten, and of those the ones with a value. A field without any goes, with its name.

If the result says the same as one of the two files, that file stays as it is. Two programs that each wrote their own would write over each other
for ever.

Erasing an item puts every stamp that it has into its `erased`, and leaves nothing else of it: neither a value nor the name of a field, which can be the
address of a website. By those stamps it goes from every other copy, too. What another device typed meanwhile has a stamp of its own, and stays.
