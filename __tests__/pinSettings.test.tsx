import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { StyleSheet, Switch, Text } from 'react-native'
import * as Keychain from 'react-native-keychain'
import '../src/i18n'
import i18n from '../src/i18n'
import { PinSettingsScreen } from '../src/screens/PinSettingsScreen'
import RNFS from 'react-native-fs'
import { biometricOfferAfterUnlock, enableBiometricUnlock } from '../src/wallet/biometrics'
import { GradientButton } from '../src/components/GradientButton'
import { alpha } from '../src/theme'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'

const mockNavigate = jest.fn()
// Bumped to stand for the screen gaining focus again, as it does when EnableBiometrics goes back.
let mockFocusKey = 0
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    ...jest.requireActual('@react-navigation/native'),
    useNavigation: () => ({ navigate: mockNavigate }),
    useFocusEffect: (callback: () => void | (() => void)) =>
      react.useEffect(callback, [callback, mockFocusKey]),
  }
})

// The entry biometric unlock writes, and the mark that says it has been on in this install.
const BIO_SERVICE = 'com.voltz.wallet.biometric.currentSet'
const MARK = 'com.voltz.wallet.guard.biometricOn'
const STREET = 'com.voltz.wallet.street'
let store: KeychainStore
let keychain: Map<string, string>

beforeEach(async () => {
  jest.clearAllMocks()
  store = installKeychainStore()
  keychain = store.entries
  // The PIN biometric unlock copies, which it checks before it writes.
  keychain.set('com.voltz.wallet.pin', '135790')
  mockFocusKey = 0
  await i18n.changeLanguage('en-US')
  jest.mocked(Keychain.getSupportedBiometryType).mockResolvedValue(Keychain.BIOMETRY_TYPE.FINGERPRINT)
})
afterAll(async () => {
  await i18n.changeLanguage('pt-BR')
})

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await ReactTestRenderer.act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
  }
}

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<PinSettingsScreen />)
  })
  await settle()
  return tree
}

async function refocus(tree: ReactTestRenderer.ReactTestRenderer): Promise<void> {
  mockFocusKey += 1
  await ReactTestRenderer.act(async () => {
    tree.update(<PinSettingsScreen />)
  })
  await settle()
}

// What would dim a node or refuse its touches, read off every ancestor up to the root.
function lockedAncestors(node: ReactTestRenderer.ReactTestInstance): string[] {
  const found: string[] = []
  for (let at: ReactTestRenderer.ReactTestInstance | null = node.parent; at; at = at.parent) {
    const { disabled, accessibilityState, style } = at.props
    const flat = StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false }) : style)
    if (disabled === true) {
      found.push('disabled')
    }
    if (accessibilityState?.disabled === true) {
      found.push('accessibilityState.disabled')
    }
    if (flat?.opacity === alpha.disabled) {
      found.push('dimmed')
    }
  }
  return found
}

function biometricSwitch(tree: ReactTestRenderer.ReactTestRenderer): ReactTestRenderer.ReactTestInstance {
  return tree.root.findByType(Switch)
}

const texts = (tree: ReactTestRenderer.ReactTestRenderer): string[] =>
  tree.root.findAllByType(Text).flatMap(node => (typeof node.props.children === 'string' ? [node.props.children] : []))

async function press(tree: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const button =
    tree.root.findAllByType(GradientButton).find(node => node.props.label === label) ??
    tree.root.findAll(node => typeof node.props.onPress === 'function' && node.props.label === label)[0]
  if (!button) {
    throw new Error(`nothing to press labelled ${label}: ${texts(tree).join(' | ')}`)
  }
  await ReactTestRenderer.act(async () => {
    button.props.onPress()
  })
  await settle()
}

async function flip(tree: ReactTestRenderer.ReactTestRenderer, value: boolean): Promise<void> {
  await ReactTestRenderer.act(async () => {
    biometricSwitch(tree).props.onValueChange(value)
  })
  await settle()
}

test('the biometric row draws at full strength, and nothing around its switch refuses a touch', async () => {
  const tree = await render()

  const label = tree.root.findAllByType(Text).find(node => node.props.children === 'Biometrics')
  expect(label).toBeDefined()
  expect(lockedAncestors(label!)).toEqual([])
  expect(lockedAncestors(biometricSwitch(tree))).toEqual([])
  expect(biometricSwitch(tree).props.accessibilityLabel).toBe('Biometrics')
})

