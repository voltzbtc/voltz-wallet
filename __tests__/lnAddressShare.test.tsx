import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AccessibilityInfo, Share, Text } from 'react-native'
import Clipboard from '@react-native-clipboard/clipboard'
import RNFS from 'react-native-fs'
import QRCode from 'react-native-qrcode-svg'
import i18n from '../src/i18n'
import { LnAddressScreen } from '../src/screens/LnAddressScreen'
import { AddressShareSheet } from '../src/components/AddressShareSheet'
import { GradientButton } from '../src/components/GradientButton'
import { MenuRow } from '../src/components/MenuRow'
import { LnAddressSheet } from '../src/components/LnAddressSheet'
import { ReceiveHeldByExit } from '../src/wallet/errors'
import { __setEmergencyExitLiveForTests } from '../src/wallet/emergencyExit'
import { forgetExitPlan, saveExitPlan } from '../src/wallet/exitPlan'
import {
  sparkClaimLnAddressTransfer,
  sparkConnectedWalletId,
  sparkEnsureLnAddress,
  sparkGetLnAddress,
  type SparkLnAddress,
} from '../src/wallet/spark'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { readDomainState, type DomainState } from '../src/wallet/domainTier'
import { reconnectActiveWallet, switchWalletAndConnect } from '../src/wallet/wallet'
import { DomainNoticeCard } from '../src/components/DomainNoticeCard'
import { ConfirmSheet } from '../src/components/ConfirmSheet'
import { WalletPickerSheet } from '../src/components/WalletPickerSheet'
import { planOf } from './support/exitFixtures'

// Share on the lightning address screen offers the address as a card with its code, and as text. It
// shows only the address the screen shows as current, only while no exit holds the wallet, and a
// failure leaves one line and a usable screen.

// Like the real one, a listener hears the connection already live as it subscribes.
const mockConnectListeners = new Set<() => void>()
jest.mock('../src/wallet/spark', () => ({
  sparkConnectedWalletId: jest.fn(() => 'primary'),
  onSparkConnected: (listener: () => void) => {
    mockConnectListeners.add(listener)
    listener()
    return () => {
      mockConnectListeners.delete(listener)
    }
  },
  sparkEnsureLnAddress: jest.fn(async () => null),
  sparkGetLnAddress: jest.fn(async () => null),
  sparkCheckLnAddress: jest.fn(async () => true),
  sparkRegisterLnAddress: jest.fn(),
  sparkDeleteLnAddress: jest.fn(async () => undefined),
  sparkGetIdentityPubkey: jest.fn(async () => `02${'a'.repeat(64)}`),
  sparkSignMessage: jest.fn(async () => 'deadbeef'),
  sparkAuthorizeLnAddressTransfer: jest.fn(),
  sparkClaimLnAddressTransfer: jest.fn(),
}))
jest.mock('../src/wallet/walletRegistry', () => ({
  ...jest.requireActual('../src/wallet/walletRegistry'),
  getActiveWalletId: jest.fn(async () => 'primary'),
}))
jest.mock('../src/config', () => ({
  ...jest.requireActual('../src/config'),
  getBreezLnurlDomain: jest.fn(() => 'usevoltz.app'),
}))
jest.mock('../src/wallet/domainTier', () => ({
  ...jest.requireActual('../src/wallet/domainTier'),
  readDomainState: jest.fn(async () => null),
}))
jest.mock('../src/wallet/wallet', () => ({
  ...jest.requireActual('../src/wallet/wallet'),
  switchWalletAndConnect: jest.fn(async () => undefined),
  reconnectActiveWallet: jest.fn(async () => undefined),
}))
jest.mock('../src/components/WalletPickerSheet', () => ({ WalletPickerSheet: () => null }))
// Each focus effect the screen registers, newest last, so a test can focus the screen again.
const mockFocus: (() => void | (() => void))[] = []
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    useNavigation: () => ({ navigate: jest.fn() }),
    useRoute: () => ({ params: undefined }),
    useFocusEffect: (effect: () => void | (() => void)) => {
      mockFocus.push(effect)
      react.useEffect(effect, [effect])
    },
  }
})

// The card is react-native-svg under Jest, whose toDataURL reaches a native module. This stand-in keeps
// the props it was drawn with and answers toDataURL as the test says.
type CardProps = { address: string; qrValue: string; invite: string }
const mockCards: CardProps[] = []
let mockDraw: (done: (png: string) => void) => void = done => done('iVBORw0KGgo=')
jest.mock('../src/components/AddressCard', () => {
  const react = require('react')
  return {
    AddressCard: react.forwardRef((props: CardProps, ref: unknown) => {
      react.useImperativeHandle(ref, () => ({
        toDataURL: (done: (png: string) => void) => mockDraw(done),
      }))
      mockCards.push(props)
      return null
    }),
  }
})

const ADDR: SparkLnAddress = {
  username: 'satoshi',
  address: 'satoshi@usevoltz.app',
  lnurl: 'lnurl1satoshi',
}
const OTHER: SparkLnAddress = { username: 'hal', address: 'hal@usevoltz.app', lnurl: 'lnurl1hal' }

let mounted: ReactTestRenderer.ReactTestRenderer | null = null

async function flush(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    for (let tick = 0; tick < 4; tick += 1) {
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    }
  })
}

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<LnAddressScreen />)
  })
  await flush()
  mounted = tree
  return tree
}

