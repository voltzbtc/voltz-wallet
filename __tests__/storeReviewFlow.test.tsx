import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AppState, Text } from 'react-native'
import RNFS from 'react-native-fs'
import { RootNavigator } from '../src/navigation/RootNavigator'
import { UnderLock } from '../src/components/UnderLock'
import { Sheet } from '../src/components/Sheet'
import { ReceivedOverlay } from '../src/components/ReceivedOverlay'
import { __resetStoreReviewForTests } from '../src/wallet/storeReview'
import { REVIEW_SETTLE_MS } from '../src/hooks/useStoreReview'
import { holdDeeplinks, settleDeeplinkHold } from '../src/wallet/deeplink'
import { notePendingSend } from '../src/wallet/pendingSends'
import type { ReceiveUpdate } from '../src/wallet/spark'

// The whole path from an SDK receive to the store's card: the real RootNavigator, ReceivedOverlayHost,
// UnderLock, Sheet and storeReview. The container renders nothing, and the ref answers the route the
// test puts in front, in the shape the real navigators give (homeInFront.test.tsx holds that shape),
// with the leave from Receive landing on Home.

const { reviewStore } = jest.requireMock('../specs/NativeVoltzReview') as {
  reviewStore: {
    prepares: number
    calls: number
    fails: (code: string) => void
    whilePreparing: (run: () => void | Promise<void>) => void
  }
}

// The real overlay animates through worklets that do not run under Jest (jest.setup.js draws it as
// nothing). This one is what it is to the ask: a Modal that registers through useCloseOnLock while
// visible and closes when the lock lands, as ReceivedOverlay does.
jest.mock('../src/components/ReceivedOverlay', () => {
  const react = require('react')
  const rn = require('react-native')
  const { useCloseOnLock } = require('../src/components/UnderLock')
  return {
    ReceivedOverlay: ({ visible, onDone }: { visible: boolean; onDone: () => void }) => {
      const locked = useCloseOnLock(visible, onDone)
      return react.createElement(rn.Modal, { visible: visible && !locked, transparent: true }, null)
    },
  }
})

const mockNav = { route: 'Home', drawerOpen: false }

function mockStateOf(route: string, drawerOpen: boolean): unknown {
  const main = {
    name: 'Main',
    state: {
      index: 0,
      routes: [
        {
          name: 'Tabs',
          state: { index: route === 'History' ? 0 : 1, routes: [{ name: 'History' }, { name: 'Home' }] },
        },
      ],
      history: drawerOpen ? [{ type: 'route' }, { type: 'drawer', status: 'open' }] : [{ type: 'route' }],
      default: 'closed',
    },
  }
  return route === 'Home' || route === 'History'
    ? { index: 0, routes: [main] }
    : { index: 1, routes: [main, { name: route }] }
}

const mockRef = {
  isReady: () => true,
  getCurrentRoute: () => ({ name: mockNav.route }),
  getRootState: () => mockStateOf(mockNav.route, mockNav.drawerOpen),
  dispatch: (action: { type: string }) => {
    if (action.type === 'POP_TO') {
      mockNav.route = 'Home'
    }
  },
  navigate: jest.fn(),
}
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigationContainerRef: () => mockRef,
  NavigationContainer: () => null,
}))

const mockSpark = {
  wallet: 'w_a' as string | null,
  spending: false,
  connects: [] as Array<() => void>,
  show: null as ((update: ReceiveUpdate, walletId?: string | null) => void) | null,
}
jest.mock('../src/wallet/spark', () => ({
  ...jest.requireActual('../src/wallet/spark'),
  onSparkConnected: (cb: () => void) => {
    mockSpark.connects.push(cb)
    return () => {
      mockSpark.connects = mockSpark.connects.filter(c => c !== cb)
    }
  },
  sparkSubscribeToReceives: async (show: (update: ReceiveUpdate, walletId?: string | null) => void) => {
    mockSpark.show = show
    return () => undefined
  },
  sparkGetFiatRates: async () => ({}),
  sparkGetPayment: jest.fn(),
  sparkListFiatCurrencies: async () => [],
  sparkConnectedWalletId: () => mockSpark.wallet,
  sparkSpendInFlight: () => mockSpark.spending,
}))

const setAppState = (state: string): void => {
  Object.defineProperty(AppState, 'currentState', { configurable: true, writable: true, value: state })
}

const listWallets = (ids: string[], active: string): Promise<void> =>
  RNFS.writeFile(
    `${RNFS.DocumentDirectoryPath}/wallets.json`,
    JSON.stringify({ active, wallets: ids.map(id => ({ id, fingerprint: `fp-${id}` })) }),
    'utf8',
  )

