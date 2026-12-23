import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { I18nManager, Platform } from 'react-native'
import { Text as SvgText, TSpan } from 'react-native-svg'
import i18n from '../src/i18n'
import { opensRTL } from '../src/i18n/direction'
import { isRTL, LANGUAGES } from '../src/i18n/languages'
import { AddressCard } from '../src/components/AddressCard'
import { DrawnText } from '../src/components/DrawnText'
import { PaperReceipt, paperReceiptLayout } from '../src/components/PaperReceipt'
import { ReceiptCard, type ReceiptCardView } from '../src/components/ReceiptCard'
import { configureFiatFormats, formatFiat } from '../src/wallet/fiat'
import { newCharge } from '../src/wallet/merchant'
import {
  chargeReceiptFor,
  receiptIdLabel,
  receiptQrNote,
  receiptRowLabel,
  textWidth,
  type ReceiptIdKey,
  type ReceiptQrKind,
  type ReceiptRowKey,
} from '../src/wallet/receipt'

// The images the app hands out are drawn by react-native-svg, which places each letter by itself unless
// the line carries an `inlineSize`. The scripts whose letters join, reorder or stack come out wrong that
// way, and nothing but the picture shows it, so these hold the path every line takes.

const RLM = '\u200F'
const LRM = '\u200E'
const HASH = 'de1349c105ffe29ab10b68492986aa6c081672d045b02d474570fbf5bda3a40d'
// Independent of the ranges DrawnText decides with. The baht sign is a Thai letter only by its script.
const SHAPED = /[\p{Script=Arabic}\p{Script=Devanagari}\p{M}]|(?!\u0E3F)\p{Script=Thai}/u

const ROWS: ReceiptRowKey[] = ['fee', 'madeOn', 'network', 'destination', 'output', 'amountInSats', 'received', 'priceUsed']
const IDS: ReceiptIdKey[] = ['preimage', 'paymentHash', 'txid', 'tokenTx', 'paymentId']
const NOTES: ReceiptQrKind[] = ['proof', 'mempool', 'sparkscan']

const t = (key: string, options?: Record<string, unknown>): string => i18n.t(key, options)

function viewIn(shop: string | null = null): ReceiptCardView {
  return {
    shop,
    title: t('receipt.counterTitle'),
    amount: '21\u00A0000 sats',
    rows: ROWS.map(key => ({ label: receiptRowLabel(key, t), value: 'seunome@usevoltz.app' })),
    ids: IDS.map(key => ({ label: receiptIdLabel(key, t), value: HASH })),
    qr: { payload: 'https://mempool.space/tx/21', level: 'M', note: receiptQrNote('proof', t) },
    footnote: t('receipt.notTax'),
  }
}

type Line = { text: string; props: Record<string, unknown>; inlineSize: number | undefined }

const trees: ReactTestRenderer.ReactTestRenderer[] = []

// Every line of text under `element`, however it is drawn.
function linesOf(element: React.ReactElement): Line[] {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(element)
  })
  trees.push(tree)
  return tree.root.findAllByType(SvgText).map(node => {
    const inner = React.isValidElement<{ inlineSize?: number; children: string }>(node.props.children)
      ? node.props.children
      : null
    return {
      text: inner ? inner.props.children : String(node.props.children),
      props: node.props,
      inlineSize: inner?.type === TSpan ? inner.props.inlineSize : undefined,
    }
  })
}

function speak(code: string): Promise<unknown> {
  jest.replaceProperty(I18nManager, 'isRTL', isRTL(code))
  return i18n.changeLanguage(code)
}

function on(os: 'android' | 'ios'): void {
  jest.replaceProperty(Platform, 'OS', os)
}

afterEach(() => {
  ReactTestRenderer.act(() => trees.splice(0).forEach(tree => tree.unmount()))
  jest.restoreAllMocks()
})

afterAll(() => i18n.changeLanguage('en-US'))

