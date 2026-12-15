import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Text } from 'react-native'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'
import { question } from './support/question'
import { WalletsScreen } from '../src/screens/WalletsScreen'
import { EditWalletScreen } from '../src/screens/EditWalletScreen'
import { LoginScreen } from '../src/screens/LoginScreen'
import { DrawerContent } from '../src/navigation/DrawerContent'
import { WalletPickerSheet } from '../src/components/WalletPickerSheet'
import { AddRow } from '../src/components/AddRow'
import { GradientButton } from '../src/components/GradientButton'
import { Touch } from '../src/components/Touch'
import { sparkParseLnurlAuth } from '../src/wallet/spark'
import { setSession } from '../src/wallet/session'

// What the decoy session shows of a phone holding three wallets (I1), over the real registry and
// session: every screen that lists, counts or names wallets sees the decoy wallet alone, drawn as a
// phone that holds one. Each case is measured first in the full session, which shows all three, so a
// view that leaks the others has something to fail on. Then the removal notes of the full session (D12).

const mockNavigate = jest.fn()
const mockSetOptions = jest.fn()
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    useNavigation: () => ({
      navigate: mockNavigate,
      setOptions: mockSetOptions,
      goBack: jest.fn(),
      setParams: jest.fn(),
      popToTop: jest.fn(),
      isFocused: () => true,
      addListener: () => () => undefined,
    }),
    useRoute: () => ({ params: { destination: 'keyauth://stacker.news/api/lnauth?tag=login&k1=00' } }),
    useFocusEffect: (cb: () => void) => react.useEffect(cb, []),
    usePreventRemove: () => undefined,
  }
})
jest.mock('@react-navigation/drawer', () => ({
  DrawerContentScrollView: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('../__mocks__/react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}))

let mockList: { rows: Array<{ id: string; active: boolean }>; onRemove: (row: unknown) => void } | null
jest.mock('../src/components/WalletList', () => ({
  WalletList: (props: typeof mockList) => {
    mockList = props
    return null
  },
}))

const mockNames: Record<string, string> = { aaaa1111: 'Main', bbbb2222: 'Savings', dddd4444: 'Daily' }
jest.mock('../src/wallet/walletMeta', () => ({
  ...jest.requireActual('../src/wallet/walletMeta'),
  loadWalletMeta: jest.fn(async (fp: string) => ({ name: mockNames[fp] })),
}))

// The identity the drawer and the edit screen draw, read through the registry's own active wallet,
// which is the session's.
jest.mock('../src/wallet/wallet', () => {
  const registry = jest.requireActual('../src/wallet/walletRegistry')
  const fingerprints: Record<string, string> = { w_a: 'aaaa1111', w_b: 'bbbb2222', w_d: 'dddd4444' }
  return {
    getWalletIdentity: jest.fn(async () => ({ fingerprint: fingerprints[(await registry.getActiveWalletId()) ?? ''] })),
    onActiveWalletChanged: () => () => undefined,
    holdsLiveExit: jest.fn(async () => false),
    isWalletSeedAbsent: () => false,
    removeWalletById: jest.fn(async () => undefined),
    switchWalletWithoutReconnecting: jest.fn(async () => undefined),
  }
})
jest.mock('../src/wallet/passkey', () => ({
  ...jest.requireActual('../src/wallet/passkey'),
  passkeyRemovalNote: jest.fn(async () => null),
}))
jest.mock('../src/wallet/spark', () => ({
  SparkSignerMoved: class extends Error {},
  sparkParseLnurlAuth: jest.fn(),
  sparkLnurlAuth: jest.fn(),
  sparkForgetLnurlAuth: jest.fn(),
  onSparkConnected: jest.fn(() => () => undefined),
}))
jest.mock('../src/wallet/settings', () => ({
  ...jest.requireActual('../src/wallet/settings'),
  loadDisplayCurrency: jest.fn(async () => null),
}))
jest.mock('../src/config', () => ({
  ...jest.requireActual('../src/config'),
  getBreezLnurlDomain: jest.fn(() => ''),
}))

const FILE = `${RNFS.DocumentDirectoryPath}/wallets.json`
const A = { id: 'w_a', fingerprint: 'aaaa1111' }
const B = { id: 'w_b', fingerprint: 'bbbb2222' }
const D = { id: 'w_d', fingerprint: 'dddd4444' }

let store: KeychainStore
let tree: ReactTestRenderer.ReactTestRenderer | null = null

async function list(active: string, ...wallets: Array<{ id: string; fingerprint: string }>): Promise<void> {
  await RNFS.writeFile(FILE, JSON.stringify({ wallets, active }), 'utf8')
}

const decoySession = () => setSession({ kind: 'decoy', wallet: D.id })

beforeEach(async () => {
  jest.clearAllMocks()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  store = installKeychainStore()
  store.entries.set('com.voltz.wallet.pin', '135790')
  store.entries.set('com.voltz.wallet.pin.decoy', '246802')
  store.usernames.set('com.voltz.wallet.pin.decoy', D.id)
  for (const w of [A, B, D]) {
    store.entries.set(`com.voltz.wallet.seed.${w.id}`, 'words')
  }
  // The file's own active wallet is not the decoy one, so a view that reads the file is caught.
  await list(A.id, A, B, D)
  mockList = null
  setSession({ kind: 'full' })
  await i18n.changeLanguage('en-US')
  jest.mocked(sparkParseLnurlAuth).mockResolvedValue({
    handle: 'auth1',
    domain: 'stacker.news',
    action: 'login',
    walletId: D.id,
  })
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
  t.root.findAllByType(Text).flatMap(node => {
    const children = node.props.children
    return (Array.isArray(children) ? children : [children]).filter((c): c is string => typeof c === 'string')
  })

// The header's Edit, which a list of one never offers.
function headerAction(): unknown {
  const options = mockSetOptions.mock.calls.at(-1)?.[0] as { unstable_headerRightItems?: () => unknown[] } | undefined
  return options?.unstable_headerRightItems?.()[0]
}

const removeButton = (t: ReactTestRenderer.ReactTestRenderer) =>
  t.root.findAllByType(GradientButton).find(node => node.props.label === 'Remove wallet')

const picker = (exclude?: string) => (
  <WalletPickerSheet visible title="Pick" excludeWalletId={exclude} onClose={() => undefined} onPick={() => undefined} />
)

const pickerNames = (t: ReactTestRenderer.ReactTestRenderer): string[] =>
  t.root.findAllByType(Touch).flatMap(node => (node.props.label === 'Close' ? [] : [node.props.label]))

describe('the decoy session shows the decoy wallet alone (I1)', () => {
  test('Wallets: one card, active, with no Add wallet and no Edit', async () => {
    const full = await render(<WalletsScreen />)
    expect(mockList!.rows.map(r => r.id)).toEqual([A.id, B.id, D.id])
    expect(full.root.findAllByType(AddRow)).toHaveLength(1)
    expect(headerAction()).toBeTruthy()
    await ReactTestRenderer.act(async () => full.unmount())

    decoySession()
    mockSetOptions.mockClear()
    const decoy = await render(<WalletsScreen />)
    expect(mockList!.rows.map(r => [r.id, r.active])).toEqual([[D.id, true]])
    expect(decoy.root.findAllByType(AddRow)).toHaveLength(0)
    expect(headerAction()).toBeUndefined()
  })

  test('the wallet picker lists the decoy wallet alone, and Domain\'s picker, which leaves it out, has none', async () => {
    const full = await render(picker(A.id))
    expect(pickerNames(full)).toEqual(['Savings', 'Daily'])
    await ReactTestRenderer.act(async () => full.unmount())

    decoySession()
    const all = await render(picker())
    expect(pickerNames(all)).toEqual(['Daily'])
    await ReactTestRenderer.act(async () => all.unmount())

    const domain = await render(picker(D.id))
    expect(pickerNames(domain)).toEqual([])
    expect(texts(domain)).toContain(i18n.t('receive.lnTransferNoWallets'))
  })

  test('Edit wallet edits the decoy wallet and offers no removal, as a phone with one wallet does', async () => {
    const full = await render(<EditWalletScreen />)
    expect(full.root.findAll(n => n.props.value === 'Main' && n.props.onChangeText).length).toBeGreaterThan(0)
    expect(removeButton(full)).toBeDefined()
    await ReactTestRenderer.act(async () => full.unmount())

    decoySession()
    const decoy = await render(<EditWalletScreen />)
    expect(decoy.root.findAll(n => n.props.value === 'Daily' && n.props.onChangeText).length).toBeGreaterThan(0)
    expect(removeButton(decoy)).toBeUndefined()
  })

  test('a site\'s sign-in names no signer, as with one wallet', async () => {
    const full = await render(<LoginScreen />)
    expect(texts(full)).toEqual(expect.arrayContaining(['With', 'Daily']))
    await ReactTestRenderer.act(async () => full.unmount())

    decoySession()
    const decoy = await render(<LoginScreen />)
    expect(texts(decoy)).not.toContain('With')
    expect(texts(decoy).join(' ')).not.toMatch(/Main|Savings|Daily/)
  })

  test('the drawer names the decoy wallet', async () => {
    const identity = (t: ReactTestRenderer.ReactTestRenderer) =>
      t.root.findAllByType(Touch).find(node => node.props.hitSlop !== undefined && /,/.test(node.props.label ?? ''))
        ?.props.label as string | undefined
    const full = await render(<DrawerContent {...({} as React.ComponentProps<typeof DrawerContent>)} />)
    expect(identity(full)).toMatch(/^Main/)
    await ReactTestRenderer.act(async () => full.unmount())

    decoySession()
    const decoy = await render(<DrawerContent {...({} as React.ComponentProps<typeof DrawerContent>)} />)
    expect(identity(decoy)).toMatch(/^Daily/)
    expect(texts(decoy).join(' ')).not.toMatch(/Main|Savings/)
  })
})

describe('removing a wallet the decoy PIN depends on, in the full session (D12)', () => {
  const OWN = 'This wallet opens with the decoy PIN, so the decoy PIN turns off too.'
  const LEAVES_ONE = 'Only one wallet would be left, so the decoy PIN turns off too.'

  async function walletsBody(id: string): Promise<string> {
    const t = await render(<WalletsScreen />)
    const row = mockList!.rows.find(r => r.id === id)
    await ReactTestRenderer.act(async () => mockList!.onRemove(row))
    await settle()
    return question(t)?.body ?? ''
  }

  async function editBody(): Promise<string> {
    const t = await render(<EditWalletScreen />)
    await ReactTestRenderer.act(async () => removeButton(t)!.props.onPress())
    await settle()
    return question(t)?.body ?? ''
  }

  test('Wallets: the decoy wallet says the decoy PIN goes with it, another of three warns as usual', async () => {
    expect(await walletsBody(D.id)).toMatch(new RegExp(`^${OWN}`))
    await ReactTestRenderer.act(async () => tree!.unmount())
    tree = null
    expect(await walletsBody(B.id)).toBe(i18n.t('editWallet.removeWarning'))
  })

  test('Wallets: removing one of two leaves one, so the decoy PIN goes too', async () => {
    await list(A.id, A, D)
    expect(await walletsBody(A.id)).toMatch(new RegExp(`^${LEAVES_ONE}`))
  })

  test('Wallets: with no decoy PIN, the warning is the usual one', async () => {
    store.entries.delete('com.voltz.wallet.pin.decoy')
    expect(await walletsBody(D.id)).toBe(i18n.t('editWallet.removeWarning'))
  })

  test('Edit wallet: the decoy wallet, and one of two, say the decoy PIN goes too', async () => {
    await list(D.id, A, B, D)
    expect(await editBody()).toMatch(new RegExp(`^${OWN}`))
    await ReactTestRenderer.act(async () => tree!.unmount())
    tree = null
    await list(A.id, A, D)
    expect(await editBody()).toMatch(new RegExp(`^${LEAVES_ONE}`))
  })
})
