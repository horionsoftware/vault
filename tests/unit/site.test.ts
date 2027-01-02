import { expect, test } from 'vitest'

import type { Rule } from '../../src/vault/entry'
import { groupOf, isBlocked } from '../../src/vault/site'

const owner = (address: string) => new URL(address).host.split(':')[0]!.split('.').slice(-2).join('.')
const page = (href: string) => ({ href, isNear: (address: string) => owner(address) === owner(href) })
const at = (address: string, rule?: Rule) => [{ address, ...(rule && { rule }) }]

test('a login belongs on the host and port it was saved for', () => {
  for (const [site, href, group] of [
    ['https://shop.example', 'https://shop.example', 'here'],
    ['https://shop.example/sign-in?from=mail', 'https://shop.example/account', 'here'],
    ['https://SHOP.example:443/', 'https://shop.example', 'here'],
    ['http://shop.example', 'https://shop.example', 'here'],
    ['https://www.shop.example', 'https://shop.example', 'near'],
    ['https://shop.example:8443', 'https://shop.example', 'near'],
    ['http://shop.example:8080', 'https://shop.example', 'near'],
    ['https://shop.example', 'https://shop.example.net', 'other'],
    ['https://bank.example', 'https://shop.example', 'other'],
    ['androidapp://shop.example', 'https://shop.example', 'near'],
  ] as const) expect(groupOf(at(site), page(href)), `${site} on ${href}`).toBe(group)
  expect(groupOf([...at('https://bank.example'), ...at('https://shop.example')], page('https://shop.example')), 'any of its addresses counts').toBe('here')
  expect(groupOf([...at('https://www.shop.example'), ...at('https://shop.example')], page('https://shop.example')), 'and the nearest of them').toBe('here')
  expect(groupOf(at('no address'), { href: 'https://shop.example', isNear: () => false })).toBe('other')
  expect(groupOf([], page('https://shop.example'))).toBe('other')
})

test('a page on http gets only what was saved there', () => {
  const shop = page('http://shop.example')
  expect(groupOf(at('http://shop.example/sign-in'), shop)).toBe('here')
  expect(groupOf(at('https://shop.example'), shop)).toBe('other')
  expect(groupOf(at('http://www.shop.example'), shop)).toBe('other')
  expect(groupOf(at('http://shop.example:8080'), shop)).toBe('other')
  for (const rule of ['host', 'start', 'exact'] as const) expect(groupOf(at('https://shop.example', rule), shop), rule).toBe('other')
})

test('at home a page on http gets what was saved with https', () => {
  for (const [site, href, group] of [
    ['https://192.168.1.10:8080', 'http://192.168.1.10:8080/login', 'here'],
    ['https://10.0.0.1', 'http://10.0.0.1/', 'here'],
    ['https://172.31.0.1', 'http://172.31.0.1/', 'here'],
    ['https://[fd00::1]', 'http://[fd00::1]/', 'here'],
    ['https://[::1]', 'http://[::1]/', 'here'],
    ['https://router', 'http://router/', 'here'],
    ['https://printer.local/admin', 'http://printer.local/', 'here'],
    ['https://nas.home.arpa', 'http://nas.home.arpa/', 'here'],
    ['https://192.168.1.10', 'http://192.168.1.10:9000/', 'near'],
    ['https://192.168.1.10', 'http://192.168.1.77/', 'other'],
    ['androidapp://router', 'http://router/', 'near'],
    ['https://10.shop.example', 'http://10.shop.example/', 'other'],
    // these numbers belong to somebody on the internet
    ['https://198.51.100.7', 'http://198.51.100.7/', 'other'],
    ['https://172.32.0.1', 'http://172.32.0.1/', 'other'],
    ['https://[2001:db8::1]', 'http://[2001:db8::1]/', 'other'],
    ['https://local.shop.example', 'http://local.shop.example/', 'other'],
  ] as const) expect(groupOf(at(site), page(href)), `${site} on ${href}`).toBe(group)
})

test('a rule says where an address counts', () => {
  for (const [rule, site, href, group] of [
    ['host', 'https://shop.example/sign-in', 'https://shop.example/account', 'here'],
    ['host', 'https://www.shop.example', 'https://shop.example', 'other'],
    ['start', 'https://shop.example/a', 'https://shop.example/a/b?c', 'here'],
    ['start', 'https://shop.example/a', 'https://shop.example/b', 'other'],
    ['start', 'https://shop.example', 'https://shop.example.net/', 'other'],
    ['start', 'https://shop.example', 'https://shop.example@bank.example/', 'other'],
    ['exact', 'https://shop.example', 'https://shop.example/', 'here'],
    ['exact', 'https://shop.example', 'https://shop.example/?a', 'other'],
    ['pattern', '^https://[a-z]+\\.shop\\.example/', 'https://MY.shop.example/', 'here'],
    ['pattern', '^https://[a-z]+\\.shop\\.example/', 'https://shop.example/', 'other'],
    ['pattern', 'https://(', 'https://shop.example/(', 'other'],
    ['never', 'https://shop.example', 'https://shop.example', 'other'],
  ] as const) expect(groupOf(at(site, rule), page(href)), `${rule}: ${site} on ${href}`).toBe(group)
  const both = [...at('https://shop.example', 'never'), ...at('https://www.shop.example')]
  expect(groupOf(both, page('https://shop.example')), 'the others count all the same').toBe('near')
})

test('the choice of the device counts for an address without a rule', () => {
  expect(groupOf(at('https://www.shop.example'), page('https://shop.example'), 'host')).toBe('other')
  expect(groupOf(at('https://www.shop.example', 'domain'), page('https://shop.example'), 'host')).toBe('near')
  expect(groupOf(at('https://shop.example'), page('https://shop.example'), 'never')).toBe('other')
})

test('a website that somebody blocked is so with all that is under it', () => {
  const blocked = (href: string) => isBlocked(['shop.example'], href)
  expect(['https://shop.example/account', 'http://shop.example:8080', 'https://www.shop.example'].filter(blocked)).toHaveLength(3)
  expect(['https://example', 'https://myshop.example', 'https://shop.example.net'].filter(blocked)).toEqual([])
})