describe('the three cards, in every language', () => {
  const everywhere = (['android', 'ios'] as const).flatMap(os => LANGUAGES.map(({ code }) => [code, os] as const))

  test.each(everywhere)('%s goes whole to the platform where its letters need it, on %s', async (code, os) => {
    on(os)
    await speak(code)
    const view = viewIn()
    const lines = [
      ...linesOf(<ReceiptCard view={view} width={280} label="receipt" />),
      ...linesOf(<PaperReceipt view={view} width={384} mark="brand" label="receipt" />),
      ...linesOf(
        <AddressCard address="seunome@usevoltz.app" qrValue="LNURL1" invite={t('receive.lnShareInvite')} size={280} label="card" />,
      ),
    ]
    const shaped = lines.filter(line => SHAPED.test(line.text))
    expect(shaped.filter(line => line.inlineSize === undefined).map(line => line.text)).toEqual([])
    // Two titles, an invite, the notes and each label twice, so a card that stops drawing its labels
    // through here does not pass by drawing none.
    expect(shaped.length > 25).toBe(['ar', 'ur', 'hi', 'th'].includes(code))
    for (const line of shaped) {
      expect(line.inlineSize).toBeGreaterThan(textWidth(line.text, line.props.fontSize as number) * 1.4)
    }
  })

  test.each(LANGUAGES.map(language => language.code).filter(code => !['ja', 'zh', 'zh-TW'].includes(code)))(
    '%s breaks what the app says on paper at its spaces alone',
    async code => {
      await speak(code)
      for (const kind of NOTES) {
        const base = viewIn()
        const { lines } = paperReceiptLayout({ ...base, qr: { ...base.qr!, note: receiptQrNote(kind, t) } })
        const said = (part: string): string => lines.filter(line => line.part === part).map(line => line.text).join(' ')
        expect(said('title')).toBe(t('receipt.counterTitle'))
        expect(said('label')).toBe([...ROWS.map(key => receiptRowLabel(key, t)), ...IDS.map(key => receiptIdLabel(key, t))].join(' '))
        expect(said('note')).toBe(receiptQrNote(kind, t))
        expect(said('footnote')).toBe(t('receipt.notTax'))
      }
    },
  )
})

describe('a line', () => {
  const draw = (props: Partial<React.ComponentProps<typeof DrawnText>> & { children: string }): Line =>
    linesOf(<DrawnText x={100} y={50} anchor="left" size={10} fill="#000" {...props} />)[0]!

  test.each(['android', 'ios'] as const)('of letters that stand apart is placed as it is, at its own edge, on %s', os => {
    on(os)
    for (const text of ['Fee', 'R$\u00A021,00', '7\u00A0852 sats', 'Ξενία Йод', 'Mạng', '受取済み', '결제', '₪21', '฿21.00', 'a@b.app']) {
      const line = draw({ children: text, anchor: 'right' })
      expect([line.text, line.inlineSize, line.props.x, line.props.textAnchor]).toEqual([text, undefined, 100, 'end'])
    }
  })

  test.each(['android', 'ios'] as const)('with a mark or an emoji goes whole to the platform, on %s', os => {
    on(os)
    for (const text of ['cafe\u0301', 'שָׁלוֹם', 'शुल्क', 'ค่าธรรมเนียม', 'Padaria ☕️', '👨‍👩‍👧', 'কফি']) {
      expect([text, draw({ children: text }).inlineSize]).toEqual([text, expect.any(Number)])
    }
  })

  // The two platforms part here. Android thickens bold Latin on its own layout, and orders these right
  // without it. iOS draws a line that carries a mark twice.
  test('of Hebrew letters or with a direction mark keeps its drawing on Android and goes whole on iOS', () => {
    for (const text of ['עמלה', `${RLM}21.00\u00A0₪`, '1 BTC = \u2066Rs\u00A021.00\u2069']) {
      on('android')
      const kept = draw({ children: text, anchor: 'right' })
      expect([kept.text, kept.inlineSize, kept.props.x, kept.props.textAnchor]).toEqual([text, undefined, 100, 'end'])
      on('ios')
      expect([text, draw({ children: text }).inlineSize]).toEqual([text, expect.any(Number)])
    }
  })

  test('told to read right to left says so to the letter by letter path too', () => {
    on('android')
    expect(draw({ children: 'QR עם הוכחה', rtl: true }).text).toBe(`${RLM}QR עם הוכחה`)
    expect(draw({ children: 'עם QR', rtl: true }).text).toBe('עם QR')
  })

  test.each([
    ['android', 'left', 'end'],
    ['android', 'right', 'start'],
    ['ios', 'left', 'start'],
    ['ios', 'right', 'end'],
  ] as const)('that reads right to left, on %s, stays at the %s edge', (os, anchor, textAnchor) => {
    on(os)
    const line = draw({ children: 'الرسوم', anchor })
    expect(line.text).toBe(`${RLM}الرسوم`)
    expect(line.props.textAnchor).toBe(textAnchor)
    expect(line.props.x).toBe(anchor === 'left' ? 100 : 100 - line.inlineSize!)
  })

  test('that reads left to right has its sides the same on both platforms', () => {
    for (const os of ['android', 'ios'] as const) {
      on(os)
      const line = draw({ children: 'शुल्क', anchor: 'right' })
      expect([line.text, line.props.textAnchor, line.props.x]).toEqual([`${LRM}शुल्क`, 'end', 100 - line.inlineSize!])
    }
  })

  test('held by its middle has the platform centre it there', () => {
    const line = draw({ children: 'الرسوم', anchor: 'middle' })
    expect([line.props.textAnchor, line.props.x]).toEqual(['middle', 100 - line.inlineSize! / 2])
  })
})

