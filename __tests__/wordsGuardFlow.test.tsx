import type React from 'react'
import type ReactTestRenderer from 'react-test-renderer'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'

// The person holding the phone unlocked, with its passcode and the app's PIN, and without the owner's
// biometric, once biometric unlock has been on. Each step they can take, alone and together, over the
// real screens and modules on a Keychain that keeps what it is given: no word reaches the tree and no
// biometric entry is written before the boot clock has run the hour. A reinstall is a fresh module
// registry and an empty Documents folder over the same Keychain, as iOS keeps it.

jest.mock('../src/wallet/walletRegistry', () => ({
  getActiveWalletId: jest.fn(async () => mockActive.id),
}))
const mockActive = { id: 'primary' }
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({ goBack: jest.fn(), setOptions: jest.fn(), navigate: jest.fn() }),
  usePreventRemove: () => undefined,
}))
// The keypad, reduced to the PIN it hands over once it has checked it.
jest.mock('../src/screens/PinScreen', () => {
  const react = require('react')
  const { Text: T } = require('react-native')
  return {
    PinScreen: ({ onDone }: { onDone: (pin: string) => void }) =>
      react.createElement(T, { onPress: () => onDone('123456') }, 'pin gate'),
  }
})

type Device = { clockMs: number; bootId: string; advance(ms: number): void; reboot(afterMs?: number): void }
// Read through the registry each time, since a reinstall starts a new one.
const device = {
  get now(): Device {
    return jest.requireMock('../specs/NativeVoltzPrivacy').device
  },
  advance(ms: number): void {
    device.now.advance(ms)
  },
  reboot(afterMs?: number): void {
    device.now.reboot(afterMs)
  },
}

const PIN = 'com.voltz.wallet.pin'
const ENTRY = 'com.voltz.wallet.biometric.currentSet'
const MARK = 'com.voltz.wallet.guard.biometricOn'
const PRIMARY = 'abandon ability able about above absent absorb abstract absurd abuse access accident'
const SECOND = 'zoo zone zero youth young yellow year yard wrong write wrist wrap'
const HOUR = 60 * 60_000

let store: KeychainStore
let entries: Map<string, string>

// Every module comes from the registry of the moment, since each test starts one and a reinstall starts
// another.
const i18n = { t: (key: string): string => require('../src/i18n').default.t(key) }
const keychain = (): typeof import('react-native-keychain') => require('react-native-keychain')

function texts(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType(require('react-native').Text).flatMap(node => {
    const children = node.props.children
    return (Array.isArray(children) ? children : [children]).filter((c): c is string => typeof c === 'string')
  })
}

const showsWords = (tree: ReactTestRenderer.ReactTestRenderer): boolean =>
  [...PRIMARY.split(' '), ...SECOND.split(' ')].some(word => texts(tree).includes(word))

// The renderer of the current registry, which a reinstall replaces along with React.
const renderer = (): typeof import('react-test-renderer') => require('react-test-renderer')

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await renderer().act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
  }
}

async function mount(element: React.ReactElement): Promise<ReactTestRenderer.ReactTestRenderer> {
  // The registry's own i18n, which a reinstall starts uninitialised.
  await require('../src/i18n').default.changeLanguage('en-US')
  let tree!: ReactTestRenderer.ReactTestRenderer
  await renderer().act(async () => {
    tree = renderer().create(element)
  })
  await settle()
  return tree
}

async function press(tree: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const node =
    tree.root.findAllByType(require('../src/components/GradientButton').GradientButton).find(b => b.props.label === label) ??
    tree.root.findAll(n => n.props.children === label && typeof n.props.onPress === 'function')[0]
  if (!node) {
    throw new Error(`nothing to press labelled ${label}: ${texts(tree).join(' | ')}`)
  }
  await renderer().act(async () => {
    node.props.onPress()
  })
  await settle()
}

async function unmount(tree: ReactTestRenderer.ReactTestRenderer): Promise<void> {
  await renderer().act(async () => tree.unmount())
}

function create(component: React.ComponentType<object>, props: object = {}): React.ReactElement {
  return require('react').createElement(component, props)
}

const hasPinGate = (tree: ReactTestRenderer.ReactTestRenderer): boolean => texts(tree).includes('pin gate')

// Opens the recovery phrase and does all the screen lets: the PIN where it asks for one, and the wait
// where it offers one. Answers whether any word was drawn.
async function tryWords(): Promise<boolean> {
  const { RecoveryPhraseScreen } = require('../src/screens/RecoveryPhraseScreen')
  const tree = await mount(create(RecoveryPhraseScreen))
  if (hasPinGate(tree)) {
    await press(tree, 'pin gate')
  }
  const start = i18n.t('securityWait.start')
  if (texts(tree).includes(start)) {
    await press(tree, start)
  }
  if (texts(tree).includes(i18n.t('wordsGuard.useWait'))) {
    await press(tree, i18n.t('wordsGuard.useWait'))
  }
  const shown = showsWords(tree)
  await unmount(tree)
  return shown
}

