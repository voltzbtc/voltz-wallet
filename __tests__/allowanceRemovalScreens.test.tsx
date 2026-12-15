import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { TokenAllowanceLimit, TokenAllowanceStatus, SdkEvent_Tags } from '@breeztech/breez-sdk-spark-react-native'
import i18n from '../src/i18n'
import { EditWalletScreen } from '../src/screens/EditWalletScreen'
import { WalletsScreen } from '../src/screens/WalletsScreen'
import { ConfirmBody, ConfirmSheet, type ConfirmRequest } from '../src/components/ConfirmSheet'
import { GradientButton } from '../src/components/GradientButton'
import { Skeleton } from '../src/components/Skeleton'
import { __setAllowancesLiveForTests, ALLOWANCE_TOKEN } from '../src/wallet/allowance'
import * as removal from '../src/wallet/allowanceRemoval'
import * as store from '../src/wallet/allowanceStore'
import { noteAllowanceIntroSeen } from '../src/wallet/allowanceStore'
import { withUnit } from '../src/wallet/amount'
import { localizeAmount } from '../src/wallet/fiat'
import { ALLOWANCE_SYNC_WAIT_MS, sparkOpenAllowanceAccount } from '../src/wallet/spark'
import * as wallet from '../src/wallet/wallet'
import { DecoySessionRefuses, setSession } from '../src/wallet/session'
import { loadRegistry } from '../src/wallet/walletRegistry'
import { installKeychainStore } from './support/keychainStore'
import { answerQuestion, question } from './support/question'
import {
  ACCOUNT2_ADDRESS,
  EXPIRY,
  ID2,
  SPENDER,
  account,
  builtInstances,
  startAllowances,
  stopAllowances,
  type AccountInstance,
} from './support/allowanceFixtures'

// The allowances warning (T12) on the two screens that remove a wallet, over the real spark.ts and
// wallet.ts on the SDK mock: it opens before today's question, over a skeleton while account 2 is read,
// says what it found or that nothing could be checked by 30 s, and leads to today's question unchanged.
// Without the feature, or in the decoy session, today's question opens alone and nothing is built.

const mockNavigate = jest.fn()
let listProps: { onRemove: (row: unknown) => void } | null = null

jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn(), setOptions: jest.fn(), setParams: jest.fn() }),
    useRoute: () => ({ params: undefined }),
    useFocusEffect: (cb: () => void) => {
      react.useEffect(cb, [])
    },
  }
})
// Every question the sheet was handed, in order, so a warning that showed for a frame is not missed.
const mockHanded: unknown[] = []
jest.mock('../src/components/ConfirmSheet', () => {
  const actual = jest.requireActual('../src/components/ConfirmSheet')
  return {
    ...actual,
    ConfirmSheet: (props: { request: unknown }) => {
      if (mockHanded.at(-1) !== props.request) {
        mockHanded.push(props.request)
      }
      return actual.ConfirmSheet(props)
    },
  }
})
// The rows' own list is drag and drop; its remove callback is what the screen hands it.
jest.mock('../src/components/WalletList', () => ({
  WalletList: (props: { onRemove: (row: unknown) => void }) => {
    listProps = props
    return null
  },
}))
jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => undefined,
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(
    async () =>
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  ),
  loadPassphraseFor: jest.fn(async () => undefined),
  deleteSeedFor: jest.fn(async () => undefined),
  deletePassphraseFor: jest.fn(async () => undefined),
  hasSeedFor: jest.fn(async () => true),
  PRIMARY_ID: 'primary',
}))
jest.mock('../src/wallet/walletRegistry', () => {
  const wholeList = jest.fn()
  return {
    getActiveWalletId: jest.fn(async () => 'primary'),
    ensureRegistered: jest.fn(),
    setActiveWallet: jest.fn(async () => undefined),
    loadRegistry: wholeList,
    loadAllWallets: jest.fn(() => wholeList()),
    removeWalletEntry: jest.fn(async () => undefined),
    reorderWallets: jest.fn(async () => undefined),
  }
})
jest.mock('../src/wallet/fingerprint', () => ({
  fingerprintFromMnemonic: jest.fn(() => 'fp'),
  fingerprintFromMnemonicAsync: jest.fn(async () => 'fp'),
}))
jest.mock('../src/wallet/walletImage', () => ({
  ...jest.requireActual('../src/wallet/walletImage'),
  deleteWalletImage: jest.fn(async () => undefined),
}))

