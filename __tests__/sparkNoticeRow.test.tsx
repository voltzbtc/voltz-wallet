import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AppState } from 'react-native'
import i18n from '../src/i18n'
import { NotificationSettingsScreen } from '../src/screens/NotificationSettingsScreen'
import { SparkNoticeSheet } from '../src/components/SparkNoticeSheet'
import { Toggle } from '../src/components/Toggle'
import { Skeleton } from '../src/components/Skeleton'
import { ErrorBox } from '../src/components/ErrorBox'
import { GradientButton } from '../src/components/GradientButton'
import {
  noteSparkNoticeCardShown,
  readSparkNotice,
  sparkNoticeAvailable,
  turnSparkNoticeOff,
  turnSparkNoticeOn,
} from '../src/wallet/sparkWatch'
import { ensurePushRegistered, pushPromptDue, requestNotificationPermission } from '../src/wallet/pushToken'
import { loadRegistry } from '../src/wallet/walletRegistry'
import { hasDecoyPin } from '../src/wallet/pin'
import { setSession } from '../src/wallet/session'

// The row under Notifications for the connected wallet, state by state, over the module that answers it.
jest.mock('../src/wallet/sparkWatch', () => ({
  sparkNoticeAvailable: jest.fn(() => true),
  readSparkNotice: jest.fn(async () => 'off'),
  turnSparkNoticeOn: jest.fn(async () => 'on'),
  turnSparkNoticeOff: jest.fn(async () => 'off'),
  noteSparkNoticeCardShown: jest.fn(async () => undefined),
}))
jest.mock('../src/wallet/spark', () => ({ connectActiveSpark: jest.fn(async () => undefined) }))
jest.mock('../src/wallet/identitySigner', () => ({
  walletSigner: jest.fn(async () => ({ walletId: 'primary', pubkey: '02' + 'd4'.repeat(32), sign: jest.fn() })),
}))
jest.mock('../src/wallet/walletRegistry', () => ({
  loadRegistry: jest.fn(async () => ({ wallets: [{ id: 'primary', fingerprint: 'f1' }], activeId: 'primary' })),
}))
jest.mock('../src/wallet/pin', () => ({
  ...jest.requireActual('../src/wallet/pin'),
  hasDecoyPin: jest.fn(async () => false),
}))
jest.mock('../src/wallet/walletMeta', () => ({ loadWalletMeta: jest.fn(async () => ({ name: 'Daily' })) }))
jest.mock('../src/wallet/pushToken', () => ({
  ensurePushRegistered: jest.fn(async () => true),
  requestNotificationPermission: jest.fn(async () => true),
  pushPromptDue: jest.fn(async () => false),
}))

const read = jest.mocked(readSparkNotice)
const on = jest.mocked(turnSparkNoticeOn)
const off = jest.mocked(turnSparkNoticeOff)
const allowed = jest.mocked(requestNotificationPermission)
const promptDue = jest.mocked(pushPromptDue)
const cardShown = jest.mocked(noteSparkNoticeCardShown)

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<NotificationSettingsScreen />)
  })
  return tree
}

const texts = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root.findAll(node => typeof node.props.children === 'string').map(node => node.props.children as string)
const toggle = (tree: ReactTestRenderer.ReactTestRenderer) => tree.root.findAllByType(Toggle)
const skeletons = (tree: ReactTestRenderer.ReactTestRenderer) => tree.root.findAllByType(Skeleton).length
const sheet = (tree: ReactTestRenderer.ReactTestRenderer) => tree.root.findByType(SparkNoticeSheet)
const error = (tree: ReactTestRenderer.ReactTestRenderer) => tree.root.findByType(ErrorBox).props.message
const sheetButton = (tree: ReactTestRenderer.ReactTestRenderer) =>
  sheet(tree).findAllByType(GradientButton).find(b => b.props.label === i18n.t('notifications.sparkTurnOn'))!

// Switch, sheet and its "turn on" button, the way a person turns the notice on.
async function switchOn(tree: ReactTestRenderer.ReactTestRenderer): Promise<void> {
  await ReactTestRenderer.act(async () => toggle(tree)[0].props.onValueChange(true))
  expect(sheet(tree).props.visible).toBe(true)
  await ReactTestRenderer.act(async () => sheetButton(tree).props.onPress())
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => {
    resolve = done
  })
  return { promise, resolve }
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(sparkNoticeAvailable).mockReturnValue(true)
  read.mockResolvedValue('off')
  allowed.mockResolvedValue(true)
  promptDue.mockResolvedValue(false)
})

