import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { PermissionsAndroid, Text } from 'react-native'
import RNFS from 'react-native-fs'
import { AuthorizationStatus, hasPermission } from '@react-native-firebase/messaging'
import i18n from '../src/i18n'
import { ReceiveSpark } from '../src/screens/ReceiveSpark'
import { sparkEnsureLnAddress } from '../src/wallet/spark'
import { noteSparkNoticeCardShown, sparkNoticeCardDue } from '../src/wallet/sparkWatch'

// The card on Receive that points to the Spark notice: once per wallet, only once the system shows this
// app's notifications, and only to a wallet whose notice is off. The real pushToken runs here, over the
// Firebase and file mocks; the record of the card is sparkWatch's, replaced so a case sets it.

jest.mock('../src/config', () => ({
  ...jest.requireActual('../src/config'),
  getBreezLnurlDomain: jest.fn(() => 'lnurl.usevoltz.app'),
}))

jest.mock('../src/wallet/spark', () => ({
  sparkReceive: jest.fn(async () => ({ destination: 'spark1testaddr', feeSat: 0 })),
  sparkGetFiatRates: jest.fn(async () => ({})),
  sparkEnsureLnAddress: jest.fn(),
  sparkGetWalletInfo: jest.fn(async () => ({ sync: 'synced', balanceSat: 0, tokens: [] })),
  sparkCheckLnAddress: jest.fn(async () => true),
  sparkRegisterLnAddress: jest.fn(),
  sparkDeleteLnAddress: jest.fn(async () => undefined),
  sparkListFiatCurrencies: jest.fn(async () => []),
  sparkGetIdentityPubkey: jest.fn(async () => '02'.padEnd(66, 'a')),
  sparkConnectedIdentity: jest.fn(async () => ({ walletId: 'primary', pubkey: '02'.padEnd(66, 'a') })),
  sparkSignMessage: jest.fn(async () => 'deadbeef'),
  sparkWebhookSession: jest.fn(() => ({
    list: async () => [],
    register: async () => 'hook-1',
    unregister: async () => undefined,
  })),
}))
const mockNavigate = jest.fn()
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ setOptions: jest.fn(), navigate: mockNavigate }),
  useRoute: () => ({ params: {} }),
}))
jest.mock('../src/wallet/sparkWatch', () => ({
  ...jest.requireActual('../src/wallet/sparkWatch'),
  keepSparkWatch: jest.fn(async () => false),
  settleSparkNotice: jest.fn(async () => undefined),
  sendSparkWatchForgets: jest.fn(async () => undefined),
  sparkNoticeCardDue: jest.fn(async () => true),
  noteSparkNoticeCardShown: jest.fn(async () => undefined),
}))
jest.mock('../src/wallet/identitySigner', () => ({
  ...jest.requireActual('../src/wallet/identitySigner'),
  walletSigner: jest.fn(async () => ({ walletId: 'primary', pubkey: '02'.padEnd(66, 'a'), sign: jest.fn() })),
}))

const ADDRESS = { username: 'satoshi', address: 'satoshi@lnurl.usevoltz.app', lnurl: 'lnurl1abc' }

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await ReactTestRenderer.act(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    })
  }
}

let mounted: ReactTestRenderer.ReactTestRenderer | null = null
afterEach(() => {
  ReactTestRenderer.act(() => {
    mounted?.unmount()
  })
  mounted = null
})

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<ReceiveSpark />)
  })
  mounted = tree
  await flush()
  return tree
}

function texts(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType(Text).flatMap(node => {
    const children = node.props.children
    return (Array.isArray(children) ? children : [children]).filter(
      (child): child is string => typeof child === 'string',
    )
  })
}

const sparkCard = (tree: ReactTestRenderer.ReactTestRenderer) => texts(tree).includes(i18n.t('receive.sparkNoticeTitle'))
const pushCard = (tree: ReactTestRenderer.ReactTestRenderer) => texts(tree).includes(i18n.t('receive.pushPromptTitle'))

async function press(tree: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const target = tree.root
    .findAll(n => typeof n.props.onPress === 'function')
    .find(n => n.findAllByType(Text).some(txt => txt.props.children === label))
  if (!target) {
    throw new Error(`not found: ${label}`)
  }
  await ReactTestRenderer.act(async () => {
    target.props.onPress()
  })
  await flush()
}

