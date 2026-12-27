import { expect, test } from '@playwright/test'

import { inBoth } from './rig'

/** Only a number in several fields is split at its spaces, so the username has some too. */
const values = { username: 'ada at home', password: 'the old one', newPassword: 'the new one', code: '492118' }
type Field = [gets: keyof typeof values | null, value: string, before: string]

const inRoot = (html: string) => `<div><template shadowrootmode="open">${html}</template></div>`
const boxes = '<input maxlength="1" inputmode="numeric" gets="code">'.repeat(6)
const others = ['search', 'recherche', 'firstName', 'last_name', 'given-name', 'family-name', 'surname', 'cc-number', 'cvv', 'cvc', 'securityCode', 'ssn', 'secretAnswer']

type Page = string | { html: string, path?: string, host?: string }
/** A page for each of these names. */
const each = (names: string, title: string, page: (name: string) => Page) => Object.fromEntries(names.split(' ').map((name) => [`${title} ${name}`, page(name)]))

/** `gets` is what a field should get, and `newPassword` is one that an edit has just made. Every other field stays as it was. */
const pages: Record<string, Page> = {
  'an ordinary form': '<form><input name="email" gets="username"><input type="password" gets="password"><button>Sign in</button></form>',
  'by autocomplete alone': '<input name="a"><input name="b" autocomplete="username webauthn" gets="username"><input name="c"><input name="d" type="password" autocomplete="current-password" gets="password">',
  'by labels alone': '<label>E-mail <input gets="username"></label><label>First name <input></label><label>Password <input type="password" gets="password"></label>',
  'by place alone': '<form><input name="branch" maxlength="3"><input name="acc-no" maxlength="7" gets="username"><input type="password" name="passnr" gets="password"><input name="note"></form>',
  'by labels that nobody sees': '<input aria-label="User" gets="username"><input aria-label="Password" type="password" gets="password">',
  'without a form, below other fields': '<input name="q"><input placeholder="Search"><input type="email"><div><input type="email" gets="username"><input type="password" gets="password"></div>',
  ...each('userId accountNo login_key phone identifiant', 'without a form, called', (name) => `<input name="q"><input id="${name}" gets="username"><input type="password" gets="password">`),
  'without a form, for a phone': '<input name="q"><input type="tel" gets="username"><input name="hotel"><input name="telegram"><input type="password" gets="password">',
  'beside fields that are none of our business': `<form><input name="accessno" gets="username">${others.map((name) => `<input name="${name}">`).join('')}<input type="password" gets="password"></form>`,
  ...each('password userPwd', 'a password that is shown, called', (name) => `<form><input name="user" gets="username"><input type="text" name="${name}" gets="password"></form>`),
  'a password that is shown, by autocomplete': '<form><input name="user" gets="username"><label for=":r1:">Password</label><input id=":r1:" autocomplete="current-password" gets="password"></form>',
  'a username whose label is wrong': '<form><label for="who">Login</label><input id="who" gets="username"><label for="who">Password</label><input type="password" gets="password"></form>',
  'a password that passes for a code': '<form><input name="user" gets="username"><input type="password" autocomplete="one-time-code" placeholder="Password" gets="password"></form>',
  'a password with a made-up id': '<form><input name="email" gets="username"><input type="password" id="kz4rb2fa" gets="password"></form>',
  'a sign-in that calls its password new': '<form><input name="login" gets="username"><input type="password" autocomplete="new-password" gets="password"><button>Sign in</button></form>',
  'a sign-in that calls its password new, by its address': { html: '<form><input name="user" gets="username"><input type="password" autocomplete="new-password" gets="password"><button>Log in</button></form>', path: '/login' },
  'a sign-in beside the way to a new account': '<form><input name="user" gets="username"><input type="password" gets="password"><button>Log in</button><button>Create account</button></form>',
  'a sign-in on a page for both': { html: '<form><input name="user" gets="username"><input type="password" gets="password"><button>Next</button></form>', path: '/join/login' },

  'the first of two pages, by autocomplete': '<form><input name="q"></form><input name="i0116" type="email" autocomplete="username" gets="username"><button>Next</button>',
  'the first of two pages, by its button': '<form><input type="email" name="address" gets="username"><button>Log in</button></form>',
  'the first of two pages, by its label': '<label>Identifiant <input gets="username"></label><button>Suivant</button>',
  'the first of two pages, with a word about a code': { html: '<label>We send you a verification code <input type="email" gets="username"></label><button>Next</button>', path: '/login' },
  ...each('/login /Logon.aspx /users/sign_in /accounts/start /sso /forgot-password', 'the first of two pages, at', (path) => ({ html: '<input type="email" gets="username"><button>Next</button>', path })),
  ...each('id class name action', 'the first of two pages, by its', (name) => `<form ${name}="login"><input type="email" gets="username"><button>Next</button></form>`),
  'the first of two pages, by its host': { html: '<input type="email" gets="username"><button>Next</button>', host: 'login.shop.example' },
  'the first of two pages, by an address after a #': '<script>location.hash = "/login"</script><input type="email" gets="username"><button>Next</button>',
  ...each('/signup /users/sign_up /register', 'the first of two pages, at', (path) => ({ html: '<input type="email" gets="username"><button>Next</button>', path })),
  'the second of two pages': '<input name="q"><b>ada@mail.example</b><input type="password" gets="password"><button>Next</button>',

  'a sign-up': '<form><input name="firstName"><input name="last_name"><input name="initial" maxlength="1"><input name="userName" gets="username"><input name="email"><input type="password" name="password" gets="newPassword"><input type="password" placeholder="Must hold 8 letters" gets="newPassword"></form>',
  'a sign-up with one password, by autocomplete': '<form><input name="email" gets="username"><input type="password" autocomplete="new-password" gets="newPassword"><button>Next</button></form>',
  'a sign-up with one password, by its label': '<form><input name="email" gets="username"><label>Choose a password<input type="password" gets="newPassword"></label></form>',
  'a sign-up with one password, by its button': '<form><input name="email" gets="username"><input type="password" gets="newPassword"><input type="submit" value="Create account"></form>',
  'a sign-up with one password, by the address of the page': { html: '<form><input name="email" gets="username"><input type="password" gets="newPassword"><button>Next</button></form>', path: '/account/signup' },
  'a sign-up that calls its password the current one': { html: '<form><input name="email" gets="username"><label>Choose a password<input type="password" autocomplete="current-password" gets="newPassword"></label></form>', path: '/account/signup' },
  'a sign-up with a phone number': '<form><input name="email" gets="username"><input type="tel" name="phone"><input type="password" gets="password"></form>',
  'a sign-up with a birthday': '<form><input name="email" gets="username"><input type="tel" maxlength="2"><input type="tel" maxlength="4"><input type="password" gets="password"></form>',
  'a sign-up by phone number, with a postcode': '<form><input type="tel" maxlength="5"><input type="tel" maxlength="11" gets="username"><input type="password" gets="password"></form>',
  'a number apart from another one': '<form><input type="tel" maxlength="3"><input type="tel"><input type="tel" maxlength="7" gets="username"><input type="password" gets="password"></form>',
  'a sign-up with further secrets': '<form><input name="email" gets="username"><input type="password" gets="newPassword"><input type="password" gets="newPassword"><input type="password" name="secAnswer"><input type="password" name="securityNumber"></form>',
  'a forgotten password, with a code': '<form><input name="email" gets="username"><input aria-label="Verification code from the e-mail" gets="code"><input type="password" gets="password"></form>',
  'a change of password, by autocomplete': '<form><input type="password" autocomplete="current-password" gets="password"><input type="password" autocomplete="new-password" gets="newPassword"></form>',
  'a change of password, by name': '<form><input type="password" name="oldpass" gets="password"><input type="password" name="pass" gets="newPassword"></form>',
  'a change of password, by place': '<form><input type="password" gets="password"><input type="password" gets="newPassword"><input type="password" gets="newPassword"></form>',
  'a change of password, the old one last': '<form><input type="password" gets="newPassword"><input type="password" gets="newPassword"><input type="password" autocomplete="current-password" gets="password"></form>',

  ...each('login_otp totpPin mfa code_2fa twoFactorToken authenticationCode verifyCode', 'a code in one field, called', (name) => `<form><input name="${name}" gets="code"><button>Verify</button></form>`),
  'a code in one field, by autocomplete': '<form><input autocomplete="one-time-code" gets="code"><button>Verify</button></form>',
  'a code that is typed like a password': '<form><input type="password" gets="password"><input type="password" name="smsOtp" gets="code"></form>',
  'a code that is called a security code': '<form><input type="tel" name="verificationCode" aria-label="Security code" gets="code"></form>',
  'a code in another language': '<form><label>Código de verificação<input name="codigo" gets="code"></label></form>',
  'a code that is asked for alone': '<form><input name="code" aria-label="Login code" gets="code"><button>Continue with login code</button></form>',
  'a code that is asked for alone, called a PIN': { html: '<input type="tel" name="Pin" id="idvPin" aria-label="コードを入力" gets="code">', path: '/v3/signin/challenge/ipp/verify' },
  'a code that is asked for alone, called an OTC': { html: '<input type="tel" name="otc" placeholder="コード" gets="code">', path: '/login' },
  'a PIN that is a password': { html: '<input type="password" name="pin" gets="password">', path: '/login' },
  'a code in a field that lies unseen over drawn boxes': '<p style="position: relative">_ _ _ _ _ _<input name="otp" style="opacity: 0; position: absolute; top: -20px" gets="code"></p>',
  'a code in six boxes': `<div>${boxes}</div>`,
  'a code in six boxes, the first open for more': `<input autocomplete="one-time-code" gets="code">${boxes.repeat(5 / 6)}`,
  'a code beside a password': '<form><input name="user" gets="username"><input type="password" gets="password"><input type="number" name="authCode" autocomplete="one-time-code" gets="code"></form>',

  'in an open shadow root': inRoot('<form><input name="user" gets="username"><input type="password" gets="password"></form>'),
  'each field in a shadow root of its own': `<form>${inRoot('<input name="k_nr" gets="username">')}${inRoot(inRoot('<input type="password" gets="password">'))}</form>`,
  'in a dialog': '<dialog><input name="user" gets="username"><input type="password" gets="password"></dialog><script>document.querySelector("dialog").showModal()</script>',
  'far down on a page that scrolls slowly': '<style>html { scroll-behavior: smooth }</style><form style="padding-top: 3000px"><input name="user" gets="username"><input type="password" gets="password"><div style="visibility: hidden"><input name="user"><input type="password"></div></form>',
  'under a label that floats': '<form><div style="position: relative"><input name="user" gets="username"><span style="position: absolute; inset: 0">User</span></div><input type="password" gets="password"></form>',
  'under a label that shows in its place': '<form><label>User<input name="user" style="opacity: 0" gets="username"></label><label>Password<input type="password" style="opacity: 0" gets="password"></label></form>',

  'decoys': `<form>
    <div style="display: none"><input name="user"><input type="password"></div>
    <div style="visibility: hidden"><input name="user"><input type="password"></div>
    <div style="opacity: 0"><input name="user"><input type="password"></div>
    <div style="height: 0; overflow: hidden"><input name="user"><input type="password"></div>
    <div style="clip-path: inset(50%)"><input name="user"><input type="password"></div>
    <input type="password" style="position: absolute; left: -9999px"><input type="password" style="position: absolute; top: -9999px">
    <input type="password" style="width: 1px; padding: 0; border: 0"><input type="password" style="height: 1px; padding: 0; border: 0">
    <input name="user" gets="username"><input type="password" gets="password">
  </form>`,

  'a search field': { html: '<form action="/login"><input name="user" placeholder="Search"></form><input type="search" name="user">', path: '/login' },
  'something else that is asked for alone': { html: '<form><input name="q"></form><form><input name="postcode"></form>', path: '/login' },
  'a newsletter': { html: '<form><input type="email" name="email"><input type="submit" value="Subscribe"></form><form action="/newsletter"><input type="email"><button>Sign in for news</button></form>', path: '/login' },
  'an address on a page about something else': { html: '<form><input type="email"><button>Send me more</button></form>', path: '/designing/accessories/blog/index/authors' },
  'a message to somebody': { html: '<form><input name="name"><input name="email"><textarea></textarea></form>', path: '/login' },
  'an address for a delivery': '<form><input name="email" autocomplete="email"><input name="street" autocomplete="new-password"></form><form><input type="tel"></form>',
  'a payment': '<form><input name="cardnumber" autocomplete="cc-number"><input type="password" name="cvv" maxlength="3"></form><form><input name="owner"><input type="password" autocomplete="cc-csc"></form><form><input name="cardnumber"><input type="password" name="csc"></form>',
}

