import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AppState, BackHandler, DeviceEventEmitter, StyleSheet, Text } from 'react-native'
import RNFS from 'react-native-fs'
import * as SafeArea from 'react-native-safe-area-context'
import * as Keychain from 'react-native-keychain'
import App from '../App'
import i18n from '../src/i18n'
import { BackButton } from '../src/components/BackHeader'
import { PinScreen } from '../src/screens/PinScreen'
import { space } from '../src/theme'
import { RELOCK_AFTER_MS } from '../src/wallet/relock'
import { activeWalletOwingWords } from '../src/wallet/passkey'
import { startChargeMode } from '../src/wallet/merchantMode'
import { routeLightningUrl, setDeeplinkHandler, settleDeeplinkHold } from '../src/wallet/deeplink'
import { routePushNotification, setPushHandler } from '../src/wallet/pushRoute'
import { pushRef } from '../src/wallet/pushRef'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { disconnectSpark } from '../src/wallet/spark'
import { currentSession, setSession } from '../src/wallet/session'
import { FREE_ATTEMPTS, pinWaitLeft } from '../src/wallet/pin'
import * as biometrics from '../src/wallet/biometrics'
import * as walletModule from '../src/wallet/wallet'

jest.mock('react-native/Libraries/Utilities/BackHandler', () =>
  jest.requireActual('react-native/Libraries/Utilities/BackHandler.android'),
)

const mockNav = { live: 0 }

// The wallet past the lock, as a marker that counts its mounts.
jest.mock('../src/navigation/RootNavigator', () => {
  const react = require('react')
  const { Text: RNText } = require('react-native')
  function RootNavigator() {
    react.useEffect(() => {
      mockNav.live += 1
      return () => {
        mockNav.live -= 1
      }
    }, [])
    return react.createElement(RNText, null, 'NAVIGATOR')
  }
  return { RootNavigator }
})

// The charge screen has its own tests; here it is a marker and its Exit.
jest.mock('../src/screens/MerchantScreen', () => {
  const react = require('react')
  const { Text: RNText, Pressable } = require('react-native')
  return {
    MerchantScreen: ({ walletId, onExit }: { walletId: string; onExit: () => void }) =>
      react.createElement(
        Pressable,
        { testID: 'charge-exit', onPress: onExit },
        react.createElement(RNText, null, `CHARGE ${walletId}`),
      ),
  }
})

jest.mock('../src/wallet/passkey', () => ({
  ...jest.requireActual('../src/wallet/passkey'),
  activeWalletOwingWords: jest.fn(async () => null),
}))

const PIN = 'com.voltz.wallet.pin'
const SEED = 'com.voltz.wallet.seed'
const WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const FILE = '/mock/Documents/merchant.json'

type Tree = ReactTestRenderer.ReactTestRenderer

const device: { leave: () => void; advance: (ms: number) => void; covered: boolean } =
  jest.requireMock('../specs/NativeVoltzPrivacy').device

const keychain = new Map<string, string>()
let appListeners: ((state: string) => void)[] = []
let trees: Tree[] = []
let wall = 1_800_000_000_000
let mono = 5_000

function allText(tree: Tree): string[] {
  return tree.root.findAllByType(Text).flatMap(node => {
    const children = node.props.children
    return (Array.isArray(children) ? children : [children]).filter(
      (child): child is string => typeof child === 'string',
    )
  })
}

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await ReactTestRenderer.act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
  }
}

async function boot(): Promise<Tree> {
  let tree!: Tree
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />)
  })
  trees.push(tree)
  await settle()
  return tree
}

async function typePin(tree: Tree, pin: string): Promise<void> {
  for (const digit of pin) {
    const [key] = tree.root.findAll(node => node.props.label === digit && typeof node.props.onPress === 'function')
    await ReactTestRenderer.act(async () => {
      key.props.onPress()
    })
  }
  await settle()
}

async function pressId(tree: Tree, testID: string): Promise<void> {
  const [node] = tree.root.findAll(n => n.props.testID === testID && typeof n.props.onPress === 'function')
  await ReactTestRenderer.act(async () => {
    node.props.onPress()
  })
  await settle()
}