const USDB_21 = 21_000_000n

type Listener = { onEvent: (event: { tag: SdkEvent_Tags }) => Promise<void> }
const instance = (): AccountInstance => builtInstances().at(-1)!

function granted(status: TokenAllowanceStatus) {
  return {
    id: 'a1',
    ownerAddress: ACCOUNT2_ADDRESS,
    spenderAddress: SPENDER,
    tokenIdentifier: ALLOWANCE_TOKEN.identifier,
    maxPerPayment: new TokenAllowanceLimit.Amount({ amount: 10_000_000n }),
    maxTotal: new TokenAllowanceLimit.Amount({ amount: 50_000_000n }),
    spentAmount: 0n,
    allowedRecipients: [],
    expiryTime: EXPIRY,
    createdAt: 1n,
    revokedAt: undefined,
    status,
  }
}

function account2(shape: { list?: unknown[]; balance?: bigint }): void {
  account.onBuild = built => {
    built.receivePayment.mockResolvedValue({ paymentRequest: ACCOUNT2_ADDRESS, fee: 0n })
    built.getInfo.mockResolvedValue({
      identityPubkey: ID2,
      balanceSats: 0n,
      recoverableFundsSats: 0n,
      tokenBalances: new Map([[ALLOWANCE_TOKEN.identifier, { balance: shape.balance ?? 0n }]]),
      lastSyncError: undefined,
      lastSyncedAt: undefined,
    })
    built.listTokenAllowances.mockResolvedValue({ allowances: shape.list ?? [] })
  }
}

// Account 2 opened and synced before the removal asks, as after the charges screen was visited.
async function openedAndSynced(): Promise<void> {
  await sparkOpenAllowanceAccount('primary', 'read')
  const [listener] = instance().addEventListener.mock.calls.at(-1) as [Listener]
  await listener.onEvent({ tag: SdkEvent_Tags.Synced })
}

// The next list of account 2 waits for the returned release.
function holdList(): () => void {
  let release!: () => void
  const original = instance().listTokenAllowances.getMockImplementation()
  instance().listTokenAllowances.mockImplementationOnce(
    (...args: unknown[]) => new Promise(resolve => (release = () => resolve(original!(...args)))),
  )
  return () => release()
}

function fakeClock(): void {
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'], now: Date.now() })
}

let tree: ReactTestRenderer.ReactTestRenderer

async function settle(): Promise<void> {
  for (let i = 0; i < 12; i++) {
    await ReactTestRenderer.act(async () => {
      await new Promise(resolve => setImmediate(resolve))
    })
  }
}

async function advance(ms: number): Promise<void> {
  await ReactTestRenderer.act(async () => {
    await jest.advanceTimersByTimeAsync(ms)
  })
  await settle()
}

// Each path from its own screen to the removal question, for the active wallet 'primary'.
const PATHS: Array<[string, () => Promise<void>]> = [
  [
    'EditWalletScreen',
    async () => {
      await ReactTestRenderer.act(async () => {
        tree = ReactTestRenderer.create(<EditWalletScreen />)
      })
      await settle()
      const remove = tree.root
        .findAllByType(GradientButton)
        .find(button => button.props.label === i18n.t('editWallet.remove'))!
      await ReactTestRenderer.act(async () => {
        remove.props.onPress()
      })
      await settle()
    },
  ],
  [
    'WalletsScreen',
    async () => {
      await ReactTestRenderer.act(async () => {
        tree = ReactTestRenderer.create(<WalletsScreen />)
      })
      await settle()
      await ReactTestRenderer.act(async () => {
        listProps!.onRemove({ id: 'primary', fingerprint: 'fp', active: true })
      })
      await settle()
    },
  ],
]

// The question the screen asks now, or null once the sheet is closed. The sheet keeps drawing the last
// question while it leaves, so its body alone cannot say that.
const asking = () => tree.root.findByType(ConfirmSheet).props.request

// What the sheet was handed, each question as warning, pending warning or today's, closed ones left out.
function handed(): string[] {
  return (mockHanded as Array<ConfirmRequest | null>)
    .filter((asked): asked is ConfirmRequest => asked !== null)
    .map(asked =>
      asked.confirm === i18n.t('allowance.remove.anyway') ? (asked.pending ? 'pending' : 'warning') : 'today',
    )
}