/** One of each, with everything in it. */
const items = {
  card: { cardholderName: 'Ada Byron', number: '4111 1111 1111 1111', brand: 'Visa', expMonth: '5', expYear: '2031', code: '123' },
  identity: {
    title: 'Ms', firstName: 'Ada', middleName: 'King', lastName: 'Byron', username: 'ada', company: 'Engines', email: 'ada@mail.example', phone: '+44 20 7946 0123',
    address1: '12 Dorset Street', address2: 'Flat 3', address3: 'Back yard', city: 'London', state: 'Greater London', postalCode: 'W1U 6QS', country: 'GB',
  },
}
const field = (attributes: string, gets?: string) => `<input ${attributes}${gets === undefined ? '' : ` gets="${gets}"`}>`
const select = (attributes: string, options: string, gets: string) => `<select ${attributes} gets="${gets}"><option value="">-</option>${options}</select>`
const options = (...all: [value: string, text: string][]) => all.map(([value, text]) => `<option value="${value}">${text}</option>`).join('')
const number = field('name="cardnumber"', '4111111111111111')
/** A form with nothing but labels. */
const labelled = (gets: Record<string, string>) => `<form>${Object.entries(gets).map(([label, value]) => `<label>${label}${field('', value)}</label>`).join('')}</form>`
const months = (language: string, valueOf: (month: number) => string) =>
  options(...Array.from({ length: 12 }, (_, at): [string, string] => [valueOf(at + 1), new Date(2000, at).toLocaleDateString(language, { month: 'long' })]))

