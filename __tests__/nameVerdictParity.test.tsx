import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Keyboard, Text, TextInput } from 'react-native'
import Clipboard from '@react-native-clipboard/clipboard'
import i18n from '../src/i18n'
import { ContactsScreen } from '../src/screens/ContactsScreen'
import { SendSpark } from '../src/screens/SendSpark'
import {
  sparkAddContact,
  sparkInspectDestination,
  sparkListContacts,
  sparkParseLnurlPay,
  sparkPrepareSend,
  sparkSubscribeToPayments,
  type SparkDestinationInfo,
} from '../src/wallet/spark'

// Contacts and Send read a name through the same sparkInspectDestination, so one answer of it drives
// both screens here, with the real lnaddress.ts deciding Contacts' verdict and the real Send its own.

let mockRouteParams: { destination?: string; picked?: number } = {}

jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return {
    useDollarMode: () => false,
    useAccent: () => ({ accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }),
  }
})
jest.mock('../src/wallet/wallet', () => ({
  onActiveWalletChanged: () => () => undefined,
}))
jest.mock('../src/wallet/spark', () => ({
  sparkConnectedWalletId: () => 'w_test',
  onSparkConnected: (cb: () => void) => {
    cb()
    return () => undefined
  },
  onSparkSynced: () => () => undefined,
  sparkSyncWaitLeftMs: () => 0,
  sparkSyncState: jest.fn(() => 'synced'),
  sparkClassify: jest.fn(),
  sparkListContacts: jest.fn(),
  sparkListHistory: jest.fn(async () => []),
  sparkNotesWalletId: jest.fn(async () => 'w1'),
  sparkAddContact: jest.fn(),
  sparkUpdateContact: jest.fn(),
  sparkDeleteContact: jest.fn(),
  sparkSubscribeToPayments: jest.fn(),
  sparkInspectDestination: jest.fn(),
  sparkPrepareSend: jest.fn(),
  sparkPrepareCrossChainSend: jest.fn(),
  sparkDiscardSendQuote: jest.fn(),
  sparkConfirmSend: jest.fn(),
  sparkSendTakesKey: jest.fn(() => false),
  sparkConfirmSendHeld: jest.fn(),
  sparkRetryHeldSend: jest.fn(),
  sparkDropHeldSend: jest.fn(),
  sparkParseLnurlPay: jest.fn(),
  sparkPrepareLnurlPay: jest.fn(),
  sparkConfirmLnurlPay: jest.fn(),
  sparkFollowSend: jest.fn(),
  sparkSentRail: jest.fn(() => undefined),
  sparkGetWalletInfo: jest.fn(async () => ({ sync: 'synced', balanceSat: 500_000, tokens: [] })),
  sparkGetFiatRates: jest.fn(async () => ({})),
  sparkGetStableBalance: jest.fn(async () => false),
  sparkListFiatCurrencies: jest.fn(async () => []),
}))
jest.mock('../src/wallet/nfc', () => ({
  nfcState: jest.fn(async () => 'unsupported'),
  openNfcSettings: jest.fn(async () => true),
  readNfcDestination: jest.fn(),
  cancelNfcRead: jest.fn(),
}))
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, []),
  useNavigation: () => ({
    goBack: jest.fn(),
    navigate: jest.fn(),
    popTo: jest.fn(),
    replace: jest.fn(),
    setOptions: jest.fn(),
    setParams: jest.fn(),
  }),
  useRoute: () => ({ params: mockRouteParams }),
  usePreventRemove: () => undefined,
}))

const NAME = 'matt@twelve.cash'
const inspect = jest.mocked(sparkInspectDestination)

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await ReactTestRenderer.act(async () => {
      await Promise.resolve()
    })
  }
}

function texts(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType(Text).flatMap(node => {
    const children = node.props.children
    return (Array.isArray(children) ? children : [children]).filter(
      (child): child is string => typeof child === 'string',
    )
  })
}

async function press(tree: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const button = tree.root
    .findAll(node => typeof node.props.onPress === 'function')
    .find(node => node.findAllByType(Text).some(text => text.props.children === label))
  if (!button) {
    throw new Error(`no button named ${label}`)
  }
  await ReactTestRenderer.act(async () => {
    button.props.onPress()
  })
}

