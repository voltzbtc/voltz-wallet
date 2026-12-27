import React from 'react'
import ReactTestRenderer, { type ReactTestInstance } from 'react-test-renderer'
import { StyleSheet } from 'react-native'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { AssetPickerSheet } from '../src/components/AssetPickerSheet'
import { AppDrawer } from '../src/navigation/AppDrawer'
import { ContactsScreen } from '../src/screens/ContactsScreen'
import { HomeScreen } from '../src/screens/HomeScreen'
import { ReceiveSpark } from '../src/screens/ReceiveSpark'
import { SendSpark } from '../src/screens/SendSpark'
import { layout, space } from '../src/theme'
import {
  clearance,
  COLUMN_CONTENT,
  drawnTexts,
  expectHeld,
  PHONES,
  setSideInsets,
  STEP_CONTENT,
  WIDE,
} from './support/clearance'
import { restoreWindow, setWindow } from './support/window'

// One screen of each kind, drawn whole in the windows the app meets. A phone's window has to keep the
// style it had before any window rule existed, and every other one has to hold its content to a column in
// the middle of what the side insets leave.

const SATS = 21_000
jest.mock('../src/wallet/spark', () => {
  const none = () => () => undefined
  const connected = (cb: () => void) => {
    cb()
    return () => undefined
  }
  return {
    sparkSyncState: () => 'synced',
    sparkSyncWaitLeftMs: () => 0,
    sparkConnectedWalletId: () => 'primary',
    connectedLnurlDomain: () => 'usevoltz.app',
    connectActiveSpark: jest.fn(async () => undefined),
    onSparkSynced: none,
    onSparkRecoverableFunds: none,
    onSparkConnected: connected,
    sparkSubscribeToPayments: jest.fn(async () => () => undefined),
    sparkGetWalletInfo: jest.fn(async () => ({ sync: 'synced', recoverableSat: 0, balanceSat: 21_000, tokens: [] })),
    sparkGetFiatRates: jest.fn(async () => ({ USD: 100_000 })),
    sparkListFiatCurrencies: jest.fn(async () => []),
    sparkGetStableBalance: jest.fn(async () => false),
    sparkListUnclaimedDeposits: jest.fn(async () => []),
    sparkConversionLimits: jest.fn(async () => ({})),
    sparkSendTakesKey: () => false,
    sparkSentRail: () => undefined,
    sparkClassify: jest.fn(async () => 'bolt11'),
    sparkNotesWalletId: jest.fn(async () => 'primary'),
    sparkListHistory: jest.fn(async () => []),
    sparkListContacts: jest.fn(async () =>
      ['Ana', 'Bia', 'Caio'].map((name, i) => ({ id: `c${i}`, name, address: `${name.toLowerCase()}@example.com` })),
    ),
    sparkReadSparkAddress: jest.fn(),
    sparkReceive: jest.fn(async () => ({ destination: 'spark1example', feeSat: 0 })),
    sparkEnsureLnAddress: jest.fn(async () => ({ username: 'ana', address: 'ana@usevoltz.app', lnurl: 'lnurl1abc' })),
    sparkCheckLnAddress: jest.fn(async () => true),
    sparkInAddressTurn: (work: () => Promise<unknown>) => work(),
  }
})
jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return {
    useDollarMode: () => false,
    useAccent: () => ({ accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }),
  }
})
jest.mock('../src/wallet/nfc', () => ({
  nfcState: jest.fn(async () => 'unsupported'),
  openNfcSettings: jest.fn(),
  readNfcDestination: jest.fn(),
  cancelNfcRead: jest.fn(),
}))
jest.mock('../src/wallet/pin', () => ({ hasPin: jest.fn(async () => false) }))
jest.mock('../src/wallet/walletRegistry', () => ({
  ...jest.requireActual('../src/wallet/walletRegistry'),
  getActiveWalletId: jest.fn(async () => 'primary'),
  loadRegistry: jest.fn(async () => ({ active: 'primary', wallets: [] })),
}))
jest.mock('../src/wallet/wallet', () => ({
  ...jest.requireActual('../src/wallet/wallet'),
  getWalletIdentity: jest.fn(async () => ({ fingerprint: '' })),
}))
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: jest.fn(),
    replace: jest.fn(),
    goBack: jest.fn(),
    popTo: jest.fn(),
    setOptions: jest.fn(),
    setParams: jest.fn(),
    isFocused: () => true,
    addListener: () => () => undefined,
  }),
  useRoute: () => ({ params: {} }),
  usePreventRemove: () => undefined,
  // Mounting stands for the focus, since the hook itself needs a container.
  useFocusEffect: (cb: () => void | (() => void)) => jest.requireActual('react').useEffect(cb, [cb]),
}))
jest.mock('../src/navigation/HomeTabs', () => ({ HomeTabs: () => null }))
// The navigator draws the menu in a panel of the style it is given, and the panel starts on the side a
// line starts on.
jest.mock('@react-navigation/drawer', () => {
  const { ScrollView, View } = require('react-native')
  return {
    DrawerContentScrollView: ScrollView,
    createDrawerNavigator: () => ({
      Navigator: ({
        screenOptions,
        drawerContent,
      }: {
        screenOptions: { drawerStyle: object }
        drawerContent: (props: object) => React.ReactNode
      }) => (
        <View testID="menu" style={screenOptions.drawerStyle}>
          {drawerContent({})}
        </View>
      ),
      Screen: () => null,
    }),
  }
})