test('the switch turns biometric unlock on through EnableBiometrics, and off again', async () => {
  const tree = await render()
  expect(biometricSwitch(tree).props.value).toBe(false)

  await ReactTestRenderer.act(async () => {
    biometricSwitch(tree).props.onValueChange(true)
  })
  await settle()
  // The switch stores nothing itself: the PIN behind the gate is the one typed on that route.
  expect(mockNavigate).toHaveBeenCalledWith('EnableBiometrics')
  expect(keychain.has(BIO_SERVICE)).toBe(false)

  // What the route does with the PIN typed there, followed by the step back to this screen.
  await enableBiometricUnlock('135790')
  await refocus(tree)
  expect(biometricSwitch(tree).props.value).toBe(true)

  await flip(tree, false)
  await press(tree, i18n.t('settings.biometricOffConfirm'))
  expect(keychain.has(BIO_SERVICE)).toBe(false)
  expect(biometricSwitch(tree).props.value).toBe(false)
  expect(mockNavigate).toHaveBeenCalledTimes(1)
})

// OB-11. The switch is an answer to the biometric offer, so whoever turned biometrics off here is not
// offered them again after the next keypad unlock.
describe('touching the switch marks the offer as made', () => {
  const OFFERED = `${RNFS.DocumentDirectoryPath}/biometric-offer.json`

  beforeEach(() => {
    ;(RNFS as unknown as { __reset: () => void }).__reset()
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('turning biometrics off leaves no offer for the next unlock', async () => {
    await enableBiometricUnlock('135790')
    const tree = await render()
    expect(await RNFS.exists(OFFERED)).toBe(false)

    await flip(tree, false)
    await press(tree, i18n.t('settings.biometricOffConfirm'))

    expect(keychain.has(BIO_SERVICE)).toBe(false)
    expect(await RNFS.exists(OFFERED)).toBe(true)
    expect(await biometricOfferAfterUnlock()).toBeNull()
  })

  test('turning biometrics on marks it too, before the PIN route opens', async () => {
    const tree = await render()

    await flip(tree, true)

    expect(mockNavigate).toHaveBeenCalledWith('EnableBiometrics')
    expect(await RNFS.exists(OFFERED)).toBe(true)
  })

  test('a mark that cannot be written still turns biometrics off', async () => {
    await enableBiometricUnlock('135790')
    const tree = await render()
    const write = RNFS.writeFile.bind(RNFS)
    jest.spyOn(RNFS, 'writeFile').mockImplementation(async (path, content, encoding) => {
      if (path === OFFERED) {
        throw new Error('disk full')
      }
      return write(path, content, encoding)
    })

    await flip(tree, false)
    await press(tree, i18n.t('settings.biometricOffConfirm'))

    expect(keychain.has(BIO_SERVICE)).toBe(false)
    expect(biometricSwitch(tree).props.value).toBe(false)
  })

  // With no touch the same unlock offers, so the mark above is what answers null.
  test('with the switch untouched, the next keypad unlock still offers', async () => {
    await render()
    expect(await biometricOfferAfterUnlock()).toBe('fingerprint')
  })
})

test('without enrolled biometry there is no biometric row', async () => {
  jest.mocked(Keychain.getSupportedBiometryType).mockResolvedValue(null)
  const tree = await render()

  expect(tree.root.findAllByType(Switch)).toHaveLength(0)
})

// Once biometric unlock has been on, turning it off or changing the PIN costs a security wait to turn it
// on again, which the screen says before either (S10 to S13 of the design).
describe('once biometric unlock has been on', () => {
  test('a line under the switch says what turning it off and changing the PIN cost (S10)', async () => {
    const before = await render()
    expect(texts(before)).not.toContain(i18n.t('settings.biometricWaitHint'))

    keychain.set(MARK, '1')
    const tree = await render()
    expect(biometricSwitch(tree).props.value).toBe(false)
    expect(texts(tree)).toContain(i18n.t('settings.biometricWaitHint'))
  })

  // The three lines that name the wait say its real length: one hour, or 24 hours while street
  // protection is on or its setting cannot be read.
  describe('the length the lines name', () => {
    const lines = ['biometricWaitHint', 'biometricOffBody', 'changePinBiometricBody'] as const

    async function seenWith(setup: () => void) {
      await enableBiometricUnlock('135790')
      setup()
      const tree = await render()
      const seen: Record<string, string[]> = {}
      seen.hint = texts(tree)
      await flip(tree, false)
      seen.off = texts(tree)
      await press(tree, i18n.t('common.cancel'))
      await press(tree, i18n.t('settings.changePin'))
      seen.pin = texts(tree)
      return seen
    }

    test('with protection off they say one hour', async () => {
      const seen = await seenWith(() => undefined)
      expect(seen.hint).toContain(i18n.t('settings.biometricWaitHint'))
      expect(seen.off).toContain(i18n.t('settings.biometricOffBody'))
      expect(seen.pin).toContain(i18n.t('settings.changePinBiometricBody'))
      expect(i18n.t('settings.biometricWaitHint')).toContain('one-hour')
    })

    test.each([
      ['on', () => keychain.set(STREET, JSON.stringify({ v: 1, l: { c: 'USD', a: 100 } }))],
      ['unreadable', () => keychain.set(STREET, 'torn')],
    ])('with protection %s they say 24 hours', async (_name, setup) => {
      const seen = await seenWith(setup)
      for (const [where, key] of [
        ['hint', lines[0]],
        ['off', lines[1]],
        ['pin', lines[2]],
      ] as const) {
        expect(seen[where]).toContain(i18n.t(`settings.${key}Day`))
        expect(seen[where]).not.toContain(i18n.t(`settings.${key}`))
      }
      expect(i18n.t('settings.biometricWaitHintDay')).toContain('24-hour')
    })
  })

  test('a mark that cannot be read still shows the line', async () => {
    store.fail(MARK, 'get')
    const tree = await render()
    expect(texts(tree)).toContain(i18n.t('settings.biometricWaitHint'))
  })

  test('turning it off asks first, and Cancel keeps it on (S11)', async () => {
    await enableBiometricUnlock('135790')
    const tree = await render()
    expect(texts(tree)).toContain(i18n.t('settings.biometricWaitHint'))

    await flip(tree, false)
    expect(texts(tree)).toEqual(
      expect.arrayContaining([i18n.t('settings.biometricOffTitle'), i18n.t('settings.biometricOffBody')]),
    )
    expect(keychain.has(BIO_SERVICE)).toBe(true)

    await press(tree, i18n.t('common.cancel'))
    expect(keychain.has(BIO_SERVICE)).toBe(true)
    expect(biometricSwitch(tree).props.value).toBe(true)

    await flip(tree, false)
    await press(tree, i18n.t('settings.biometricOffConfirm'))
    expect(keychain.has(BIO_SERVICE)).toBe(false)
    expect(keychain.get(MARK)).toBe('1')
    expect(biometricSwitch(tree).props.value).toBe(false)
  })

  test('changing the PIN with it on asks first, and goes on only from the confirm (S12)', async () => {
    await enableBiometricUnlock('135790')
    const tree = await render()

    await press(tree, i18n.t('settings.changePin'))
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(texts(tree)).toEqual(
      expect.arrayContaining([i18n.t('settings.changePinConfirmTitle'), i18n.t('settings.changePinBiometricBody')]),
    )

    await press(tree, i18n.t('common.cancel'))
    expect(mockNavigate).not.toHaveBeenCalled()

    await press(tree, i18n.t('settings.changePin'))
    const confirm = tree.root
      .findAllByType(GradientButton)
      .find(node => node.props.label === i18n.t('settings.changePin'))
    await ReactTestRenderer.act(async () => {
      confirm!.props.onPress()
    })
    await settle()
    expect(mockNavigate).toHaveBeenCalledWith('ChangePin')
  })

  test('changing the PIN with it off goes straight on', async () => {
    keychain.set(MARK, '1')
    const tree = await render()
    await press(tree, i18n.t('settings.changePin'))
    expect(mockNavigate).toHaveBeenCalledWith('ChangePin')
    expect(texts(tree)).not.toContain(i18n.t('settings.changePinConfirmTitle'))
  })

  test('a removal that fails says so under the row, keeps the switch on, and Try again turns it off (S13)', async () => {
    await enableBiometricUnlock('135790')
    const tree = await render()
    store.fail(BIO_SERVICE, 'reset')

    await flip(tree, false)
    await press(tree, i18n.t('settings.biometricOffConfirm'))
    expect(texts(tree)).toContain(i18n.t('settings.biometricOffFailed'))
    expect(keychain.has(BIO_SERVICE)).toBe(true)
    expect(biometricSwitch(tree).props.value).toBe(true)

    store.failing.clear()
    await flip(tree, false)
    expect(texts(tree)).not.toContain(i18n.t('settings.biometricOffFailed'))
    await press(tree, i18n.t('settings.biometricOffConfirm'))
    expect(keychain.has(BIO_SERVICE)).toBe(false)
    expect(biometricSwitch(tree).props.value).toBe(false)
  })

  test('a mark that cannot be written turns nothing off and says so', async () => {
    // An entry from a version before the mark, on a Keychain that refuses to write it.
    keychain.set(BIO_SERVICE, '135790')
    store.fail(MARK, 'set')
    const tree = await render()

    await flip(tree, false)
    await press(tree, i18n.t('settings.biometricOffConfirm'))
    expect(texts(tree)).toContain(i18n.t('settings.biometricOffFailed'))
    expect(keychain.has(BIO_SERVICE)).toBe(true)
    expect(biometricSwitch(tree).props.value).toBe(true)
  })
})
