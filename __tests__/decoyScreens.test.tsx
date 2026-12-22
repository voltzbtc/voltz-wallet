import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Switch, Text } from 'react-native'
import RNFS from 'react-native-fs'
import * as Keychain from 'react-native-keychain'
import i18n from '../src/i18n'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'
import { expectFootersPadded } from './support/allowanceScreens'
import { confirmQuestion, question } from './support/question'
import { PinSettingsScreen } from '../src/screens/PinSettingsScreen'
import {
  DecoyChangePinScreen,
  DecoyPinScreen,
  DecoyTurnOffScreen,
  DecoyTurnOnScreen,
  DecoyWalletScreen,
} from '../src/screens/DecoyPinScreens'
import { AddWalletRoute, ChangePinFlow } from '../src/navigation/RootNavigator'
import { ErrorBox } from '../src/components/ErrorBox'
import { MenuRow } from '../src/components/MenuRow'
import { Notice } from '../src/components/Notice'
import { changeSessionPin } from '../src/wallet/decoy'
import { DecoyNeedsConnection, DecoyNeedsNotificationService, saveDecoyAfterRegistering } from '../src/wallet/pushToken'
import { setSession } from '../src/wallet/session'

// The decoy PIN's screens over the real PIN, decoy and registry modules, a Keychain that keeps what it is
// given and a list of three wallets on disk. Turning it on, changing it and turning it off (D2 to D11),
// and what the decoy session is refused (I4).

const mockNavigate = jest.fn()
const mockGoBack = jest.fn()
const mockPopTo = jest.fn()
let mockParams: { failed?: number; refused?: string } | undefined
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    ...jest.requireActual('@react-navigation/native'),
    useNavigation: () => ({
      navigate: mockNavigate,
      goBack: mockGoBack,
      popTo: mockPopTo,
      canGoBack: () => true,
      setOptions: jest.fn(),
    }),
    useRoute: () => ({ params: mockParams }),
    useFocusEffect: (cb: () => void | (() => void)) => react.useEffect(cb, [cb]),
  }
})

// The cards are captured rather than drawn, since the real list runs on reanimated and gesture handler.
let mockList: { rows: Array<{ id: string; name: string; active: boolean }>; onPressRow: (row: unknown) => void } | null
jest.mock('../src/components/WalletList', () => ({
  WalletList: (props: typeof mockList) => {
    mockList = props
    return null
  },
}))

// The decoy save over the real one, which with no gateway domain in these builds writes as before; a test
// makes it refuse as it does when this phone's notifications cannot be updated (decoyPush.test.ts).
jest.mock('../src/wallet/pushToken', () => {
  const actual = jest.requireActual('../src/wallet/pushToken')
  return { ...actual, saveDecoyAfterRegistering: jest.fn(actual.saveDecoyAfterRegistering) }
})

const NAMES: Record<string, string> = { 'fp-a': 'Main', 'fp-b': 'Savings', 'fp-d': 'Daily', 'fp-e': 'Daily' }
jest.mock('../src/wallet/walletMeta', () => ({
  loadWalletMeta: jest.fn(async (fp: string) => ({ name: NAMES[fp] })),
}))

const FILE = `${RNFS.DocumentDirectoryPath}/wallets.json`
const PIN = 'com.voltz.wallet.pin'
const DECOY = 'com.voltz.wallet.pin.decoy'
const BIOMETRIC = 'com.voltz.wallet.biometric.currentSet'
const REAL = '135790'
const FAKE = '246802'
const A = { id: 'w_a', fingerprint: 'fp-a' }
const B = { id: 'w_b', fingerprint: 'fp-b' }
const D = { id: 'w_d', fingerprint: 'fp-d' }

let store: KeychainStore
let tree: ReactTestRenderer.ReactTestRenderer | null = null

async function list(...wallets: Array<{ id: string; fingerprint: string }>): Promise<void> {
  await RNFS.writeFile(FILE, JSON.stringify({ wallets, active: wallets[0]?.id ?? null }), 'utf8')
}

function withDecoy(wallet = D.id, pin = FAKE): void {
  store.entries.set(DECOY, pin)
  store.usernames.set(DECOY, wallet)
}