const shown = (tree: ReactTestRenderer.ReactTestRenderer): string =>
  tree.root
    .findAllByType(Text)
    .flatMap(node => {
      const children = node.props.children
      return (Array.isArray(children) ? children : [children]).filter(
        (child): child is string => typeof child === 'string',
      )
    })
    .join(' ')

const button = (tree: ReactTestRenderer.ReactTestRenderer, label: string) =>
  tree.root.findAllByType(GradientButton).find(node => node.props.label === label)

const sheetCard = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root.findByType(AddressShareSheet).props.card

async function press(tree: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const found = button(tree, label)
  if (!found) {
    throw new Error(`no button ${label}`)
  }
  await ReactTestRenderer.act(async () => found.props.onPress())
  await flush()
}

async function openSheet(tree: ReactTestRenderer.ReactTestRenderer): Promise<void> {
  await press(tree, i18n.t('receive.share'))
  expect(sheetCard(tree)).toEqual({ address: ADDR.address, lnurl: ADDR.lnurl })
}

async function startExit(): Promise<void> {
  await saveExitPlan(planOf({ walletId: 'primary' }))
}

beforeEach(async () => {
  mockFocus.length = 0
  mockCards.length = 0
  mockConnectListeners.clear()
  mockDraw = done => done('iVBORw0KGgo=')
  jest.clearAllMocks()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  __setEmergencyExitLiveForTests(true)
  jest.mocked(sparkEnsureLnAddress).mockResolvedValue(ADDR)
  jest.mocked(getActiveWalletId).mockImplementation(async () => 'primary')
  jest.mocked(sparkConnectedWalletId).mockImplementation(() => 'primary')
  jest.mocked(readDomainState).mockResolvedValue(null)
  jest.mocked(reconnectActiveWallet).mockResolvedValue(undefined)
  jest.mocked(switchWalletAndConnect).mockResolvedValue(undefined)
  await forgetExitPlan('primary')
})

afterEach(() => {
  ReactTestRenderer.act(() => {
    mounted?.unmount()
  })
  mounted = null
  jest.restoreAllMocks()
  __setEmergencyExitLiveForTests(null)
})

describe('Share is offered only beside a current address', () => {
  test('not while the address is being read', async () => {
    jest.mocked(sparkEnsureLnAddress).mockReturnValue(new Promise(() => undefined))
    const tree = await render()
    expect(button(tree, i18n.t('receive.share'))).toBeUndefined()
    expect(sheetCard(tree)).toBeNull()
  })

  test('not when the read failed', async () => {
    jest.mocked(sparkEnsureLnAddress).mockRejectedValue(new Error('offline'))
    const tree = await render()
    expect(button(tree, i18n.t('receive.share'))).toBeUndefined()
  })

  test('not when the wallet has no address', async () => {
    jest.mocked(sparkEnsureLnAddress).mockResolvedValue(null)
    const tree = await render()
    expect(button(tree, i18n.t('receive.share'))).toBeUndefined()
  })

  test('not while the domain status read is in flight, and offered once it answers', async () => {
    let answer: (state: DomainState | null) => void = () => undefined
    jest.mocked(readDomainState).mockReturnValue(new Promise(resolve => (answer = resolve)))
    const tree = await render()
    expect(button(tree, i18n.t('receive.share'))?.props.disabled).toBe(true)
    await ReactTestRenderer.act(async () => button(tree, i18n.t('receive.share'))?.props.onPress())
    await flush()
    expect(sheetCard(tree)).toBeNull()

    await ReactTestRenderer.act(async () => answer(null))
    await flush()
    expect(button(tree, i18n.t('receive.share'))?.props.disabled).toBe(false)
  })

  test('not when the domain status read failed with nothing remembered, since null then says nothing', async () => {
    jest.mocked(readDomainState).mockImplementation(async deps => {
      deps.unanswered?.()
      return null
    })
    const tree = await render()
    expect(button(tree, i18n.t('receive.share'))?.props.disabled).toBe(true)
    await ReactTestRenderer.act(async () => button(tree, i18n.t('receive.share'))?.props.onPress())
    await flush()
    expect(sheetCard(tree)).toBeNull()
  })

  test('beside the address, and the card it opens is that address with the code the screen draws', async () => {
    const tree = await render()
    expect(button(tree, i18n.t('receive.share'))?.props.disabled).toBe(false)
    await openSheet(tree)
    const screenCode = tree.root.findByType(QRCode).props.value
    const drawn = mockCards[mockCards.length - 1]
    expect(drawn.address).toBe(ADDR.address)
    expect(drawn.qrValue).toBe(screenCode)
    expect(drawn.invite).toBe(i18n.t('receive.lnShareInvite'))
  })

  test('a press whose hold read answers after the address moved on draws no card at all', async () => {
    const tree = await render()
    let release: ((id: string) => void) | null = null
    jest.mocked(getActiveWalletId).mockImplementation(
      () =>
        new Promise<string>(resolve => {
          release = resolve
        }),
    )
    const share = button(tree, i18n.t('receive.share'))
    await ReactTestRenderer.act(async () => share?.props.onPress())
    const sheet = tree.root.findByType(LnAddressSheet)
    await ReactTestRenderer.act(async () => sheet.props.onRegistered(OTHER))
    await ReactTestRenderer.act(async () => release?.('primary'))
    await flush()
    expect(sheetCard(tree)).toBeNull()
    expect(mockCards).toEqual([])
  })

  test('the sheet closes when the screen address moves to another name, and never shows the new one', async () => {
    const tree = await render()
    await openSheet(tree)
    const sheet = tree.root.findByType(LnAddressSheet)
    await ReactTestRenderer.act(async () => sheet.props.onRegistered(OTHER))
    await flush()
    expect(sheetCard(tree)).toBeNull()
    expect(mockCards.some(card => card.address === OTHER.address)).toBe(false)
  })
})

