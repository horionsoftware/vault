# Releasing a version

One command on the owner's computer releases a version, on the day the owner says so. A push publishes nothing, and this repository has no key.

## Each release

In a checkout of the newest `main`, with `git`, `npm`, `zip`, `unzip` and GitHub's `gh`, signed in. On NixOS
`nix shell nixpkgs#{zip,unzip,age,age-plugin-yubikey,yubikey-manager,wl-clipboard}` brings what may be missing, also for the keys below.

```sh
node scripts/release.mjs 0.1.0 --try
```

builds and checks everything, and says what would go where. With a command that prints [the keys](#the-keys) in place of `--try`, it publishes it:

```sh
node scripts/release.mjs 0.1.0 <the command>
```

1. It stops unless everything is committed and pushed, and GitHub's check of it is green.
2. It makes the commit `release 0.1.0`, builds from the archive that Mozilla gets, and looks through the packages. Then it adds the source of FKN's
   library to that archive, which is not public and goes only to Mozilla's reviewers.
3. It runs the command for the keys, pushes the commit with the tag `v0.1.0`, and waits until GitHub has checked it.
4. It hands everything over, and then publishes: the website, Chrome if there is a key for it, and at the end Firefox.
5. It says what is where now, and which file has to go to which page **by hand**: to Chrome, which has no key, and to Edge, once Vault is there.

**Chrome:** open Vault in [its dashboard](https://chrome.google.com/webstore/devconsole), then **Package** > **Upload new package** and **Submit for
review**. While it still looks at the version before, choose **Cancel review** in the menu of its page first, or wait.

**Edge:** open Vault in its dashboard, change the package and press **Publish**. That works too while it still looks at the version before.

**A new format of the vault file** takes two releases. The first only reads it. The second writes it, once the first is out everywhere, stores
included.

**It stopped?** Start the same command again, after a `git pull` if it asks for that. Once its commit is pushed it goes on with that one, and does
nothing twice. If GitHub's check was only cancelled, run that again first.

**That commit is at fault,** because its check is red or a store refuses the package? Repair it on `main` and release the next number. The one that
was begun stays as it is.

**The version is bad?** Release a better one. Until then the website can go back (Cloudflare: **Deployments**, **Rollback to this deployment**).
Chrome and Mozilla have a **Rollback** that publishes the version before under a new number, and the next release needs a higher one.

Mozilla signs within a day, or later when a person looks at it. Edge takes up to seven working days, Chrome some days and sometimes weeks.

## Once, before the first release

Vault is in FKN's accounts at the stores, beside FKN's extension, so its publisher there is FKN. A key of such an account publishes all that is in it:
Vault's also the extension, and the one that GitHub has for the extension also Vault.

**The first release needs** the two keys below and [their lock](#the-keys). Once it is out, take "There is nothing to install yet" out of the
[README](../README.md).

**Website**

The project `vault` at [Cloudflare](https://dash.cloudflare.com) and its address are there. Until the first release they hold only an empty page, which
Sync goes through, also in an extension that was loaded by hand. `vault.fkn.app` has to stay in the list of the rule `App names on fkn.app` (the domain
`fkn.app` > **Rules**), or FKN takes it for the name of an app. This has to say 200 for `vault`, and 302 for the other one:

```sh
for name in vault nobody-has-this; do curl -so /dev/null -w "$name %{http_code} %{redirect_url}\n" https://$name.fkn.app/carry/; done
```

Its key comes from **Account API tokens** > **Create token**: a custom one that may write to Pages, and nothing else. It opens every Pages project of
the account. And whoever else may change the projects of this account can change Vault's website, without the YubiKey below.

**Mozilla**

An account has [one key](https://addons.mozilla.org/developers/addon/api/key/), and shows its secret only once. A new one ends the one before. So its
issuer and its secret also have to go to the repository of FKN's extension, or that one cannot be released any more.

Its reviewers get no login to FKN, and [the notes](../store/notes.txt) say why. If one of them still asks for it, make an account for that, and send it
only in the answer to them.

**Chrome**

The command has no key for it. That would be a **service account** of the [Google Cloud console](https://console.cloud.google.com), with the **Chrome
Web Store API** enabled and a JSON key, whose address is added in the dashboard under **Account**. The company's rule
`iam.disableServiceAccountKeyCreation`, which Google sets for new companies, forbids such a key until somebody lifts it.

**Edge**

It comes later, once the company has an address that may be public. Until then Edge can install Vault from Chrome's store.

1. [Partner Center](https://partner.microsoft.com/dashboard/microsoftedge): sign in and join the Microsoft Edge program as a company, for free. It lets
   a company in after days or weeks.
2. Its form asks for the registered name, address and telephone number, and for the address
   [that customers see](https://github.com/microsoft/MicrosoftEdge-Extensions/issues/980). Only the one that may be public goes in there. Look at the
   preview of the profile before the first upload.

## The first version at Chrome and Edge

**Chrome** has Vault as a draft: its pages are filled in from [answers.md](../store/answers.md), with its pictures, and the package in it, 0.0.1, was
never published. After the command it gets the real one, like every version. It can be submitted only once the website is out, since Chrome looks for
the page on privacy there.

**Edge,** once it has let the company in: **Create new extension** with the newest package for Chrome, fill in the pages in the same way, and send them
off.

Mozilla takes the first version from the command.

## The keys

One JSON, without the parts that there is no key for:

```json
{
  "cloudflare": { "account": "Account ID", "token": "" },
  "firefox": { "issuer": "JWT issuer", "secret": "JWT secret" },
  "chrome": {
    "publisher": "Publisher ID",
    "item": "Item ID",
    "account": { "the file from Google": "as it is" }
  }
}
```

The release never writes or prints it, and asks for it only once everything is built: a build runs programs of many others.

**With two YubiKeys or more:** [age](https://age-encryption.org) keeps the JSON locked in a file.
[Its plugin](https://github.com/str4d/age-plugin-yubikey), version 0.6 or newer, makes a key for it in each YubiKey, and each of them opens the file
alone. So keep them in different places. Once, with all of them plugged in (Yubico's `ykman list` says their numbers):

```sh
mkdir -p ~/.config/vault
cd ~/.config/vault
age-plugin-yubikey --generate --serial <number> --pin-policy never --touch-policy always > one.txt
age-plugin-yubikey --generate --serial <number> --pin-policy never --touch-policy always > two.txt
```

Copy the JSON only now, and type this line yourself, because copying it would replace the JSON:

```sh
pbpaste | age -e -i one.txt -i two.txt -o keys.age    # Linux: wl-paste. A terminal does not take Google's long line
```

See that `age -d -i one.txt keys.age` shows the JSON, and the same for `two.txt`. Then delete every copy of it that lies open on the computer, and
copy something else. A release is now

```sh
node scripts/release.mjs 0.1.0 age -d -i ~/.config/vault/one.txt ~/.config/vault/keys.age
```

Once everything is built the YubiKey blinks, and wants a touch within 15 seconds. Without one the release stops before anything has left, and you start
it again. So an agent can start it but not go on alone. To be asked for a PIN too, leave out `--pin-policy never`: then it has to be started in a
terminal, where age asks. `one.txt` and `two.txt` are no secrets.

A YubiKey that also signs the commits forgets the PIN for that whenever it opens the keys, and Git asks for it again. If age does not find the
YubiKey, GnuPG still holds it: `gpgconf --kill scdaemon`.

**Lost one?** It opens nothing without the file on your computer, and no vault of anybody hangs on it. Make a key in a new one, and lock the JSON again
as above, for those that are left and the new one. `age -d -i two.txt keys.age` shows it. If the keys that are left come from before version 0.6, add
`--type tag` for the new one: age locks no file for both kinds.

**Lost all?** Lock the JSON again from a copy, for new ones. Without a copy, delete each key where it was made, and make a new one.

**Lost the computer with one of them?** Whoever has both can open the file with a touch. So delete each key where it was made, and make a new one. Until
then no version can be released, and what is out goes on working.