// Today's question, as each screen asks it when the feature is off.
function isToday(): void {
  const asked = asking()
  expect(question(tree)).toBe(asked)
  expect(asked).toMatchObject({
    title: i18n.t('editWallet.removeTitle'),
    body: i18n.t('editWallet.removeWarning'),
    confirm: i18n.t('editWallet.remove'),
    danger: true,
  })
  expect(asked?.pending).toBeFalsy()
  expect(asked?.leadsOn).toBeFalsy()
}

function isWarning(body: string | undefined): void {
  const asked = asking()
  expect(question(tree)).toBe(asked)
  expect(asked).toMatchObject({
    title: i18n.t('editWallet.removeTitle'),
    confirm: i18n.t('allowance.remove.anyway'),
    cancel: i18n.t('editWallet.cancel'),
    danger: true,
  })
  expect(asked?.body).toBe(body)
  const skeletons = tree.root.findByType(ConfirmBody).findAllByType(Skeleton).length
  const confirm = tree.root
    .findByType(ConfirmBody)
    .findAllByType(GradientButton)
    .find(button => button.props.label === i18n.t('allowance.remove.anyway'))!
  if (body === undefined) {
    expect(skeletons).toBe(3)
    expect(confirm.props.disabled).toBe(true)
  } else {
    expect(skeletons).toBe(0)
    expect(confirm.props.disabled).toBeFalsy()
  }
}

beforeEach(async () => {
  installKeychainStore()
  await startAllowances()
  listProps = null
  mockHanded.length = 0
  jest.mocked(loadRegistry).mockResolvedValue({
    active: 'primary',
    wallets: [
      { id: 'primary', fingerprint: 'fp' },
      { id: 'second', fingerprint: 'fp2' },
    ],
  } as Awaited<ReturnType<typeof loadRegistry>>)
})

afterEach(async () => {
  await ReactTestRenderer.act(async () => tree?.unmount())
  jest.useRealTimers()
  jest.restoreAllMocks()
  await stopAllowances()
})

