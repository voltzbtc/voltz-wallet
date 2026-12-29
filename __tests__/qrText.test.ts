import { bech32 } from '@scure/base'
import { qrModuleCount } from '../src/wallet/addressCard'
import { qrText } from '../src/wallet/qrText'

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
// The length of a charge's invoice, with text that no invoice carries.
const INVOICE = `lnbc78520n1p5${CHARSET.repeat(9).slice(0, 272)}`

describe('qrText', () => {
  test('writes an invoice and an LNURL in capitals, whose code has fewer squares', () => {
    expect(qrText(INVOICE)).toBe(INVOICE.toUpperCase())
    expect(qrText('lnbc1anyamount')).toBe('LNBC1ANYAMOUNT')
    expect(qrText('lnurl1abc')).toBe('LNURL1ABC')
    expect(qrModuleCount(INVOICE)).toBe(65)
    expect(qrModuleCount(qrText(INVOICE))).toBe(57)
  })

  test('an LNURL in capitals still opens the same link', () => {
    const url = 'https://example.com/.well-known/lnurlp/ana'
    const lnurl = bech32.encode('lnurl', bech32.toWords(new Uint8Array(Buffer.from(url))), false)
    const read = bech32.decode(qrText(lnurl) as `${string}1${string}`, false)
    expect(read.prefix).toBe('lnurl')
    expect(Buffer.from(bech32.fromWords(read.words)).toString()).toBe(url)
  })

  test.each([
    'bitcoin:1BoatSLRHtKNngkdXEeobR76b53LETtpyT?amount=0.00021',
    'bitcoin:bc1qaddr?spark=sp1sparkaddr',
    'bc1qaddr',
    'spark1fixed',
    'ethereum:0xAbC123@8453/transfer?address=0xdEf&uint256=21',
    'lnuser@example.com',
    'https://example.com/lnbc1abc',
    'lightning:lnbc1abc',
    'lnbc1abc?amount=21',
    'lnurl1abc lnbc1abc',
    'LNBC1ABC',
    '',
  ])('leaves %s as it is written', text => {
    expect(qrText(text)).toBe(text)
  })
})
