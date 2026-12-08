import { readFileSync } from 'fs'
import { distributionFor, getDistribution, getSatsfactionPartnerId } from '../src/config'

declare const global: { __DEV__: boolean }

const dev = global.__DEV__

afterEach(() => {
  global.__DEV__ = dev
})

test('a development build set to direct sells in sats', () => {
  expect(distributionFor('direct', true)).toBe('direct')
})

test('a release build sells through the store whatever its .env says', () => {
  expect(distributionFor('direct', false)).toBe('store')
  global.__DEV__ = false
  expect(getDistribution()).toBe('store')
})

test.each([undefined, '', 'store', 'Direct', ' direct', 'direct ', 'sats'])(
  'a development build with %p sells through the store',
  value => {
    expect(distributionFor(value, true)).toBe('store')
  },
)

// The release workflow runs this file. A release build uses the partner id the source ships, whatever
// stand-in its .env names (a stand-in only exists in a debug build's .env, which the workflow refuses).
test('a release build uses the Satsfaction partner id the source ships', () => {
  const source = readFileSync(`${__dirname}/../src/config.ts`, 'utf8')
  const shipped = /^const SATSFACTION_PARTNER_ID: string \| null = (?:null|'([A-Za-z0-9_-]+)')$/m.exec(source)
  expect(shipped).not.toBeNull()
  global.__DEV__ = false
  expect(getSatsfactionPartnerId()).toBe(shipped![1] ?? null)
})
