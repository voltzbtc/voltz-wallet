import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import App from '../App'
import { eraseAllWallets, settleActiveWallet } from '../src/wallet/wallet'
import { hasPin } from '../src/wallet/pin'
import { I18nManager, Settings } from 'react-native'
import RNRestart from 'react-native-restart'
import i18n from '../src/i18n'
import { loadDirectionRestart, loadDisplayLanguage, loadDollarMode } from '../src/wallet/settings'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { disconnectSpark } from '../src/wallet/spark'
import { PinScreen } from '../src/screens/PinScreen'
import { installKeychainStore } from './support/keychainStore'

// The read happens during boot and carries the active wallet's own id, so a dollar-mode wallet
// never opens orange and corrects itself a second later.
jest.mock('../src/wallet/wallet', () => ({
  settleActiveWallet: jest.fn(),
  onActiveWalletChanged: () => () => undefined,
  // What the erase sheet reads when it opens.
  countUnconfirmedWallets: jest.fn(async () => 0),
  eraseAllWallets: jest.fn(async () => undefined),
}))
jest.mock('../src/wallet/pin', () => ({
  hasPin: jest.fn(),
  savePin: jest.fn(),
  pinWaitLeft: jest.fn(async () => 0),
  hasDecoyPin: jest.fn(async () => false),
}))
jest.mock('../src/wallet/walletRegistry', () => ({ getActiveWalletId: jest.fn() }))
jest.mock('../src/wallet/settings', () => ({
  loadDisplayLanguage: jest.fn().mockResolvedValue(null),
  loadDollarMode: jest.fn().mockResolvedValue(false),
  loadDirectionRestart: jest.fn().mockResolvedValue(null),
  saveDirectionRestart: jest.fn().mockResolvedValue(undefined),
  clearDirectionRestart: jest.fn().mockResolvedValue(undefined),
  loadHeroUnit: jest.fn(async () => 'sats'),
  saveHeroUnit: jest.fn(async () => undefined),
  loadAppearance: jest.fn(async () => undefined),
  saveAppearance: jest.fn(async () => undefined),
}))
jest.mock('../src/wallet/spark', () => ({
  ...jest.requireActual('../src/wallet/spark'),
  disconnectSpark: jest.fn().mockResolvedValue(undefined),
}))
// RootNavigator would drag in the whole navigator tree.
jest.mock('../src/navigation/RootNavigator', () => ({ RootNavigator: () => null }))

async function boot(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />)
  })
  for (let i = 0; i < 4; i++) {
    await ReactTestRenderer.act(async () => {
      await Promise.resolve()
    })
  }
  return tree
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(settleActiveWallet).mockResolvedValue(true)
  jest.mocked(hasPin).mockResolvedValue(false)
  jest.mocked(getActiveWalletId).mockResolvedValue('w7')
  jest.mocked(loadDollarMode).mockResolvedValue(false)
  jest.mocked(loadDisplayLanguage).mockResolvedValue(null)
  jest.mocked(loadDirectionRestart).mockResolvedValue(null)
})

afterEach(async () => {
  await i18n.changeLanguage('en-US')
})

test('boot reads the cached mode for the active wallet, so the accent opens correct', async () => {
  await boot()
  expect(loadDollarMode).toHaveBeenCalledWith('w7')
})

test('boot pins the iOS bundle to the language saved in the app', async () => {
  const write = jest.spyOn(Settings, 'set').mockImplementation(() => undefined)
  jest.mocked(loadDisplayLanguage).mockResolvedValue('pt-PT')

  await boot()

  expect(write).toHaveBeenCalledWith({ AppleLanguages: ['pt-PT'] })
  write.mockRestore()
})

// Detection reads the same preferred languages, so a pin here would hold the app on the language the
// phone had when it was installed.
test('with no language saved, boot leaves the bundle to follow the phone', async () => {
  const write = jest.spyOn(Settings, 'set').mockImplementation(() => undefined)

  await boot()

  expect(write).not.toHaveBeenCalled()
  write.mockRestore()
})

test('with no wallet stored, boot skips the read and goes to welcome', async () => {
  jest.mocked(settleActiveWallet).mockResolvedValue(false)

  await boot()

  expect(loadDollarMode).not.toHaveBeenCalled()
})

