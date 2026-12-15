import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { StyleSheet, TextInput } from 'react-native'
import RNFS from 'react-native-fs'
import Clipboard from '@react-native-clipboard/clipboard'
import i18n from '../src/i18n'
import { AllowanceNewScreen } from '../src/screens/AllowanceNewScreen'
import { Field } from '../src/components/Field'
import { GradientButton } from '../src/components/GradientButton'
import { UnderLock } from '../src/components/UnderLock'
import { sparkOwnAllowanceAddresses } from '../src/wallet/spark'
import { exitHoldOnSigner } from '../src/wallet/exitHold'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { draftFromParam } from '../src/wallet/allowanceFormat'
import { touch } from '../src/theme'
import { expiryFor } from '../src/wallet/allowance'
import {
  ACCOUNT2_ADDRESS,
  expectFootersPadded,
  OTHER_ADDRESS,
  OTHER_INVOICE,
  OWN_ADDRESS,
  USDB,
  pressText,
  settle,
  texts,
} from './support/allowanceScreens'

// T3, the new authorization's form. Revisar opens the review only once the wallet's own two addresses
// were read (M2); a read that did not answer speaks of the connection, never of a wrong address (M1); an
// exit that begins with the form open holds Revisar.

const mockSynced: (() => void)[] = []
jest.mock('../src/wallet/spark', () => ({
  ...jest.requireActual('../src/wallet/spark'),
  sparkOwnAllowanceAddresses: jest.fn(),
  onSparkConnected: jest.fn(() => () => {}),
  onSparkSynced: jest.fn((cb: () => void) => {
    mockSynced.push(cb)
    return () => mockSynced.splice(mockSynced.indexOf(cb), 1)
  }),
}))
jest.mock('../src/wallet/walletRegistry', () => ({ getActiveWalletId: jest.fn(async () => 'wallet-a') }))
jest.mock('../src/wallet/exitHold', () => ({ exitHoldOnSigner: jest.fn(async () => 'none') }))
jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return {
    useDollarMode: () => false,
    useAccent: () => ({ accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }),
  }
})
const mockNavigate = jest.fn()
const mockRoute: { params: { scanned?: string; picked?: number } | undefined } = { params: undefined }
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
    useRoute: () => mockRoute,
    useFocusEffect: (callback: () => void | (() => void)) => react.useEffect(() => callback(), [callback]),
  }
})

const ownRead = jest.mocked(sparkOwnAllowanceAddresses)
const NOW = Date.UTC(2026, 11, 14, 12, 0, 0)
const OWN_ANSWER = { kind: 'read' as const, addresses: [OWN_ADDRESS, ACCOUNT2_ADDRESS] }

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options).replace(/[  ]/g, ' ')
const REVIEW = () => t('allowance.form.review')

let answerOwn: (answer: Awaited<ReturnType<typeof sparkOwnAllowanceAddresses>>) => void

beforeEach(() => {
  jest.useFakeTimers()
  jest.setSystemTime(NOW)
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  mockRoute.params = undefined
  mockNavigate.mockReset()
  jest.mocked(exitHoldOnSigner).mockReset().mockResolvedValue('none')
  ownRead.mockReset().mockImplementation(
    () =>
      new Promise(resolve => {
        answerOwn = resolve
      }),
  )
})

afterEach(() => {
  jest.useRealTimers()
})

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <UnderLock locked={false}>
        <AllowanceNewScreen />
      </UnderLock>,
    )
  })
  await settle()
  return tree
}

function type(tree: ReactTestRenderer.ReactTestRenderer, label: string, text: string): void {
  const field = tree.root.findAll(node => node.type === Field && node.props.label === label)[0]
  if (!field) {
    throw new Error(`no field ${label}`)
  }
  ReactTestRenderer.act(() => field.props.onChangeText(text))
}

function reviewButton(tree: ReactTestRenderer.ReactTestRenderer) {
  return tree.root.findAll(node => node.type === GradientButton && node.props.label === REVIEW())[0]
}

async function fill(tree: ReactTestRenderer.ReactTestRenderer, who = OTHER_ADDRESS, total = '100'): Promise<void> {
  type(tree, t('allowance.form.who'), who)
  type(tree, t('allowance.form.name'), '  Aluguel ')
  type(tree, t('allowance.form.total'), total)
  await settle()
}