let fetchMock: jest.Mock
beforeEach(() => {
  jest.clearAllMocks()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  ;(PermissionsAndroid.request as unknown as jest.Mock) = jest.fn(async () => 'granted')
  jest.mocked(sparkEnsureLnAddress).mockResolvedValue(ADDRESS)
  // A fresh install that has not answered, which the Firebase mock answers by default.
  jest.mocked(hasPermission).mockReset().mockResolvedValue(AuthorizationStatus.NOT_DETERMINED)
  // The gateway's answers: a registration carries the webhook id the provider posts to, 22 base64url
  // characters, and a forget answers alike whatever it matched.
  fetchMock = jest.fn(async (url: string) => ({
    ok: true,
    status: 200,
    json: async () => (url.endsWith('/api/device') ? { registered: true, webhookId: 'AbCdEfGhIjKlMnOpQrSt_-' } : {}),
  }))
  global.fetch = fetchMock as unknown as typeof fetch
})

// The card belongs to Receive's Spark option, so each case moves there through More options.
async function toSpark(tree: ReactTestRenderer.ReactTestRenderer): Promise<void> {
  await press(tree, i18n.t('receive.moreOptions'))
  await press(tree, i18n.t('receive.optionSpark'))
}

const due = jest.mocked(sparkNoticeCardDue)
const noted = jest.mocked(noteSparkNoticeCardShown)

test('with notifications allowed and the notice off, the card shows once and is recorded as shown', async () => {
  jest.mocked(hasPermission).mockResolvedValue(AuthorizationStatus.AUTHORIZED)
  const tree = await render()
  // Not on Lightning, where Receive opens.
  expect(sparkCard(tree)).toBe(false)
  expect(noted).not.toHaveBeenCalled()
  await toSpark(tree)
  expect(sparkCard(tree)).toBe(true)
  expect(texts(tree)).toEqual(expect.arrayContaining([i18n.t('receive.sparkNoticeBody'), i18n.t('receive.sparkNoticeSee')]))
  expect(due).toHaveBeenCalledWith('primary', expect.objectContaining({ walletId: 'primary' }))
  expect(noted).toHaveBeenCalledWith('primary')
})

test('See opens Notifications', async () => {
  jest.mocked(hasPermission).mockResolvedValue(AuthorizationStatus.AUTHORIZED)
  const tree = await render()
  await toSpark(tree)
  await press(tree, i18n.t('receive.sparkNoticeSee'))
  expect(mockNavigate).toHaveBeenCalledWith('NotificationSettings')
})

test('Not now puts it away', async () => {
  jest.mocked(hasPermission).mockResolvedValue(AuthorizationStatus.AUTHORIZED)
  const tree = await render()
  await toSpark(tree)
  await press(tree, i18n.t('receive.sparkNoticeLater'))
  expect(sparkCard(tree)).toBe(false)
  expect(mockNavigate).not.toHaveBeenCalled()
})

test('a wallet whose card was shown, or whose notice is not off, sees none', async () => {
  jest.mocked(hasPermission).mockResolvedValue(AuthorizationStatus.AUTHORIZED)
  due.mockResolvedValueOnce(false)
  const tree = await render()
  await toSpark(tree)
  expect(sparkCard(tree)).toBe(false)
  expect(noted).not.toHaveBeenCalled()
})

test('while the notifications card is due the Spark card waits, so the screen carries one bell', async () => {
  const tree = await render()
  expect(pushCard(tree)).toBe(true)
  expect(sparkCard(tree)).toBe(false)
  expect(due).not.toHaveBeenCalled()
})

test('with notifications refused there is no card and nothing is recorded', async () => {
  jest.mocked(hasPermission).mockResolvedValue(AuthorizationStatus.DENIED)
  const tree = await render()
  await toSpark(tree)
  expect(sparkCard(tree)).toBe(false)
  expect(pushCard(tree)).toBe(false)
  expect(due).not.toHaveBeenCalled()
  expect(noted).not.toHaveBeenCalled()
})