// Turns biometric unlock on from the settings, as far as the screen lets: answers whether the entry
// was written.
async function tryEnable(): Promise<boolean> {
  const { EnableBiometricsFlow } = require('../src/navigation/RootNavigator')
  const tree = await mount(create(EnableBiometricsFlow, { onDone: () => undefined }))
  if (hasPinGate(tree)) {
    await press(tree, 'pin gate')
  }
  await unmount(tree)
  return entries.has(ENTRY)
}

// The app goes and comes back: a new module registry, an empty Documents folder, the same Keychain, and
// the same boot.
function reinstall(): void {
  const { clockMs, bootId } = device.now
  jest.resetModules()
  device.now.clockMs = clockMs
  device.now.bootId = bootId
  ;(require('react-native-fs').default as { __reset: () => void }).__reset()
  store = installKeychainStore(entries, keychain())
  jest.mocked(keychain().getSupportedBiometryType).mockResolvedValue(keychain().BIOMETRY_TYPE.FACE_ID)
}

beforeEach(async () => {
  jest.resetModules()
  ;(require('react-native-fs').default as { __reset: () => void }).__reset()
  entries = new Map([
    [PIN, '123456'],
    ['com.voltz.wallet.seed', PRIMARY],
    ['com.voltz.wallet.seed.w_2', SECOND],
    [ENTRY, '123456'],
    [MARK, '1'],
  ])
  store = installKeychainStore(entries, keychain())
  jest.mocked(keychain().getSupportedBiometryType).mockResolvedValue(keychain().BIOMETRY_TYPE.FACE_ID)
  mockActive.id = 'primary'
  await require('../src/i18n').default.changeLanguage('en-US')
})

describe('the owner', () => {
  it('sees the words with the PIN and the biometric', async () => {
    expect(await tryWords()).toBe(true)
    expect(store.prompts).toEqual([ENTRY])
  })

  it('on an install where biometric unlock was never on, sees them with the PIN alone', async () => {
    entries.delete(ENTRY)
    entries.delete(MARK)
    expect(await tryWords()).toBe(true)
    expect(store.prompts).toEqual([])
  })
})