// The running layout is LTR under Jest, so Arabic disagrees with it. With the marker of a restart
// already made for RTL, the boot renders as it is instead of restarting into a loop.
test('a direction still wrong after its restart settles and the boot goes on to welcome', async () => {
  jest.mocked(loadDisplayLanguage).mockResolvedValue('ar')
  jest.mocked(loadDirectionRestart).mockResolvedValue('rtl')
  jest.mocked(settleActiveWallet).mockResolvedValue(false)
  expect(I18nManager.isRTL).toBe(false)
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)

  const tree = await boot()

  expect(RNRestart.restart).not.toHaveBeenCalled()
  const create = i18n.t('welcome.create')
  expect(tree.root.findAll(node => node.props.label === create).length).toBeGreaterThan(0)
})

test('a direction still wrong after its restart settles and the boot goes on to the wallet', async () => {
  jest.mocked(loadDisplayLanguage).mockResolvedValue('ar')
  jest.mocked(loadDirectionRestart).mockResolvedValue('rtl')
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)

  await boot()

  expect(RNRestart.restart).not.toHaveBeenCalled()
  expect(loadDollarMode).toHaveBeenCalledWith('w7')
})

test('a direction that disagrees with no marker restarts once and stops the boot there', async () => {
  jest.mocked(loadDisplayLanguage).mockResolvedValue('ar')

  await boot()

  expect(RNRestart.restart).toHaveBeenCalledTimes(1)
  expect(settleActiveWallet).not.toHaveBeenCalled()
  // The boot's restart closes the SDK first as the picker's does, a no-op before Home connects it.
  expect(disconnectSpark).toHaveBeenCalledTimes(1)
  expect(jest.mocked(disconnectSpark).mock.invocationCallOrder[0]).toBeLessThan(
    jest.mocked(RNRestart.restart).mock.invocationCallOrder[0],
  )
})

// The boot's way out. A throw anywhere in it lands on a stage that opens no wallet and creates no
// PIN, and Try again runs the whole boot once more.
test('a boot that throws offers Try again, which runs the boot once more however often it is pressed', async () => {
  jest.mocked(settleActiveWallet).mockRejectedValueOnce(new Error('keychain unavailable'))
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  let finish: (open: boolean) => void = () => undefined

  const tree = await boot()
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('boot did not finish'))
  expect(settleActiveWallet).toHaveBeenCalledTimes(1)
  expect(loadDollarMode).not.toHaveBeenCalled()
  const retry = i18n.t('common.retry')
  const failed = i18n.t('welcome.bootFailed')
  expect(tree.root.findAll(node => node.props.children === failed).length).toBeGreaterThan(0)
  const [button] = tree.root.findAll(node => node.props.label === retry && typeof node.props.onPress === 'function')

  jest.mocked(settleActiveWallet).mockImplementationOnce(
    () =>
      new Promise<boolean>(resolve => {
        finish = resolve
      }),
  )
  await ReactTestRenderer.act(async () => {
    button.props.onPress()
    button.props.onPress()
  })
  // The failure stays on its page, under the button's spinner, while the boot runs again.
  expect(tree.root.findAll(node => node.props.label === retry).length).toBeGreaterThan(0)
  await ReactTestRenderer.act(async () => {
    finish(true)
  })
  for (let i = 0; i < 4; i++) {
    await ReactTestRenderer.act(async () => {
      await Promise.resolve()
    })
  }

  expect(settleActiveWallet).toHaveBeenCalledTimes(2)
  expect(loadDollarMode).toHaveBeenCalledWith('w7')
  expect(tree.root.findAll(node => node.props.label === retry)).toHaveLength(0)
  warn.mockRestore()
})

