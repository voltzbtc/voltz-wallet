import fs from 'fs'
import path from 'path'

// The wallet's own name@domain is called after the brand ("Voltz address"), since "Lightning
// address" reads as jargon to someone new to bitcoin. Lightning stays as the one technical line
// under it, and every string about someone else's address keeps the protocol's name, since that
// address may be served by any wallet.
const dir = path.join(__dirname, '..', 'src', 'i18n', 'locales')
const codes = fs
  .readdirSync(dir)
  .filter(f => f.endsWith('.json'))
  .map(f => f.replace('.json', ''))

type Json = { [k: string]: string | Json }
const load = (code: string): Json => JSON.parse(fs.readFileSync(path.join(dir, `${code}.json`), 'utf8'))
const at = (locale: Json, key: string): string =>
  key.split('.').reduce<string | Json>((node, part) => (node as Json)[part], locale) as string

// Latin, and the transliterations a locale has used for it.
const LIGHTNING = /lightning|ライトニング|라이트닝|闪电|閃電|लाइटनिंग|لائٹننگ/i

test('the matcher finds the word in Latin and in a transliteration, and not in the brand', () => {
  expect(LIGHTNING.test('Lightning address')).toBe(true)
  expect(LIGHTNING.test('闪电地址')).toBe(true)
  expect(LIGHTNING.test('라이트닝 주소')).toBe(true)
  expect(LIGHTNING.test('Voltz address')).toBe(false)
})

test('every locale is read', () => {
  expect(codes.length).toBeGreaterThanOrEqual(24)
})

describe.each(codes)('%s', code => {
  const locale = load(code)

  test.each(['settings.lnAddress', 'receive.optionLightning'])('names its own address %s after the brand', key => {
    expect(at(locale, key)).toContain('Voltz')
    expect(at(locale, key)).not.toMatch(LIGHTNING)
  })

  test('calls its own address by one name in the drawer and on Receive', () => {
    expect(at(locale, 'receive.optionLightning')).toBe(at(locale, 'settings.lnAddress'))
  })

  test('tells of a payment to the wallet own address by its brand name', () => {
    expect(at(locale, 'receive.pushPromptBody')).not.toMatch(LIGHTNING)
  })

  test('sends a bought name to the address screen by its title', () => {
    expect(at(locale, 'recover.waitingBody')).toContain(at(locale, 'settings.lnAddress'))
  })

  test.each(['receive.hintSparkLightning', 'receive.lnManageHint'])('keeps Lightning as the technical line in %s', key => {
    expect(at(locale, key)).toMatch(LIGHTNING)
  })

  test.each(['contacts.addressPlaceholder', 'contacts.invalidAddress', 'contacts.addressNotFound', 'useDomain.siteNote'])(
    "keeps the protocol's name for an address any wallet may serve, in %s",
    key => {
      expect(at(locale, key)).toMatch(LIGHTNING)
    },
  )
})