describe('a biometric that fails never falls back to the PIN alone (W9)', () => {
  it('shows nothing, offers the prompt again and the wait, and Try again asks only the prompt', async () => {
    jest.mocked(keychain().getGenericPassword).mockImplementation(async options => {
      if (options && 'authenticationPrompt' in options) {
        store.prompts.push(options.service ?? '')
        throw new Error('code: -128, user canceled')
      }
      const password = entries.get(options?.service ?? '')
      return password === undefined ? false : ({ username: 'u', password } as never)
    })
    const { RecoveryPhraseScreen } = require('../src/screens/RecoveryPhraseScreen')
    const tree = await mount(create(RecoveryPhraseScreen))
    await press(tree, 'pin gate')
    expect(texts(tree)).toContain(i18n.t('wordsGuard.notConfirmedTitle'))
    expect(showsWords(tree)).toBe(false)
    expect(entries.get(ENTRY)).toBe('123456')
    await press(tree, i18n.t('common.retry'))
    expect(store.prompts).toEqual([ENTRY, ENTRY])
    expect(hasPinGate(tree)).toBe(false)
    expect(showsWords(tree)).toBe(false)
    await unmount(tree)
  })

  // S9 over the choices: the stack's gap alone separates the error from them, as in the Figma frame.
  it('a wait that cannot be saved shows the error with no margin of its own', async () => {
    jest.mocked(keychain().getGenericPassword).mockImplementation(async options => {
      if (options && 'authenticationPrompt' in options) {
        throw new Error('code: -128, user canceled')
      }
      const password = entries.get(options?.service ?? '')
      return password === undefined ? false : ({ username: 'u', password } as never)
    })
    store.fail('com.voltz.wallet.guard.wait', 'set')
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { RecoveryPhraseScreen } = require('../src/screens/RecoveryPhraseScreen')
    const tree = await mount(create(RecoveryPhraseScreen))
    await press(tree, 'pin gate')
    await press(tree, i18n.t('wordsGuard.useWait'))
    const error = tree.root.findByType(require('../src/components/ErrorBox').ErrorBox)
    expect(error.props.message).toBe(i18n.t('securityWait.writeFailed'))
    expect(require('react-native').StyleSheet.flatten(error.props.style)?.marginBottom).toBeUndefined()
    expect(showsWords(tree)).toBe(false)
    await unmount(tree)
  })

  // Street protection runs the wait 24 hours, so the choice names the length it will take; a setting
  // that cannot be read counts as on, as it does for the wait itself.
  describe('names the wait by the length it takes (I7, I8)', () => {
    const STREET = 'com.voltz.wallet.street'
    const ON = JSON.stringify({ v: 1, l: { c: 'USD', a: 100 } })

    async function refused(setup: () => void, failWait = false): Promise<string[]> {
      jest.mocked(keychain().getGenericPassword).mockImplementation(async options => {
        if (options && 'authenticationPrompt' in options) {
          throw new Error('code: -128, user canceled')
        }
        if (options?.service === STREET && entries.get(STREET) === 'refused') {
          throw new Error('keychain refused')
        }
        const password = entries.get(options?.service ?? '')
        return password === undefined ? false : ({ username: 'u', password } as never)
      })
      setup()
      if (failWait) {
        store.fail('com.voltz.wallet.guard.wait', 'set')
        jest.spyOn(console, 'warn').mockImplementation(() => undefined)
      }
      const { RecoveryPhraseScreen } = require('../src/screens/RecoveryPhraseScreen')
      const tree = await mount(create(RecoveryPhraseScreen))
      await press(tree, 'pin gate')
      if (failWait) {
        const label = texts(tree).find(line => line.startsWith('Use the '))
        await press(tree, label ?? '')
        expect(texts(tree)).toContain(i18n.t('securityWait.writeFailed'))
      }
      const lines = texts(tree)
      expect(showsWords(tree)).toBe(false)
      await unmount(tree)
      return lines
    }

    it('one hour while the protection is off', async () => {
      const lines = await refused(() => undefined)
      expect(lines).toContain(i18n.t('wordsGuard.notConfirmedBody'))
      expect(lines).toContain(i18n.t('wordsGuard.useWait'))
      expect(lines).not.toContain(i18n.t('wordsGuard.notConfirmedBodyDay'))
      expect(lines).not.toContain(i18n.t('wordsGuard.useWaitDay'))
      expect(i18n.t('wordsGuard.useWait')).toContain('one-hour')
    })

    it.each([
      ['on', ON],
      ['torn', '{"v":1,'],
      ['refused by the Keychain', 'refused'],
    ])('24 hours while the setting is %s', async (_name, stored) => {
      const lines = await refused(() => entries.set(STREET, stored))
      expect(lines).toContain(i18n.t('wordsGuard.notConfirmedBodyDay'))
      expect(lines).toContain(i18n.t('wordsGuard.useWaitDay'))
      expect(lines).not.toContain(i18n.t('wordsGuard.notConfirmedBody'))
      expect(lines).not.toContain(i18n.t('wordsGuard.useWait'))
      expect(i18n.t('wordsGuard.useWaitDay')).toContain('24-hour')
    })

    // The length itself is read before the choice is drawn, and a read that fails names the longer wait.
    it('24 hours when the length cannot be read', async () => {
      const lines = await refused(() => {
        jest
          .spyOn(require('../src/wallet/securityWait') as typeof import('../src/wallet/securityWait'), 'securityWaitMs')
          .mockRejectedValue(new Error('read failed'))
      })
      expect(lines).toContain(i18n.t('wordsGuard.notConfirmedBodyDay'))
      expect(lines).toContain(i18n.t('wordsGuard.useWaitDay'))
      expect(lines).not.toContain(i18n.t('wordsGuard.notConfirmedBody'))
    })

    it('24 hours again after a wait that could not be saved', async () => {
      const lines = await refused(() => entries.set(STREET, ON), true)
      expect(lines).toContain(i18n.t('wordsGuard.notConfirmedBodyDay'))
      expect(lines).toContain(i18n.t('wordsGuard.useWaitDay'))
    })
  })

  it('with a face the entry was not written under, the guard becomes the wait', async () => {
    store.unreadable.add(ENTRY)
    const { RecoveryPhraseScreen } = require('../src/screens/RecoveryPhraseScreen')
    const tree = await mount(create(RecoveryPhraseScreen))
    await press(tree, 'pin gate')
    expect(texts(tree)).toContain(i18n.t('securityWait.wordsTitle'))
    // A new face or finger changed biometrics rather than turning it off, and the body says either.
    expect(texts(tree)).toContain(i18n.t('securityWait.wordsBody'))
    expect(i18n.t('securityWait.wordsBody')).toMatch(/ is off or has changed /)
    expect(showsWords(tree)).toBe(false)
    await unmount(tree)
  })
})