// An Android phone that received the app's files from another phone has the Keychain's ciphertexts
// but not the Keystore keys, so the PIN read rejects with E_CRYPTO_FAILED on every boot. That code can
// also come from a passing Keystore fault, so the boot moves nothing on it: it says what happened and
// offers the erase a person takes on purpose, behind the device check, rather than open Welcome over a
// seed that may read again.
describe('a boot whose Keychain entries no key here can open', () => {
  const texts = (tree: ReactTestRenderer.ReactTestRenderer): string[] =>
    tree.root.findAll(node => typeof node.props.children === 'string').map(node => node.props.children)

  test('says the wallets cannot be opened here and offers erase and restore, never Welcome', async () => {
    jest.mocked(hasPin).mockRejectedValueOnce(Object.assign(new Error('Decryption failed'), { code: 'E_CRYPTO_FAILED' }))
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const tree = await boot()

    expect(texts(tree)).toContain(i18n.t('welcome.bootUnreadable'))
    expect(texts(tree)).not.toContain(i18n.t('welcome.create'))
    const [restore] = tree.root.findAll(
      node =>
        typeof node.props.onPress === 'function' &&
        node.findAll(child => child.props.children === i18n.t('welcome.bootRestore')).length > 0,
    )
    await ReactTestRenderer.act(async () => {
      restore.props.onPress()
    })
    expect(texts(tree)).toContain(i18n.t('pin.unreadableBody'))
    warn.mockRestore()
  })

  const unreadable = () => Object.assign(new Error('Decryption failed'), { code: 'E_CRYPTO_FAILED' })
  const pressable = (tree: ReactTestRenderer.ReactTestRenderer, text: string) =>
    tree.root.findAll(
      node =>
        typeof node.props.onPress === 'function' &&
        (node.props.label === text || node.findAll(child => child.props.children === text).length > 0),
    )
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await ReactTestRenderer.act(async () => {
        await Promise.resolve()
      })
    }
  }

  // A Try again under way may yet open the wallets, so the erase is not offered beside it.
  test('hides erase and restore while a Try again runs, and offers it again when that fails too', async () => {
    jest.mocked(hasPin).mockRejectedValueOnce(unreadable())
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const tree = await boot()
    expect(pressable(tree, i18n.t('welcome.bootRestore')).length).toBeGreaterThan(0)

    let fail!: (err: unknown) => void
    jest.mocked(hasPin).mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)))
    await ReactTestRenderer.act(async () => {
      pressable(tree, i18n.t('common.retry'))[0].props.onPress()
    })
    await settle()
    expect(pressable(tree, i18n.t('welcome.bootRestore'))).toHaveLength(0)

    await ReactTestRenderer.act(async () => {
      fail(unreadable())
    })
    await settle()
    expect(pressable(tree, i18n.t('welcome.bootRestore')).length).toBeGreaterThan(0)
    warn.mockRestore()
  })

  // The lock would ask for a PIN this phone cannot read.
  test('an erase that fails stays on the boot failure, under the sheet and its error', async () => {
    jest.mocked(hasPin).mockRejectedValueOnce(unreadable())
    jest.mocked(eraseAllWallets).mockRejectedValueOnce(new Error('keystore unavailable'))
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const tree = await boot()
    await ReactTestRenderer.act(async () => {
      pressable(tree, i18n.t('welcome.bootRestore'))[0].props.onPress()
    })
    await ReactTestRenderer.act(async () => {
      pressable(tree, i18n.t('pin.forgotErase'))[0].props.onPress()
    })
    await settle()

    expect(eraseAllWallets).toHaveBeenCalledTimes(1)
    expect(texts(tree)).toContain(i18n.t('pin.forgotFailed'))
    expect(texts(tree)).toContain(i18n.t('welcome.bootUnreadable'))
    expect(texts(tree)).not.toContain(i18n.t('pin.enter'))
    warn.mockRestore()
  })

  test('any other failure keeps the plain message and no erase', async () => {
    jest.mocked(hasPin).mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'E_KEYSTORE_ACCESS_ERROR' }))
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const tree = await boot()

    expect(texts(tree)).toContain(i18n.t('welcome.bootFailed'))
    expect(texts(tree)).not.toContain(i18n.t('welcome.bootRestore'))
    warn.mockRestore()
  })
})

// The first boot of a version with the mark, on a phone where biometric unlock is on: the mark is written
// before the lock, so the guard stands even before anything else reads it. The Keychain keeps what it is
// given here, so this block stays last in the file.
describe('the mark at boot', () => {
  const ENTRY = 'com.voltz.wallet.biometric.currentSet'
  const LEGACY = 'com.voltz.wallet.biometric'
  const MARK = 'com.voltz.wallet.guard.biometricOn'

  async function bootToRest(): Promise<ReactTestRenderer.ReactTestRenderer> {
    const tree = await boot()
    for (let i = 0; i < 6; i++) {
      await ReactTestRenderer.act(async () => {
        await new Promise(resolve => setTimeout(resolve, 0))
      })
    }
    return tree
  }

  beforeEach(() => {
    jest.mocked(hasPin).mockResolvedValue(true)
  })

  test('is written from the biometric entry before the lock', async () => {
    const store = installKeychainStore(new Map([[ENTRY, '123456']]))
    const tree = await bootToRest()
    expect(store.entries.get(MARK)).toBe('1')
    expect(tree.root.findAllByType(PinScreen)).toHaveLength(1)
  })

  test('is written from an entry an earlier version wrote', async () => {
    const store = installKeychainStore(new Map([[LEGACY, '123456']]))
    await bootToRest()
    expect(store.entries.get(MARK)).toBe('1')
  })

  test('is not written where biometric unlock was never on, nor without a PIN', async () => {
    const store = installKeychainStore()
    await bootToRest()
    expect(store.entries.has(MARK)).toBe(false)

    jest.mocked(hasPin).mockResolvedValue(false)
    store.entries.set(ENTRY, '123456')
    await bootToRest()
    expect(store.entries.has(MARK)).toBe(false)
  })

  test('a mark that cannot be written warns and still draws the lock', async () => {
    const store = installKeychainStore(new Map([[ENTRY, '123456']]))
    store.fail(MARK, 'set')
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const tree = await bootToRest()
    expect(store.entries.has(MARK)).toBe(false)
    expect(tree.root.findAllByType(PinScreen)).toHaveLength(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('biometric mark not written at boot'))
    warn.mockRestore()
  })
})

