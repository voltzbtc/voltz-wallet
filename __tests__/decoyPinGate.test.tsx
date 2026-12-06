import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Text } from 'react-native'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { ChangePinFlow } from '../src/navigation/RootNavigator'
import { PinScreen } from '../src/screens/PinScreen'
import { setSession } from '../src/wallet/session'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'

// A PIN gate inside an open session, over the real PIN check, a Keychain that keeps what it is given and
// a list of A and the decoy D: it takes the PIN of the session in front and counts the other one as
// wrong, with no caller asking. Only the lock takes either.

const PIN = 'com.voltz.wallet.pin'
const DECOY = 'com.voltz.wallet.pin.decoy'
const REAL = '123456'
const FAKE = '246810'

let store: KeychainStore

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await ReactTestRenderer.act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
  }
}

async function render(node: React.JSX.Element): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(node)
  })
  await settle()
  return tree
}

async function typePin(tree: ReactTestRenderer.ReactTestRenderer, pin: string): Promise<void> {
  for (const digit of pin) {
    const key = tree.root
      .findAll(n => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function')
      .find(n => n.findAllByType(Text).some(t => t.props.children === digit))!
    await ReactTestRenderer.act(async () => {
      key.props.onPress()
    })
  }
  await settle()
}

const texts = (tree: ReactTestRenderer.ReactTestRenderer): string[] =>
  tree.root.findAllByType(Text).flatMap(n => (typeof n.props.children === 'string' ? [n.props.children] : []))

beforeAll(async () => {
  await i18n.changeLanguage('en-US')
})

afterAll(async () => {
  await i18n.changeLanguage('pt-BR')
})

beforeEach(async () => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  store = installKeychainStore()
  store.entries.set(PIN, REAL)
  store.entries.set(DECOY, FAKE)
  store.usernames.set(DECOY, 'w_d')
  store.entries.set('com.voltz.wallet.seed.w_a', 'words a')
  store.entries.set('com.voltz.wallet.seed.w_d', 'words d')
  await RNFS.writeFile(
    `${RNFS.DocumentDirectoryPath}/wallets.json`,
    JSON.stringify({ active: 'w_a', wallets: [{ id: 'w_a', fingerprint: 'fp-a' }, { id: 'w_d', fingerprint: 'fp-d' }] }),
    'utf8',
  )
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  setSession({ kind: 'full' })
  jest.restoreAllMocks()
})

describe("Change PIN's current-PIN step", () => {
  it('in the decoy session, refuses the real PIN and takes the decoy PIN', async () => {
    setSession({ kind: 'decoy', wallet: 'w_d' })
    const tree = await render(<ChangePinFlow onDone={() => undefined} />)
    await typePin(tree, REAL)
    expect(texts(tree)).toContain(i18n.t('pin.wrong'))
    expect(texts(tree)).not.toContain(i18n.t('pin.new'))
    await typePin(tree, FAKE)
    expect(texts(tree)).toContain(i18n.t('pin.new'))
  })

  it('in the full session, refuses the decoy PIN and takes the real PIN', async () => {
    const tree = await render(<ChangePinFlow onDone={() => undefined} />)
    await typePin(tree, FAKE)
    expect(texts(tree)).toContain(i18n.t('pin.wrong'))
    expect(texts(tree)).not.toContain(i18n.t('pin.new'))
    await typePin(tree, REAL)
    expect(texts(tree)).toContain(i18n.t('pin.new'))
  })
})

describe('a keypad given no accept mode', () => {
  it("counts the other session's PIN as wrong, and the lock's mode takes it", async () => {
    setSession({ kind: 'decoy', wallet: 'w_d' })
    const gate = jest.fn()
    const tree = await render(<PinScreen mode="enter" biometrics={false} onDone={gate} />)
    await typePin(tree, REAL)
    expect(gate).not.toHaveBeenCalled()

    const lock = jest.fn()
    const lockTree = await render(<PinScreen mode="enter" accept="either" biometrics={false} onDone={lock} />)
    await typePin(lockTree, REAL)
    expect(lock).toHaveBeenCalledWith(REAL, { kind: 'full' })
  })
})