describe.each(PATHS)('removing from %s', (_name, openRemoval) => {
  test("the warning opens first over a skeleton, says an authorization is active, and Remove anyway leads to today's question", async () => {
    await noteAllowanceIntroSeen('primary')
    account2({ list: [granted(TokenAllowanceStatus.Active)], balance: 0n })
    await openedAndSynced()
    const release = holdList()
    fakeClock()

    await openRemoval()
    isWarning(undefined)

    release()
    await settle()
    isWarning(i18n.t('allowance.remove.active'))

    // The answer that replaces the skeleton is a new question, so its confirm acts from 500 ms.
    await advance(500)
    await answerQuestion(tree, i18n.t('allowance.remove.anyway'))
    isToday()
    expect(handed()).toEqual(['pending', 'warning', 'today'])
  })

  test('the record of the feature is read once per removal', async () => {
    await noteAllowanceIntroSeen('primary')
    account2({ list: [granted(TokenAllowanceStatus.Active)], balance: 0n })
    await openedAndSynced()
    const read = jest.spyOn(store, 'allowanceStoreState')

    await openRemoval()

    isWarning(i18n.t('allowance.remove.active'))
    expect(read).toHaveBeenCalledTimes(1)
  })

  test('an active authorization and a balance for charges, active first, the amount written as the app writes USDB', async () => {
    await noteAllowanceIntroSeen('primary')
    account2({ list: [granted(TokenAllowanceStatus.Active)], balance: USDB_21 })
    await openedAndSynced()

    await openRemoval()

    const amount = withUnit(localizeAmount('21.00'), 'USDB')
    expect(amount).toMatch(/^21[.,]00 USDB$/)
    isWarning(`${i18n.t('allowance.remove.active')}\n\n${i18n.t('allowance.remove.balance', { amount })}`)
  })

  test('See authorizations closes the warning and opens the charges screen, for the session wallet', async () => {
    await noteAllowanceIntroSeen('primary')
    account2({ list: [granted(TokenAllowanceStatus.Active)], balance: 0n })
    await openedAndSynced()
    mockNavigate.mockClear()

    await openRemoval()
    isWarning(i18n.t('allowance.remove.active'))
    const see = tree.root
      .findByType(ConfirmBody)
      .findAllByType(GradientButton)
      .find(button => button.props.label === i18n.t('allowance.remove.see'))!
    await ReactTestRenderer.act(async () => see.props.onPress())

    expect(mockNavigate).toHaveBeenCalledWith('Allowances')
    expect(asking()).toBeNull()
  })

  test("nothing in account 2 gives way to today's question with no tap", async () => {
    await noteAllowanceIntroSeen('primary')
    account2({ list: [granted(TokenAllowanceStatus.Revoked)], balance: 0n })
    await openedAndSynced()
    const release = holdList()

    await openRemoval()
    isWarning(undefined)
    release()
    await settle()

    isToday()
    expect(handed()).toEqual(['pending', 'today'])
  })

  test('an account 2 that never answers is unchecked at 30 s and not before, and Remove anyway still leads on', async () => {
    await noteAllowanceIntroSeen('primary')
    let land!: () => void
    account.onBuild = () => new Promise<void>(resolve => (land = resolve))
    fakeClock()

    await openRemoval()
    isWarning(undefined)
    await advance(ALLOWANCE_SYNC_WAIT_MS - 1)
    isWarning(undefined)
    await advance(1)
    isWarning(i18n.t('allowance.remove.unchecked'))

    await advance(500)
    await answerQuestion(tree, i18n.t('allowance.remove.anyway'))
    isToday()
    expect(handed()).toEqual(['pending', 'warning', 'today'])
    // The build lands at last, so the next case's opening does not wait on it.
    land()
    await advance(0)
  })

  // A double tap on Remove anyway never reaches today's confirm, drawn in the same place.
  test('a second tap within 500 ms of Remove anyway never removes the wallet, and one at 500 ms does', async () => {
    await noteAllowanceIntroSeen('primary')
    account2({ list: [granted(TokenAllowanceStatus.Active)], balance: 0n })
    await openedAndSynced()
    const removeById = jest.spyOn(wallet, 'removeWalletById').mockResolvedValue(undefined)
    fakeClock()

    await openRemoval()
    isWarning(i18n.t('allowance.remove.active'))
    await advance(500)

    await answerQuestion(tree, i18n.t('allowance.remove.anyway'))
    isToday()
    await answerQuestion(tree, i18n.t('editWallet.remove'))
    await advance(300)
    await answerQuestion(tree, i18n.t('editWallet.remove'))
    isToday()
    expect(removeById).not.toHaveBeenCalled()

    await advance(200)
    await answerQuestion(tree, i18n.t('editWallet.remove'))
    await settle()
    expect(removeById).toHaveBeenCalledTimes(1)
    expect(removeById.mock.calls[0][0]).toBe('primary')
  })

  test("today's question that replaces the skeleton ignores a press until 500 ms after it lands", async () => {
    await noteAllowanceIntroSeen('primary')
    account2({ list: [granted(TokenAllowanceStatus.Revoked)], balance: 0n })
    await openedAndSynced()
    const release = holdList()
    const removeById = jest.spyOn(wallet, 'removeWalletById').mockResolvedValue(undefined)
    fakeClock()

    await openRemoval()
    isWarning(undefined)
    release()
    await settle()
    isToday()

    await answerQuestion(tree, i18n.t('editWallet.remove'))
    isToday()
    expect(removeById).not.toHaveBeenCalled()

    await advance(500)
    await answerQuestion(tree, i18n.t('editWallet.remove'))
    await settle()
    expect(removeById).toHaveBeenCalledTimes(1)
  })

  test("with no record of the feature, today's question opens alone and nothing is built", async () => {
    account2({ list: [granted(TokenAllowanceStatus.Active)], balance: USDB_21 })
    // The record is read before anything shows, so no skeleton flashes ahead of today's question.
    const read = store.allowanceStoreState
    let release!: () => void
    jest
      .spyOn(store, 'allowanceStoreState')
      .mockImplementationOnce(id => new Promise(resolve => (release = () => resolve(read(id)))))

    await openRemoval()
    expect(asking()).toBeNull()
    release()
    await settle()

    isToday()
    expect(handed()).toEqual(['today'])
    expect(account.builders).toEqual([])
  })

  test("with the switch off, today's question opens alone and nothing is built", async () => {
    await noteAllowanceIntroSeen('primary')
    account2({ list: [granted(TokenAllowanceStatus.Active)], balance: USDB_21 })
    __setAllowancesLiveForTests(false)

    await openRemoval()

    isToday()
    expect(handed()).toEqual(['today'])
    expect(account.builders).toEqual([])
  })

  test('in the decoy session no warning opens, nothing is built, and the removal still refuses first', async () => {
    await noteAllowanceIntroSeen('primary')
    account2({ list: [granted(TokenAllowanceStatus.Active)], balance: USDB_21 })
    setSession({ kind: 'decoy', wallet: 'primary' })
    const removeById = jest.spyOn(wallet, 'removeWalletById')

    await openRemoval()
    isToday()
    expect(handed()).toEqual(['today'])
    await answerQuestion(tree, i18n.t('editWallet.remove'))
    await settle()

    expect(removeById).toHaveBeenCalledTimes(1)
    await expect(removeById.mock.results[0].value).rejects.toBeInstanceOf(DecoySessionRefuses)
    expect(account.builders).toEqual([])
  })
})

