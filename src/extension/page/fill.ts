import { forms, isCode, isField, type Kind } from './fields'
import { type Asked, asks, type Control, controlFor, type Custom, fillCustom, fillParts, isControl, read, type Slot } from './parts'

export type Values = { username?: string, password?: string, before?: string, code?: string, custom?: Custom[] }

const rootOf = (field: Control) => field.getRootNode() as Document | ShadowRoot
/** Not by `:focus`, which says no while the popup is open. No test here can tell: in their browsers every page has the keyboard. */
const hasKeyboard = (field: Control) => rootOf(field).activeElement === field

const middleOf = (field: Control) => {
  const { left, top, width, height } = field.getBoundingClientRect()
  return [left + width / 2, top + height / 2] as const
}
const isInView = (field: Control) => rootOf(field).elementsFromPoint(...middleOf(field)).includes(field)

const isOpaque = (element: Element) => element.checkVisibility({ opacityProperty: true })

/** A page hides fields to catch programs, or to get more than somebody meant to give. */
const isSeen = (field: Control) => {
  const { width, height } = field.getBoundingClientRect()
  if (width < 10 || height < 10 || !field.checkVisibility({ visibilityProperty: true })) return false
  // some are transparent, and show a label or the boxes of a code in their place
  if (![field, ...(field.labels ?? [])].some(isOpaque) && !(isField(field) && isCode(field))) return false
  const [x, y] = middleOf(field)
  // the size of the window without its scrollbars, under which nothing of a page is found
  const isScrolledAway = x < 0 || y < 0 || x >= visualViewport!.width || y >= visualViewport!.height
  return isScrolledAway ? x + scrollX > 0 && y + scrollY > 0 : isInView(field)
}

/** What the page asks for, form by form. */
const all = () => forms(isControl).map((form) => read(form.filter(isSeen))).filter(({ signIn, rest }) => signIn.size || rest.size)

const type = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  field.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  if (!isInView(field)) return false
  field.focus()
  if (field.readOnly || field.disabled) return false
  field.select()
  // arrives like typing, in whatever field has the keyboard
  if (hasKeyboard(field)) document.execCommand('insertText', false, value)
  if (field.value !== value) {
    field.value = value
    for (const name of ['input', 'change']) field.dispatchEvent(new Event(name, { bubbles: true }))
  }
  return !!field.value
}

const look = () => {
  const kinds = all().flatMap((form): Asked[] => [...form.signIn.values(), ...(['card', 'identity'] as const).filter((of) => asks(form, of))])
  // a frame without an address of its own has the origin of the page that made it
  return { origin: self.origin, href: location.origin === self.origin ? location.href : self.origin, isUsed: navigator.userActivation.hasBeenActive, kinds: [...new Set(kinds)] }
}

// 'null' stands for a frame that belongs to no site, and for every address that is none of the web, such as one of an app
const isAt = (address: string) => self.origin !== 'null' && self.origin === new URL(address).origin

const fill = (address: string, { username, password, before = password, code, custom = [] }: Values): string[] => {
  if (!isAt(address)) return []
  // first the fields that somebody named themselves, and the rest is guessed
  const seen = forms(isControl).flat().filter(isSeen)
  const own = new Map(custom.flatMap((one) => {
    const control = controlFor(seen, one)
    return control && fillCustom(control, one, type) ? [[control, one.name] as const] : []
  }))
  const signIns = all().map(({ signIn }) => new Map([...signIn].filter(([control]) => !own.has(control)))).filter(({ size }) => size)
  const wanted =
    signIns.find((found) => [...found.keys()].some(hasKeyboard)) ??
    signIns.find((found) => [...found.values()].some((kind) => (kind === 'password' && password) || (kind === 'code' && code))) ??
    signIns[0]
  if (!wanted) return [...own.values()]
  const fieldsOf = Map.groupBy(wanted.keys(), (field) => wanted.get(field)!)
  const given: Record<Kind, string | undefined> = {
    username,
    // only a page that asks for both gets the one from before an edit, and nothing new when they are the same
    password: fieldsOf.has('newPassword') ? before : password,
    newPassword: fieldsOf.has('password') && before === password ? undefined : password,
    code,
  }
  const filled = new Set<Kind>()
  for (const [kind, fields] of fieldsOf) {
    const value = given[kind] ?? ''
    fields.forEach((field, at) => {
      const part =
        // a number that has no parts goes into the last field
        kind === 'username' && fields.length > 1 ? value.split(' ').at(at - fields.length) :
        // a code can have a box for each digit
        kind === 'code' && fields.length === value.length ? value[at] :
        value
      if (part && type(field as HTMLInputElement, part)) filled.add(kind)
    })
  }
  return [...filled, ...own.values()]
}

/** Puts a card or an identity into the form with the keyboard, or into the one that asks for most of it. */
const fillOther = (address: string, of: Slot['of'], parts: Record<string, string>): string[] => {
  if (!isAt(address)) return []
  const seen = all()
  const wanted = seen.find(({ rest }) => [...rest].some(([control, slot]) => slot.of === of && hasKeyboard(control))) ??
    seen.filter((form) => asks(form, of)).toSorted((one, other) => other.rest.size - one.rest.size)[0]
  return wanted ? fillParts(wanted.rest, of, parts, type) : []
}

declare global {
  var vault: { look: typeof look, fill: typeof fill, fillOther: typeof fillOther }
}
globalThis.vault = { look, fill, fillOther }
