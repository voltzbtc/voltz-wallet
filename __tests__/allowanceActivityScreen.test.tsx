import React from 'react'
import { StyleSheet, Text } from 'react-native'
import ReactTestRenderer from 'react-test-renderer'
// Rendering in isolation bypasses App.tsx, so i18n must be initialized or t() returns raw keys.
import '../src/i18n'
import { AllowanceActivityScreen } from '../src/screens/AllowanceActivityScreen'
import { onAllowanceSync, sparkAllowanceActivity } from '../src/wallet/spark'
import { palettes, space } from '../src/theme'
import type { AllowanceActivity, AllowanceActivityRow } from '../src/wallet/allowance'
import { pressText, settle, texts, USDB } from './support/allowanceScreens'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { AllowanceNotReady } from '../src/wallet/errors'
import { NOW_RETRIES } from '../src/wallet/allowanceRead'
import { DirectionBadge } from '../src/components/DirectionBadge'
import { Skeleton } from '../src/components/Skeleton'
import { Notice } from '../src/components/Notice'
import { ScreenTitle } from '../src/components/ScreenTitle'
import { clearsAt, formatTime } from '../src/wallet/history'
import { deviceDateTimePrefs } from '../src/wallet/deviceLocale'

// T7's rows (R-I2). Only a completed payment shows an amount as money that moved: a pending one says
// Pending with its amount muted and unsigned, and a failed one says Failed with its amount unsigned, in
// the danger tone and struck through, as History draws them.

jest.mock('../src/wallet/spark', () => ({
  ...jest.requireActual('../src/wallet/spark'),
  sparkAllowanceActivity: jest.fn(),
  onAllowanceSync: jest.fn(() => () => {}),
}))
jest.mock('../src/wallet/walletRegistry', () => ({ getActiveWalletId: jest.fn(async () => 'wallet-a') }))
jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return {
    useDollarMode: () => false,
    useAccent: () => ({ accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }),
  }
})
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
    useRoute: () => ({ params: undefined }),
    useFocusEffect: (callback: () => void | (() => void)) => react.useEffect(() => callback(), [callback]),
  }
})

// The module object the screen reads, which a namespace import would copy.
const spark = jest.requireMock('../src/wallet/spark') as typeof import('../src/wallet/spark')
const colors = palettes.dark
const SYNCED: AllowanceActivity['sync'] = { state: 'synced', lastSyncedAt: 1 }

function row(overrides: Partial<AllowanceActivityRow>): AllowanceActivityRow {
  return { id: 'p', label: 'out', amount: USDB(2.1), fees: 0n, atSec: 1_765_700_000, status: 'completed', ...overrides }
}

// Newest first, as the designer's frame draws them: a pending charge, a failed one, and the add.
const ROWS: AllowanceActivityRow[] = [
  row({ id: 'pending', status: 'pending', atSec: 1_765_737_000 }),
  row({ id: 'failed', status: 'failed', atSec: 1_765_714_320 }),
  row({ id: 'added', label: 'added', amount: USDB(21), atSec: 1_765_533_720 }),
]

let tree: ReactTestRenderer.ReactTestRenderer | null = null

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<AllowanceActivityScreen />)
  })
  await settle()
  await settle()
  return tree!
}

// The amounts drawn as `text`, in row order, each with its style flattened.
function amounts(rendered: ReactTestRenderer.ReactTestRenderer, text: string): Record<string, unknown>[] {
  return rendered.root
    .findAllByType(Text)
    .filter(n => typeof n.props.children === 'string' && n.props.children.replace(/[  ]/g, ' ') === text)
    .map(n => Object.assign({}, ...[n.props.style].flat(Infinity).filter(x => x && typeof x === 'object')))
}

// The caption lines, the ones under each row's label.
function captions(rendered: ReactTestRenderer.ReactTestRenderer): string[] {
  return texts(rendered).filter(text => /\d/.test(text) && !text.includes('USDB'))
}

beforeEach(() => {
  jest.useFakeTimers()
  jest.mocked(sparkAllowanceActivity).mockReset()
  jest.mocked(sparkAllowanceActivity).mockResolvedValue({ kind: 'read', sync: SYNCED, rows: ROWS, mayMiss: false })
})

afterEach(async () => {
  await ReactTestRenderer.act(async () => {
    tree?.unmount()
  })
  tree = null
  jest.useRealTimers()
})