beforeEach(async () => {
  jest.clearAllMocks()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  store = installKeychainStore()
  store.entries.set(PIN, REAL)
  for (const w of [A, B, D]) {
    store.entries.set(`com.voltz.wallet.seed.${w.id}`, 'words')
  }
  await list(A, B, D)
  mockParams = undefined
  mockList = null
  setSession({ kind: 'full' })
  await i18n.changeLanguage('en-US')
  jest.mocked(Keychain.getSupportedBiometryType).mockResolvedValue(Keychain.BIOMETRY_TYPE.FACE_ID)
})

afterEach(async () => {
  if (tree) {
    const done = tree
    await ReactTestRenderer.act(async () => done.unmount())
    tree = null
  }
  setSession({ kind: 'full' })
})

afterAll(async () => {
  await i18n.changeLanguage('pt-BR')
})

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await ReactTestRenderer.act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
  }
}

async function render(element: React.ReactElement): Promise<ReactTestRenderer.ReactTestRenderer> {
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(element)
  })
  await settle()
  return tree!
}

const texts = (t: ReactTestRenderer.ReactTestRenderer): string[] =>
  t.root.findAllByType(Text).flatMap(node => (typeof node.props.children === 'string' ? [node.props.children] : []))

const rowLabels = (t: ReactTestRenderer.ReactTestRenderer): string[] =>
  t.root.findAllByType(MenuRow).map(node => node.props.label)

async function pressRow(t: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const row = t.root.findAllByType(MenuRow).find(node => node.props.label === label)
  if (!row) {
    throw new Error(`no row ${label}: ${rowLabels(t).join(' | ')}`)
  }
  await ReactTestRenderer.act(async () => row.props.onPress())
  await settle()
}

async function pressButton(t: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const button = t.root.findAll(node => typeof node.props.onPress === 'function' && node.props.label === label)[0]
  if (!button) {
    throw new Error(`no button ${label}: ${texts(t).join(' | ')}`)
  }
  await ReactTestRenderer.act(async () => button.props.onPress())
  await settle()
}