test('a build without the reader shows no row and reads nothing', async () => {
  jest.mocked(sparkNoticeAvailable).mockReturnValue(false)
  const tree = await render()
  expect(toggle(tree)).toHaveLength(0)
  expect(read).not.toHaveBeenCalled()
})

test('the row is named for the wallet and shows skeletons while the read is out', async () => {
  const pending = deferred<'off'>()
  read.mockReturnValue(pending.promise)
  const tree = await render()
  expect(texts(tree)).toContain('Daily')
  expect(toggle(tree)).toHaveLength(0)
  expect(skeletons(tree)).toBe(3)
  expect(texts(tree)).not.toContain(i18n.t('notifications.sparkOff'))
  await ReactTestRenderer.act(async () => pending.resolve('off'))
  expect(skeletons(tree)).toBe(0)
  expect(texts(tree)).toContain(i18n.t('notifications.sparkOff'))
})

test.each([
  ['off', 'notifications.sparkOff', false, false],
  ['on', 'notifications.sparkOn', true, false],
  ['turningOff', 'notifications.sparkTurningOff', false, true],
  ['turningOffExit', 'notifications.sparkTurningOffExit', false, true],
  ['exitHeld', 'notifications.sparkExitHeld', false, true],
  ['other', 'notifications.sparkOther', false, true],
  ['unread', 'notifications.sparkUnread', false, true],
] as const)('a wallet read as %s says so, switch %s', async (state, key, value, disabled) => {
  read.mockResolvedValue(state)
  const tree = await render()
  expect(texts(tree)).toContain(i18n.t(key))
  expect(toggle(tree)[0].props.value).toBe(value)
  expect(toggle(tree)[0].props.disabled).toBe(disabled)
})

test('with notifications refused, off still opens the sheet, and on can still be switched off', async () => {
  allowed.mockResolvedValue(false)
  const tree = await render()
  expect(toggle(tree)[0].props.disabled).toBe(false)
  await ReactTestRenderer.act(async () => toggle(tree)[0].props.onValueChange(true))
  expect(sheet(tree).props.visible).toBe(true)
  expect(texts(tree)).toContain(i18n.t('notifications.sparkFactEvery'))
  expect(on).not.toHaveBeenCalled()

  read.mockResolvedValue('on')
  const again = await render()
  expect(toggle(again)[0].props.disabled).toBe(false)
})

test('a wallet the session does not list shows no row', async () => {
  jest.mocked(loadRegistry).mockResolvedValueOnce({ wallets: [], activeId: null } as never)
  const tree = await render()
  expect(toggle(tree)).toHaveLength(0)
  expect(read).not.toHaveBeenCalled()
})