describe('an exit holds the card', () => {
  test('a live exit read on focus offers no share and says why', async () => {
    jest.mocked(sparkEnsureLnAddress).mockResolvedValue(ADDR)
    await startExit()
    const tree = await render()
    expect(button(tree, i18n.t('receive.share'))).toBeUndefined()
    expect(shown(tree)).toContain(i18n.t('emergencyExit.receiveHeld'))
  })

  test('the address card is not drawn either while the exit holds the wallet', async () => {
    await startExit()
    const tree = await render()
    expect(tree.root.findAllByType(QRCode)).toHaveLength(0)
  })

  test('while the focus read is in flight Share stays off', async () => {
    await startExit()
    // The plan's reads wait until the test lets them go, since the file's queue holds every later one.
    const waiting: (() => void)[] = []
    const real = RNFS.readFile
    jest.spyOn(RNFS, 'readFile').mockImplementation((path: string, encoding?: string) =>
      path.includes('exit-plan-')
        ? new Promise<string>((resolve, reject) => {
            waiting.push(() => real(path, encoding).then(resolve, reject))
          })
        : real(path, encoding),
    )
    const tree = await render()
    expect(button(tree, i18n.t('receive.share'))?.props.disabled).toBe(true)
    await ReactTestRenderer.act(async () => button(tree, i18n.t('receive.share'))?.props.onPress())
    await flush()
    expect(sheetCard(tree)).toBeNull()
    await ReactTestRenderer.act(async () => waiting.splice(0).forEach(release => release()))
    await flush()
    expect(button(tree, i18n.t('receive.share'))).toBeUndefined()
    expect(shown(tree)).toContain(i18n.t('emergencyExit.receiveHeld'))
  })

  test('an exit that starts after the focus read is read again at the press of Share', async () => {
    const tree = await render()
    await startExit()
    await press(tree, i18n.t('receive.share'))
    expect(sheetCard(tree)).toBeNull()
    expect(shown(tree)).toContain(i18n.t('emergencyExit.receiveHeld'))
  })

  test('and again at the press that sends the card, which then sends nothing', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
    const tree = await render()
    await openSheet(tree)
    await startExit()
    await press(tree, i18n.t('receive.lnShareCard'))
    expect(share).not.toHaveBeenCalled()
    expect(sheetCard(tree)).toBeNull()
    expect(shown(tree)).toContain(i18n.t('emergencyExit.receiveHeld'))
  })

  test('and at the press that sends the text', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
    const tree = await render()
    await openSheet(tree)
    await startExit()
    await press(tree, i18n.t('receive.lnShareText'))
    expect(share).not.toHaveBeenCalled()
  })

  // The exit's own screen opens over this one, so an exit can start while it sits in the stack.
  test('an exit started while the screen sat under another is read on the next focus', async () => {
    const tree = await render()
    expect(button(tree, i18n.t('receive.share'))?.props.disabled).toBe(false)
    await startExit()
    await ReactTestRenderer.act(async () => {
      mockFocus.slice().forEach(effect => effect())
    })
    await flush()
    expect(button(tree, i18n.t('receive.share'))).toBeUndefined()
    expect(tree.root.findAllByType(QRCode)).toHaveLength(0)
    expect(shown(tree)).toContain(i18n.t('emergencyExit.receiveHeld'))
  })

  test('an ensure the exit refused leaves no address and no share', async () => {
    jest.mocked(sparkEnsureLnAddress).mockRejectedValue(new ReceiveHeldByExit('exit'))
    const tree = await render()
    expect(button(tree, i18n.t('receive.share'))).toBeUndefined()
    expect(shown(tree)).toContain(i18n.t('emergencyExit.receiveHeld'))
  })
})