async function typePin(t: ReactTestRenderer.ReactTestRenderer, pin: string): Promise<void> {
  for (const digit of pin) {
    const key = t.root
      .findAll(n => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function')
      .find(n => n.findAllByType(Text).some(x => x.props.children === digit))
    if (!key) {
      throw new Error(`keypad digit not found: ${digit}`)
    }
    await ReactTestRenderer.act(async () => key.props.onPress())
    await settle()
  }
}

async function pick(walletId: string): Promise<void> {
  const row = mockList?.rows.find(r => r.id === walletId)
  if (!row) {
    throw new Error(`no card for ${walletId}`)
  }
  await ReactTestRenderer.act(async () => mockList!.onPressRow(row))
  await settle()
}

const decoyNow = () => ({ pin: store.entries.get(DECOY), wallet: store.usernames.get(DECOY) })

describe('PIN settings', () => {
  test('with no decoy, the decoy row says Off and opens turning it on, with no note on biometrics', async () => {
    const t = await render(<PinSettingsScreen />)
    expect(rowLabels(t)).toEqual(['Change PIN', 'Biometrics', 'Street protection', 'Decoy PIN'])
    expect(t.root.findAllByType(MenuRow).find(r => r.props.label === 'Decoy PIN')!.props.value).toBe('Off')
    expect(texts(t)).not.toContain(i18n.t('decoy.biometricNote'))
    await pressRow(t, 'Decoy PIN')
    expect(mockNavigate).toHaveBeenCalledWith('DecoyTurnOn')
  })

  test('with a decoy, the row says On and opens its settings, and a note says a PIN opens the app', async () => {
    withDecoy()
    const t = await render(<PinSettingsScreen />)
    expect(t.root.findAllByType(MenuRow).find(r => r.props.label === 'Decoy PIN')!.props.value).toBe('On')
    expect(texts(t)).toContain(
      'While the decoy PIN is on, a PIN opens the app. Biometrics still confirm the recovery phrase and street protection.',
    )
    await pressRow(t, 'Decoy PIN')
    expect(mockNavigate).toHaveBeenCalledWith('DecoyPin')
  })

  test('a decoy that cannot be read counts as on, as the street setting does', async () => {
    store.fail(DECOY, 'get')
    const t = await render(<PinSettingsScreen />)
    expect(t.root.findAllByType(MenuRow).find(r => r.props.label === 'Decoy PIN')!.props.value).toBe('On')
    expect(texts(t)).toContain(i18n.t('decoy.biometricNote'))
  })

  // I4, D16.
  test('the decoy session draws Change PIN and Street protection alone, and Change PIN asks nothing first', async () => {
    withDecoy()
    store.entries.set(BIOMETRIC, REAL)
    setSession({ kind: 'decoy', wallet: D.id })
    const t = await render(<PinSettingsScreen />)
    expect(rowLabels(t)).toEqual(['Change PIN', 'Street protection'])
    expect(t.root.findAllByType(Switch)).toHaveLength(0)
    expect(texts(t).join(' ')).not.toMatch(/decoy|biometric/i)
    await pressRow(t, 'Change PIN')
    expect(question(t)).toBeNull()
    expect(mockNavigate).toHaveBeenCalledWith('ChangePin')
  })
})

describe('the decoy session (I4)', () => {
  beforeEach(() => {
    withDecoy()
    setSession({ kind: 'decoy', wallet: D.id })
  })

  test.each([
    ['DecoyPin', DecoyPinScreen],
    ['DecoyTurnOn', DecoyTurnOnScreen],
    ['DecoyWallet', DecoyWalletScreen],
    ['DecoyChangePin', DecoyChangePinScreen],
    ['DecoyTurnOff', DecoyTurnOffScreen],
    ['AddWallet', AddWalletRoute],
  ])('%s draws nothing and goes back', async (_name, Route) => {
    const t = await render(<Route />)
    expect(t.toJSON()).toBeNull()
    expect(mockGoBack).toHaveBeenCalledTimes(1)
    expect(mockList).toBeNull()
  })

  test('Change PIN takes the decoy PIN as the current one and rewrites the decoy entry alone', async () => {
    store.entries.set(BIOMETRIC, REAL)
    const t = await render(<ChangePinFlow onDone={changeSessionPin} />)
    // The real PIN is not this session's PIN.
    await typePin(t, REAL)
    expect(texts(t)).toContain(i18n.t('pin.wrong'))
    await typePin(t, FAKE)
    expect(texts(t)).toContain('Enter new PIN')
    await typePin(t, '112233')
    await typePin(t, '112233')
    expect(decoyNow()).toEqual({ pin: '112233', wallet: D.id })
    expect(store.entries.get(PIN)).toBe(REAL)
    expect(store.entries.get(BIOMETRIC)).toBe(REAL)
  })
})

describe('Change PIN in the full session', () => {
  test('a new PIN equal to the decoy PIN is refused on the keypad and nothing is written', async () => {
    withDecoy()
    const onDone = jest.fn(changeSessionPin)
    const t = await render(<ChangePinFlow onDone={onDone} />)
    await typePin(t, REAL)
    await typePin(t, FAKE)
    await typePin(t, FAKE)
    expect(texts(t)).toContain('Use a PIN different from your decoy PIN.')
    expect(texts(t)).toContain('Enter new PIN')
    expect(texts(t)).not.toContain(i18n.t('pin.saveFailed'))
    expect(store.entries.get(PIN)).toBe(REAL)
    expect(decoyNow()).toEqual({ pin: FAKE, wallet: D.id })
    await typePin(t, '112233')
    await typePin(t, '112233')
    expect(store.entries.get(PIN)).toBe('112233')
  })
})

describe('turning the decoy on', () => {
  test('picks a wallet, takes the real PIN, the decoy PIN twice, and says what changed (D2 to D7)', async () => {
    const t = await render(<DecoyTurnOnScreen />)
    expect(texts(t)).toEqual(
      expect.arrayContaining([
        'Pick the wallet it opens',
        'At the lock, the decoy PIN opens Voltz showing only this wallet. Your PIN still opens everything.',
        'Pick one with a small balance. You keep using it as usual, and biometrics stop opening the app while the decoy PIN is on.',
      ]),
    )
    expect(mockList!.rows.map(r => [r.name, r.active])).toEqual([
      ['Main', false],
      ['Savings', false],
      ['Daily', false],
    ])
    await pick(D.id)
    expect(texts(t)).toContain('Enter your PIN')
    // Only the real PIN passes, counted as a wrong one otherwise.
    await typePin(t, '000000')
    expect(texts(t)).toContain(i18n.t('pin.wrong'))
    await typePin(t, REAL)
    expect(texts(t)).toContain('Create the decoy PIN')
    await typePin(t, FAKE)
    await typePin(t, FAKE)
    expect(decoyNow()).toEqual({ pin: FAKE, wallet: D.id })
    expect(texts(t)).toEqual(
      expect.arrayContaining([
        'Decoy PIN is on',
        'At the lock, it opens Voltz with only Daily (fp-d). Your PIN opens everything, as before.',
        'Biometrics no longer open the app. Type a PIN at the lock.',
        'Notifications stop showing amounts, for every wallet.',
        'Forgot PIN still erases every wallet on this phone.',
      ]),
    )
    expectFootersPadded(t)
    await pressButton(t, 'Done')
    expect(mockGoBack).toHaveBeenCalledTimes(1)
  })

  // A listed wallet with no seed on this phone (a backup carried to a new one) would only be refused at
  // the last step, with a Try again that never passes, so it is not offered. A seed read that fails is
  // not an absent seed, and that wallet is offered.
  test('offers only wallets whose seed is on this phone, and keeps one whose seed could not be read', async () => {
    store.entries.delete(`com.voltz.wallet.seed.${B.id}`)
    store.fail(`com.voltz.wallet.seed.${D.id}`, 'has')
    await render(<DecoyTurnOnScreen />)
    expect(mockList!.rows.map(r => r.id)).toEqual([A.id, D.id])
  })

  test('with two wallets listed and one seed on this phone, the one is offered rather than Add wallet', async () => {
    await list(A, B)
    store.entries.delete(`com.voltz.wallet.seed.${B.id}`)
    const t = await render(<DecoyTurnOnScreen />)
    expect(t.root.findAllByType(Notice)).toHaveLength(0)
    expect(mockList!.rows.map(r => r.id)).toEqual([A.id])
  })

  test('with one wallet, it asks for a second and offers Add wallet (D3)', async () => {
    await list(D)
    const t = await render(<DecoyTurnOnScreen />)
    expect(t.root.findAllByType(Notice)).toHaveLength(1)
    expect(texts(t)).toContain(
      'Add a second wallet first. The decoy PIN opens one wallet and keeps the others out of sight.',
    )
    expect(mockList).toBeNull()
    await pressButton(t, 'Add wallet')
    expect(mockNavigate).toHaveBeenCalledWith('AddWallet')
  })

  test('a decoy PIN equal to the real PIN is refused on the keypad, which starts over (D6)', async () => {
    const t = await render(<DecoyTurnOnScreen />)
    await pick(D.id)
    await typePin(t, REAL)
    await typePin(t, REAL)
    await typePin(t, REAL)
    expect(texts(t)).toContain('Use a PIN different from your app PIN.')
    expect(texts(t)).toContain('Create the decoy PIN')
    expect(texts(t)).not.toContain(i18n.t('pin.saveFailed'))
    expect(store.entries.has(DECOY)).toBe(false)
    await typePin(t, FAKE)
    await typePin(t, FAKE)
    expect(decoyNow()).toEqual({ pin: FAKE, wallet: D.id })
  })
})

// The two refusals of the decoy save, each with what it says (COPY).
const saveRefusals: Array<[string, () => Error, string]> = [
  [
    'DecoyNeedsConnection',
    () => new DecoyNeedsConnection(),
    "Couldn't update notifications for the decoy PIN, so nothing changed. Check your connection and try again.",
  ],
  [
    'DecoyNeedsNotificationService',
    () => new DecoyNeedsNotificationService(),
    "Couldn't update notifications for the decoy PIN, so nothing changed. Try again in a moment. If it keeps happening, turn off notifications for Voltz in your phone's settings, then try again.",
  ],
]

describe('the decoy save refused', () => {
  test.each(saveRefusals)('turning it on, %s is said on the keypad, which starts over, and nothing is written', async (_name, refusal, said) => {
    jest.mocked(saveDecoyAfterRegistering).mockRejectedValueOnce(refusal())
    const t = await render(<DecoyTurnOnScreen />)
    await pick(D.id)
    await typePin(t, REAL)
    await typePin(t, FAKE)
    await typePin(t, FAKE)
    expect(texts(t)).toContain(said)
    expect(texts(t)).toContain('Create the decoy PIN')
    expect(texts(t)).not.toContain(i18n.t('pin.saveFailed'))
    expect(store.entries.has(DECOY)).toBe(false)
    await typePin(t, FAKE)
    await typePin(t, FAKE)
    expect(decoyNow()).toEqual({ pin: FAKE, wallet: D.id })
  })

  test.each(saveRefusals)('moving it, %s is said under the caption of the settings, and the decoy stays', async (name, refusal, said) => {
    withDecoy()
    jest.mocked(saveDecoyAfterRegistering).mockRejectedValueOnce(refusal())
    const t = await render(<DecoyWalletScreen />)
    await pick(B.id)
    await typePin(t, REAL)
    expect(mockPopTo).toHaveBeenCalledWith('DecoyPin', {
      failed: expect.any(Number),
      refused: name === 'DecoyNeedsConnection' ? 'needsConnection' : 'needsNotificationService',
    })
    expect(decoyNow()).toEqual({ pin: FAKE, wallet: D.id })

    mockParams = mockPopTo.mock.calls[0][1]
    const settings = await render(<DecoyPinScreen />)
    expect(settings.root.findAllByType(ErrorBox).map(box => box.props.message)).toEqual([said])
    await pressRow(settings, 'Change decoy PIN')
    expect(settings.root.findAllByType(ErrorBox).map(box => box.props.message)).toEqual([null])
  })
})

describe('the decoy settings', () => {
  beforeEach(() => withDecoy())

  test('name the wallet it opens, and turning off asks first and then takes the real PIN (D9, D10)', async () => {
    const t = await render(<DecoyPinScreen />)
    expect(rowLabels(t)).toEqual(['Wallet it opens', 'Change decoy PIN', 'Turn off decoy PIN'])
    expect(t.root.findAllByType(MenuRow)[0].props.value).toBe('Daily')
    expect(texts(t)).toContain(
      'At the lock, the decoy PIN opens Voltz with only Daily (fp-d). Changing anything here asks for your PIN.',
    )
    await pressRow(t, 'Turn off decoy PIN')
    expect(question(t)).toMatchObject({
      title: 'Turn off the decoy PIN?',
      body: 'It stops opening the app, and biometrics can open Voltz again. Your PIN is asked next.',
      confirm: 'Turn off',
    })
    expect(store.entries.has(DECOY)).toBe(true)
    await confirmQuestion(t)
    await settle()
    expect(mockNavigate).toHaveBeenCalledWith('DecoyTurnOff')

    const off = await render(<DecoyTurnOffScreen />)
    await typePin(off, REAL)
    expect(store.entries.has(DECOY)).toBe(false)
    expect(mockPopTo).toHaveBeenCalledWith('PinSettings')
  })

  test('another wallet offers only wallets whose seed is on this phone', async () => {
    store.entries.delete(`com.voltz.wallet.seed.${A.id}`)
    await render(<DecoyWalletScreen />)
    expect(mockList!.rows.map(r => r.id)).toEqual([B.id, D.id])
  })

  // Two wallets may share a name, so the sentence carries the id the drawer shows, in the language's
  // own parentheses, and says the name alone when the list no longer names the wallet.
  test('the caption tells two wallets of one name apart by their id', async () => {
    await list(A, B, D, { id: 'w_e', fingerprint: 'fp-e' })
    withDecoy('w_e')
    const t = await render(<DecoyPinScreen />)
    expect(t.root.findAllByType(MenuRow)[0].props.value).toBe('Daily')
    expect(texts(t)).toContain(
      'At the lock, the decoy PIN opens Voltz with only Daily (fp-e). Changing anything here asks for your PIN.',
    )
    await ReactTestRenderer.act(async () => {
      await i18n.changeLanguage('ja')
    })
    expect(i18n.t('decoy.walletWithId', { name: 'Daily', id: 'fp-e' })).toBe('Daily（fp-e）')
    await ReactTestRenderer.act(async () => {
      await i18n.changeLanguage('en-US')
    })

    await list(A, B)
    const gone = await render(<DecoyPinScreen />)
    expect(texts(gone)).toContain(
      `At the lock, the decoy PIN opens Voltz with only ${i18n.t('drawer.walletName')}. Changing anything here asks for your PIN.`,
    )
  })

  test('another wallet keeps the decoy PIN and asks the real PIN first', async () => {
    const t = await render(<DecoyWalletScreen />)
    expect(mockList!.rows.filter(r => r.active).map(r => r.id)).toEqual([D.id])
    await pick(B.id)
    expect(decoyNow()).toEqual({ pin: FAKE, wallet: D.id })
    await typePin(t, REAL)
    expect(decoyNow()).toEqual({ pin: FAKE, wallet: B.id })
    expect(mockGoBack).toHaveBeenCalledTimes(1)
    expect(mockPopTo).not.toHaveBeenCalled()
  })

  test('a new decoy PIN takes the real PIN first, and one equal to it is refused', async () => {
    const t = await render(<DecoyChangePinScreen />)
    await typePin(t, REAL)
    await typePin(t, REAL)
    await typePin(t, REAL)
    expect(texts(t)).toContain('Use a PIN different from your app PIN.')
    expect(decoyNow()).toEqual({ pin: FAKE, wallet: D.id })
    await typePin(t, '112233')
    await typePin(t, '112233')
    expect(decoyNow()).toEqual({ pin: '112233', wallet: D.id })
    expect(mockGoBack).toHaveBeenCalledTimes(1)
  })

  test('a change that could not be saved goes back to the settings, which say so until a row is pressed (D11)', async () => {
    store.fail(DECOY, 'set')
    const t = await render(<DecoyWalletScreen />)
    await pick(B.id)
    await typePin(t, REAL)
    expect(mockPopTo).toHaveBeenCalledWith('DecoyPin', { failed: expect.any(Number) })
    expect(decoyNow()).toEqual({ pin: FAKE, wallet: D.id })

    mockParams = mockPopTo.mock.calls[0][1]
    const settings = await render(<DecoyPinScreen />)
    const failure = 'Couldn\'t save this on the phone. Nothing changed. Try again.'
    expect(settings.root.findAllByType(ErrorBox).map(box => box.props.message)).toEqual([failure])
    await pressRow(settings, 'Change decoy PIN')
    expect(settings.root.findAllByType(ErrorBox).map(box => box.props.message)).toEqual([null])
  })

  test('the decoy PIN does not pass for the real PIN where a change asks for it', async () => {
    const t = await render(<DecoyTurnOffScreen />)
    await typePin(t, FAKE)
    expect(texts(t)).toContain(i18n.t('pin.wrong'))
    expect(decoyNow()).toEqual({ pin: FAKE, wallet: D.id })
    expect(mockPopTo).not.toHaveBeenCalled()
  })

  test('turning off that fails comes back to the settings with the failure', async () => {
    store.fail(DECOY, 'reset')
    const t = await render(<DecoyTurnOffScreen />)
    await typePin(t, REAL)
    expect(mockPopTo).toHaveBeenCalledWith('DecoyPin', { failed: expect.any(Number) })
    expect(store.entries.has(DECOY)).toBe(true)
  })

  test('a decoy that cannot be read is said, with a way to read again', async () => {
    store.fail(DECOY, 'get')
    const t = await render(<DecoyPinScreen />)
    expect(t.root.findAllByType(ErrorBox).map(box => box.props.message)).toEqual([
      "Couldn't read the decoy PIN on this phone. Try again.",
    ])
    expect(rowLabels(t)).toEqual([])
  })
})