/** Forms for a card or an identity. `gets` is the very text that a field has after it, or the value of the option that is chosen. `parts` are others than above. */
const asking: Record<keyof typeof items, Record<string, string | { html: string, parts: Record<string, string> }>> = {
  card: {
    'by autocomplete': `<form>${field('autocomplete="cc-name"', 'Ada Byron')}${field('autocomplete="billing cc-number"', '4111111111111111')}${field('autocomplete="cc-exp"', '05/31')}${field('autocomplete="cc-csc"', '123')}${field('name="coupon"')}</form>`,
    'by name': `<form>${field('name="card_holder_name"', 'Ada Byron')}${number}${field('name="cardExpiry"', '05/31')}${field('type="password" name="cvv"', '123')}</form>`,
    'by label': labelled({ 'Name on card': 'Ada Byron', 'Card number': '4111111111111111', 'Expiration date': '05/31', 'Security code': '123' }),
    'by label in German': labelled({ Karteninhaber: 'Ada Byron', Kartennummer: '4111111111111111', 'Gültig bis': '05/31', Prüfziffer: '123' }),
    'by label in French': labelled({ 'Titulaire de la carte': 'Ada Byron', 'Numéro de carte': '4111111111111111', 'Date d’expiration': '05/31', Cryptogramme: '123' }),
    'by label in Spanish': labelled({ Titular: 'Ada Byron', 'Número de tarjeta': '4111111111111111', 'Fecha de caducidad': '05/31', CVV: '123' }),
    'by label in Japanese': labelled({ カード名義人: 'Ada Byron', カード番号: '4111111111111111', 有効期限: '05/31', セキュリティコード: '123' }),
    'one field for the expiry, which says how': `<form>${number}${field('name="expiry" placeholder="MM / YY" maxlength="7"', '05/31')}</form>`,
    'one field for the expiry, which says how in another language': `<form>${number}${field('name="expiry" placeholder="MM/AA"', '05/31')}</form>`,
    'one field for the expiry with a long year': `<form>${number}${field('name="expiry" placeholder="MM/YYYY"', '05/2031')}</form>`,
    'one field for the expiry with room for a long year': `<form>${number}${field('name="expiry" maxlength="7"', '05/2031')}</form>`,
    'one field of the browser for the expiry': `<form>${number}${field('type="month" name="expiry"', '2031-05')}</form>`,
    'month and year apart': `<form>${number}${field('name="exp_month"', '05')}${field('name="exp_year"', '2031')}</form>`,
    'month and year apart, with two digits': `<form>${number}${field('placeholder="MM" maxlength="2"', '05')}${field('name="exp_yy" maxlength="2"', '31')}</form>`,
    'month and year apart, with one label for both': `<form>${number}<label for="month">Expires (MM/YY)</label>${field('id="month" name="expMonth"', '05')}${field('name="expYear" placeholder="YY"', '31')}</form>`,
    'lists for month, year and brand': `<form>${select('name="cardType"', options(['MC', 'Mastercard'], ['VI', 'Visa']), 'VI')}${number}${select('name="expMonth"', months('en', (month) => String(month).padStart(2, '0')), '05')}${select('name="expYear"', options(['30', '30'], ['31', '31']), '31')}</form>`,
    'a list of months in another language': `<form>${number}${select('name="expMonth"', months('de', String), '5')}</form>`,
    'a list of months that counts from nothing': `<form>${number}${select('name="expMonth"', months('en', (month) => String(month - 1)), '4')}</form>`,
    'a list of months in the language of the page that counts from nothing': `<script>document.documentElement.lang = 'de'</script><form>${number}${select('name="expMonth"', months('de', (month) => String(month - 1)), '4')}</form>`,
    'a list of months with their numbers in it': `<form>${number}${select('name="expMonth"', options(['a', '04 - April'], ['b', '05 - May']), 'b')}</form>`,
    'one part of it, in the words of the standard': field('autocomplete="cc-csc"', '123'),
    'beside a gift card': `<form>${field('name="giftCardNumber"')}<label>Gift card code${field('')}</label>${number}${field('name="csc" type="password"', '123')}</form>`,
  },
  identity: {
    'by autocomplete': `<form>${Object.entries({
      'honorific-prefix': 'Ms', 'given-name': 'Ada', 'additional-name': 'King', 'family-name': 'Byron', organization: 'Engines', email: 'ada@mail.example', 'home tel': '+44 20 7946 0123', 'address-line1': '12 Dorset Street',
      'address-line2': 'Flat 3', 'address-line3': 'Back yard', 'address-level2': 'London', 'address-level1': 'Greater London', 'shipping postal-code': 'W1U 6QS', 'country-name': 'GB', bday: undefined,
    }).map(([token, gets]) => field(`autocomplete="${token}"`, gets)).join('')}</form>`,
    'by name': `<form>${Object.entries({
      firstName: 'Ada', middle_name: 'King', surname: 'Byron', companyName: 'Engines', emailAddress: 'ada@mail.example', mobile: '+44 20 7946 0123', address_line_1: '12 Dorset Street', address2: 'Flat 3',
      addressLine3: 'Back yard', town: 'London', county: 'Greater London', zip: 'W1U 6QS', message: undefined,
    }).map(([name, gets]) => field(`name="${name}"`, gets)).join('')}</form>`,
    'by label in German': labelled({ Vorname: 'Ada', Name: 'Byron', Straße: '12 Dorset Street', Adresszusatz: 'Flat 3', PLZ: 'W1U 6QS', Ort: 'London', Telefon: '+44 20 7946 0123' }),
    'by label in French': labelled({ Prénom: 'Ada', Nom: 'Byron', Courriel: 'ada@mail.example', Adresse: '12 Dorset Street', 'Complément d’adresse': 'Flat 3', 'Code postal': 'W1U 6QS', Ville: 'London', Téléphone: '+44 20 7946 0123' }),
    'by label in Spanish': labelled({ Nombre: 'Ada', Apellidos: 'Byron', Dirección: '12 Dorset Street', 'Código postal': 'W1U 6QS', Ciudad: 'London', Teléfono: '+44 20 7946 0123' }),
    'by label in Japanese': labelled({ 姓: 'Byron', 名: 'Ada', メールアドレス: 'ada@mail.example', 郵便番号: 'W1U 6QS', 住所: '12 Dorset Street', 電話番号: '+44 20 7946 0123' }),
    'by label, with one for both names': labelled({ 'Nom et prénom': 'Ada King Byron', Ville: 'London' }),
    'by name, with an example that begins with a number': `<form>${field('name="address" placeholder="123 Main Street"', '12 Dorset Street')}${field('name="supplemental_address_1"', 'Flat 3')}</form>`,
    'the whole name in a field that is called like the first one': `<form><label for="name">Full Name</label>${field('id="name" name="firstname"', 'Ada King Byron')}${field('name="city"', 'London')}</form>`,
    'by name, where the browser is kept from filling it': `<form>${field('name="city" autocomplete="nope"', 'London')}${field('name="zip" autocomplete="new-password"', 'W1U 6QS')}${field('name="cityOfBirth" autocomplete="bday"')}</form>`,
    'the whole name, and the address on one line': `<form><label>Your name${field('', 'Ada King Byron')}</label>${field('autocomplete="street-address"', '12 Dorset Street, Flat 3, Back yard')}</form>`,
    'the address in a box with lines': `<form>${field('name="city"', 'London')}<textarea autocomplete="street-address" gets="12 Dorset Street&#10;Flat 3&#10;Back yard"></textarea></form>`,
    'a list of countries by their codes': `<form>${field('name="city"', 'London')}${select('name="country"', options(['GR', 'Greece'], ['GB', 'Great Britain']), 'GB')}</form>`,
    'a list of countries by their codes, for one that somebody wrote out': {
      html: `<form>${field('name="city"', 'London')}${select('name="country"', options(['GR', 'GR'], ['GB', 'GB']), 'GB')}</form>`,
      parts: { country: 'United Kingdom' },
    },
    'a list of countries by their names': `<form>${field('name="city"', 'London')}${select('name="country"', options(['30', 'Greece'], ['44', 'United Kingdom']), '44')}</form>`,
    'a list of countries in the language of the page': `<script>document.documentElement.lang = 'de'</script><form>${field('name="city"', 'London')}${select('name="country"', options(['30', 'Griechenland'], ['44', 'Vereinigtes Königreich']), '44')}</form>`,
    'beside a card': `<form>${field('name="cardholderName"')}${field('name="cardnumber"')}${field('name="city"', 'London')}${field('name="postcode"', 'W1U 6QS')}</form>`,
    'a newsletter': `<form>${field('type="email" name="mail"', 'ada@mail.example')}<button>Subscribe</button></form>`,
    'who makes an account': `<form>${field('name="firstName"', 'Ada')}${field('name="email"', 'ada@mail.example')}${field('type="password"')}${field('type="password"')}</form>`,
    'who makes an account under a name': `<form>${field('name="username"', 'ada')}${field('type="password"')}${field('type="password"')}</form>`,
  },
}