describe('sending', () => {
  const LINK = 'https://www.usevoltz.app/@satoshi'

  test('the card goes out with the address drawn and a text that carries it and its payment link', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
    const tree = await render()
    await openSheet(tree)
    await press(tree, i18n.t('receive.lnShareCard'))
    expect(share).toHaveBeenCalledWith(
      {
        url: expect.stringMatching(/^file:\/\/.*\/share\/voltz-address-.*\.png$/),
        message: i18n.t('receive.lnShareMessageLink', { address: ADDR.address, link: LINK }),
      },
      { subject: i18n.t('receive.lnShareTitle') },
    )
    const message = i18n.t('receive.lnShareMessageLink', { address: ADDR.address, link: LINK })
    expect(message).toContain(ADDR.address)
    expect(message).toContain(LINK)
    expect(shown(tree)).not.toContain(i18n.t('receive.lnShareFailed'))
  })

  test('the text goes out alone, with the payment link', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
    const tree = await render()
    await openSheet(tree)
    await press(tree, i18n.t('receive.lnShareText'))
    expect(share).toHaveBeenCalledWith({
      message: i18n.t('receive.lnShareMessageLink', { address: ADDR.address, link: LINK }),
    })
  })

  // Urdu opens the invitation with the address itself, and it is pasted from its first character.
  test('in Urdu both go out opening with the address, with no unseen character', async () => {
    const digits: SparkLnAddress = { username: '21', address: '21@usevoltz.app', lnurl: 'lnurl1digits' }
    jest.mocked(sparkEnsureLnAddress).mockResolvedValue(digits)
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
    await i18n.changeLanguage('ur')
    try {
      const tree = await render()
      await press(tree, i18n.t('receive.share'))
      await press(tree, i18n.t('receive.lnShareText'))
      await press(tree, i18n.t('receive.lnShareCard'))
      const sent = share.mock.calls.map(([content]) => (content as { message: string }).message)
      expect(sent).toHaveLength(2)
      for (const message of sent) {
        expect(message.startsWith(digits.address)).toBe(true)
        expect(message).not.toMatch(/[\u200E\u200F\u2066-\u2069]/)
      }
      expect(share.mock.calls[1]![1]).toEqual({ subject: expect.not.stringMatching(/[\u200E\u200F\u2066-\u2069]/) })
    } finally {
      await i18n.changeLanguage('en-US')
    }
  })

  // A name on a domain of its own has no page on the site, so its text and its card carry the address alone.
  test.each([
    ['text', 'receive.lnShareText'],
    ['card', 'receive.lnShareCard'],
  ])('a name on another domain goes out as %s with the address alone', async (_kind, label) => {
    const own: SparkLnAddress = { username: 'maria', address: 'maria@padariadoze.com.br', lnurl: 'lnurl1maria' }
    jest.mocked(sparkEnsureLnAddress).mockResolvedValue(own)
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
    const tree = await render()
    await press(tree, i18n.t('receive.share'))
    expect(sheetCard(tree)).toEqual({ address: own.address, lnurl: own.lnurl })
    await press(tree, i18n.t(label))
    expect(share).toHaveBeenCalledTimes(1)
    const sent = share.mock.calls[0][0] as { message: string }
    expect(sent.message).toBe(i18n.t('receive.lnShareMessage', { address: own.address }))
    expect(sent.message).not.toContain('usevoltz.app/@')
  })

  // A linkifier would end the link before the final dot, on another name's page.
  test('a name ending in a dot goes out as text with the address alone', async () => {
    const dotted: SparkLnAddress = { username: 'alice.', address: 'alice.@usevoltz.app', lnurl: 'lnurl1alicedot' }
    jest.mocked(sparkEnsureLnAddress).mockResolvedValue(dotted)
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
    const tree = await render()
    await press(tree, i18n.t('receive.share'))
    await press(tree, i18n.t('receive.lnShareText'))
    expect(share).toHaveBeenCalledWith({ message: i18n.t('receive.lnShareMessage', { address: dotted.address }) })
    expect(JSON.stringify(share.mock.calls)).not.toContain('usevoltz.app/@')
  })

  test('a share that fails says so in one line and leaves both buttons ready', async () => {
    jest.spyOn(Share, 'share').mockRejectedValue(new Error('no presenter'))
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const tree = await render()
    await openSheet(tree)
    await press(tree, i18n.t('receive.lnShareCard'))
    expect(shown(tree)).toContain(i18n.t('receive.lnShareFailed'))
    expect(button(tree, i18n.t('receive.lnShareCard'))?.props.loading).toBe(false)
    expect(button(tree, i18n.t('receive.lnShareCard'))?.props.disabled).toBe(false)
    expect(button(tree, i18n.t('receive.lnShareText'))?.props.disabled).toBe(false)
  })

  test('a card that never finishes drawing fails after a wait rather than spinning on', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] })
    try {
      mockDraw = () => undefined
      const share = jest
        .spyOn(Share, 'share')
        .mockResolvedValue({ action: 'sharedAction' } as never)
      jest.spyOn(console, 'warn').mockImplementation(() => undefined)
      let tree!: ReactTestRenderer.ReactTestRenderer
      await ReactTestRenderer.act(async () => {
        tree = ReactTestRenderer.create(<LnAddressScreen />)
      })
      mounted = tree
      for (let i = 0; i < 6; i += 1) {
        await ReactTestRenderer.act(async () => {
          jest.advanceTimersByTime(1)
          await Promise.resolve()
        })
      }
      const open = button(tree, i18n.t('receive.share'))
      await ReactTestRenderer.act(async () => open?.props.onPress())
      for (let i = 0; i < 6; i += 1) {
        await ReactTestRenderer.act(async () => {
          jest.advanceTimersByTime(1)
          await Promise.resolve()
        })
      }
      const send = button(tree, i18n.t('receive.lnShareCard'))
      await ReactTestRenderer.act(async () => send?.props.onPress())
      for (let i = 0; i < 6; i += 1) {
        await ReactTestRenderer.act(async () => {
          jest.advanceTimersByTime(1)
          await Promise.resolve()
        })
      }
      expect(button(tree, i18n.t('receive.lnShareCard'))?.props.loading).toBe(true)
      await ReactTestRenderer.act(async () => {
        jest.advanceTimersByTime(5_000)
        await Promise.resolve()
      })
      for (let i = 0; i < 6; i += 1) {
        await ReactTestRenderer.act(async () => {
          await Promise.resolve()
        })
      }
      expect(shown(tree)).toContain(i18n.t('receive.lnShareFailed'))
      expect(button(tree, i18n.t('receive.lnShareCard'))?.props.loading).toBe(false)
      expect(share).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  })

  test('a share sends the address the sheet drew, even when the screen read a newer one meanwhile', async () => {
    let answerShare: (() => void) | null = null
    const share = jest.spyOn(Share, 'share').mockImplementation(
      () =>
        new Promise(resolve => {
          answerShare = () => resolve({ action: 'sharedAction' } as never)
        }),
    )
    const tree = await render()
    await openSheet(tree)
    const send = button(tree, i18n.t('receive.lnShareCard'))
    await ReactTestRenderer.act(async () => send?.props.onPress())
    await flush()
    const sheet = tree.root.findByType(LnAddressSheet)
    await ReactTestRenderer.act(async () => sheet.props.onRegistered(OTHER))
    await flush()
    expect(share).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(share.mock.calls[0])).toContain(ADDR.address)
    expect(JSON.stringify(share.mock.calls[0])).not.toContain(OTHER.address)
    await ReactTestRenderer.act(async () => answerShare?.())
  })
})

