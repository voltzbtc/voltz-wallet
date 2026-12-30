import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Linking, Text, TextInput } from 'react-native'
import RNFS from 'react-native-fs'
import Clipboard from '@react-native-clipboard/clipboard'
import { launchImageLibrary } from 'react-native-image-picker'
import i18n from '../src/i18n'
import { ScanScreen } from '../src/screens/ScanScreen'
import { mempoolTxUrl, sparkscanTxUrl } from '../src/wallet/receipt'
import { receiptLink } from '../src/wallet/receiptLink'
import { sparkClassify } from '../src/wallet/spark'
import { INVOICE, LINK, PREIMAGE } from './support/receiptProof'

// A receipt met by the camera, a paste, a typed text or an image opens its check and nothing else (I6), and the
// mode that asks for one takes nothing else.

jest.mock('../specs/NativeVoltzQrImage')
jest.mock('../src/wallet/spark', () => ({ sparkClassify: jest.fn() }))
jest.mock('react-native-image-picker', () => ({ launchImageLibrary: jest.fn() }))

const { reader } = jest.requireMock('../specs/NativeVoltzQrImage') as {
  reader: typeof import('../specs/__mocks__/NativeVoltzQrImage').reader
}

let mockParams: { mode?: string; domain?: string } | undefined
const mockReplace = jest.fn()
const mockNavigate = jest.fn()
const mockPopTo = jest.fn()
jest.mock('@react-navigation/native', () => ({
  useRoute: () => ({ params: mockParams }),
  useNavigation: () => ({ replace: mockReplace, navigate: mockNavigate, popTo: mockPopTo }),
  useFocusEffect: () => {},
  useIsFocused: () => true,
}))

type Tree = ReactTestRenderer.ReactTestRenderer

const CHECK = ['ReceiptCheck', { invoice: INVOICE, preimage: PREIMAGE }]
const OTHER = receiptLink(INVOICE, '21'.repeat(32), 'en-US')!
const TXID = '21e8c0a5'.padEnd(64, 'b')
const DAMAGED = LINK.slice(0, -1)
const NEWER = LINK.replace('#1.', '#2.')
const PICKED = `${RNFS.DocumentDirectoryPath}/rn_image_picker_lib_temp_1.jpg`

async function act(run: () => void | Promise<void>): Promise<void> {
  await ReactTestRenderer.act(async () => {
    await run()
  })
}

async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await act(() => new Promise<void>(resolve => setTimeout(resolve, 0)))
  }
}

async function render(): Promise<Tree> {
  let tree!: Tree
  await act(() => {
    tree = ReactTestRenderer.create(<ScanScreen />)
  })
  return tree
}

const texts = (tree: Tree): string[] =>
  tree.root.findAllByType(Text).flatMap(node => [node.props.children].flat().filter(child => typeof child === 'string'))

async function press(tree: Tree, key: string): Promise<void> {
  const [found] = tree.root
    .findAll(node => typeof node.props.onPress === 'function')
    .filter(node => node.findAllByType(Text).some(text => text.props.children === i18n.t(key)))
  await act(() => found!.props.onPress())
  await settle()
}

async function frame(tree: Tree, ...values: string[]): Promise<void> {
  const { codeScanner } = tree.root.findByType('Camera' as never).props
  await act(() => codeScanner.onCodeScanned(values.map(value => ({ value }))))
  await settle()
}

// Each way a code comes in, with the text as that way hands it over.
const WAYS: Record<string, (tree: Tree, text: string) => Promise<void>> = {
  camera: (tree, text) => frame(tree, text),
  paste: async (tree, text) => {
    jest.mocked(Clipboard.getString).mockResolvedValue(text)
    await press(tree, 'scan.paste')
  },
  type: async (tree, text) => {
    await press(tree, 'scan.enter')
    await act(() => tree.root.findByType(TextInput).props.onChangeText(text))
    await press(tree, 'scan.manualConfirm')
  },
  gallery: async (tree, text) => {
    reader.finds([text])
    await press(tree, 'scan.gallery')
  },
}
const ways = Object.keys(WAYS)
const modes = [undefined, 'receipt']

const left = () => [...mockReplace.mock.calls, ...mockNavigate.mock.calls, ...mockPopTo.mock.calls]

let openURL: jest.SpyInstance

