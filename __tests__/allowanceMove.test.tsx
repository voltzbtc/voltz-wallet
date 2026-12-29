import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Modal, ScrollView, StyleSheet } from 'react-native'
import i18n from '../src/i18n'
import { AllowanceMoveSheet } from '../src/components/AllowanceMoveSheet'
import { Field } from '../src/components/Field'
import { GradientButton } from '../src/components/GradientButton'
import { Skeleton } from '../src/components/Skeleton'
import { Txt } from '../src/components/Txt'
import { DirectionBadge } from '../src/components/DirectionBadge'
import { clearsAt } from '../src/wallet/history'
import { deviceDateTimePrefs } from '../src/wallet/deviceLocale'
import { UnderLock } from '../src/components/UnderLock'
import {
  sparkAddToAllowance,
  sparkAllowanceBalance,
  sparkConnectedWalletId,
  sparkGetWalletInfo,
  sparkMoveFromAllowance,
  sparkSyncState,
} from '../src/wallet/spark'
import { usdbFigure } from '../src/wallet/allowanceFormat'
import { ALLOWANCE_TOKEN, type MoveDirection } from '../src/wallet/allowance'
import { AllowanceTransferUnknown, SpendHeldByExit } from '../src/wallet/errors'
import { USDB, pressText, settle, texts } from './support/allowanceScreens'
import { space } from '../src/theme'

// T6, the one sheet that adds to the balance for charges and moves it back. "Pronto" only on Completed
// (M10); an answer that does not prove the outcome turns the button off for good, offers History and
// re-reads once (M11); "Tudo" only over a synced figure (M12); the button waits for the wallet the sheet
// was opened for (M13), and an answer for another wallet shows nothing (I22).

const mockSynced = new Set<() => void>()
jest.mock('../src/wallet/spark', () => ({
  ...jest.requireActual('../src/wallet/spark'),
  sparkAllowanceBalance: jest.fn(),
  sparkGetWalletInfo: jest.fn(),
  sparkAddToAllowance: jest.fn(),
  sparkMoveFromAllowance: jest.fn(),
  sparkConnectedWalletId: jest.fn(() => 'wallet-a'),
  sparkSyncState: jest.fn(() => 'synced'),
  onSparkSynced: jest.fn((cb: () => void) => {
    mockSynced.add(cb)
    return () => mockSynced.delete(cb)
  }),
}))
jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return {
    useDollarMode: () => false,
    useAccent: () => ({ accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }),
  }
})

const balance = jest.mocked(sparkAllowanceBalance)
const info = jest.mocked(sparkGetWalletInfo)
const add = jest.mocked(sparkAddToAllowance)
const back = jest.mocked(sparkMoveFromAllowance)
const connected = jest.mocked(sparkConnectedWalletId)
const NOW = Date.UTC(2026, 11, 14, 12, 0, 0)

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options).replace(/[  ]/g, ' ')
const figure = (units: bigint) => usdbFigure(units).replace(/[  ]/g, ' ')

const account2 = (usdb: bigint, state: 'synced' | 'waiting' | 'stale' = 'synced') => ({
  kind: 'read' as const,
  usdb,
  sats: 0n,
  sync: { state, lastSyncedAt: NOW },
})
const wallet = (usdb: bigint, sync: 'synced' | 'waiting' | 'stale' = 'synced') => ({
  balanceSat: 0,
  recoverableSat: 0,
  sync,
  tokens: [
    {
      identifier: ALLOWANCE_TOKEN.identifier,
      ticker: 'USDB',
      name: 'USDB',
      decimals: 6,
      balanceBaseUnits: Number(usdb),
    },
  ],
})

const formatHeld = (units: bigint) => (Number(units) / 1e6).toString()
const onMoved = jest.fn()
const onHistory = jest.fn()
const onClose = jest.fn()

beforeEach(() => {
  jest.useFakeTimers()
  jest.setSystemTime(NOW)
  balance.mockReset().mockResolvedValue(account2(USDB(20)))
  info.mockReset().mockResolvedValue(wallet(USDB(50)))
  add.mockReset().mockResolvedValue('complete')
  back.mockReset().mockResolvedValue('complete')
  connected.mockReturnValue('wallet-a')
  jest.mocked(sparkSyncState).mockReturnValue('synced')
  onMoved.mockReset()
  onHistory.mockReset()
  onClose.mockReset()
})

