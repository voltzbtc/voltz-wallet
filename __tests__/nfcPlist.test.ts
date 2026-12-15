import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// What iOS asks of an app before its tag session hands a tag over. A missing entry fails no build, so
// it would show only with a card held to a phone.

const IOS = join(__dirname, '..', 'ios', 'VoltzWallet')
const array = (file: string, key: string): string[] | null => {
  // Split on the markers, so a commented key reads as absent.
  const text = readFileSync(join(IOS, file), 'utf8')
    .split('<!--')
    .map((part, index) => (index === 0 ? part : part.split('-->').slice(1).join('-->')))
    .join('')
  const body = text.split(`<key>${key}</key>`)[1]?.match(/^\s*<array>([\s\S]*?)<\/array>/)?.[1]
  return body === undefined ? null : [...body.matchAll(/<string>([^<]*)<\/string>/g)].map(found => found[1]!)
}

test('a key that is not there reads as null, not as an empty list', () => {
  expect(array('Info.plist', 'com.apple.developer.nfc.nothing')).toBeNull()
})

// The order is deliberate, per docs/nfc.md.
test('Info.plist names the NDEF application of Type 4 tags, version 2 first', () => {
  expect(array('Info.plist', 'com.apple.developer.nfc.readersession.iso7816.select-identifiers')).toEqual([
    'D2760000850101',
    'D2760000850100',
  ])
})

// The library reads through a tag session, and App Store uploads that ask for NDEF have been refused.
test('the entitlement asks for TAG alone', () => {
  expect(array('VoltzWallet.entitlements', 'com.apple.developer.nfc.readersession.formats')).toEqual(['TAG'])
})