test('removing a wallet that is not the connected one says nothing could be checked, and opens nothing', async () => {
  await noteAllowanceIntroSeen('second')
  account2({ list: [granted(TokenAllowanceStatus.Active)], balance: USDB_21 })
  const before = account.builders.length

  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<WalletsScreen />)
  })
  await settle()
  await ReactTestRenderer.act(async () => {
    listProps!.onRemove({ id: 'second', fingerprint: 'fp2', active: false })
  })
  await settle()

  isWarning(i18n.t('allowance.remove.unchecked'))
  expect(account.builders.length).toBe(before)
  // The charges screen shows the session's wallet, so it is not offered for another one.
  const labels = tree.root.findByType(ConfirmBody).findAllByType(GradientButton).map(button => button.props.label)
  expect(labels).not.toContain(i18n.t('allowance.remove.see'))
})

// What the sheet does with an answer that comes too late, whichever screen asked.
describe('a late answer', () => {
  const openFromList = PATHS[1][1]
  type Note = Awaited<ReturnType<typeof removal.allowanceRemovalNote>>

  function heldNotes(): Array<(note: Note) => void> {
    const answers: Array<(note: Note) => void> = []
    jest
      .spyOn(removal, 'allowanceRemovalNote')
      .mockImplementation(() => new Promise<Note>(resolve => answers.push(resolve)))
    return answers
  }

  beforeEach(async () => {
    await noteAllowanceIntroSeen('primary')
  })

  test("after 30 s is dropped, so the unchecked warning stays rather than today's question", async () => {
    const answers = heldNotes()
    fakeClock()

    await openFromList()
    await advance(ALLOWANCE_SYNC_WAIT_MS)
    isWarning(i18n.t('allowance.remove.unchecked'))

    await ReactTestRenderer.act(async () => answers[0](null))
    await settle()
    isWarning(i18n.t('allowance.remove.unchecked'))
  })

  test('after the sheet was closed is dropped, and no question opens', async () => {
    const answers = heldNotes()

    await openFromList()
    isWarning(undefined)
    await answerQuestion(tree, i18n.t('editWallet.cancel'))
    expect(asking()).toBeNull()

    await ReactTestRenderer.act(async () => answers[0]({ kind: 'warn', active: true, balance: null }))
    await settle()
    expect(asking()).toBeNull()
  })

  // Every warning carries a paragraph: a note that names neither an active authorization nor a balance
  // reads as one that could not be checked, never as an empty sheet.
  test('a note with nothing to name says nothing could be checked', async () => {
    const answers = heldNotes()

    await openFromList()
    await ReactTestRenderer.act(async () => answers[0]({ kind: 'warn', active: false, balance: null }))
    await settle()

    isWarning(i18n.t('allowance.remove.unchecked'))
    expect(handed()).toEqual(['pending', 'warning'])
  })

  test('leaving the screen while the read is in flight leaves no timer behind', async () => {
    heldNotes()
    fakeClock()

    await openFromList()
    isWarning(undefined)
    // The one timer is the warning's own wait, so the count proves it was set before it proves it cleared.
    expect(jest.getTimerCount()).toBe(1)
    await ReactTestRenderer.act(async () => tree.unmount())

    expect(jest.getTimerCount()).toBe(0)
  })

  test('reopening reads again, and only the new read lands', async () => {
    const answers = heldNotes()

    await openFromList()
    await answerQuestion(tree, i18n.t('editWallet.cancel'))
    await ReactTestRenderer.act(async () => {
      listProps!.onRemove({ id: 'primary', fingerprint: 'fp', active: true })
    })
    await settle()
    expect(answers).toHaveLength(2)

    await ReactTestRenderer.act(async () => answers[0]({ kind: 'warn', active: true, balance: null }))
    await settle()
    isWarning(undefined)

    await ReactTestRenderer.act(async () => answers[1](null))
    await settle()
    isToday()
  })
})