function OpenSheet(): React.JSX.Element {
  return (
    <Sheet visible onClose={() => undefined} closeLabel="close">
      <Text>sheet</Text>
    </Sheet>
  )
}

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await ReactTestRenderer.act(async () => {
      await jest.advanceTimersByTimeAsync(1)
    })
  }
}

// The decision waits for the tap's interactions to end and for the settle delay, so the ask is never
// the direct result of the tap that closed the overlay.
async function afterSettleDelay(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    await jest.advanceTimersByTimeAsync(REVIEW_SETTLE_MS + 100)
  })
  await settle()
}

let tree: ReactTestRenderer.ReactTestRenderer | null = null

async function mount(options: { locked?: boolean; sheet?: boolean } = {}): Promise<void> {
  const draw = (locked: boolean, sheet: boolean) => (
    <UnderLock locked={locked}>
      <RootNavigator />
      {sheet ? <OpenSheet /> : null}
    </UnderLock>
  )
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(draw(options.locked ?? false, options.sheet ?? false))
  })
  await ReactTestRenderer.act(async () => {
    mockSpark.connects.forEach(cb => cb())
  })
  await settle()
  expect(mockSpark.show).not.toBeNull()
}

async function redraw(options: { locked?: boolean; sheet?: boolean }): Promise<void> {
  await ReactTestRenderer.act(async () => {
    tree!.update(
      <UnderLock locked={options.locked ?? false}>
        <RootNavigator />
        {options.sheet ? <OpenSheet /> : null}
      </UnderLock>,
    )
  })
  await settle()
}

let payments = 0
// The wallet the receive's own subscription reports, when a test wants it to differ from the connected one.
let receiveWallet: string | null = null
async function receive(stage: ReceiveUpdate['stage'] = 'received'): Promise<void> {
  payments += 1
  await ReactTestRenderer.act(async () => {
    mockSpark.show!({ id: `pay-${payments}`, stage, sat: 2100 }, receiveWallet ?? mockSpark.wallet)
  })
  await settle()
}

const overlayUp = (): boolean => tree!.root.findAllByType(ReceivedOverlay).length > 0

async function closeOverlay(): Promise<void> {
  const overlay = tree!.root.findByType(ReceivedOverlay)
  await ReactTestRenderer.act(async () => {
    overlay.props.onDone()
  })
  await settle()
  await afterSettleDelay()
}

beforeEach(async () => {
  jest.useFakeTimers()
  receiveWallet = null
  settleDeeplinkHold(false)
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  __resetStoreReviewForTests()
  mockNav.route = 'Home'
  mockNav.drawerOpen = false
  mockSpark.wallet = 'w_a'
  mockSpark.spending = false
  mockSpark.connects = []
  mockSpark.show = null
  setAppState('active')
  await listWallets(['w_a', 'w_b'], 'w_a')
})

afterEach(async () => {
  jest.restoreAllMocks()
  jest.useRealTimers()
  if (tree) {
    await ReactTestRenderer.act(async () => tree!.unmount())
    tree = null
  }
})

test('asks once, on Home, after the overlay of a completed receive closes, and never again', async () => {
  await mount()

  await receive()
  expect(overlayUp()).toBe(true)
  expect(reviewStore.calls).toBe(0)
  await closeOverlay()
  expect(reviewStore.calls).toBe(1)

  await receive()
  await closeOverlay()
  expect(reviewStore.calls).toBe(1)
})

test('asks after the close leaves Receive for Home', async () => {
  mockNav.route = 'Receive'
  await mount()

  await receive()
  await closeOverlay()

  expect(mockNav.route).toBe('Home')
  expect(reviewStore.calls).toBe(1)
})

test('a receive that lands during a send asks nothing, and the next one on Home asks', async () => {
  mockNav.route = 'Send'
  await mount()

  await receive()
  await closeOverlay()
  expect(reviewStore.calls).toBe(0)

  // Back on Home with nothing new announced, nothing asks.
  mockNav.route = 'Home'
  await redraw({})
  expect(reviewStore.calls).toBe(0)

  await receive()
  await closeOverlay()
  expect(reviewStore.calls).toBe(1)
})

test.each([
  ['Send opens', () => (mockNav.route = 'Send')],
  ['Scan opens', () => (mockNav.route = 'Scan')],
  ['a send starts', () => (mockSpark.spending = true)],
  ['the drawer opens', () => (mockNav.drawerOpen = true)],
])('launches nothing when %s during the store\'s round trip, and the next receive asks', async (_, change) => {
  await mount()
  reviewStore.whilePreparing(() => {
    change()
  })

  await receive()
  await closeOverlay()
  expect(reviewStore.prepares).toBe(1)
  expect(reviewStore.calls).toBe(0)

  reviewStore.whilePreparing(() => undefined)
  mockNav.route = 'Home'
  mockNav.drawerOpen = false
  mockSpark.spending = false
  await receive()
  await closeOverlay()
  expect(reviewStore.calls).toBe(1)
})