async function pressLabel(tree: Tree, label: string): Promise<void> {
  const node = tree.root
    .findAll(n => typeof n.props.onPress === 'function')
    .find(n => n.props.label === label || n.findAllByType(Text).some(text => text.props.children === label))
  if (!node) {
    throw new Error(`not found: ${label}`)
  }
  await ReactTestRenderer.act(async () => {
    node.props.onPress()
  })
  await settle()
}

async function appState(state: string): Promise<void> {
  await ReactTestRenderer.act(async () => {
    Object.defineProperty(AppState, 'currentState', { configurable: true, writable: true, value: state })
    appListeners.slice().forEach(listener => listener(state))
  })
}

async function away(ms: number): Promise<void> {
  await appState('inactive')
  device.leave()
  await appState('background')
  device.advance(ms)
  wall += ms
  mono += ms
  await appState('active')
  await settle()
}

const charging = (tree: Tree): boolean => allText(tree).some(text => text.startsWith('CHARGE'))
const pins = (tree: Tree) => tree.root.findAllByType(PinScreen)

async function bootIntoMode(): Promise<Tree> {
  await startChargeMode('primary', wall)
  const tree = await boot()
  expect(charging(tree)).toBe(true)
  return tree
}

beforeAll(async () => {
  await i18n.changeLanguage('en-US')
})

afterAll(async () => {
  await i18n.changeLanguage('pt-BR')
})

beforeEach(async () => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.clearAllMocks()
  keychain.clear()
  keychain.set(SEED, WORDS)
  keychain.set(PIN, '123456')
  mockNav.live = 0
  await RNFS.writeFile(
    `${RNFS.DocumentDirectoryPath}/wallets.json`,
    JSON.stringify({ active: 'primary', wallets: [{ id: 'primary', fingerprint: 'fp' }] }),
    'utf8',
  )
  appListeners = []
  Object.defineProperty(AppState, 'currentState', { configurable: true, writable: true, value: 'active' })
  jest.mocked(AppState.addEventListener).mockImplementation(((_: string, cb: (state: string) => void) => {
    appListeners.push(cb)
    return { remove: () => appListeners.splice(appListeners.indexOf(cb), 1) }
  }) as never)
  jest.spyOn(Date, 'now').mockImplementation(() => wall)
  jest.spyOn(performance, 'now').mockImplementation(() => mono)
  jest.mocked(Keychain.getGenericPassword).mockImplementation(async options => {
    const password = keychain.get(options?.service ?? '')
    return password === undefined ? false : ({ username: 'u', password } as never)
  })
  jest.mocked(Keychain.hasGenericPassword).mockImplementation(async options => keychain.has(options?.service ?? ''))
  jest.mocked(Keychain.getAllGenericPasswordServices).mockImplementation(async () => [...keychain.keys()])
  jest.mocked(Keychain.getSupportedBiometryType).mockResolvedValue(null)
  jest.mocked(Keychain.setGenericPassword).mockImplementation(async (_user, password, options) => {
    keychain.set(options?.service ?? '', password)
    return false
  })
  jest.mocked(activeWalletOwingWords).mockResolvedValue(null)
  jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => undefined)
})

afterEach(async () => {
  await ReactTestRenderer.act(async () => {
    trees.forEach(tree => tree.unmount())
  })
  trees = []
  setSession({ kind: 'full' })
  settleDeeplinkHold(false)
  setDeeplinkHandler(() => undefined)
  setDeeplinkHandler(null)
  setPushHandler(() => undefined)
  setPushHandler(null)
  await disconnectSpark()
  jest.restoreAllMocks()
})

