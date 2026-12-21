import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import i18n from '../src/i18n'
import { NotificationSettingsScreen } from '../src/screens/NotificationSettingsScreen'
import { SparkNoticeSheet } from '../src/components/SparkNoticeSheet'
import { Toggle } from '../src/components/Toggle'
import { Skeleton } from '../src/components/Skeleton'
import { ErrorBox } from '../src/components/ErrorBox'
import { GradientButton } from '../src/components/GradientButton'
import { readSparkNotice, sparkNoticeAvailable, turnSparkNoticeOff, turnSparkNoticeOn } from '../src/wallet/sparkWatch'
import { ensurePushRegistered, requestNotificationPermission } from '../src/wallet/pushToken'
import { loadRegistry } from '../src/wallet/walletRegistry'

// The row under Notifications for the connected wallet, state by state, over the module that answers it.
jest.mock('../src/wallet/sparkWatch', () => ({
  sparkNoticeAvailable: jest.fn(() => true),
  readSparkNotice: jest.fn(async () => 'off'),
  turnSparkNoticeOn: jest.fn(async () => 'on'),
  turnSparkNoticeOff: jest.fn(async () => 'off'),
}))
jest.mock('../src/wallet/spark', () => ({ connectActiveSpark: jest.fn(async () => undefined) }))
jest.mock('../src/wallet/identitySigner', () => ({
  walletSigner: jest.fn(async () => ({ walletId: 'primary', pubkey: '02' + 'd4'.repeat(32), sign: jest.fn() })),
}))
jest.mock('../src/wallet/walletRegistry', () => ({
  loadRegistry: jest.fn(async () => ({ wallets: [{ id: 'primary', fingerprint: 'f1' }], activeId: 'primary' })),
}))
jest.mock('../src/wallet/walletMeta', () => ({ loadWalletMeta: jest.fn(async () => ({ name: 'Daily' })) }))
jest.mock('../src/wallet/pushToken', () => ({
  ensurePushRegistered: jest.fn(async () => true),
  requestNotificationPermission: jest.fn(async () => true),
}))

const read = jest.mocked(readSparkNotice)
const on = jest.mocked(turnSparkNoticeOn)
const off = jest.mocked(turnSparkNoticeOff)
const allowed = jest.mocked(requestNotificationPermission)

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

test('with notifications refused, off cannot be switched on, and on can still be switched off', async () => {
  allowed.mockResolvedValue(false)
  const tree = await render()
  expect(toggle(tree)[0].props.disabled).toBe(true)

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
    const turnOn = sheet(tree).findAllByType(GradientButton).find(b => b.props.label === i18n.t('notifications.sparkTurnOn'))!
    await ReactTestRenderer.act(async () => turnOn.props.onPress())
    expect(on).toHaveBeenCalledTimes(1)
    expect(ensurePushRegistered).toHaveBeenCalledWith(false)
    expect(toggle(tree)[0].props.value).toBe(true)
    expect(texts(tree)).toContain(i18n.t('notifications.sparkOn'))
    expect(error(tree)).toBeNull()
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