describe('turning it on', () => {
  test('asks first, and nothing changes until the sheet says turn on', async () => {
    const tree = await render()
    await ReactTestRenderer.act(async () => toggle(tree)[0].props.onValueChange(true))
    expect(sheet(tree).props.visible).toBe(true)
    expect(on).not.toHaveBeenCalled()

    await ReactTestRenderer.act(async () => sheet(tree).props.onClose())
    expect(sheet(tree).props.visible).toBe(false)
    expect(on).not.toHaveBeenCalled()
    expect(toggle(tree)[0].props.value).toBe(false)
  })

  test('the sheet names what changes, and its button turns it on and registers the phone', async () => {
    const tree = await render()
    await ReactTestRenderer.act(async () => toggle(tree)[0].props.onValueChange(true))
    const words = texts(tree)
    for (const key of ['sparkSheetTitle', 'sparkSheetBody', 'sparkFactReader', 'sparkFactApp', 'sparkFactEvery']) {
      expect(words).toContain(i18n.t(`notifications.${key}`))
    }
    // With no decoy PIN the phone notifies every wallet, so the decoy fact is not said.
    expect(words).not.toContain(i18n.t('notifications.sparkFactOpenWallet'))
    await ReactTestRenderer.act(async () => sheetButton(tree).props.onPress())
    expect(on).toHaveBeenCalledTimes(1)
    expect(ensurePushRegistered).toHaveBeenCalledWith(false)
    expect(toggle(tree)[0].props.value).toBe(true)
    expect(texts(tree)).toContain(i18n.t('notifications.sparkOn'))
    expect(error(tree)).toBeNull()
    // Notifications were already allowed, so the system was not asked again.
    expect(allowed).not.toHaveBeenCalledWith(true)
  })

  // Receive's card has nothing to add for a wallet whose notice was turned on here (I17).
  test('a turn-on marks Receive\'s card shown for that wallet', async () => {
    const tree = await render()
    await switchOn(tree)
    expect(cardShown).toHaveBeenCalledWith('primary')
  })

  test.each(['off', 'other', 'exitHeld', 'unread'] as const)('a turn-on that ends %s leaves the card due', async next => {
    on.mockResolvedValueOnce(next)
    const tree = await render()
    await switchOn(tree)
    expect(on).toHaveBeenCalledTimes(1)
    expect(cardShown).not.toHaveBeenCalled()
  })

  test('a turn-on that throws leaves the card due', async () => {
    on.mockRejectedValueOnce(new Error('keychain'))
    const tree = await render()
    await switchOn(tree)
    expect(texts(tree)).toContain(i18n.t('notifications.sparkUnread'))
    expect(cardShown).not.toHaveBeenCalled()
  })

  test('while the change is out the row shows skeletons, never on', async () => {
    const pending = deferred<'on'>()
    on.mockReturnValueOnce(pending.promise)
    const tree = await render()
    await ReactTestRenderer.act(async () => toggle(tree)[0].props.onValueChange(true))
    await ReactTestRenderer.act(async () => {
      sheet(tree).props.onTurnOn()
    })
    expect(toggle(tree)).toHaveLength(0)
    expect(texts(tree)).not.toContain(i18n.t('notifications.sparkOn'))
    await ReactTestRenderer.act(async () => pending.resolve('on'))
    expect(toggle(tree)[0].props.value).toBe(true)
  })

  test('a change that did not land says so and stays off, registering nothing', async () => {
    on.mockResolvedValueOnce('off')
    const tree = await render()
    await ReactTestRenderer.act(async () => toggle(tree)[0].props.onValueChange(true))
    await ReactTestRenderer.act(async () => sheet(tree).props.onTurnOn())
    expect(toggle(tree)[0].props.value).toBe(false)
    expect(error(tree)).toBe(i18n.t('notifications.sparkNotChanged'))
    expect(ensurePushRegistered).not.toHaveBeenCalled()
  })

  test('a turn-on an exit refused says what it waits for, never that nothing changed', async () => {
    on.mockResolvedValueOnce('exitHeld')
    const tree = await render()
    await ReactTestRenderer.act(async () => toggle(tree)[0].props.onValueChange(true))
    await ReactTestRenderer.act(async () => sheet(tree).props.onTurnOn())
    expect(texts(tree)).toContain(i18n.t('notifications.sparkExitHeld'))
    expect(error(tree)).toBeNull()
    expect(toggle(tree)[0].props.value).toBe(false)
    expect(toggle(tree)[0].props.disabled).toBe(true)
    expect(ensurePushRegistered).not.toHaveBeenCalled()
  })

  test('a wallet found naming another reader shows that, and registers nothing', async () => {
    on.mockResolvedValueOnce('other')
    const tree = await render()
    await ReactTestRenderer.act(async () => toggle(tree)[0].props.onValueChange(true))
    await ReactTestRenderer.act(async () => sheet(tree).props.onTurnOn())
    expect(texts(tree)).toContain(i18n.t('notifications.sparkOther'))
    expect(toggle(tree)[0].props.disabled).toBe(true)
    expect(ensurePushRegistered).not.toHaveBeenCalled()
  })
})