beforeEach(() => {
  jest.clearAllMocks()
  mockParams = undefined
  reader.reset()
  jest.mocked(sparkClassify).mockResolvedValue('bolt11')
  jest.mocked(launchImageLibrary).mockImplementation((async () => {
    await RNFS.writeFile(PICKED, 'photo', 'utf8')
    return { assets: [{ uri: `file://${PICKED}` }] }
  }) as never)
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never)
})

afterEach(() => {
  expect(openURL).not.toHaveBeenCalled()
  openURL.mockRestore()
})

describe.each(modes)('in the mode %s', mode => {
  beforeEach(() => {
    mockParams = mode === undefined ? undefined : { mode }
  })

  test.each(ways)('a receipt by %s opens its check in the camera’s place, and is never read as a payment', async way => {
    const tree = await render()
    await WAYS[way]!(tree, LINK)
    expect(left()).toEqual([CHECK])
    expect(mockReplace).toHaveBeenCalledTimes(1)
    expect(sparkClassify).not.toHaveBeenCalled()
  })

  test('the text of a receipt opens the one it holds', async () => {
    const tree = await render()
    await WAYS.paste!(tree, `Comprovante\n21 sats\nFatura ${INVOICE}\nConferir em: ${LINK}\n`)
    expect(left()).toEqual([CHECK])
    expect(sparkClassify).not.toHaveBeenCalled()
  })

  test.each(ways.flatMap(way => [
    [way, 'damaged', DAMAGED],
    [way, 'newer', NEWER],
    [way, 'several', `${LINK} ${OTHER}`],
  ]))('by %s, one that is %s goes nowhere and says so', async (way, key, text) => {
    const tree = await render()
    await WAYS[way]!(tree, text)
    expect(left()).toEqual([])
    expect(sparkClassify).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(i18n.t(`receiptCheck.${key}`))
  })

  test('two receipts in one frame are one too many, in either order', async () => {
    const tree = await render()
    await frame(tree, LINK, OTHER)
    await frame(tree, OTHER, LINK)
    expect(left()).toEqual([])
    expect(texts(tree)).toContain(i18n.t('receiptCheck.several'))
    await frame(tree, LINK)
    expect(left()).toEqual([CHECK])
  })

  test('a receipt in the frame is taken over the code beside it, so where each stands changes nothing', async () => {
    for (const codes of [[INVOICE, LINK], [LINK, INVOICE], [LINK, LINK]]) {
      jest.clearAllMocks()
      const tree = await render()
      await frame(tree, ...codes)
      expect(left()).toEqual([CHECK])
      expect(sparkClassify).not.toHaveBeenCalled()
    }
  })

  test('the line goes when the next receipt reads', async () => {
    const tree = await render()
    await frame(tree, DAMAGED)
    expect(texts(tree)).toContain(i18n.t('receiptCheck.damaged'))
    await frame(tree, LINK)
    expect(texts(tree)).not.toContain(i18n.t('receiptCheck.damaged'))
    expect(left()).toEqual([CHECK])
  })
})