describe('Share offers only the address last read for the connected wallet', () => {
  const NOW = 1_800_000_000
  const DAY = 86_400
  const FROZEN: SparkLnAddress = {
    username: 'alice',
    address: 'alice@pay.bakery.com.br',
    lnurl: 'lnurl1alicefrozen',
  }
  const SHARED: SparkLnAddress = { username: 'alice', address: 'alice@usevoltz.app', lnurl: 'lnurl1alice' }
  const FROZEN_STATE = {
    host: 'pay.bakery.com.br',
    role: 'owner',
    kind: 'customer',
    expiresAt: NOW - 3 * DAY,
    frozenAt: NOW - 2 * DAY,
    transferSeq: 0,
    serverNow: NOW,
  } as unknown as DomainState

  // Every ensure from here answers when the test says, so a test can look at the screen while it is in
  // flight, and those after it answer the same.
  function heldEnsure(): (addr: SparkLnAddress | null) => void {
    let answer!: (addr: SparkLnAddress | null) => void
    const held = new Promise<SparkLnAddress | null>(resolve => {
      answer = resolve
    })
    jest.mocked(sparkEnsureLnAddress).mockImplementation(() => held)
    return addr => {
      answer(addr)
      jest.mocked(sparkEnsureLnAddress).mockResolvedValue(addr)
    }
  }

  const cardsOf = (addr: SparkLnAddress) => mockCards.filter(drawn => drawn.address === addr.address)

  async function focusAgain(): Promise<void> {
    await ReactTestRenderer.act(async () => {
      mockFocus.slice().forEach(effect => effect())
    })
  }

  async function useSharedDomain(tree: ReactTestRenderer.ReactTestRenderer): Promise<void> {
    await ReactTestRenderer.act(async () => tree.root.findByType(DomainNoticeCard).props.onUseShared())
    const asked = tree.root.findByType(ConfirmSheet).props.request
    expect(asked.title).not.toContain('{{')
    expect(asked.identifier).toBe(true)
    await ReactTestRenderer.act(async () => asked.onConfirm())
  }

  test('a frozen domain moved to the shared one offers the name read on the shared domain, never the frozen one', async () => {
    jest.mocked(sparkEnsureLnAddress).mockResolvedValueOnce(FROZEN)
    jest.mocked(readDomainState).mockResolvedValue(FROZEN_STATE)
    const tree = await render()
    expect(button(tree, i18n.t('receive.share'))).toBeUndefined()
    const answer = heldEnsure()
    await useSharedDomain(tree)
    await flush()
    expect(reconnectActiveWallet).toHaveBeenCalledTimes(1)
    // The notice has gone with the domain and the old address is still drawn, but Share waits.
    expect(button(tree, i18n.t('receive.share'))?.props.disabled).toBe(true)
    await press(tree, i18n.t('receive.share'))
    expect(sheetCard(tree)).toBeNull()
    await ReactTestRenderer.act(async () => answer(SHARED))
    await flush()
    await press(tree, i18n.t('receive.share'))
    expect(sheetCard(tree)).toEqual({ address: SHARED.address, lnurl: SHARED.lnurl })
    expect(cardsOf(FROZEN)).toEqual([])
  })

  test('and when the shared domain answers no name, Share offers nothing', async () => {
    jest.mocked(sparkEnsureLnAddress).mockResolvedValueOnce(FROZEN)
    jest.mocked(readDomainState).mockResolvedValue(FROZEN_STATE)
    const tree = await render()
    jest.mocked(sparkEnsureLnAddress).mockResolvedValueOnce(null)
    await useSharedDomain(tree)
    await flush()
    expect(button(tree, i18n.t('receive.share'))?.props.disabled).toBe(true)
    await press(tree, i18n.t('receive.share'))
    expect(sheetCard(tree)).toBeNull()
    expect(cardsOf(FROZEN)).toEqual([])
  })

  test('a domain move that ended on another wallet offers that wallet name on the next focus, never the previous one', async () => {
    const tree = await render()
    expect(button(tree, i18n.t('receive.share'))?.props.disabled).toBe(false)
    // The move ends on the wallet that now owns the domain (domainMove.ts), active and connected.
    jest.mocked(getActiveWalletId).mockImplementation(async () => 'other')
    jest.mocked(sparkConnectedWalletId).mockImplementation(() => 'other')
    const answer = heldEnsure()
    await focusAgain()
    await flush()
    expect(button(tree, i18n.t('receive.share'))?.props.disabled).toBe(true)
    await press(tree, i18n.t('receive.share'))
    expect(sheetCard(tree)).toBeNull()
    await ReactTestRenderer.act(async () => answer(OTHER))
    await flush()
    await press(tree, i18n.t('receive.share'))
    expect(sheetCard(tree)).toEqual({ address: OTHER.address, lnurl: OTHER.lnurl })
    expect(cardsOf(ADDR)).toEqual([])
  })

  test('and when that wallet has no address yet, Share offers nothing', async () => {
    const tree = await render()
    jest.mocked(getActiveWalletId).mockImplementation(async () => 'other')
    jest.mocked(sparkConnectedWalletId).mockImplementation(() => 'other')
    jest.mocked(sparkEnsureLnAddress).mockResolvedValue(null)
    await focusAgain()
    await flush()
    await press(tree, i18n.t('receive.share'))
    expect(sheetCard(tree)).toBeNull()
    expect(cardsOf(ADDR)).toEqual([])
  })

  test('a reconnect heard while the screen is in front closes the sheet at once and reads the address again', async () => {
    const tree = await render()
    await openSheet(tree)
    const reads = jest.mocked(sparkEnsureLnAddress).mock.calls.length
    const answer = heldEnsure()
    await ReactTestRenderer.act(async () => mockConnectListeners.forEach(listener => listener()))
    await flush()
    expect(sparkEnsureLnAddress).toHaveBeenCalledTimes(reads + 1)
    expect(sheetCard(tree)).toBeNull()
    expect(button(tree, i18n.t('receive.share'))?.props.disabled).toBe(true)
    await ReactTestRenderer.act(async () => answer(ADDR))
    await flush()
    expect(button(tree, i18n.t('receive.share'))?.props.disabled).toBe(false)
  })

  test('subscribing reads nothing twice: the focus read is the one for the connection already live', async () => {
    await render()
    expect(sparkEnsureLnAddress).toHaveBeenCalledTimes(1)
  })

  test('a press refuses a card once another wallet is connected, even before the screen heard of it', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
    const tree = await render()
    await openSheet(tree)
    jest.mocked(sparkConnectedWalletId).mockImplementation(() => 'other')
    await press(tree, i18n.t('receive.lnShareCard'))
    expect(share).not.toHaveBeenCalled()
    expect(sheetCard(tree)).toBeNull()
  })

  test('a press of Share refuses too, and opens no card', async () => {
    const tree = await render()
    jest.mocked(sparkConnectedWalletId).mockImplementation(() => 'other')
    await press(tree, i18n.t('receive.share'))
    expect(sheetCard(tree)).toBeNull()
    expect(mockCards).toEqual([])
  })

  test('a name chosen on the sheet is the one Share offers, and an ensure from before it no longer counts', async () => {
    const answer = heldEnsure()
    const tree = await render()
    await ReactTestRenderer.act(async () => tree.root.findByType(LnAddressSheet).props.onRegistered(OTHER))
    await flush()
    await ReactTestRenderer.act(async () => answer(ADDR))
    await flush()
    await press(tree, i18n.t('receive.share'))
    expect(sheetCard(tree)).toEqual({ address: OTHER.address, lnurl: OTHER.lnurl })
    expect(cardsOf(ADDR)).toEqual([])
  })

  test('a transfer offers nothing while it runs, reads nothing between its legs, and then offers the moved name', async () => {
    const tree = await render()
    let legs = 0
    let finish!: () => void
    jest.mocked(switchWalletAndConnect).mockImplementation(async (walletId: string) => {
      legs += 1
      jest.mocked(sparkConnectedWalletId).mockImplementation(() => walletId)
      mockConnectListeners.forEach(listener => listener())
    })
    jest.mocked(sparkClaimLnAddressTransfer).mockImplementation(
      () =>
        new Promise(resolve => {
          finish = () => resolve(OTHER as never)
        }),
    )
    const reads = jest.mocked(sparkEnsureLnAddress).mock.calls.length
    await ReactTestRenderer.act(async () => {
      tree.root.findByType(WalletPickerSheet).props.onPick('other')
    })
    await flush()
    expect(legs).toBe(3)
    expect(sparkEnsureLnAddress).toHaveBeenCalledTimes(reads)
    expect(button(tree, i18n.t('receive.share'))?.props.disabled).toBe(true)
    await ReactTestRenderer.act(async () => finish())
    await flush()
    await press(tree, i18n.t('receive.share'))
    expect(sheetCard(tree)).toEqual({ address: OTHER.address, lnurl: OTHER.lnurl })
  })
})