async function answer(value: Awaited<ReturnType<typeof sparkOwnAllowanceAddresses>>): Promise<void> {
  await ReactTestRenderer.act(async () => answerOwn(value))
  await settle()
}

async function pressReview(tree: ReactTestRenderer.ReactTestRenderer): Promise<void> {
  ReactTestRenderer.act(() => pressText(tree, REVIEW()))
  await settle()
}

describe('T3 waits for the own addresses before Revisar', () => {
  test('in flight, Revisar waits and nothing is said under the address (M2)', async () => {
    const tree = await render()
    await fill(tree)
    expect(ownRead).toHaveBeenCalledWith('wallet-a')
    expect(reviewButton(tree).props.disabled).toBe(true)
    expect(texts(tree)).not.toContain(t('allowance.err.offline'))
    expect(texts(tree)).not.toContain(t('allowance.form.err.notSpark'))
    expect(texts(tree)).not.toContain(t('allowance.form.err.own'))
    await pressReview(tree)
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  test('once read, Revisar opens the review with the draft the form reads', async () => {
    const tree = await render()
    await fill(tree)
    await answer(OWN_ANSWER)
    expect(reviewButton(tree).props.disabled).toBe(false)
    await pressReview(tree)
    expect(exitHoldOnSigner).toHaveBeenCalledWith('wallet-a')
    expect(mockNavigate).toHaveBeenCalledTimes(1)
    const [route, params] = mockNavigate.mock.calls[0]
    expect(route).toBe('AllowanceReview')
    const draft = draftFromParam(params.draft)
    expect(draft).toMatchObject({
      spenderAddress: OTHER_ADDRESS,
      name: 'Aluguel',
      maxTotal: USDB(100),
      maxPerPayment: USDB(100),
      expiryTime: expiryFor('days30', NOW),
    })
  })

  test.each([
    ["the main account's", OWN_ADDRESS],
    ["account 2's", ACCOUNT2_ADDRESS],
  ])('%s address is refused as yours once the read answers', async (_label, address) => {
    const tree = await render()
    await fill(tree, address)
    expect(texts(tree)).not.toContain(t('allowance.form.err.own'))
    await answer(OWN_ANSWER)
    expect(texts(tree)).toContain(t('allowance.form.err.own'))
    expect(reviewButton(tree).props.disabled).toBe(true)
  })

  test.each([
    ['failed', { kind: 'failed' as const, cause: new Error('down') }],
    ['unanswered', { kind: 'unanswered' as const }],
    ['discarded', { kind: 'discarded' as const }],
  ])('a %s read speaks of the connection, never of a wrong address (M1)', async (_label, value) => {
    const tree = await render()
    await fill(tree)
    await answer(value)
    expect(texts(tree)).toContain(t('allowance.err.offline'))
    expect(texts(tree)).not.toContain(t('allowance.form.err.notSpark'))
    expect(texts(tree)).not.toContain(t('allowance.form.err.own'))
    expect(reviewButton(tree).props.disabled).toBe(true)
  })

  test('a read that did not answer is made again once the wallet can answer', async () => {
    const tree = await render()
    await fill(tree)
    await answer({ kind: 'unanswered' })
    expect(ownRead).toHaveBeenCalledTimes(1)
    expect(texts(tree)).toContain(t('allowance.err.offline'))
    ReactTestRenderer.act(() => mockSynced.forEach(cb => cb()))
    await settle()
    expect(ownRead).toHaveBeenCalledTimes(2)
    expect(texts(tree)).not.toContain(t('allowance.err.offline'))
    await answer(OWN_ANSWER)
    expect(reviewButton(tree).props.disabled).toBe(false)
  })

  test('a registry that cannot be read reads no wallet and holds Revisar, never the primary (I15)', async () => {
    jest.mocked(getActiveWalletId).mockRejectedValueOnce(new Error('registry unreadable'))
    const tree = await render()
    await fill(tree)
    expect(ownRead).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(t('allowance.err.walletUnread'))
    expect(texts(tree)).not.toContain(t('allowance.err.offline'))
    expect(reviewButton(tree).props.disabled).toBe(true)
    await pressReview(tree)
    expect(exitHoldOnSigner).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  test('an unread registry is asked again once the wallet can answer, and the hold lifts', async () => {
    jest.mocked(getActiveWalletId).mockRejectedValueOnce(new Error('registry unreadable'))
    const tree = await render()
    await fill(tree)
    expect(texts(tree)).toContain(t('allowance.err.walletUnread'))
    ReactTestRenderer.act(() => mockSynced.forEach(cb => cb()))
    await settle()
    expect(ownRead).toHaveBeenCalledWith('wallet-a')
    expect(texts(tree)).not.toContain(t('allowance.err.walletUnread'))
    await answer(OWN_ANSWER)
    expect(reviewButton(tree).props.disabled).toBe(false)
  })

  test('a read that answered is not made again on a sync', async () => {
    await render()
    await answer(OWN_ANSWER)
    ReactTestRenderer.act(() => mockSynced.forEach(cb => cb()))
    await settle()
    expect(ownRead).toHaveBeenCalledTimes(1)
  })
})

describe('T3 says what is wrong with the address and the amounts', () => {
  test('a Spark invoice is a payment request, said at once while the read is out', async () => {
    const tree = await render()
    await fill(tree, OTHER_INVOICE)
    expect(texts(tree)).toContain(t('allowance.form.err.invoice'))
  })

  test('text that is no Spark address asks for one', async () => {
    const tree = await render()
    await fill(tree, 'ana@usevoltz.app')
    await answer(OWN_ANSWER)
    expect(texts(tree)).toContain(t('allowance.form.err.notSpark'))
    expect(reviewButton(tree).props.disabled).toBe(true)
  })

  test('an empty form says nothing yet', async () => {
    const tree = await render()
    await answer(OWN_ANSWER)
    expect(texts(tree)).not.toContain(t('allowance.form.err.notSpark'))
    expect(texts(tree)).not.toContain(t('allowance.form.err.zero'))
    expect(reviewButton(tree).props.disabled).toBe(true)
    expectFootersPadded(tree)
  })

  test('a place past the token decimals and a zero total are refused', async () => {
    const tree = await render()
    await fill(tree, OTHER_ADDRESS, '1.1234567')
    await answer(OWN_ANSWER)
    expect(texts(tree)).toContain(t('allowance.form.err.decimals', { count: 6 }))
    type(tree, t('allowance.form.total'), '0')
    expect(texts(tree)).toContain(t('allowance.form.err.zero'))
    expect(reviewButton(tree).props.disabled).toBe(true)
  })

  test('text that reads as no amount is not valid, and is not called zero', async () => {
    const tree = await render()
    await fill(tree, OTHER_ADDRESS, '1.000,5')
    await answer(OWN_ANSWER)
    expect(texts(tree)).toContain(t('allowance.form.err.invalid'))
    expect(texts(tree)).not.toContain(t('allowance.form.err.zero'))
    expect(reviewButton(tree).props.disabled).toBe(true)
  })

  test.each([
    ['0,1', 100_000n],
    ['1234567,123456', 1_234_567_123_456n],
  ])('a total typed with a comma as %s reaches the review exact, in base units (I6)', async (typed, units) => {
    const tree = await render()
    await fill(tree, OTHER_ADDRESS, typed)
    await answer(OWN_ANSWER)
    expect(reviewButton(tree).props.disabled).toBe(false)
    await pressReview(tree)
    const draft = draftFromParam(mockNavigate.mock.calls[0][1].draft)
    expect(draft.maxTotal).toBe(units)
    expect(draft.maxPerPayment).toBe(units)
  })

  test('the per-charge limit starts equal to the total, and once changed cannot pass it', async () => {
    const tree = await render()
    await fill(tree)
    await answer(OWN_ANSWER)
    expect(texts(tree)).toContain(t('allowance.form.perSame'))
    ReactTestRenderer.act(() => pressText(tree, t('allowance.form.change')))
    type(tree, t('allowance.form.perCharge'), '150')
    expect(texts(tree)).toContain(t('allowance.form.err.perAboveTotal'))
    expect(reviewButton(tree).props.disabled).toBe(true)
    type(tree, t('allowance.form.perCharge'), '10,5')
    expect(reviewButton(tree).props.disabled).toBe(false)
    await pressReview(tree)
    const draft = draftFromParam(mockNavigate.mock.calls[0][1].draft)
    expect(draft.maxPerPayment).toBe(USDB(10.5))
    expect(draft.maxTotal).toBe(USDB(100))
  })

  test('the chosen validity sets the expiry and its date', async () => {
    const tree = await render()
    await fill(tree)
    await answer(OWN_ANSWER)
    ReactTestRenderer.act(() => pressText(tree, t('allowance.form.year1')))
    await pressReview(tree)
    expect(draftFromParam(mockNavigate.mock.calls[0][1].draft).expiryTime).toBe(expiryFor('year1', NOW))
  })
})

describe('T3 fills the address from the camera and the clipboard', () => {
  test('Scan opens the camera in Spark address mode', async () => {
    const tree = await render()
    const scan = tree.root.findAll(node => node.props.label === t('allowance.form.scan') && typeof node.props.onPress === 'function')[0]
    ReactTestRenderer.act(() => scan.props.onPress())
    expect(mockNavigate).toHaveBeenCalledWith('Scan', { mode: 'spark' })
  })

  // The whole address has to be in view to be compared with the one the payee gave, and one line cuts it.
  test('the payee field is the three-line address box, with Paste and Scan inside it', async () => {
    const tree = await render()
    const who = tree.root.findAll(node => node.type === Field && node.props.label === t('allowance.form.who'))[0]
    const input = who.findByType(TextInput)
    expect(input.props.multiline).toBe(true)
    // An address has no second line, so return closes the keyboard instead of typing one.
    expect(input.props.submitBehavior).toBe('blurAndSubmit')
    expect(StyleSheet.flatten(input.props.style)).toMatchObject({ height: touch.multiline, textAlignVertical: 'top' })
    for (const key of ['allowance.form.paste', 'allowance.form.scan']) {
      expect(who.findAll(node => node.props.label === t(key) && typeof node.props.onPress === 'function')).not.toHaveLength(0)
    }
  })

  test('a scanned address lands in the field', async () => {
    mockRoute.params = { scanned: OTHER_ADDRESS, picked: 1 }
    const tree = await render()
    const field = tree.root.findAll(node => node.type === Field && node.props.label === t('allowance.form.who'))[0]
    expect(field.props.value).toBe(OTHER_ADDRESS)
  })

  test('Paste fills the address, and an empty read changes nothing', async () => {
    const tree = await render()
    const paste = () =>
      tree.root.findAll(node => node.props.label === t('allowance.form.paste') && typeof node.props.onPress === 'function')[0]
    const who = () => tree.root.findAll(node => node.type === Field && node.props.label === t('allowance.form.who'))[0]
    type(tree, t('allowance.form.who'), 'typed')
    jest.mocked(Clipboard.getString).mockResolvedValueOnce('')
    await ReactTestRenderer.act(async () => paste().props.onPress())
    expect(who().props.value).toBe('typed')
    jest.mocked(Clipboard.getString).mockResolvedValueOnce(` ${OTHER_ADDRESS}\n`)
    await ReactTestRenderer.act(async () => paste().props.onPress())
    expect(who().props.value).toBe(OTHER_ADDRESS)
  })
})

describe('T3 under an emergency exit', () => {
  test.each(['exit', 'unread'] as const)('an exit hold (%s) found on Revisar holds it and says so', async hold => {
    jest.mocked(exitHoldOnSigner).mockResolvedValue(hold)
    const tree = await render()
    await fill(tree)
    await answer(OWN_ANSWER)
    await pressReview(tree)
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(t('allowance.err.exitHeld'))
    expect(reviewButton(tree).props.disabled).toBe(true)
  })

  test('a failed read of the exit record holds Revisar as an exit does', async () => {
    jest.mocked(exitHoldOnSigner).mockRejectedValue(new Error('unreadable'))
    const tree = await render()
    await fill(tree)
    await answer(OWN_ANSWER)
    await pressReview(tree)
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(t('allowance.err.exitHeld'))
  })
})