// Every line either screen says a destination with, so a verdict is the lines of that set on screen.
const VERDICTS = [
  'send.nameTimedOut',
  'send.nameOffersOnly',
  'send.nameUnpayable',
  'send.nameUnverified',
  'send.stillConnecting',
  'send.reviewFailed',
  'contacts.addressNotFound',
  'contacts.addressUnreachable',
  'errors.offline',
  'errors.invalidInput',
].map(key => i18n.t(key))
const verdict = (tree: ReactTestRenderer.ReactTestRenderer) => texts(tree).filter(line => VERDICTS.includes(line))

async function sendTo(name: string, elapse = 0): Promise<ReactTestRenderer.ReactTestRenderer> {
  mockRouteParams = { destination: name, picked: 1 }
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<SendSpark />)
  })
  await ReactTestRenderer.act(async () => {
    await jest.advanceTimersByTimeAsync(elapse)
  })
  await settle()
  return tree
}

async function saveContact(name: string, elapse = 0): Promise<ReactTestRenderer.ReactTestRenderer> {
  mockRouteParams = {}
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<ContactsScreen />)
  })
  await settle()
  await press(tree, 'Add contact')
  await ReactTestRenderer.act(async () => {
    tree.root.findAllByType(TextInput)[0].props.onChangeText('Matt')
  })
  await ReactTestRenderer.act(async () => {
    tree.root.findAllByType(TextInput)[1].props.onChangeText(name)
  })
  await press(tree, 'Save')
  await ReactTestRenderer.act(async () => {
    await jest.advanceTimersByTimeAsync(elapse)
  })
  await settle()
  return tree
}

const realFetch = global.fetch
const fetching = jest.fn()

beforeEach(() => {
  jest.clearAllMocks()
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'Date'] })
  inspect.mockReset()
  jest.mocked(sparkListContacts).mockResolvedValue([])
  jest.mocked(sparkSubscribeToPayments).mockResolvedValue(() => undefined)
  jest.mocked(sparkAddContact).mockResolvedValue({ id: 'c1', name: 'Matt', address: NAME })
  jest.mocked(sparkParseLnurlPay).mockResolvedValue({
    handle: 'lnurl-1',
    minSat: 1,
    maxSat: 100_000,
    commentAllowed: 0,
    payee: NAME,
  })
  jest.mocked(Clipboard.getString).mockResolvedValue('')
  jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined)
  fetching.mockReset()
  fetching.mockResolvedValue({ status: 404 })
  global.fetch = fetching as unknown as typeof fetch
})

afterEach(() => {
  jest.useRealTimers()
  global.fetch = realFetch
})

// A name refused by Send is refused by Contacts in the same words, and neither saves nor prepares (C1).
test.each([
  [{ kind: 'timedOut' }, 'send.nameTimedOut'],
  [{ kind: 'offerOnly', bip353Name: NAME }, 'send.nameOffersOnly'],
  [{ kind: 'nameUnpayable', bip353Name: NAME }, 'send.nameUnpayable'],
  [{ kind: 'nameUnverified' }, 'send.nameUnverified'],
] as const)('a name read as %j gets one verdict from Send and Contacts', async (answer, key) => {
  inspect.mockResolvedValue(answer as SparkDestinationInfo)

  const send = await sendTo(NAME)
  const contacts = await saveContact(NAME)

  expect(verdict(send)).toEqual([i18n.t(key)])
  expect(verdict(contacts)).toEqual(verdict(send))
  expect(sparkPrepareSend).not.toHaveBeenCalled()
  expect(sparkAddContact).not.toHaveBeenCalled()
})

// The name read keeps one limit, so a name that answers after five seconds and inside it is one Send
// goes on to pay and Contacts saves.
test('a name read that answers inside its limit is taken by both', async () => {
  inspect.mockImplementation(
    () => new Promise(resolve => setTimeout(() => resolve({ kind: 'lightningAddress' }), 7_000)),
  )

  const send = await sendTo(NAME, 7_000)
  const contacts = await saveContact(NAME, 7_000)

  expect(verdict(send)).toEqual([])
  expect(sparkParseLnurlPay).toHaveBeenCalledWith(NAME)
  expect(verdict(contacts)).toEqual([])
  expect(sparkAddContact).toHaveBeenCalledWith('Matt', NAME)
})