describe('a T7 row shows money that moved only when its payment completed (R-I2)', () => {
  test('a pending row says Pending, and its amount is muted, unsigned and not struck', async () => {
    const rendered = await render()
    const [pendingCaption] = captions(rendered)
    expect(pendingCaption).toMatch(/ · Pending$/)
    const [pending] = amounts(rendered, '2.10 USDB')
    expect(pending?.color).toBe(colors.textSecondary)
    expect(pending?.textDecorationLine).toBeUndefined()
    expect(texts(rendered)).not.toContain('−2.10 USDB')
  })

  test('a failed row says Failed, and its amount is unsigned, in the danger tone and struck through', async () => {
    const rendered = await render()
    const failedCaption = captions(rendered)[1]
    expect(failedCaption).toMatch(/ · Failed$/)
    const failed = amounts(rendered, '2.10 USDB')[1]
    expect(failed?.color).toBe(colors.danger)
    expect(failed?.textDecorationLine).toBe('line-through')
  })

  test('a completed row keeps its sign, its default tone and a caption with no status', async () => {
    const rendered = await render()
    expect(texts(rendered)).toContain('Added')
    const addedCaption = captions(rendered)[2]
    expect(addedCaption).not.toContain(' · ')
    const [added] = amounts(rendered, '+21.00 USDB')
    expect(added?.color).toBe(colors.text)
    expect(added?.textDecorationLine).toBeUndefined()
  })

  test('a completed charge out keeps its minus sign', async () => {
    jest
      .mocked(sparkAllowanceActivity)
      .mockResolvedValue({ kind: 'read', sync: SYNCED, rows: [row({ id: 'done' })], mayMiss: false })
    const rendered = await render()
    const [out] = amounts(rendered, '−2.10 USDB')
    expect(out?.color).toBe(colors.text)
    expect(out?.textDecorationLine).toBeUndefined()
    expect(captions(rendered)[0]).not.toContain(' · ')
  })
})

const NOTE = "The network doesn't say who made each charge. See how much each authorization used in the list."
const NOT_READ = "Couldn't read the activity right now."
const MAY_MISS = 'Recent activity may be missing.'