afterEach(() => {
  jest.useRealTimers()
})

async function open(direction: MoveDirection): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <UnderLock locked={false}>
        <AllowanceMoveSheet
          walletId="wallet-a"
          direction={direction}
          onClose={onClose}
          onMoved={onMoved}
          onHistory={onHistory}
        />
      </UnderLock>,
    )
  })
  await settle()
  return tree
}

const button = (tree: ReactTestRenderer.ReactTestRenderer, key: string) =>
  tree.root.findAll(node => node.type === GradientButton && node.props.label === t(key))[0]

function type(tree: ReactTestRenderer.ReactTestRenderer, text: string): void {
  ReactTestRenderer.act(() => tree.root.findByType(Field).props.onChangeText(text))
}

async function synced(): Promise<void> {
  await ReactTestRenderer.act(async () => mockSynced.forEach(cb => cb()))
  await settle()
}

async function press(tree: ReactTestRenderer.ReactTestRenderer, key: string): Promise<void> {
  ReactTestRenderer.act(() => {
    button(tree, key).props.onPress()
  })
  await settle()
}

describe('T6 reads where the dollars come from', () => {
  test("moving back reads account 2, and Tudo fills its exact amount", async () => {
    balance.mockResolvedValue(account2(20_123_456n))
    const tree = await open('back')
    expect(texts(tree)).toContain(t('allowance.move.backTitle'))
    expect(texts(tree)).toContain(t('allowance.move.available', { amount: figure(20_123_456n) }))
    ReactTestRenderer.act(() => pressText(tree, t('allowance.move.all')))
    expect(tree.root.findByType(Field).props.value).toBe('20.123456')
    expect(button(tree, 'allowance.move.back').props.disabled).toBe(false)
  })

  test('the amount box has no line above it and Tudo is a chip in the label role (Figma C7)', async () => {
    const tree = await open('back')
    const field = tree.root.findByType(Field)
    expect(field.props.label).toBeUndefined()
    expect(field.props.accessibilityLabel).toBe(t('allowance.move.backTitle'))
    expect(texts(tree)).not.toContain(t('allowance.form.total'))
    const all = tree.root.findAll(node => node.type === Txt && node.props.children === t('allowance.move.all'))
    expect(all).toHaveLength(1)
    expect(all[0].props.role).toBe('label')
    expect(all[0].props.tone).toBeUndefined()
  })

  // The form passes the sheet's cap at the largest text sizes, so all of it has to sit in the scroll.
  test('the title, the amount box, Tudo and the button all scroll, and a tap acts with the keyboard up', async () => {
    const tree = await open('back')
    type(tree, '5')
    const scroll = tree.root.findByType(ScrollView)
    expect(scroll.props.keyboardShouldPersistTaps).toBe('handled')
    expect(scroll.findAllByType(Field)).toHaveLength(1)
    expect(scroll.findAllByType(GradientButton)).toHaveLength(1)
    expect(tree.root.findAllByType(GradientButton)).toHaveLength(1)
    const scrolled = scroll.findAllByType(Txt).map(node => node.props.children)
    expect(scrolled).toEqual(expect.arrayContaining([t('allowance.move.backTitle'), t('allowance.move.all')]))
    // The sheet's gap stops at the scroll, so without one of its own the box and the button touch.
    expect(StyleSheet.flatten(scroll.props.contentContainerStyle)?.gap).toBe(space.lg)
  })

  test('once a move answered, its line and the buttons under it scroll too', async () => {
    back.mockRejectedValueOnce(new AllowanceTransferUnknown('move', new Error('reset')))
    const tree = await open('back')
    type(tree, '5')
    await press(tree, 'allowance.move.back')
    const scroll = tree.root.findByType(ScrollView)
    expect(scroll.findAllByType(GradientButton).map(node => node.props.label)).toEqual([
      t('batch.seeHistory'),
      t('common.close'),
    ])
    expect(scroll.findAllByType(Txt).map(node => node.props.children)).toContain(t('allowance.move.unknown'))
  })

  // Read as one word in a script written without spaces, the title would shrink to a single line.
  test.each(['add', 'back'] as const)('the title of %s wraps by words, unspaced scripts included', async direction => {
    const tree = await open(direction)
    const title = tree.root.find(node => node.type === Txt && node.props.role === 'title')
    expect(title.props.wholeWords).toBe(true)
    expect(title.props.unspacedWraps).toBe(true)
  })

  test('text that reads as no amount is not valid, and the button stays off', async () => {
    const tree = await open('back')
    type(tree, '1.000,5')
    expect(tree.root.findByType(Field).props.error).toBe(t('allowance.form.err.invalid'))
    expect(button(tree, 'allowance.move.back').props.disabled).toBe(true)
  })

  test.each<'add' | 'back'>(['add', 'back'])('the unit stands beside the amount as in every other field (%s)', async way => {
    const { role, tone } = (await open(way)).root.findByType(Field).props.trailing.props
    expect({ role, tone }).toEqual({ role: 'body', tone: 'muted' })
  })

  test("adding reads the wallet's own dollars", async () => {
    const tree = await open('add')
    expect(texts(tree)).toContain(t('allowance.move.addTitle'))
    const title = tree.root.find(node => node.type === Txt && node.props.role === 'title')
    expect(title.props.wholeWords).toBe(true)
    expect(texts(tree)).toContain(t('allowance.move.available', { amount: figure(USDB(50)) }))
  })

  test('while the figure is read, a skeleton stands in, Tudo is hidden and the button waits', async () => {
    balance.mockReturnValue(new Promise(() => {}))
    const tree = await open('back')
    type(tree, '5')
    expect(tree.root.findAllByType(Skeleton).length).toBeGreaterThan(0)
    expect(texts(tree)).not.toContain(t('allowance.move.all'))
    expect(button(tree, 'allowance.move.back').props.disabled).toBe(true)
  })

  test('a stale figure shows as not updated and hides Tudo (M12)', async () => {
    balance.mockResolvedValue(account2(USDB(20), 'stale'))
    const tree = await open('back')
    expect(texts(tree)).toContain(t('allowance.move.available', { amount: figure(USDB(20)) }))
    expect(texts(tree)).toContain(t('allowance.balance.stale'))
    expect(texts(tree)).not.toContain(t('allowance.move.all'))
  })

  test.each([
    ['add', 'allowance.move.add', '50.000001', USDB(50)],
    ['back', 'allowance.move.back', '21', USDB(20)],
  ] as const)('%s past the available figure turns it to danger and moves nothing (Figma C7i)', async (direction, key, typed, held) => {
    const tree = await open(direction)
    const line = () =>
      tree.root.findAll(
        node => node.type === Txt && node.props.children === i18n.t('allowance.move.available', { amount: usdbFigure(held) }),
      )[0]
    expect(line().props.tone).toBe('muted')
    type(tree, typed)
    expect(line().props.tone).toBe('danger')
    expect(button(tree, key).props.disabled).toBe(true)
    // The sheet's own gate holds even if a press reaches it.
    await press(tree, key)
    expect(direction === 'add' ? add : back).not.toHaveBeenCalled()
    type(tree, formatHeld(held))
    expect(line().props.tone).toBe('muted')
    expect(button(tree, key).props.disabled).toBe(false)
  })

  test('a connection that has not synced says the balance is still updating and the button stays off', async () => {
    jest.mocked(sparkSyncState).mockReturnValue('stale')
    const tree = await open('add')
    type(tree, '5')
    expect(texts(tree)).toContain(t('errors.balanceSettling'))
    expect(texts(tree)).not.toContain(t('allowance.err.offline'))
    expect(button(tree, 'allowance.move.add').props.disabled).toBe(true)
    // The sheet's own gate holds even if a press reaches it.
    await press(tree, 'allowance.move.add')
    expect(add).not.toHaveBeenCalled()
  })

  test('a sync that lands with the sheet open shows the new figure and frees the button', async () => {
    jest.mocked(sparkSyncState).mockReturnValue('stale')
    balance.mockResolvedValue(account2(USDB(20), 'stale'))
    const tree = await open('back')
    type(tree, '25')
    expect(button(tree, 'allowance.move.back').props.disabled).toBe(true)
    jest.mocked(sparkSyncState).mockReturnValue('synced')
    balance.mockResolvedValue(account2(USDB(30)))
    await synced()
    expect(texts(tree)).not.toContain(t('errors.balanceSettling'))
    expect(texts(tree)).toContain(t('allowance.move.available', { amount: figure(USDB(30)) }))
    expect(button(tree, 'allowance.move.back').props.disabled).toBe(false)
    expect(back).not.toHaveBeenCalled()
  })

  // The line and the button follow the connection itself, so a figure still out does not hold them.
  test('a sync whose balance read fails drops the line and frees the button', async () => {
    jest.mocked(sparkSyncState).mockReturnValue('stale')
    balance.mockResolvedValue({ kind: 'failed', cause: new Error('offline') })
    const tree = await open('back')
    type(tree, '5')
    expect(texts(tree)).toContain(t('errors.balanceSettling'))
    expect(button(tree, 'allowance.move.back').props.disabled).toBe(true)
    jest.mocked(sparkSyncState).mockReturnValue('synced')
    await synced()
    expect(texts(tree)).not.toContain(t('errors.balanceSettling'))
    expect(button(tree, 'allowance.move.back').props.disabled).toBe(false)
  })

  test('a read that began before the sync never replaces the synced figure', async () => {
    let answerFirst!: (read: ReturnType<typeof account2>) => void
    balance.mockReturnValueOnce(
      new Promise(resolve => {
        answerFirst = resolve
      }),
    )
    const tree = await open('back')
    balance.mockResolvedValue(account2(USDB(30)))
    await synced()
    await ReactTestRenderer.act(async () => answerFirst(account2(USDB(5), 'stale')))
    await settle()
    expect(texts(tree)).toContain(t('allowance.move.available', { amount: figure(USDB(30)) }))
    expect(texts(tree)).not.toContain(t('allowance.move.available', { amount: figure(USDB(5)) }))
  })

  test('a sync while a move is out reads nothing and sends nothing', async () => {
    let finish!: (outcome: 'complete') => void
    back.mockReturnValue(
      new Promise(resolve => {
        finish = resolve
      }),
    )
    const tree = await open('back')
    type(tree, '5')
    await press(tree, 'allowance.move.back')
    balance.mockClear()
    await synced()
    expect(balance).not.toHaveBeenCalled()
    expect(back).toHaveBeenCalledTimes(1)
    await ReactTestRenderer.act(async () => finish('complete'))
    await settle()
  })

  test('after a wallet switch the button stays off (M13)', async () => {
    connected.mockReturnValue('wallet-b')
    const tree = await open('add')
    type(tree, '5')
    expect(button(tree, 'allowance.move.add').props.disabled).toBe(true)
    // The sheet's own gate holds even if a press reaches it.
    await press(tree, 'allowance.move.add')
    expect(add).not.toHaveBeenCalled()
  })
})