const PAYABLE = [
  ['an invoice', INVOICE, 'bolt11'],
  ['an invoice as a link', `lightning:${INVOICE}`, 'bolt11'],
  ['a bitcoin address', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', 'bitcoinAddress'],
  ['a lightning address', 'ana@usevoltz.app', 'other'],
  ['a voucher', 'lnurl1wd', 'lnurlWithdraw'],
  ['a sign-in', 'lnurl1auth', 'lnurlAuth'],
  ['a payment with the link of a receipt inside', `lightning:${INVOICE}?r=${LINK}`, 'bolt11'],
] as const

describe('the mode that asks for a receipt', () => {
  beforeEach(() => {
    mockParams = { mode: 'receipt' }
  })

  test('says to point at a receipt, and names the typed field for one', async () => {
    const tree = await render()
    expect(texts(tree)).toContain(i18n.t('receiptCheck.point'))
    expect(texts(tree)).not.toContain(i18n.t('scan.instruction'))
    await press(tree, 'scan.enter')
    expect(tree.root.findByType(TextInput).props).toMatchObject({
      placeholder: i18n.t('receiptCheck.screenTitle'),
      accessibilityLabel: i18n.t('receiptCheck.screenTitle'),
    })
  })

  test.each(ways.flatMap(way => PAYABLE.map(([name, text, kind]) => [name, way, text, kind] as const)))(
    '%s by %s goes nowhere, and says it is no receipt',
    async (_name, way, text, kind) => {
      jest.mocked(sparkClassify).mockResolvedValue(kind)
      const tree = await render()
      await WAYS[way]!(tree, text)
      expect(left()).toEqual([])
      expect(sparkClassify).not.toHaveBeenCalled()
      expect(texts(tree)).toContain(i18n.t('receiptCheck.notReceipt'))
    },
  )

  test.each([
    ['an on-chain', mempoolTxUrl(TXID)],
    ['a token', sparkscanTxUrl(TXID)],
  ])('the link of %s receipt says where to look, and is not opened', async (_name, url) => {
    const tree = await render()
    await frame(tree, url)
    expect(left()).toEqual([])
    expect(texts(tree)).toContain(i18n.t('receiptCheck.otherKind'))
    expect(texts(tree)).not.toContain(i18n.t('receiptCheck.notReceipt'))
  })

  test.each([
    ['first', [mempoolTxUrl(TXID), INVOICE]],
    ['last', [INVOICE, mempoolTxUrl(TXID)]],
  ])('an on-chain receipt beside another code gives its own reason, standing %s', async (_name, values) => {
    const tree = await render()
    await frame(tree, ...values)
    expect(left()).toEqual([])
    expect(texts(tree)).toContain(i18n.t('receiptCheck.otherKind'))
  })

  test('the camera reads on after a refused code', async () => {
    const tree = await render()
    await frame(tree, INVOICE)
    await frame(tree, LINK)
    expect(left()).toEqual([CHECK])
  })
})

describe('without the mode, everything else goes where it went', () => {
  const picked = expect.any(Number)
  test.each([
    ...PAYABLE.filter(([, , kind]) => kind !== 'lnurlWithdraw' && kind !== 'lnurlAuth').map(
      ([name, text, kind]) => [name, text, kind, ['Send', { destination: text, picked }]] as const,
    ),
    ['a voucher', 'lnurl1wd', 'lnurlWithdraw', ['Redeem', { destination: 'lnurl1wd' }]],
    ['a sign-in', 'lnurl1auth', 'lnurlAuth', ['Login', { destination: 'lnurl1auth' }]],
  ] as const)('%s', async (_name, text, kind, goes) => {
    jest.mocked(sparkClassify).mockResolvedValue(kind)
    const tree = await render()
    expect(texts(tree)).toContain(i18n.t('scan.instruction'))
    await frame(tree, text)
    expect(sparkClassify).toHaveBeenCalledWith(text)
    expect(left()).toEqual([goes])
  })

  test('the link of an on-chain receipt is a code the app does not know', async () => {
    jest.mocked(sparkClassify).mockResolvedValue('other')
    const tree = await render()
    await frame(tree, mempoolTxUrl(TXID))
    expect(left()).toEqual([])
    expect(texts(tree)).toContain(i18n.t('errors.invalidInput'))
  })

  test('two payable codes in one frame still go by the first', async () => {
    const tree = await render()
    await frame(tree, INVOICE, mempoolTxUrl(TXID))
    expect(sparkClassify).toHaveBeenCalledWith(INVOICE)
  })
})

// A receipt is not what these screens asked for, and each still takes the first code of the frame.
test.each([
  ['token', 'errors.invalidInput'],
  ['wallet', 'errors.invalidInput'],
  ['spark', 'scan.notSpark'],
])('the mode %s refuses a receipt in its own words', async (mode, line) => {
  mockParams = { mode, domain: 'padaria.com' }
  const tree = await render()
  await frame(tree, LINK, OTHER)
  expect(left()).toEqual([])
  expect(sparkClassify).not.toHaveBeenCalled()
  expect(texts(tree)).toContain(i18n.t(line))
  expect(texts(tree)).not.toContain(i18n.t('receiptCheck.several'))
})

test('beside two receipts, a wallet key is still the first code of its mode', async () => {
  mockParams = { mode: 'wallet', domain: 'padaria.com' }
  const key = `02${'21'.repeat(32)}`
  const tree = await render()
  await frame(tree, `voltz:wallet:${key}`, LINK, OTHER)
  expect(left()).toEqual([['AuthorizeWallet', { domain: 'padaria.com', scanned: key }]])
})