// F3 r1 items 94 and 97: what T7 shows before, without and around its rows (Figma C8a, C8b, C8c, C8e).
describe('T7 states', () => {
  const read = (rows: AllowanceActivityRow[], sync: AllowanceActivity['sync'], mayMiss: boolean) =>
    jest.mocked(sparkAllowanceActivity).mockResolvedValue({ kind: 'read', sync, rows, mayMiss })

  test('a read in flight shows the skeleton under the title and its note, and nothing that claims a list', async () => {
    jest.mocked(sparkAllowanceActivity).mockReturnValue(new Promise(() => {}))
    const rendered = await render()
    const shown = texts(rendered)
    expect(rendered.root.findAllByType(Skeleton).length).toBeGreaterThan(0)
    expect(rendered.root.findByType(ScreenTitle).props.subtitle).toBe(NOTE)
    expect(shown).not.toContain('No activity yet.')
    expect(shown).not.toContain(NOT_READ)
    expect(shown).not.toContain(MAY_MISS)
  })

  test('a read whose sync is still waiting keeps the skeleton, since its empty list proves nothing (trap 20)', async () => {
    read([], { state: 'waiting', lastSyncedAt: null }, false)
    const rendered = await render()
    expect(rendered.root.findAllByType(Skeleton).length).toBeGreaterThan(0)
    expect(texts(rendered)).not.toContain('No activity yet.')
  })

  test('an empty read after a sync with nothing missing says there is no activity yet', async () => {
    read([], SYNCED, false)
    const rendered = await render()
    const shown = texts(rendered)
    expect(shown).toContain('No activity yet.')
    expect(shown).not.toContain(MAY_MISS)
    expect(rendered.root.findAllByType(Skeleton)).toHaveLength(0)
  })

  test('an empty read that may miss movements, or that is stale, says so and never says there are none', async () => {
    for (const [sync, mayMiss] of [
      [SYNCED, true],
      [{ state: 'stale', lastSyncedAt: 1 }, false],
    ] as const) {
      read([], sync, mayMiss)
      const rendered = await render()
      const shown = texts(rendered)
      expect(shown).toContain(MAY_MISS)
      expect(shown).not.toContain('No activity yet.')
      expect(rendered.root.findAllByType(Skeleton)).toHaveLength(0)
      await ReactTestRenderer.act(async () => rendered.unmount())
      tree = null
    }
  })

  // Figma C8c (303:17493) sets the notice 24 above the card.
  test('rows that may miss movements show with the notice above them, a space.xl apart', async () => {
    read(ROWS, SYNCED, true)
    const rendered = await render()
    const shown = texts(rendered)
    expect(shown).toContain(MAY_MISS)
    expect(shown.indexOf(MAY_MISS)).toBeLessThan(shown.indexOf('Added'))
    const notice = rendered.root.findByType(Notice)
    expect(StyleSheet.flatten(notice.parent!.props.style)).toMatchObject({ gap: space.xl })
  })

  test('rows from a sync with nothing missing show with no notice', async () => {
    const shown = texts(await render())
    expect(shown).toContain('Added')
    expect(shown).not.toContain(MAY_MISS)
  })

  test('a read that failed shows the title alone, the error and a retry that reads again', async () => {
    jest.mocked(sparkAllowanceActivity).mockResolvedValueOnce({ kind: 'failed', cause: new Error('network') })
    const rendered = await render()
    const shown = texts(rendered)
    expect(rendered.root.findByType(ScreenTitle).props.subtitle).toBeUndefined()
    expect(shown).toContain(NOT_READ)
    expect(shown).not.toContain(MAY_MISS)
    expect(shown).not.toContain(NOTE)
    expect(shown).not.toContain('No activity yet.')
    expect(rendered.root.findAllByType(Skeleton)).toHaveLength(0)

    await ReactTestRenderer.act(async () => pressText(rendered, 'Try again'))
    await settle()
    expect(sparkAllowanceActivity).toHaveBeenCalledTimes(2)
    expect(texts(rendered)).not.toContain(NOT_READ)
    expect(texts(rendered)).toContain('Added')
    expect(rendered.root.findByType(ScreenTitle).props.subtitle).toBe(NOTE)
  })

  // A retry shows it was heard, and one that fails again brings the error back (cleanup item 208).
  test('a retry shows the skeleton while its read is out, and the error again when it fails', async () => {
    jest.mocked(sparkAllowanceActivity).mockResolvedValueOnce({ kind: 'failed', cause: new Error('network') })
    const rendered = await render()
    expect(texts(rendered)).toContain(NOT_READ)

    let answer!: (value: Awaited<ReturnType<typeof sparkAllowanceActivity>>) => void
    jest.mocked(sparkAllowanceActivity).mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    await ReactTestRenderer.act(async () => pressText(rendered, 'Try again'))
    await settle()
    expect(texts(rendered)).not.toContain(NOT_READ)
    expect(rendered.root.findAllByType(Skeleton).length).toBeGreaterThan(0)

    await ReactTestRenderer.act(async () => answer({ kind: 'failed', cause: new Error('network') }))
    await settle()
    expect(texts(rendered)).toContain(NOT_READ)
    expect(rendered.root.findAllByType(Skeleton)).toHaveLength(0)
  })
})

// With the wallet still the connected one, nothing else would end the skeleton (R-I4, cleanup item 209).
describe('a T7 read discarded while its wallet stays connected', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('ends the skeleton, and leaves rows already shown as they are', async () => {
    jest.spyOn(spark, 'sparkConnectedWalletId').mockReturnValue('wallet-a')
    jest.mocked(sparkAllowanceActivity).mockResolvedValue({ kind: 'discarded' })
    const rendered = await render()
    expect(texts(rendered)).toContain(NOT_READ)
    expect(rendered.root.findAllByType(Skeleton)).toHaveLength(0)

    jest.mocked(sparkAllowanceActivity).mockResolvedValue({ kind: 'read', sync: SYNCED, rows: ROWS, mayMiss: false })
    await ReactTestRenderer.act(async () => pressText(rendered, 'Try again'))
    await settle()
    expect(texts(rendered)).toContain('Added')

    jest.mocked(sparkAllowanceActivity).mockResolvedValue({ kind: 'discarded' })
    const synced = jest.mocked(onAllowanceSync).mock.calls.at(-1)![1] as () => void
    await ReactTestRenderer.act(async () => synced())
    await settle()
    expect(texts(rendered)).toContain('Added')
    expect(texts(rendered)).not.toContain(NOT_READ)
  })
})