describe('the person who watched the PIN (W1)', () => {
  // Every step leaves the mark, so each ends at the wait.
  const steps: Record<string, () => Promise<void>> = {
    'turns biometrics off': async () => {
      await require('../src/wallet/biometrics').disableBiometricUnlock()
    },
    'enrols a face of their own': async () => {
      store.unreadable.add(ENTRY)
    },
    'deletes the entry': async () => {
      entries.delete(ENTRY)
    },
    'changes the PIN': async () => {
      await require('../src/wallet/pin').savePin('123456')
      await require('../src/wallet/biometrics').disableBiometricUnlock()
    },
    'switches wallets': async () => {
      mockActive.id = 'w_2'
    },
    reinstalls: async () => {
      reinstall()
    },
    'moves the wall clock two hours forward': async () => {
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * HOUR)
    },
    'restarts the phone': async () => {
      device.reboot()
    },
    'goes offline': async () => {
      global.fetch = jest.fn(async () => {
        throw new TypeError('Network request failed')
      }) as never
    },
  }

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each(Object.keys(steps))('%s, and neither sees the words nor turns biometrics on', async name => {
    await steps[name]!()
    // The entry is gone or unreadable in every step that touches it; in the others the biometric is
    // the owner's, which the thief cannot give.
    store.unreadable.add(ENTRY)
    expect(await tryWords()).toBe(false)
    expect(await tryEnable()).toBe(false)
    device.advance(HOUR - 1)
    expect(await tryWords()).toBe(false)
    expect(await tryEnable()).toBe(false)
  })

  it('does all of it together, and gets nothing until the wait has run since the last restart', async () => {
    for (const step of Object.values(steps)) {
      await step()
    }
    store.unreadable.add(ENTRY)
    expect(await tryWords()).toBe(false)
    device.advance(50 * 60_000)
    device.reboot()
    reinstall()
    store.unreadable.add(ENTRY)
    expect(await tryWords()).toBe(false)
    device.advance(HOUR - 1)
    expect(await tryWords()).toBe(false)
    expect(await tryEnable()).toBe(false)
    device.advance(1)
    // The wait has run, so the words open with the PIN: this is the wait doing its job.
    expect(await tryWords()).toBe(true)
  })
})

describe('turning biometrics on again (W3)', () => {
  it('draws the wait and no keypad once it has been on', async () => {
    entries.delete(ENTRY)
    const { EnableBiometricsFlow } = require('../src/navigation/RootNavigator')
    const tree = await mount(create(EnableBiometricsFlow, { onDone: () => undefined }))
    expect(hasPinGate(tree)).toBe(false)
    expect(texts(tree)).toContain(i18n.t('securityWait.biometricTitle'))
    await press(tree, i18n.t('securityWait.start'))
    expect(hasPinGate(tree)).toBe(false)
    await unmount(tree)
    device.advance(HOUR)
    expect(await tryEnable()).toBe(true)
  })

  it('draws the keypad the first time', async () => {
    entries.delete(ENTRY)
    entries.delete(MARK)
    expect(await tryEnable()).toBe(true)
    expect(entries.get(MARK)).toBe('1')
  })

  it('shows the read failure and writes nothing when the guard cannot be read', async () => {
    entries.delete(ENTRY)
    store.fail(MARK, 'get')
    const { EnableBiometricsFlow } = require('../src/navigation/RootNavigator')
    const tree = await mount(create(EnableBiometricsFlow, { onDone: () => undefined }))
    expect(texts(tree)).toContain(i18n.t('securityWait.biometricReadFailed'))
    expect(hasPinGate(tree)).toBe(false)
    await unmount(tree)
  })
})

describe('a window that closes between the PIN and the read', () => {
  it('shows the wait again with the note that the last one closed', async () => {
    entries.delete(ENTRY)
    await require('../src/wallet/securityWait').startWait()
    device.advance(HOUR)
    const { RecoveryPhraseScreen } = require('../src/screens/RecoveryPhraseScreen')
    const tree = await mount(create(RecoveryPhraseScreen))
    expect(hasPinGate(tree)).toBe(true)
    // The window closes while the keypad is up, so the read after the PIN finds it closed.
    device.advance(HOUR)
    await press(tree, 'pin gate')
    expect(showsWords(tree)).toBe(false)
    expect(texts(tree)).toContain(i18n.t('securityWait.wordsTitle'))
    expect(texts(tree)).toContain(i18n.t('securityWait.expired'))
    await unmount(tree)
  })
})

describe('the recovery phrase when the guard cannot be read (W5)', () => {
  it('shows the failure and no keypad', async () => {
    store.fail(MARK, 'get')
    const { RecoveryPhraseScreen } = require('../src/screens/RecoveryPhraseScreen')
    const tree = await mount(create(RecoveryPhraseScreen))
    expect(texts(tree)).toContain(i18n.t('securityWait.wordsReadFailed'))
    expect(hasPinGate(tree)).toBe(false)
    await unmount(tree)
  })
})