// An amount the sheet writes into the field takes the language's decimal mark, as a typed one does, and
// reads back to the same base units (I2 of round 3).
describe('T6 in a language with a decimal comma', () => {
  beforeEach(async () => {
    await ReactTestRenderer.act(async () => {
      await i18n.changeLanguage('pt-BR')
    })
  })

  afterEach(async () => {
    await ReactTestRenderer.act(async () => {
      await i18n.changeLanguage('en-US')
    })
  })

  test('Tudo fills the figure with a comma and moves the same base units', async () => {
    balance.mockResolvedValue(account2(USDB(0.05)))
    const tree = await open('back')
    ReactTestRenderer.act(() => pressText(tree, t('allowance.move.all')))
    expect(tree.root.findByType(Field).props.value).toBe('0,05')
    await press(tree, 'allowance.move.back')
    expect(back).toHaveBeenCalledWith('wallet-a', 50_000n)
  })

  test('Tudo over a thousand dollars fills no group mark, so the field reads it back whole', async () => {
    balance.mockResolvedValue(account2(1_234_500_000n))
    const tree = await open('back')
    ReactTestRenderer.act(() => pressText(tree, t('allowance.move.all')))
    expect(tree.root.findByType(Field).props.value).toBe('1234,5')
    await press(tree, 'allowance.move.back')
    expect(back).toHaveBeenCalledWith('wallet-a', 1_234_500_000n)
  })

  test('a move still out shows its amount with a comma when the sheet opens again', async () => {
    let finish: (status: 'complete') => void = () => {}
    add.mockReturnValue(new Promise(resolve => (finish = resolve)))
    const sheet = (direction: MoveDirection | null) => (
      <UnderLock locked={false}>
        <AllowanceMoveSheet walletId="wallet-a" direction={direction} onClose={onClose} onMoved={onMoved} onHistory={onHistory} />
      </UnderLock>
    )
    const tree = await open('add')
    type(tree, '0,05')
    await press(tree, 'allowance.move.add')
    expect(add).toHaveBeenCalledWith('wallet-a', 50_000n)
    ReactTestRenderer.act(() => tree.update(sheet(null)))
    ReactTestRenderer.act(() => tree.update(sheet('add')))
    await settle()
    expect(tree.root.findByType(Field).props.value).toBe('0,05')
    expect(add).toHaveBeenCalledTimes(1)
    // The move's record is shared by every sheet of the wallet, so it ends here rather than in the next test.
    await ReactTestRenderer.act(async () => finish('complete'))
    await settle()
  })
})