test.each(['Convert', 'Scan', 'Redeem'])('asks nothing with %s in front', async route => {
  mockNav.route = route
  await mount()

  await receive()
  await closeOverlay()

  expect(reviewStore.calls).toBe(0)
})

test('asks nothing while a sheet is open on Home', async () => {
  await mount({ sheet: true })

  await receive()
  await closeOverlay()

  expect(reviewStore.calls).toBe(0)
})

test('asks nothing with the drawer open', async () => {
  mockNav.drawerOpen = true
  await mount()

  await receive()
  await closeOverlay()

  expect(reviewStore.calls).toBe(0)
})

test('asks nothing while a send is in flight, or a send is left pending', async () => {
  await mount()
  mockSpark.spending = true
  await receive()
  await closeOverlay()
  expect(reviewStore.calls).toBe(0)

  mockSpark.spending = false
  await notePendingSend('w_a', 'pay-out')
  await receive()
  await closeOverlay()
  expect(reviewStore.calls).toBe(0)
})

test('asks nothing when the PIN asked again closes the overlay', async () => {
  await mount()
  await receive()
  expect(overlayUp()).toBe(true)

  // The lock closes every Modal through useCloseOnLock, the overlay included.
  await redraw({ locked: true })
  expect(overlayUp()).toBe(false)
  expect(reviewStore.calls).toBe(0)

  await redraw({ locked: false })
  expect(reviewStore.calls).toBe(0)
})

test('asks nothing while the app is away', async () => {
  await mount()
  setAppState('background')

  await receive()
  await closeOverlay()

  expect(reviewStore.calls).toBe(0)
})

test('asks nothing for a pending or a failed receive', async () => {
  await mount()

  await receive('incoming')
  await receive('failed')

  expect(overlayUp()).toBe(false)
  expect(reviewStore.calls).toBe(0)
})

test('asks nothing for a receive on a wallet that is no longer the active one', async () => {
  mockSpark.wallet = 'w_b'
  await mount()

  await receive()
  await closeOverlay()

  expect(reviewStore.calls).toBe(0)
})

test('a store that fails is silent and the wallet is not asked again', async () => {
  const said = [
    jest.spyOn(console, 'warn').mockImplementation(() => undefined),
    jest.spyOn(console, 'error').mockImplementation(() => undefined),
  ]
  reviewStore.fails('play-2')
  await mount()

  await receive()
  await closeOverlay()
  await receive()
  await closeOverlay()

  expect(reviewStore.calls).toBe(1)
  said.forEach(spy => expect(spy).not.toHaveBeenCalled())
})

test('never asks as the direct result of the tap that closes the overlay', async () => {
  await mount()
  await receive()
  const overlay = tree!.root.findByType(ReceivedOverlay)
  await ReactTestRenderer.act(async () => {
    overlay.props.onDone()
  })
  await settle()
  expect(reviewStore.prepares).toBe(0)
  expect(reviewStore.calls).toBe(0)

  await afterSettleDelay()
  expect(reviewStore.calls).toBe(1)
})

test('asks nothing when a sheet opens in the moment between the tap and the ask', async () => {
  await mount()
  await receive()
  const overlay = tree!.root.findByType(ReceivedOverlay)
  await ReactTestRenderer.act(async () => {
    overlay.props.onDone()
  })
  await settle()
  await redraw({ sheet: true })
  await afterSettleDelay()

  expect(reviewStore.prepares).toBe(0)
  expect(reviewStore.calls).toBe(0)
})

test('asks nothing while a return from the background waits for its relock decision', async () => {
  await mount()
  await receive()
  holdDeeplinks()
  await closeOverlay()
  expect(reviewStore.calls).toBe(0)

  settleDeeplinkHold(false)
  await receive()
  await closeOverlay()
  expect(reviewStore.calls).toBe(1)
})

test('takes the wallet from the receive\'s own subscription, not from the connection read at announce', async () => {
  await mount()
  // The connection already reads w_a while the event came on w_b's subscription.
  receiveWallet = 'w_b'
  await receive()
  await closeOverlay()
  expect(reviewStore.calls).toBe(0)

  receiveWallet = null
  await receive()
  await closeOverlay()
  expect(reviewStore.calls).toBe(1)
})