let tree: ReactTestRenderer.ReactTestRenderer | null = null

async function render(node: React.JSX.Element): Promise<ReactTestInstance> {
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(node)
  })
  for (let i = 0; i < 10; i++) {
    await ReactTestRenderer.act(async () => {
      await Promise.resolve()
    })
  }
  return tree!.root
}

beforeEach(async () => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  await i18n.changeLanguage('en-US')
})

afterEach(() => {
  ReactTestRenderer.act(() => tree?.unmount())
  tree = null
  setSideInsets(0, 0)
  restoreWindow()
})

const nothing = (): void => undefined
const PICKER = (
  <AssetPickerSheet
    visible
    title="Asset"
    items={[
      { assetId: 'bitcoin', ticker: 'BTC', name: 'Bitcoin', subtitle: `${SATS}` },
      { assetId: 'other', ticker: 'USDB', name: 'Dollar', subtitle: '21' },
    ]}
    selectedId="bitcoin"
    searchable
    onSelect={nothing}
    onClose={nothing}
  />
)

const SCREENS: [string, React.JSX.Element, number][] = [
  ['Home', <HomeScreen />, COLUMN_CONTENT],
  ['Send', <SendSpark />, STEP_CONTENT],
  ['Receive', <ReceiveSpark />, STEP_CONTENT],
  ['Contacts', <ContactsScreen />, COLUMN_CONTENT],
  ['a sheet with a list', PICKER, STEP_CONTENT],
]

// What places a container and what it holds. Colours and heights are other suites'.
const PLACES =
  /^(padding|margin|start|end|left|right|width|minWidth|maxWidth|gap|columnGap|flex|align|justify|position|direction)/

// Every container on the way to a line of text, with the style each places it by, in the order drawn.
function containers(root: ReactTestInstance): string[] {
  const placed = (style: unknown): string =>
    Object.entries(StyleSheet.flatten(style as never) ?? {})
      .filter(([key, value]) => PLACES.test(key) && value !== undefined)
      .map(([key, value]) => `${key} ${typeof value === 'object' ? 'animated' : value}`)
      .sort()
      .join(', ')
  const holds = root.findAll(
    node => typeof node.type === 'string' && !['Text', 'TextInput'].includes(node.type) && drawnTexts(node).length > 0,
  )
  return holds.map(node => {
    const content = placed(node.props.contentContainerStyle)
    return `${node.type} ${placed(node.props.style)}${content === '' ? '' : ` (content ${content})`}`
  })
}

describe.each(PHONES)('on a phone, $name', ({ width, height }) => {
  beforeEach(() => setWindow(width, height))

  // The snapshot was written by this same suite over the source from before the window rules, so a line
  // that changes here is a phone that changed.
  test.each([...SCREENS, ['the menu', <AppDrawer />, 0] as const])('%s keeps every container it had', async (_name, node) => {
    expect(containers(await render(node))).toMatchSnapshot()
  })
})

describe.each(WIDE)('in a $width by $height window, $name', window => {
  beforeEach(() => {
    setWindow(window.width, window.height)
    setSideInsets(window.left, window.right)
  })

  test.each(SCREENS)('%s stays in its column and clear of both sides', async (_name, node, content) => {
    expectHeld(await render(node), window, content)
  })

  test('the menu stops at its own width and clears the side it opens from', async () => {
    const root = await render(<AppDrawer />)
    const panel = root.findAll(node => node.props.testID === 'menu' && typeof node.type === 'string')[0]
    const width = StyleSheet.flatten(panel.props.style).width
    expect(width).toBe(layout.drawer + window.left)
    const sides = drawnTexts(root).map(clearance)
    expect(sides.length).toBeGreaterThan(0)
    expect(Math.min(...sides.map(({ start }) => start))).toBeGreaterThanOrEqual(window.left + space.xl)
    expect(Math.min(...sides.map(({ end }) => end))).toBeGreaterThanOrEqual(space.xl)
  })
})