describe('the boot (I1, I6)', () => {
  test('a cold start with the mode on for the active wallet opens the charge alone, with no PIN', async () => {
    const tree = await bootIntoMode()
    expect(allText(tree)).toContain('CHARGE primary')
    expect(allText(tree)).not.toContain('NAVIGATOR')
    expect(pins(tree)).toHaveLength(0)
  })

  test('a file for another wallet is the lock, and goes', async () => {
    await startChargeMode('w2', wall)
    const tree = await boot()
    expect(charging(tree)).toBe(false)
    expect(allText(tree)).toContain(i18n.t('pin.enter'))
    expect(await RNFS.exists(FILE)).toBe(false)
  })

  test('words owed first are the lock, and the file goes', async () => {
    jest.mocked(activeWalletOwingWords).mockResolvedValue('primary')
    await startChargeMode('primary', wall)
    const tree = await boot()
    expect(charging(tree)).toBe(false)
    expect(await RNFS.exists(FILE)).toBe(false)
  })
})

test('starting the mode takes the wallet down for the charge (I1)', async () => {
  const tree = await boot()
  await typePin(tree, '123456')
  expect(allText(tree)).toContain('NAVIGATOR')

  await ReactTestRenderer.act(async () => {
    await startChargeMode('primary', wall)
  })
  await settle()
  expect(allText(tree)).toContain('CHARGE primary')
  expect(mockNav.live).toBe(0)
})