// The payment link names the address, so it leaves the screen only where and when the card may: the
// same gate as Share, asked at the press.
describe('the payment link row', () => {
  const GENERATED: SparkLnAddress = {
    username: 'swiftotter42',
    address: 'swiftotter42@usevoltz.app',
    lnurl: 'lnurl1swiftotter42',
  }
  const LINK = 'https://www.usevoltz.app/@swiftotter42'

  const linkRow = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAllByType(MenuRow).find(row => row.props.label === i18n.t('receive.lnPayLink'))

  async function pressLink(tree: ReactTestRenderer.ReactTestRenderer): Promise<void> {
    const row = linkRow(tree)
    if (!row) {
      throw new Error('no payment link row')
    }
    await ReactTestRenderer.act(async () => row.props.onPress())
    await flush()
  }

  beforeEach(() => {
    jest.mocked(sparkEnsureLnAddress).mockResolvedValue(GENERATED)
  })

  test('a generated name shows the row first in the group, with its link and no chevron', async () => {
    const tree = await render()
    const rows = tree.root.findAllByType(MenuRow)
    expect(rows[0].props.label).toBe(i18n.t('receive.lnPayLink'))
    expect(rows[1].props.label).toBe(i18n.t('receive.lnChange'))
    expect(rows[0].props.value).toBe('www.usevoltz.app/@swiftotter42')
    expect(rows[0].props.valueIsAddress).toBe(true)
    expect(rows[0].props.right).toBeNull()
    expect(rows[0].props.disabled).toBe(false)
  })

  test('a press copies the exact link, says so and announces it', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
    const tree = await render()
    await pressLink(tree)
    expect(Clipboard.setString).toHaveBeenCalledTimes(1)
    expect(Clipboard.setString).toHaveBeenCalledWith(LINK)
    expect(announce).toHaveBeenCalledWith(i18n.t('receive.copied'))
    expect(linkRow(tree)?.props.value).toBeUndefined()
    expect(shown(tree)).toContain(i18n.t('receive.copied'))
    expect(shown(tree)).not.toContain('www.usevoltz.app/@swiftotter42')
  })

  test('the copied mark goes back to the link after two seconds', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] })
    try {
      let tree!: ReactTestRenderer.ReactTestRenderer
      await ReactTestRenderer.act(async () => {
        tree = ReactTestRenderer.create(<LnAddressScreen />)
      })
      mounted = tree
      const settle = async () => {
        for (let i = 0; i < 8; i += 1) {
          await ReactTestRenderer.act(async () => {
            jest.advanceTimersByTime(1)
            await Promise.resolve()
          })
        }
      }
      await settle()
      await ReactTestRenderer.act(async () => linkRow(tree)?.props.onPress())
      await settle()
      expect(Clipboard.setString).toHaveBeenCalledWith(LINK)
      expect(linkRow(tree)?.props.value).toBeUndefined()
      await ReactTestRenderer.act(async () => {
        jest.advanceTimersByTime(2_000)
      })
      expect(linkRow(tree)?.props.value).toBe('www.usevoltz.app/@swiftotter42')
    } finally {
      jest.useRealTimers()
    }
  })

  test('a name on a domain of its own shows no row, while Share is still offered', async () => {
    jest.mocked(sparkEnsureLnAddress).mockResolvedValue({
      username: 'maria',
      address: 'maria@padariadoze.com.br',
      lnurl: 'lnurl1maria',
    })
    const tree = await render()
    expect(button(tree, i18n.t('receive.share'))?.props.disabled).toBe(false)
    expect(linkRow(tree)).toBeUndefined()
  })

  test('a name ending in a dot shows no row', async () => {
    jest.mocked(sparkEnsureLnAddress).mockResolvedValue({
      username: 'alice.',
      address: 'alice.@usevoltz.app',
      lnurl: 'lnurl1alicedot',
    })
    const tree = await render()
    expect(button(tree, i18n.t('receive.share'))?.props.disabled).toBe(false)
    expect(linkRow(tree)).toBeUndefined()
  })

  test('no row while the address is being read or could not be read', async () => {
    jest.mocked(sparkEnsureLnAddress).mockReturnValue(new Promise(() => undefined))
    expect(linkRow(await render())).toBeUndefined()
  })

  test('the row is off while the domain status read is in flight, and a press then copies nothing', async () => {
    let answer: (state: DomainState | null) => void = () => undefined
    jest.mocked(readDomainState).mockReturnValue(new Promise(resolve => (answer = resolve)))
    const tree = await render()
    expect(linkRow(tree)?.props.disabled).toBe(true)
    await pressLink(tree)
    expect(Clipboard.setString).not.toHaveBeenCalled()

    await ReactTestRenderer.act(async () => answer(null))
    await flush()
    expect(linkRow(tree)?.props.disabled).toBe(false)
  })

  test('an exit that starts after the focus read is read at the press, which copies nothing', async () => {
    const tree = await render()
    await startExit()
    await pressLink(tree)
    expect(Clipboard.setString).not.toHaveBeenCalled()
    expect(linkRow(tree)).toBeUndefined()
    expect(shown(tree)).toContain(i18n.t('emergencyExit.receiveHeld'))
  })

  test('a live exit read on focus shows no row', async () => {
    await startExit()
    const tree = await render()
    expect(linkRow(tree)).toBeUndefined()
  })

  test('a press refuses once another wallet is connected, even before the screen heard of it', async () => {
    const tree = await render()
    jest.mocked(sparkConnectedWalletId).mockImplementation(() => 'other')
    await pressLink(tree)
    expect(Clipboard.setString).not.toHaveBeenCalled()
  })

  test('a press whose gate answers after the address moved on copies nothing, the old link nor the new', async () => {
    const tree = await render()
    let release: ((id: string) => void) | null = null
    jest.mocked(getActiveWalletId).mockImplementation(
      () =>
        new Promise<string>(resolve => {
          release = resolve
        }),
    )
    await ReactTestRenderer.act(async () => linkRow(tree)?.props.onPress())
    await ReactTestRenderer.act(async () => tree.root.findByType(LnAddressSheet).props.onRegistered(OTHER))
    await ReactTestRenderer.act(async () => release?.('primary'))
    await flush()
    expect(Clipboard.setString).not.toHaveBeenCalled()
    expect(linkRow(tree)?.props.value).toBe('www.usevoltz.app/@hal')
  })
})