// F3 r1 item 95: T7 as Figma C8 draws it (303:17450, 303:17493, 305:17578).
describe('T7 drawn as the designer drew it', () => {

  test('the note is the subtitle under the title, above the rows, and not under them', async () => {
    const rendered = await render()
    expect(rendered.root.findByType(ScreenTitle).props.subtitle).toBe(NOTE)
    const shown = texts(rendered)
    expect(shown.filter(text => text === NOTE)).toHaveLength(1)
    expect(shown.indexOf(NOTE)).toBeLessThan(shown.indexOf('Added'))
  })

  test('each row carries the mark of its direction, and money moved between wallet and balance is a conversion', async () => {
    const rows = [
      row({ id: 'out' }),
      row({ id: 'received', label: 'received' }),
      row({ id: 'added', label: 'added' }),
      row({ id: 'movedBack', label: 'movedBack' }),
    ]
    jest.mocked(sparkAllowanceActivity).mockResolvedValue({ kind: 'read', sync: SYNCED, rows, mayMiss: false })
    const rendered = await render()
    expect(rendered.root.findAllByType(DirectionBadge).map(badge => badge.props.direction)).toEqual([
      'sent',
      'received',
      'converted',
      'converted',
    ])
  })

  test('money received takes the success tone, and money added from the wallet does not', async () => {
    const rows = [row({ id: 'received', label: 'received', amount: USDB(1) }), row({ id: 'added', label: 'added' })]
    jest.mocked(sparkAllowanceActivity).mockResolvedValue({ kind: 'read', sync: SYNCED, rows, mayMiss: false })
    const rendered = await render()
    expect(amounts(rendered, '+1.00 USDB')[0]?.color).toBe(colors.success)
    expect(amounts(rendered, '+2.10 USDB')[0]?.color).toBe(colors.text)
  })

  test("a row from today names the day, and an older one its date", async () => {
    const now = new Date(2026, 11, 14, 20, 0)
    jest.setSystemTime(now)
    const today = new Date(2026, 11, 14, 18, 30).getTime() / 1000
    const yesterday = new Date(2026, 11, 13, 21, 40).getTime() / 1000
    const rows = [row({ id: 'today', atSec: today }), row({ id: 'yesterday', atSec: yesterday, status: 'pending' })]
    jest.mocked(sparkAllowanceActivity).mockResolvedValue({ kind: 'read', sync: SYNCED, rows, mayMiss: false })
    const rendered = await render()
    const prefs = deviceDateTimePrefs()
    const [first, second] = captions(rendered)
    expect(first).toBe(`Today ${formatTime(today, prefs)}`)
    expect(second).toBe(`${clearsAt(yesterday, prefs)} · Pending`)
    expect(second).not.toContain('Today')
  })
})

// F3 r1 item 109: a registry that cannot be read names no wallet, so T7 reads none (I15).
describe('the wallet', () => {
  test('a registry that does not answer reads no wallet, and a retry that it answers reads the activity', async () => {
    jest.mocked(getActiveWalletId).mockRejectedValueOnce(new Error('registry unreadable'))
    jest.mocked(onAllowanceSync).mockClear()
    const rendered = await render()
    expect(sparkAllowanceActivity).not.toHaveBeenCalled()
    expect(onAllowanceSync).not.toHaveBeenCalled()
    expect(texts(rendered)).not.toContain('Added')

    await ReactTestRenderer.act(async () => pressText(rendered, 'Try again'))
    await settle()
    expect(sparkAllowanceActivity).toHaveBeenCalledTimes(1)
    expect(sparkAllowanceActivity).toHaveBeenCalledWith('wallet-a')
    expect(onAllowanceSync).toHaveBeenCalledWith('wallet-a', expect.any(Function))
    expect(texts(rendered)).toContain('Added')
  })
})

// F5 r1 item 124: a refusal that keeps answering the same while the sync reads as done never spins.
describe('an activity read refused again and again for the connected wallet', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('is made again only so many times in a row, then says the activity could not be read', async () => {
    jest.spyOn(spark, 'sparkConnectedWalletId').mockReturnValue('wallet-a')
    jest.spyOn(spark, 'sparkSyncState').mockReturnValue('synced')
    jest.mocked(sparkAllowanceActivity).mockResolvedValue({ kind: 'failed', cause: new AllowanceNotReady('mainNotSynced') })
    const rendered = await render()
    expect(sparkAllowanceActivity).toHaveBeenCalledTimes(1 + NOW_RETRIES)
    expect(texts(rendered)).toContain(NOT_READ)
  })
})