// The notices' wording depends on whether a decoy PIN exists, so a decoy set or taken away registers
// again with the wording that now applies.
test('a decoy PIN set or taken away registers the push wording again, without asking', async () => {
  const pushToken = require('../src/wallet/pushToken') as typeof import('../src/wallet/pushToken')
  const register = jest.spyOn(pushToken, 'ensurePushRegistered').mockResolvedValue(false)
  const { noteDecoyChanged } = require('../src/wallet/decoy') as typeof import('../src/wallet/decoy')
  const tree = await boot()
  register.mockClear()
  await ReactTestRenderer.act(async () => {
    noteDecoyChanged()
  })
  expect(register).toHaveBeenCalledTimes(1)
  expect(register).toHaveBeenCalledWith(false)
  ReactTestRenderer.act(() => tree.unmount())
  noteDecoyChanged()
  expect(register).toHaveBeenCalledTimes(1)
  register.mockRestore()
})

// A registration that fails (offline, the gateway down) leaves the gateway on the wording from before
// the change, which states amounts while a decoy PIN exists. It stays owed until one answers.
describe('the registration a decoy change owes', () => {
  const { AppState } = require('react-native') as typeof import('react-native')
  const spark = require('../src/wallet/spark') as typeof import('../src/wallet/spark')
  const pushToken = require('../src/wallet/pushToken') as typeof import('../src/wallet/pushToken')
  const { noteDecoyChanged } = require('../src/wallet/decoy') as typeof import('../src/wallet/decoy')
  let synced: Array<() => void>
  let register: jest.SpyInstance<Promise<boolean>, [prompt?: boolean]>

  const flush = async (): Promise<void> => {
    for (let i = 0; i < 4; i++) {
      await ReactTestRenderer.act(async () => {
        await Promise.resolve()
      })
    }
  }
  const fire = async (what: 'synced' | 'active'): Promise<void> => {
    await ReactTestRenderer.act(async () => {
      if (what === 'synced') {
        synced.forEach(cb => cb())
      } else {
        jest
          .mocked(AppState.addEventListener)
          .mock.calls.filter(([type]) => type === 'change')
          .forEach(([, handler]) => (handler as (state: string) => void)('active'))
      }
    })
    await flush()
  }
  const changed = async (): Promise<void> => {
    await ReactTestRenderer.act(async () => {
      noteDecoyChanged()
    })
    await flush()
  }

  beforeEach(() => {
    synced = []
    jest.spyOn(spark, 'onSparkSynced').mockImplementation(cb => {
      synced.push(cb)
      return () => {
        synced = synced.filter(other => other !== cb)
      }
    })
    jest.spyOn(spark, 'sparkSyncWallet').mockRejectedValue(new Error('no wallet connected'))
    register = jest.spyOn(pushToken, 'ensurePushRegistered').mockResolvedValue(false)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('is tried again on the next Synced after a failure, and not once it has answered', async () => {
    const tree = await boot()
    register.mockClear()
    register.mockRejectedValueOnce(new Error('offline'))
    await changed()
    expect(register).toHaveBeenCalledTimes(1)
    await fire('synced')
    expect(register).toHaveBeenCalledTimes(2)
    expect(register).toHaveBeenLastCalledWith(false)
    await fire('synced')
    await fire('active')
    expect(register).toHaveBeenCalledTimes(2)
    ReactTestRenderer.act(() => tree.unmount())
  })

  test('is tried again on each return to the foreground until one answers', async () => {
    const tree = await boot()
    register.mockClear()
    register.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'))
    await changed()
    await fire('active')
    expect(register).toHaveBeenCalledTimes(2)
    await fire('active')
    expect(register).toHaveBeenCalledTimes(3)
    await fire('active')
    expect(register).toHaveBeenCalledTimes(3)
    ReactTestRenderer.act(() => tree.unmount())
  })

  // The first may have read the decoy before the second change, so its answer pays only its own.
  test('is not paid by a registration that started before a later change', async () => {
    const tree = await boot()
    register.mockClear()
    let answerFirst!: (registered: boolean) => void
    register
      .mockImplementationOnce(() => new Promise<boolean>(resolve => (answerFirst = resolve)))
      .mockRejectedValueOnce(new Error('offline'))
    await changed()
    await changed()
    expect(register).toHaveBeenCalledTimes(2)
    await ReactTestRenderer.act(async () => {
      answerFirst(true)
    })
    await flush()
    await fire('synced')
    expect(register).toHaveBeenCalledTimes(3)
    await fire('synced')
    expect(register).toHaveBeenCalledTimes(3)
    ReactTestRenderer.act(() => tree.unmount())
  })

  test('starts no second registration while one for the same change is in flight', async () => {
    const tree = await boot()
    register.mockClear()
    let fail!: (err: Error) => void
    register.mockImplementationOnce(() => new Promise<boolean>((_, reject) => (fail = reject)))
    await changed()
    await fire('synced')
    await fire('active')
    expect(register).toHaveBeenCalledTimes(1)
    await ReactTestRenderer.act(async () => {
      fail(new Error('offline'))
    })
    await flush()
    await fire('synced')
    expect(register).toHaveBeenCalledTimes(2)
    ReactTestRenderer.act(() => tree.unmount())
  })
})

// I6 through the App: the registration a decoy change owes runs the real registration, which reads the
// decoy PIN as the change left it, so a decoy turned on owes a v5 and a decoy turned off owes a v6.
describe('what the registration a decoy change owes signs', () => {
  const { Platform } = require('react-native') as typeof import('react-native')
  const messaging = require('@react-native-firebase/messaging') as typeof import('@react-native-firebase/messaging')
  const spark = require('../src/wallet/spark') as typeof import('../src/wallet/spark')
  const config = require('../src/config') as typeof import('../src/config')
  const pin = require('../src/wallet/pin') as typeof import('../src/wallet/pin')
  const pushToken = require('../src/wallet/pushToken') as typeof import('../src/wallet/pushToken')
  const { noteDecoyChanged } = require('../src/wallet/decoy') as typeof import('../src/wallet/decoy')
  const PUB = '02' + 'd4'.repeat(32)
  let signed: string[]

  beforeEach(() => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true })
    Object.defineProperty(Platform, 'Version', { value: 34, configurable: true })
    installKeychainStore()
    jest.mocked(messaging.hasPermission).mockResolvedValue(messaging.AuthorizationStatus.AUTHORIZED)
    jest.spyOn(config, 'getBreezLnurlDomain').mockReturnValue('usevoltz.app')
    jest.spyOn(config, 'getSparkReaderPubkey').mockReturnValue(null)
    jest.spyOn(spark, 'sparkConnectedIdentity').mockResolvedValue({ walletId: 'w7', pubkey: PUB })
    signed = []
    jest.spyOn(spark, 'sparkSignMessage').mockImplementation(async message => {
      signed.push(message)
      return '3044aa'
    })
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ registered: true, webhookId: 'AbCdEfGhIjKlMnOpQrStUv', applied: true }),
    })) as unknown as typeof fetch
  })

  afterEach(() => {
    jest.restoreAllMocks()
    jest.mocked(pin.hasDecoyPin).mockResolvedValue(false)
  })

  // Runs the debt a change queues and waits for the registration it started.
  const owed = async (): Promise<string> => {
    const register = jest.spyOn(pushToken, 'ensurePushRegistered')
    await ReactTestRenderer.act(async () => {
      noteDecoyChanged()
    })
    expect(register).toHaveBeenCalledTimes(1)
    expect(register).toHaveBeenCalledWith(false)
    await ReactTestRenderer.act(async () => {
      await register.mock.results[0]!.value
    })
    register.mockRestore()
    const statements = signed.filter(statement => statement.startsWith('voltz-push:'))
    expect(statements).toHaveLength(1)
    signed = []
    return statements[0]!
  }

  test('a decoy turned on owes a v5 with no amount, and a decoy turned off owes a v6', async () => {
    const tree = await boot()
    jest.mocked(pin.hasDecoyPin).mockResolvedValue(true)
    const on = await owed()
    expect(on.startsWith('voltz-push:v5\n')).toBe(true)
    expect(on).not.toContain('{amount}')

    jest.mocked(pin.hasDecoyPin).mockResolvedValue(false)
    const off = await owed()
    expect(off.startsWith('voltz-push:v6\n')).toBe(true)
    expect(off).toContain('{amount}')
    ReactTestRenderer.act(() => tree.unmount())
  })
})