// A change of name stops the old link, so right after one the screen says where the new link is: the
// Payment link row under the line, behind the same gate.
describe('the line right after a change of name', () => {
  const BEFORE: SparkLnAddress = {
    username: 'swiftotter42',
    address: 'swiftotter42@usevoltz.app',
    lnurl: 'lnurl1swiftotter42',
  }
  const RENAMED: SparkLnAddress = { username: 'yourname', address: 'yourname@usevoltz.app', lnurl: 'lnurl1yourname' }

  const changedLine = (tree: ReactTestRenderer.ReactTestRenderer): boolean =>
    tree.root.findAll(node => node.props.testID === 'ln-changed-link').length > 0
  const linkRow = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAllByType(MenuRow).find(row => row.props.label === i18n.t('receive.lnPayLink'))

  async function register(tree: ReactTestRenderer.ReactTestRenderer, addr: SparkLnAddress): Promise<void> {
    await ReactTestRenderer.act(async () => tree.root.findByType(LnAddressSheet).props.onRegistered(addr))
    await flush()
  }

  beforeEach(() => {
    jest.mocked(sparkEnsureLnAddress).mockResolvedValue(BEFORE)
  })

  test('shows after a change to a name on usevoltz.app, over the row that copies the new link', async () => {
    const tree = await render()
    expect(changedLine(tree)).toBe(false)
    await register(tree, RENAMED)
    expect(changedLine(tree)).toBe(true)
    expect(shown(tree)).toContain(i18n.t('receive.lnChangedLink'))
    expect(linkRow(tree)?.props.value).toBe('www.usevoltz.app/@yourname')
    await ReactTestRenderer.act(async () => linkRow(tree)?.props.onPress())
    await flush()
    expect(Clipboard.setString).toHaveBeenCalledWith('https://www.usevoltz.app/@yourname')
  })

  test('not after a first name, which replaces nothing', async () => {
    jest.mocked(sparkEnsureLnAddress).mockResolvedValue(null)
    const tree = await render()
    await register(tree, RENAMED)
    expect(linkRow(tree)).toBeDefined()
    expect(changedLine(tree)).toBe(false)
  })

  test('not after a change to a name on a domain of its own, which has no link', async () => {
    jest.mocked(sparkEnsureLnAddress).mockResolvedValue({
      username: 'yourname',
      address: 'yourname@padariadoze.com.br',
      lnurl: 'lnurl1padaria',
    })
    const tree = await render()
    await register(tree, { username: 'seunome', address: 'seunome@padariadoze.com.br', lnurl: 'lnurl1seunome' })
    expect(changedLine(tree)).toBe(false)
  })

  // The sheet's close reads the address on its own, and a read begun before a change can land after it.
  test('gone once the address on screen moves on from the one the change registered', async () => {
    const tree = await render()
    let answer!: (addr: SparkLnAddress | null) => void
    jest.mocked(sparkGetLnAddress).mockReturnValue(new Promise(resolve => (answer = resolve)))
    await ReactTestRenderer.act(async () => tree.root.findByType(LnAddressSheet).props.onClose())
    await register(tree, RENAMED)
    expect(changedLine(tree)).toBe(true)
    await ReactTestRenderer.act(async () => answer(BEFORE))
    await flush()
    expect(linkRow(tree)?.props.value).toBe('www.usevoltz.app/@swiftotter42')
    expect(changedLine(tree)).toBe(false)
  })

  test('gone once the sheet closes and reads the address again, even when it reads the same one', async () => {
    const tree = await render()
    await register(tree, RENAMED)
    expect(changedLine(tree)).toBe(true)
    jest.mocked(sparkGetLnAddress).mockResolvedValue(RENAMED)
    await ReactTestRenderer.act(async () => tree.root.findByType(LnAddressSheet).props.onClose())
    await flush()
    expect(linkRow(tree)?.props.value).toBe('www.usevoltz.app/@yourname')
    expect(changedLine(tree)).toBe(false)
  })

  test('gone once any read begins after it, as a reconnect or a return to the screen does', async () => {
    jest.mocked(sparkEnsureLnAddress).mockResolvedValueOnce(BEFORE).mockResolvedValue(RENAMED)
    const tree = await render()
    await register(tree, RENAMED)
    expect(changedLine(tree)).toBe(true)
    await ReactTestRenderer.act(async () => {
      mockConnectListeners.forEach(listener => listener())
    })
    await flush()
    expect(linkRow(tree)?.props.value).toBe('www.usevoltz.app/@yourname')
    expect(changedLine(tree)).toBe(false)
  })

  test('gone while the card is not offered, as when an exit holds the wallet', async () => {
    const tree = await render()
    await register(tree, RENAMED)
    expect(changedLine(tree)).toBe(true)
    await startExit()
    await press(tree, i18n.t('receive.share'))
    expect(tree.root.findAllByType(QRCode)).toHaveLength(0)
    expect(changedLine(tree)).toBe(false)
  })
})