/** What is none of the two, though it has a word of one. */
const untouched: Record<string, string> = {
  'a search field': '<form><input name="q" placeholder="Search by city"></form>',
  'one part of an address alone': '<form><input name="postcode"><button>Find a shop</button></form>',
  'an expiry without a card': '<form><input name="expiry"><input name="note"></form>',
  'a sign-in': '<form><input name="email"><input type="password"></form>',
}

inBoth((rig) => {
  for (const [name, page] of Object.entries(pages)) {
    test(name, async () => {
      const { html, ...where } = typeof page === 'string' ? { html: page } : page
      await rig().open(html, where)
      const wanted = await rig().evaluate('[...new Set(all("[gets]").map((field) => field.getAttribute("gets")))].sort()')
      const [seen] = await rig().look()
      // some of them ask for a card or an address as well
      expect((seen?.kinds ?? []).filter((kind) => kind in values).toSorted()).toEqual(wanted)
      const given = wanted.includes('newPassword') ? { ...values, password: values.newPassword, before: values.password } : values
      if (seen) expect((await rig().fill(seen, given)).toSorted()).toEqual(wanted)
      const fields: Field[] = await rig().evaluate('all("input").map((field) => [field.getAttribute("gets"), field.value, field.defaultValue])')
      const codes = fields.filter(([gets]) => gets === 'code')
      const right = fields.map((field) => {
        const [gets, , before] = field
        return !gets ? before : codes.length > 1 && gets === 'code' ? values.code[codes.indexOf(field)] : values[gets]
      })
      expect(fields.map(([, value]) => value)).toEqual(right)
    })
  }

  for (const type of ['card', 'identity'] as const) {
    for (const [name, page] of Object.entries(asking[type])) {
      test(`${type}: ${name}`, async () => {
        const { html, parts } = typeof page === 'string' ? { html: page } : page
        await rig().open(html)
        const [seen] = await rig().look(type)
        expect(seen?.kinds).toContain(type)
        const filled = await rig().fillItem(seen!, { type, parts: { ...items[type], ...parts } })
        const fields: [value: string, gets: string | null][] = await rig().evaluate('all("input, select, textarea").map((field) => [field.value, field.getAttribute("gets")])')
        expect(fields.map(([value]) => value)).toEqual(fields.map(([, gets]) => gets ?? ''))
        expect(filled).toHaveLength(fields.filter(([, gets]) => gets).length)
      })
    }
  }

  test('neither a card nor an identity', async () => {
    for (const [name, html] of Object.entries(untouched)) {
      await rig().open(html)
      expect([await rig().look('card'), await rig().look('identity')], name).toEqual([[], []])
    }
  })

  test('tells what the field is for that somebody is in, and whether its form makes an account', async () => {
    const page = rig()
    const [email, password] = ['<input type="email">', '<input type="password">']
    const forms: [html: string, field: string, isNew: boolean][] = [
      [`<form>${email}${password}</form>`, 'username', false],
      [`<form>${email}${password}${password}</form>`, 'username', true],
      [`<form>${email}${password}<button>Sign up</button></form><form>${email}${password}<button>Log in</button></form>`, 'username', true],
      [`<form>${password}${password}${email}</form>`, 'newPassword', true],
      [`<form>${password.repeat(3)}</form>`, 'password', false],
      ['<form><input name="otp"></form>', 'code', false],
      [`<form>${number}<input name="cvv"></form>`, 'card', false],
      ['<form><input name="city"><input name="zip"></form>', 'identity', false],
    ]
    for (const [html, field, isNew] of forms) {
      await page.forget()
      await page.open(html)
      await page.press('input')
      await expect.poll(() => page.heard('field'), html).toMatchObject([{ field, isNew }])
    }
  })
})