// The switch never sits dead while the phone does not allow notifications. Its sheet asks the system when
// the system still would, and names the reader only once notifications are allowed.
describe('when the phone does not allow notifications', () => {
  let listeners: ((state: string) => void)[]
  let appState: jest.SpyInstance
  const appStates = async (...states: string[]) => {
    await ReactTestRenderer.act(async () => {
      states.forEach(state => listeners.slice().forEach(listener => listener(state)))
    })
  }

  beforeEach(() => {
    listeners = []
    appState = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, cb: (state: string) => void) => {
      listeners.push(cb)
      return { remove: () => (listeners = listeners.filter(l => l !== cb)) }
    }) as never)
    allowed.mockResolvedValue(false)
  })

  afterEach(() => {
    appState.mockRestore()
  })

  // I15
  test('a phone never asked turns it on here: switch, sheet, the system dialog, on', async () => {
    promptDue.mockResolvedValue(true)
    allowed.mockImplementation(async prompt => prompt === true)
    const tree = await render()
    await switchOn(tree)
    expect(allowed).toHaveBeenCalledWith(true)
    expect(on).toHaveBeenCalledTimes(1)
    const asked = allowed.mock.invocationCallOrder[allowed.mock.calls.findIndex(([prompt]) => prompt === true)]
    expect(asked).toBeLessThan(on.mock.invocationCallOrder[0])
    expect(toggle(tree)[0].props.value).toBe(true)
    expect(texts(tree)).toContain(i18n.t('notifications.sparkOn'))
    expect(ensurePushRegistered).toHaveBeenCalledWith(false)
    expect(cardShown).toHaveBeenCalledWith('primary')
  })

  // I14
  test('a refusal in the system dialog names no reader and says where notifications are turned on', async () => {
    promptDue.mockResolvedValue(true)
    const tree = await render()
    await switchOn(tree)
    expect(allowed).toHaveBeenCalledWith(true)
    expect(on).not.toHaveBeenCalled()
    expect(ensurePushRegistered).not.toHaveBeenCalled()
    expect(cardShown).not.toHaveBeenCalled()
    expect(sheet(tree).props.visible).toBe(false)
    expect(texts(tree)).toContain(i18n.t('notifications.sparkSystemOff'))
    expect(texts(tree)).not.toContain(i18n.t('notifications.sparkOff'))
    expect(toggle(tree)[0].props.value).toBe(false)
    expect(toggle(tree)[0].props.disabled).toBe(true)
    expect(error(tree)).toBeNull()
  })

  // I14, I16
  test('when the system will not ask again, nothing is asked or named, and the row says where to turn them on', async () => {
    const tree = await render()
    await switchOn(tree)
    expect(allowed).not.toHaveBeenCalledWith(true)
    expect(on).not.toHaveBeenCalled()
    expect(ensurePushRegistered).not.toHaveBeenCalled()
    expect(sheet(tree).props.visible).toBe(false)
    expect(texts(tree)).toContain(i18n.t('notifications.sparkSystemOff'))
    expect(toggle(tree)[0].props.disabled).toBe(true)
    // The way there stays the row that opens the system settings.
    expect(texts(tree)).toContain(i18n.t('notifications.openSystem'))
  })

  test.each([
    ['the prompt check', () => promptDue.mockRejectedValue(new Error('registry'))],
    ['the dialog', () => {
      promptDue.mockResolvedValue(true)
      allowed.mockImplementation(async prompt => {
        if (prompt) {
          throw new Error('no activity')
        }
        return false
      })
    }],
  ])('%s failing names no reader', async (_, arrange) => {
    arrange()
    const tree = await render()
    await switchOn(tree)
    expect(on).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(i18n.t('notifications.sparkSystemOff'))
  })

  // I16
  test('the wording stays until a return to the app finds notifications allowed, and then the switch works', async () => {
    const tree = await render()
    await switchOn(tree)
    expect(texts(tree)).toContain(i18n.t('notifications.sparkSystemOff'))

    await appStates('background', 'active')
    expect(texts(tree)).toContain(i18n.t('notifications.sparkSystemOff'))

    allowed.mockResolvedValue(true)
    await appStates('background', 'active')
    expect(texts(tree)).not.toContain(i18n.t('notifications.sparkSystemOff'))
    expect(texts(tree)).toContain(i18n.t('notifications.sparkOff'))
    expect(toggle(tree)[0].props.disabled).toBe(false)
    expect(on).not.toHaveBeenCalled()

    await switchOn(tree)
    expect(on).toHaveBeenCalledTimes(1)
    expect(toggle(tree)[0].props.value).toBe(true)
  })
})