describe('the direction a line reads in', () => {
  test('is the language’s for what the app says, even opening with a Latin word', async () => {
    await speak('ur')
    const note = t('receipt.qrProof')
    expect(note).toMatch(/^QR /)
    const lines = linesOf(<ReceiptCard view={viewIn()} width={280} label="receipt" />)
    expect(lines.map(line => line.text)).toContain(RLM + note)
    const invite = t('receive.lnShareInvite')
    const card = linesOf(<AddressCard address="seunome@usevoltz.app" qrValue="LNURL1" invite={invite} size={280} label="card" />)
    expect(card.map(line => line.text)).toEqual([RLM + invite, 'seunome@usevoltz.app'])
  })

  test('is the text’s own for a value, whatever the language', async () => {
    await speak('ar')
    const amount = `${RLM}21.00\u00A0ر.س`
    const lines = linesOf(<PaperReceipt view={{ ...viewIn(), amount }} width={384} mark="brand" label="receipt" />)
    expect(lines.map(line => line.text)).toContain(RLM + amount)
    expect(lines.filter(line => line.text === 'seunome@usevoltz.app')).toHaveLength(ROWS.length)
  })

  test('of the price keeps a Hebrew figure beside its symbol', async () => {
    await speak('he')
    configureFiatFormats([{ id: 'ILS', symbol: '₪', fractionSize: 2 }], 'he')
    const charge = newCharge('lnbc21', 7852, { typed: '21.00', currency: 'ILS', rate: 267449 }, 0)
    const paid = { direction: 'receive', completed: true, invoice: 'lnbc21', amountSat: 7852, paymentHash: HASH, madeAt: null } as const
    const receipt = chargeReceiptFor(charge, paid, { shopName: null }, t, { locale: 'he', use24Hour: true })!
    const price = receipt.rows.find(row => row.key === 'priceUsed')!.value
    expect(price).toBe(`1\u00A0BTC = \u2068${formatFiat(267449, 'ILS')}\u2069`)
    configureFiatFormats([], 'en-US')
  })

  test('is one for every line of a name', () => {
    const shop = 'مقهى الحي القديم في الرياض Voltz Coffee Roasters'
    const lines = paperReceiptLayout(viewIn(shop)).lines.filter(line => line.part === 'shop')
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.map(line => line.rtl)).toEqual(lines.map(() => true))
    expect(lines.some(line => !opensRTL(line.text))).toBe(true)
  })

  test('follows the first strong letter, past figures, marks of width none and what an isolate holds', () => {
    for (const text of ['الرسوم', 'עמלה', '21 كافيه Voltz', `${RLM}21.00`, '\u2066US$\u2069 ر.س', '(אחים) Voltz']) {
      expect([text, opensRTL(text)]).toEqual([text, true])
    }
    for (const text of ['Voltz الرياض', '21 000', '', '٢١', '\u2067ر.س\u2069 Voltz', `${LRM}الرياض`, '1 BTC = \u2067ر.س\u2069']) {
      expect([text, opensRTL(text)]).toEqual([text, false])
    }
  })
})
