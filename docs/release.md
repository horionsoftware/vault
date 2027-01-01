# Releasing a version

One command on the owner's computer releases a version, on the day the owner says so. A push publishes nothing, and this repository has no key.

## Each release

In a checkout of the newest `main`, with `git`, `npm`, `zip`, `unzip` and GitHub's `gh`, signed in. On NixOS
`nix shell nixpkgs#zip nixpkgs#unzip nixpkgs#age-plugin-yubikey nixpkgs#wl-clipboard` brings what may be missing, also for the keys below.

```sh
node scripts/release.mjs 0.1.0 --try
```

builds and checks everything, and says what would go where. This publishes it, with [the keys](#the-keys) from its standard input:

```sh
<the keys> | node scripts/release.mjs 0.1.0
```

1. It stops unless everything is committed and pushed, and GitHub's check of it is green.
2. It makes the commit `release 0.1.0`, builds from the archive that Mozilla gets, and looks through the packages. Then it adds the source of FKN's
   library to that archive, which is not public and goes only to Mozilla's reviewers.
3. It pushes the commit with the tag `v0.1.0`, and waits until GitHub has checked it.
4. It hands everything over, and then publishes: the website, Chrome if there is a key for it, and at the end Firefox.
5. It says what is where now, and which file has to go to which page **by hand**: to Chrome, which has no key, and to Edge, once Vault is there.

**Chrome:** open Vault in [its dashboard](https://chrome.google.com/webstore/devconsole), then **Package** > **Upload new package** and **Submit for
review**. While it still looks at the version before, choose **Cancel review** in the menu of its page first, or wait.

**Edge:** open Vault in its dashboard, change the package and press **Publish**. That works too while it still looks at the version before.

**A new format of the vault file** takes two releases. The first only reads it. The second writes it, once the first is out everywhere, stores
included.

**It stopped?** Start the same command again, after a `git pull` if it asks for that. It goes on with the commit that it made, and does nothing
twice. If GitHub's check was only cancelled, run that again first.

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

The command never writes or prints it. Whatever prints it can stand before the `|`.

**With two YubiKeys:** [age](https://age-encryption.org) keeps the JSON locked in a file, and
[its plugin](https://github.com/str4d/age-plugin-yubikey) makes a key for it that never leaves the YubiKey. Each of the two opens the file, so keep
them in different places. Once, with both plugged in and the JSON copied (`ykman list` says their numbers):

```sh
mkdir -p ~/.config/vault
cd ~/.config/vault
age-plugin-yubikey --generate --serial <number> --pin-policy never --touch-policy always > one.txt
age-plugin-yubikey --generate --serial <number> --pin-policy never --touch-policy always > two.txt
pbpaste | age -e -i one.txt -i two.txt -o keys.age    # Linux: wl-paste. A terminal does not take Google's long line
```

Then delete every copy of the JSON that lies open on the computer, and copy something else. A release is now

```sh
age -d -i ~/.config/vault/one.txt ~/.config/vault/keys.age | node scripts/release.mjs 0.1.0
```

It waits for a touch, so an agent can start it but not go on alone. To be asked for a PIN too, leave out `--pin-policy never`: then it has to be
started in a terminal, where age asks. `one.txt` and `two.txt` are no secrets.

**Lost one?** It opens nothing without the file on your computer, and no vault of anybody hangs on it. Lock the keys again, for the other one and a new
one, and delete `keys.age` only once `new.age` opens:

```sh
age -d -i two.txt keys.age | age -e -i two.txt -i three.txt -o new.age
```

**Lost both?** Lock the keys again from a copy, for two new ones. Without a copy, delete each key where it was made, and make a new one.

**Lost the computer with one of them?** Whoever has both can open the file with a touch. So delete each key where it was made, and make a new one. Until
then no version can be released, and what is out goes on working.