describe('turning it off', () => {
  beforeEach(() => {
    read.mockResolvedValue('on')
  })

  test('needs no sheet and says off once the read shows it', async () => {
    const tree = await render()
    await ReactTestRenderer.act(async () => toggle(tree)[0].props.onValueChange(false))
    expect(sheet(tree).props.visible).toBe(false)
    expect(off).toHaveBeenCalledTimes(1)
    expect(texts(tree)).toContain(i18n.t('notifications.sparkOff'))
  })

  // Whatever the operators answer, a person who turns the notice off knows it (I17).
  test.each([
    ['answers off', () => off.mockResolvedValueOnce('off')],
    ['is still under way', () => off.mockResolvedValueOnce('turningOff')],
    ['throws', () => off.mockRejectedValueOnce(new Error('keychain'))],
  ])('a turn-off that %s marks Receive\'s card shown for that wallet', async (_, arrange) => {
    arrange()
    const tree = await render()
    await ReactTestRenderer.act(async () => toggle(tree)[0].props.onValueChange(false))
    expect(cardShown).toHaveBeenCalledWith('primary')
  })

  test('says turning off, not off, while the reader is still named', async () => {
    off.mockResolvedValueOnce('turningOff')
    const tree = await render()
    await ReactTestRenderer.act(async () => toggle(tree)[0].props.onValueChange(false))
    expect(texts(tree)).toContain(i18n.t('notifications.sparkTurningOff'))
    expect(texts(tree)).not.toContain(i18n.t('notifications.sparkOff'))
    expect(toggle(tree)[0].props.disabled).toBe(true)
  })

  test('during an exit says it ends with the exit', async () => {
    off.mockResolvedValueOnce('turningOffExit')
    const tree = await render()
    await ReactTestRenderer.act(async () => toggle(tree)[0].props.onValueChange(false))
    expect(texts(tree)).toContain(i18n.t('notifications.sparkTurningOffExit'))
    expect(texts(tree)).not.toContain(i18n.t('notifications.sparkTurningOff'))
    expect(error(tree)).toBeNull()
    expect(toggle(tree)[0].props.disabled).toBe(true)
  })

  test('a change that throws reads as unknown, never as off', async () => {
    off.mockRejectedValueOnce(new Error('keychain'))
    const tree = await render()
    await ReactTestRenderer.act(async () => toggle(tree)[0].props.onValueChange(false))
    expect(texts(tree)).toContain(i18n.t('notifications.sparkUnread'))
    expect(texts(tree)).not.toContain(i18n.t('notifications.sparkOff'))
  })
})

// Beside a decoy PIN the phone notifies only the open wallet, and the sheet says so in the full session
// alone, since the decoy session has to look like a phone with one wallet and no decoy.
describe('the decoy fact', () => {
  const decoy = jest.mocked(hasDecoyPin)
  const sheetWords = async (): Promise<string[]> => {
    const tree = await render()
    await ReactTestRenderer.act(async () => toggle(tree)[0].props.onValueChange(true))
    expect(sheet(tree).props.visible).toBe(true)
    return [...new Set(texts(tree))]
  }

  afterEach(() => {
    decoy.mockResolvedValue(false)
    setSession({ kind: 'full' })
  })

  test('shows in the full session beside a decoy PIN, right after the fact it qualifies', async () => {
    decoy.mockResolvedValue(true)
    const order = await sheetWords()
    expect(order.indexOf(i18n.t('notifications.sparkFactOpenWallet'))).toBe(
      order.indexOf(i18n.t('notifications.sparkFactEvery')) + 1,
    )
  })

  // The fact names a decoy PIN as its cause, which a read that fails does not prove.
  test('does not show when whether a decoy PIN exists cannot be read', async () => {
    decoy.mockRejectedValue(new Error('keychain'))
    const words = await sheetWords()
    expect(words).toContain(i18n.t('notifications.sparkFactEvery'))
    expect(words).not.toContain(i18n.t('notifications.sparkFactOpenWallet'))
  })

  test('never shows in the decoy session, and the decoy PIN is not even read there', async () => {
    decoy.mockResolvedValue(true)
    setSession({ kind: 'decoy', wallet: 'primary' })
    expect(await sheetWords()).not.toContain(i18n.t('notifications.sparkFactOpenWallet'))
    expect(decoy).not.toHaveBeenCalled()
  })
})
