import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// What iOS asks of an app before its tag session hands a tag over. None of it fails a build or a
// suite when it is missing: the sheet opens, and a card held to the phone is never read.

const IOS = join(__dirname, '..', 'ios', 'VoltzWallet')
const array = (file: string, key: string): string[] | null => {
  const text = readFileSync(join(IOS, file), 'utf8')
  const body = text.split(`<key>${key}</key>`)[1]?.match(/^\s*<array>([\s\S]*?)<\/array>/)?.[1]
  return body === undefined ? null : [...body.matchAll(/<string>([^<]*)<\/string>/g)].map(found => found[1]!)
}

test('a key that is not there reads as null, not as an empty list', () => {
  expect(array('Info.plist', 'com.apple.developer.nfc.nothing')).toBeNull()
})

// An ISO 7816 tag reaches the app through the first of these it answers to. Version 2 of the NDEF
// mapping goes first, the one current Type 4 cards carry.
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