// The check of a receipt reads the history, so whoever holds the phone at the counter has no way to it. Its screen
// and the camera are routes of the navigator, which the mode takes down, and the charge screen reaches neither.
test('the counter has no way to the check of a receipt', () => {
  const src = join(__dirname, '..', 'src')
  const reachedFrom = (entry: string, seen = new Set<string>()): Set<string> => {
    const file = ['', '.tsx', '.ts', '/index.ts'].map(end => join(src, entry) + end).find(path => /\.tsx?$/.test(path) && existsSync(path))
    if (!file || seen.has(relative(src, file))) {
      return seen
    }
    seen.add(relative(src, file))
    for (const [, from] of readFileSync(file, 'utf8').matchAll(/^(?:import|export|\}) (?!type\b)[^'\n]*from '(\.[^']+)'/gm)) {
      reachedFrom(relative(src, join(dirname(file), from!)), seen)
    }
    return seen
  }
  const checks = ['screens/ScanScreen.tsx', 'screens/ReceiptCheckScreen.tsx', 'hooks/useReceiptCheck.ts']
  const navigator = reachedFrom('navigation/RootNavigator')
  const counter = reachedFrom('screens/MerchantScreen')
  expect(checks.filter(file => navigator.has(file))).toEqual(checks)
  expect(counter.size).toBeGreaterThan(50)
  expect(checks.filter(file => counter.has(file))).toEqual([])
})

describe('the exit (I2)', () => {
  test('takes the PIN on the keypad, either PIN, never a biometric', async () => {
    const tree = await bootIntoMode()
    await pressId(tree, 'charge-exit')

    const [gate] = pins(tree)
    expect(gate.props).toMatchObject({ mode: 'enter', accept: 'either', biometrics: false })
    expect(allText(tree)).toContain(i18n.t('merchant.exitPin'))
    expect(allText(tree)).toContain(i18n.t('pin.forgot'))
  })

  test('the way back clears the inset of its own side', async () => {
    const insets = jest.spyOn(SafeArea, 'useSafeAreaInsets').mockReturnValue({ top: 0, bottom: 0, left: 62, right: 0 })
    try {
      const tree = await bootIntoMode()
      await pressId(tree, 'charge-exit')
      const row = tree.root.findByType(BackButton).parent!
      expect(StyleSheet.flatten(row.props.style)).toMatchObject({ paddingStart: 62 + space.lg, paddingEnd: space.lg })
    } finally {
      insets.mockRestore()
    }
  })

  test('a wrong PIN leaves the mode on; the right one opens the wallet and ends the mode', async () => {
    const tree = await bootIntoMode()
    await pressId(tree, 'charge-exit')

    await typePin(tree, '000000')
    expect(allText(tree)).toContain(i18n.t('pin.wrong'))
    expect(charging(tree)).toBe(true)
    expect(await RNFS.exists(FILE)).toBe(true)

    await typePin(tree, '123456')
    expect(allText(tree)).toContain('NAVIGATOR')
    expect(charging(tree)).toBe(false)
    expect(await RNFS.exists(FILE)).toBe(false)
  })

  test('back, on screen or on Android, returns to the charge with the PIN gone', async () => {
    const tree = await bootIntoMode()
    await pressId(tree, 'charge-exit')
    await pressLabel(tree, i18n.t('common.back'))
    expect(pins(tree)).toHaveLength(0)
    expect(charging(tree)).toBe(true)

    await pressId(tree, 'charge-exit')
    expect(pins(tree)).toHaveLength(1)
    await ReactTestRenderer.act(async () => {
      DeviceEventEmitter.emit('hardwareBackPress', {})
    })
    expect(pins(tree)).toHaveLength(0)
    expect(charging(tree)).toBe(true)
    expect(BackHandler.exitApp).not.toHaveBeenCalled()
  })

  test('a link and a notification tap that came during the mode open nothing after it', async () => {
    const tree = await bootIntoMode()
    await ReactTestRenderer.act(async () => {
      routeLightningUrl('lightning:lnbc1cashier')
      routePushNotification({ type: 'domain' })
    })
    await pressId(tree, 'charge-exit')
    await typePin(tree, '123456')
    expect(allText(tree)).toContain('NAVIGATOR')

    const link = jest.fn()
    const tap = jest.fn()
    setDeeplinkHandler(link)
    setPushHandler(tap)
    expect(link).not.toHaveBeenCalled()
    expect(tap).not.toHaveBeenCalled()
  })

  // A customer's tap on a notice of another wallet of the phone carries that wallet's reference, which
  // the exit drops with the tap, so it switches no wallet once the owner is back.
  test("a tap carrying another wallet's reference during the mode switches no wallet after it", async () => {
    const other = '2b'.repeat(32)
    keychain.set('com.voltz.wallet.pushwebhook.w2', JSON.stringify({ secret: other }))
    const tree = await bootIntoMode()
    await ReactTestRenderer.act(async () => {
      routePushNotification({ type: 'payment', ref: pushRef(other) })
      routePushNotification({ type: 'domain', ref: pushRef(other) })
    })
    await pressId(tree, 'charge-exit')
    await typePin(tree, '123456')
    expect(allText(tree)).toContain('NAVIGATOR')

    const switched = jest.spyOn(walletModule, 'switchWalletAndConnect')
    const tap = jest.fn()
    setPushHandler(tap)
    await settle()
    expect(tap).not.toHaveBeenCalled()
    expect(switched).not.toHaveBeenCalled()
    expect(await getActiveWalletId()).toBe('primary')
  })

  test('Forgot PIN offers the erase, as at the lock', async () => {
    const tree = await bootIntoMode()
    await pressId(tree, 'charge-exit')
    await pressLabel(tree, i18n.t('pin.forgot'))
    expect(allText(tree)).toContain(i18n.t('pin.forgotBody'))
  })

  test('wrong PINs count as at the lock: the fifth starts the wait, and the PIN waits it out', async () => {
    const tree = await bootIntoMode()
    await pressId(tree, 'charge-exit')
    for (let i = 0; i < FREE_ATTEMPTS; i++) {
      await typePin(tree, '000000')
    }
    expect(keychain.get('com.voltz.wallet.pin.failures')).toBe(String(FREE_ATTEMPTS))
    expect(await pinWaitLeft()).toBeGreaterThan(0)
    await typePin(tree, '123456')
    expect(charging(tree)).toBe(true)
    expect(await RNFS.exists(FILE)).toBe(true)

    mono += 30_000
    await ReactTestRenderer.act(async () => {
      await new Promise(resolve => setTimeout(resolve, 1100))
    })
    await typePin(tree, '123456')
    expect(allText(tree)).toContain('NAVIGATOR')
    expect(await RNFS.exists(FILE)).toBe(false)
    expect(await pinWaitLeft()).toBe(0)
  })

  test('the decoy PIN opens the decoy session and ends the mode', async () => {
    const DECOY = 'com.voltz.wallet.pin.decoy'
    keychain.set(`${SEED}.w_d`, WORDS)
    keychain.set(DECOY, '246810')
    const read = jest.mocked(Keychain.getGenericPassword).getMockImplementation()!
    jest.mocked(Keychain.getGenericPassword).mockImplementation(async options => {
      const entry = await read(options)
      return entry && options?.service === DECOY ? ({ ...entry, username: 'w_d' } as never) : entry
    })
    await RNFS.writeFile(
      `${RNFS.DocumentDirectoryPath}/wallets.json`,
      JSON.stringify({ active: 'primary', wallets: [{ id: 'primary', fingerprint: 'fp' }, { id: 'w_d', fingerprint: 'fp-d' }] }),
      'utf8',
    )
    const tree = await bootIntoMode()
    await pressId(tree, 'charge-exit')
    await typePin(tree, '246810')

    expect(currentSession()).toEqual({ kind: 'decoy', wallet: 'w_d' })
    expect(allText(tree)).toContain('NAVIGATOR')
    expect(charging(tree)).toBe(false)
    expect(await RNFS.exists(FILE)).toBe(false)
  })

  test('an erase from the mode that finishes ends the mode and boots to Welcome', async () => {
    const check = jest.spyOn(biometrics, 'passesDeviceCheck').mockResolvedValue(true)
    jest.mocked(Keychain.resetGenericPassword).mockImplementation(async options => {
      keychain.delete(options?.service ?? '')
      return true
    })
    try {
      const tree = await bootIntoMode()
      await pressId(tree, 'charge-exit')
      await pressLabel(tree, i18n.t('pin.forgot'))
      await pressLabel(tree, i18n.t('pin.forgotErase'))

      expect(charging(tree)).toBe(false)
      expect(pins(tree)).toHaveLength(0)
      expect(tree.root.findAll(node => node.props.label === i18n.t('welcome.create')).length).toBeGreaterThan(0)
      expect(await RNFS.exists(FILE)).toBe(false)
      expect(keychain.has(SEED)).toBe(false)
      expect(keychain.has(PIN)).toBe(false)
    } finally {
      check.mockRestore()
    }
  })

  test('an erase from the mode that does not finish goes back to the exit PIN, never the lock', async () => {
    const check = jest.spyOn(biometrics, 'passesDeviceCheck').mockResolvedValue(true)
    const erase = jest.spyOn(walletModule, 'eraseAllWallets').mockRejectedValue(new Error('keychain'))
    try {
      const tree = await bootIntoMode()
      await pressId(tree, 'charge-exit')
      await pressLabel(tree, i18n.t('pin.forgot'))
      await pressLabel(tree, i18n.t('pin.forgotErase'))

      expect(erase).toHaveBeenCalled()
      expect(tree.root.findAllByProps({ testID: 'merchant-exit' }).length).toBeGreaterThan(0)
      expect(pins(tree).map(gate => gate.props.biometrics)).toEqual([false])
      expect(allText(tree)).toContain(i18n.t('common.retry'))
    } finally {
      check.mockRestore()
      erase.mockRestore()
    }
  })
})

test.each([
  ['after a cold start into it', false],
  ['entered from an unlocked wallet', true],
])('time away in the mode asks no PIN and lowers the cover, %s (I1)', async (_, fromWallet) => {
  let tree: Tree
  if (fromWallet) {
    tree = await boot()
    await typePin(tree, '123456')
    await ReactTestRenderer.act(async () => {
      await startChargeMode('primary', wall)
    })
    await settle()
  } else {
    tree = await bootIntoMode()
  }
  expect(charging(tree)).toBe(true)
  await away(RELOCK_AFTER_MS + 60_000)
  expect(charging(tree)).toBe(true)
  expect(pins(tree)).toHaveLength(0)
  expect(device.covered).toBe(false)
})

test('time away after the exit asks the PIN again, as the wallet always does', async () => {
  const tree = await bootIntoMode()
  await pressId(tree, 'charge-exit')
  await typePin(tree, '123456')
  await away(RELOCK_AFTER_MS + 60_000)
  expect(pins(tree)).toHaveLength(1)
})
