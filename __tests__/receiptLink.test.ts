import { create } from 'qrcode'
import { LANGUAGES } from '../src/i18n/languages'
import { receiptLink } from '../src/wallet/receiptLink'
import { INVOICE, LINK, PREIMAGE } from './support/receiptProof'
import { SITE_FOLDER } from './support/sitePages'

const codes = LANGUAGES.map(language => language.code)

test('is the link the site reads, letter by letter', () => {
  expect(receiptLink(INVOICE, PREIMAGE, 'pt-BR')).toBe(LINK)
})

test('is the same whatever case the invoice and the proof come in', () => {
  expect(receiptLink(INVOICE.toUpperCase(), PREIMAGE.toUpperCase(), 'pt-BR')).toBe(LINK)
})

test.each(codes)('%s opens the page in its own folder', code => {
  expect(receiptLink(INVOICE, PREIMAGE, code)!.split('#')[0]).toBe(`https://www.usevoltz.app${SITE_FOLDER[code]}/r`)
})

// What stands before the `#` is sent to the site's host.
test.each(codes)('%s holds the invoice and the proof after the # and nowhere else', code => {
  const { protocol, host, pathname, search, hash } = new URL(receiptLink(INVOICE, PREIMAGE, code)!)
  expect([protocol, host, search]).toEqual(['https:', 'www.usevoltz.app', ''])
  expect(Object.values(SITE_FOLDER).map(folder => `${folder}/r`)).toContain(pathname)
  expect(hash).toBe(`#1.${INVOICE.toUpperCase()}.${PREIMAGE.toUpperCase()}`)
})

test('opens English for a language the site does not publish', () => {
  expect(receiptLink(INVOICE, PREIMAGE, 'nl')).toMatch(/^https:\/\/www\.usevoltz\.app\/r#1\./)
})

// Five dots a module on 58 mm paper need 72 modules or fewer. In small letters the same link takes 77.
test.each(codes)('%s fits a QR of 65 modules', code => {
  const link = receiptLink(INVOICE, PREIMAGE, code)!
  expect(create(link, { errorCorrectionLevel: 'L' }).modules.size).toBe(65)
})

test.each([
  ['no invoice', '', PREIMAGE],
  ['a Spark invoice', 'spark1myowninvoice', PREIMAGE],
  ['a BOLT12 invoice', 'lni1qqg', PREIMAGE],
  ['an LNURL', 'lnurl1dp68gurn8ghj7', PREIMAGE],
  ['an invoice with a dot in it', `${INVOICE}.1`, PREIMAGE],
  ['a proof cut short', INVOICE, PREIMAGE.slice(1)],
  ['a proof that is not hexadecimal', INVOICE, 'z'.repeat(64)],
  ['no proof', INVOICE, ''],
])('is none for %s, which the page cannot read', (_, invoice, preimage) => {
  expect(receiptLink(invoice, preimage, 'pt-BR')).toBeNull()
})