describe('T6 under the lock (M17)', () => {
  test('the sheet closes when the lock lands and stays off the screen under it', async () => {
    const sheet = (locked: boolean) => (
      <UnderLock locked={locked}>
        <AllowanceMoveSheet walletId="wallet-a" direction="add" onClose={onClose} onMoved={onMoved} onHistory={onHistory} />
      </UnderLock>
    )
    let tree!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(sheet(false))
    })
    await settle()
    expect(onClose).not.toHaveBeenCalled()
    expect(tree.root.findByType(Modal).props.visible).toBe(true)
    ReactTestRenderer.act(() => tree.update(sheet(true)))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(tree.root.findByType(Modal).props.visible).toBe(false)
  })
})

describe('T6 answers', () => {
  test('Completed says Pronto with the amount, once, and the screen re-reads its figures', async () => {
    const tree = await open('back')
    type(tree, '5')
    await press(tree, 'allowance.move.back')
    expect(back).toHaveBeenCalledWith('wallet-a', USDB(5))
    expect(add).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(t('allowance.move.backDone', { amount: figure(USDB(5)) }))
    expect(onMoved).toHaveBeenCalledTimes(1)
    expect(button(tree, 'common.close').props.variant).toBe('primary')
    ReactTestRenderer.act(() => button(tree, 'common.close').props.onPress())
    expect(onClose).toHaveBeenCalled()
  })

  test('Pending is on its way, never Pronto, and only Fechar remains (M10)', async () => {
    add.mockResolvedValue('pending')
    const tree = await open('add')
    type(tree, '5')
    await press(tree, 'allowance.move.add')
    expect(add).toHaveBeenCalledWith('wallet-a', USDB(5))
    expect(texts(tree)).toContain(t('allowance.move.pending'))
    expect(texts(tree)).not.toContain(t('allowance.move.addedDone', { amount: figure(USDB(5)) }))
    expect(button(tree, 'allowance.move.add')).toBeUndefined()
    expect(button(tree, 'batch.seeHistory')).toBeUndefined()
    expect(button(tree, 'common.close')?.props.variant).toBe('secondary')
  })

  test.each([
    ['add', 'allowance.move.add', 'allowance.activity.added', 'sent'],
    ['back', 'allowance.move.back', 'allowance.activity.movedBack', 'received'],
  ] as const)('a pending %s is drawn as its History row, still pending (Figma C7f)', async (direction, key, label, badge) => {
    ;(direction === 'add' ? add : back).mockResolvedValue('pending')
    const tree = await open(direction)
    type(tree, '5')
    await press(tree, key)
    const shown = texts(tree)
    expect(shown).toContain(t(label))
    expect(shown).toContain(
      t('history.rowMeta', { time: clearsAt(NOW / 1000, deviceDateTimePrefs()), status: t('history.pending') }),
    )
    const amount = tree.root.findAll(node => node.type === Txt && node.props.children === usdbFigure(USDB(5)))
    expect(amount).toHaveLength(1)
    expect(amount[0].props.tone).toBe('muted')
    expect(tree.root.findByType(DirectionBadge).props.direction).toBe(badge)
  })

  test('a completed move draws no pending row', async () => {
    const tree = await open('add')
    type(tree, '5')
    await press(tree, 'allowance.move.add')
    expect(texts(tree)).not.toContain(t('allowance.activity.added'))
    expect(tree.root.findAllByType(DirectionBadge)).toHaveLength(0)
  })

  test.each([
    ['an unknown outcome', () => add.mockRejectedValue(new AllowanceTransferUnknown('add', new Error('reset')))],
    ['a Failed status after the send', () => add.mockResolvedValue('failed')],
  ])('%s offers History, re-reads once and never sends again (M11)', async (_label, arrange) => {
    arrange()
    const tree = await open('add')
    type(tree, '5')
    await press(tree, 'allowance.move.add')
    expect(texts(tree)).toContain(t('allowance.move.unknown'))
    expect(button(tree, 'allowance.move.add')).toBeUndefined()
    expect(tree.root.findAllByType(Field)).toHaveLength(0)
    expect(info).toHaveBeenCalledTimes(2)
    await settle(60_000)
    expect(info).toHaveBeenCalledTimes(2)
    expect(add).toHaveBeenCalledTimes(1)
    ReactTestRenderer.act(() => button(tree, 'batch.seeHistory').props.onPress())
    expect(onHistory).toHaveBeenCalled()
  })

  test.each([
    ['add', 'allowance.move.add'],
    ['back', 'allowance.move.back'],
  ] as const)('a %s that never answers ends as unknown with History once the wait passes, never sent again', async (direction, key) => {
    const send = direction === 'add' ? add : back
    let finish: (status: 'complete') => void = () => {}
    send.mockReturnValue(new Promise(resolve => (finish = resolve)))
    const tree = await open(direction)
    type(tree, '5')
    await press(tree, key)
    expect(texts(tree)).not.toContain(t('allowance.move.unknown'))
    await settle(30_000)
    expect(texts(tree)).toContain(t('allowance.move.unknown'))
    expect(button(tree, key)).toBeUndefined()
    expect(button(tree, 'batch.seeHistory')).toBeDefined()
    await settle(60_000)
    expect(send).toHaveBeenCalledTimes(1)

    // The send itself is still out, so a sheet opened again says unknown and offers no new move.
    ReactTestRenderer.act(() => tree.unmount())
    const again = await open(direction)
    expect(texts(again)).toContain(t('allowance.move.unknown'))
    expect(button(again, key)).toBeUndefined()
    expect(send).toHaveBeenCalledTimes(1)

    // Once it settles, the wallet's next move is free.
    await ReactTestRenderer.act(async () => finish('complete'))
    await settle()
    ReactTestRenderer.act(() => again.unmount())
    const fresh = await open(direction)
    type(fresh, '5')
    await press(fresh, key)
    expect(send).toHaveBeenCalledTimes(2)
    ReactTestRenderer.act(() => fresh.unmount())
  })

  test('a refusal before the send says nothing moved, and the button can go again', async () => {
    add.mockRejectedValueOnce(new Error('insufficient funds'))
    const tree = await open('add')
    type(tree, '5')
    await press(tree, 'allowance.move.add')
    expect(texts(tree)).toContain(t('allowance.move.refused'))
    expect(button(tree, 'allowance.move.add').props.disabled).toBe(false)
    await press(tree, 'allowance.move.add')
    expect(add).toHaveBeenCalledTimes(2)
  })

  // What holds the button now replaces what the last attempt could not do, or the button would sit off
  // under a line that invites another try.
  test.each(['add', 'back'] as const)(
    'a connection lost after a refused %s says why the button is off, in place of the refusal',
    async direction => {
      const key = direction === 'add' ? 'allowance.move.add' : 'allowance.move.back'
      const send = direction === 'add' ? add : back
      send.mockRejectedValueOnce(new Error('insufficient funds'))
      const tree = await open(direction)
      type(tree, '5')
      await press(tree, key)
      expect(texts(tree)).toContain(t('allowance.move.refused'))

      jest.mocked(sparkSyncState).mockReturnValue('stale')
      info.mockResolvedValue(wallet(USDB(50), 'stale'))
      balance.mockResolvedValue(account2(USDB(20), 'stale'))
      type(tree, '6')
      await settle()
      expect(texts(tree)).toContain(t('errors.balanceSettling'))
      expect(texts(tree)).not.toContain(t('allowance.move.refused'))
      expect(button(tree, key).props.disabled).toBe(true)

      jest.mocked(sparkSyncState).mockReturnValue('synced')
      info.mockResolvedValue(wallet(USDB(50)))
      balance.mockResolvedValue(account2(USDB(20)))
      await synced()
      expect(texts(tree)).not.toContain(t('errors.balanceSettling'))
      expect(button(tree, key).props.disabled).toBe(false)
    },
  )

  test('an exit says so and the button stays off', async () => {
    back.mockRejectedValue(new SpendHeldByExit('exit'))
    const tree = await open('back')
    type(tree, '5')
    await press(tree, 'allowance.move.back')
    expect(texts(tree)).toContain(t('allowance.move.exitHeld'))
    expect(button(tree, 'allowance.move.back').props.disabled).toBe(true)
  })

  test('a second tap while the move is out sends nothing', async () => {
    let finish: (status: 'complete') => void = () => {}
    add.mockReturnValue(new Promise(resolve => (finish = resolve)))
    const tree = await open('add')
    type(tree, '5')
    await press(tree, 'allowance.move.add')
    ReactTestRenderer.act(() => {
      button(tree, 'allowance.move.moving').props.onPress()
    })
    await settle()
    expect(add).toHaveBeenCalledTimes(1)
    await ReactTestRenderer.act(async () => finish('complete'))
    await settle()
    expect(texts(tree)).toContain(t('allowance.move.addedDone', { amount: figure(USDB(5)) }))
  })

  test('closing and opening the sheet while a move is out keeps it out and sends nothing more', async () => {
    let finish: (status: 'complete') => void = () => {}
    add.mockReturnValue(new Promise(resolve => (finish = resolve)))
    const sheet = (direction: MoveDirection | null) => (
      <UnderLock locked={false}>
        <AllowanceMoveSheet walletId="wallet-a" direction={direction} onClose={onClose} onMoved={onMoved} onHistory={onHistory} />
      </UnderLock>
    )
    const tree = await open('add')
    type(tree, '5')
    await press(tree, 'allowance.move.add')
    ReactTestRenderer.act(() => tree.update(sheet(null)))
    ReactTestRenderer.act(() => tree.update(sheet('back')))
    await settle()
    expect(texts(tree)).toContain(t('allowance.move.addTitle'))
    expect(tree.root.findByType(Field).props.value).toBe('5')
    expect(button(tree, 'allowance.move.add')).toBeUndefined()
    ReactTestRenderer.act(() => {
      button(tree, 'allowance.move.moving').props.onPress()
    })
    await settle()
    // A sheet drawn again by another screen finds the same move out.
    const other = await open('add')
    type(other, '7')
    ReactTestRenderer.act(() => {
      button(other, 'allowance.move.moving').props.onPress()
    })
    await settle()
    expect(add).toHaveBeenCalledTimes(1)
    expect(back).not.toHaveBeenCalled()
    await ReactTestRenderer.act(async () => finish('complete'))
    await settle()
    expect(texts(tree)).toContain(t('allowance.move.addedDone', { amount: figure(USDB(5)) }))
    ReactTestRenderer.act(() => other.unmount())
  })

  test('a second sheet already open on the same wallet sends nothing while a move is out', async () => {
    let finish: (status: 'complete') => void = () => {}
    add.mockReturnValue(new Promise(resolve => (finish = resolve)))
    const first = await open('add')
    const second = await open('add')
    type(first, '5')
    type(second, '5')
    await press(first, 'allowance.move.add')
    await press(second, 'allowance.move.add')
    expect(add).toHaveBeenCalledTimes(1)
    await ReactTestRenderer.act(async () => finish('complete'))
    await settle()
    ReactTestRenderer.act(() => second.unmount())
  })

  test('an answer that comes after a wallet switch shows nothing (I22)', async () => {
    let finish: (status: 'complete') => void = () => {}
    add.mockReturnValue(new Promise(resolve => (finish = resolve)))
    const tree = await open('add')
    type(tree, '5')
    await press(tree, 'allowance.move.add')
    connected.mockReturnValue('wallet-b')
    await ReactTestRenderer.act(async () => finish('complete'))
    await settle()
    expect(texts(tree)).not.toContain(t('allowance.move.addedDone', { amount: figure(USDB(5)) }))
    expect(onMoved).not.toHaveBeenCalled()
  })
})
