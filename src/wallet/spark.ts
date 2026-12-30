import RNFS from 'react-native-fs'
import {
  forgetLnAddress,
  lastLnAddress,
  notTakenBack,
  noteNotTakenBack,
  rememberLnAddress,
} from './lnAddressMemory'
import { isBitcoinUri, paymentInput } from './paymentInput'
import {
  deletedError,
  deletionHolds,
  findDeletionMark,
  markAddressRemoved,
  noteGatewayDeleted,
  unmarkAddressRemoved,
  type DeletionMark,
} from './deletionMark'
import { answerWithin } from './answerWithin'
import {
  isWidgetStatement,
  sparkAddressKey,
  startsAsWidgetStatement,
  widgetLink,
  widgetStatement,
  type WidgetAsset,
  type WidgetLang,
} from './satsfactionWidget'
import { gatewayRefusal } from './lnRefusal'
import { keyStep, nextStep, readKeyState, readNameState, type NameState } from './nameState'
import { domainFor } from './lnurlDomainPref'
import {
  AssetFilter,
  BitcoinNetwork,
  Bolt11InvoiceDescription,
  BuyBitcoinRequest,
  connect,
  ConversionOptions,
  CpfpFundingKind,
  CpfpInput,
  ExitLeafSelection,
  CpfpInput_Tags,
  ExitTransactionStatus_Tags,
  RecoveryMethod,
  RecoveryTxKind,
  RecoveryVerdict_Tags,
  SdkBuilder,
  SdkError,
  SdkError_Tags,
  singleKeyCpfpSigner,
  SkippedLeafReason_Tags,
  ConversionType,
  ConversionType_Tags,
  AmountAdjustmentReason,
  CrossChainRouteFilter,
  defaultConfig,
  DepositClaimError,
  ClaimDepositOutcome_Tags,
  AesSuccessActionDataResult_Tags,
  ConversionInfo_Tags,
  ConversionPurpose_Tags,
  ConversionProvider,
  ConversionStatus,
  DepositClaimError_Tags,
  FeePolicy,
  InstantClaimStatus_Tags,
  RefundState_Tags,
  SparkAsset,
  SparkAsset_Tags,
  initLogging,
  Fee,
  MaxOnchainFee,
  MoonpayDelivery,
  Network,
  OnchainConfirmationSpeed,
  PaymentDetailsFilter,
  PaymentRequest,
  TransferAuthorization,
  PaymentMethod as SdkPaymentMethod,
  PaymentStatus,
  PaymentType,
  ReceivePaymentMethod,
  Seed,
  SdkEvent_Tags,
  SendPaymentMethod_Tags,
  SendPaymentOptions,
  SparkHtlcStatus,
  SparkMasterIdentityPublicKey,
  StableBalanceActiveLabel,
  WebhookEventType,
  WebhookEventType_Tags,
  type Bip21Details,
  type InputType,
  type PaymentRequestSource,
  type BitcoinAddressDetails,
  type SparkAddressDetails,
  type ConversionEstimate,
  type LightningAddressDetails,
  type Bolt11InvoiceDetails,
  type BreezSdkInterface,
  type Config,
  type CpfpFundingStrategy,
  type SyncError,
  type ConversionSide,
  type CrossChainAcceptedAsset,
  type DepositInfo,
  type HtlcPayment,
  type MaxFee,
  type PrepareRecoverFundsResponse,
  type RecoverFundsResponse,
  type CrossChainAddressDetails,
  type CrossChainRoutePair,
  type ExternalInputParser,
  type LightningAddressInfo,
  type LnurlAuthRequestDetails,
  type LnurlPayRequestDetails,
  type LnurlWithdrawRequestDetails,
  type Payment,
  type PrepareLnurlPayResponse,
  type PrepareSendPaymentResponse,
  type PrepareSendBatchResponse,
  type SdkEvent,
  type SendPaymentMethod,
  type SparkInvoiceDetails,
  SuccessActionProcessed_Tags,
  type SuccessActionProcessed,
  TokenAllowanceLimit,
  TokenAllowanceLimit_Tags,
  TokenAllowanceRole,
  TokenAllowanceStatus,
  type TokenAllowance,
} from '@breeztech/breez-sdk-spark-react-native'
import { getBreezSparkApiKey, getRetiredSparkReaders, getSatsfactionPartnerId, getSparkReaderPubkey } from '../config'
import { formatAssetAmount } from './assets'
import {
  pickReceiveLanding,
  receiveBounds,
  sortRoutes,
  type CrossChainSource,
  type ReceiveLanding,
} from './crossChain'
import { conversionNotesEra, keepConversionNote, withConversionNotes } from './conversionNotes'
import { exportNotesFor, withPaymentNotes } from './paymentNotes'
import { CONVERT_MAX_SLIPPAGE_BPS, formatBaseUnitsExact, receiveDepositId, toBaseUnitsExact } from './sparkConvert'
import { sparkInvoiceNamesAmount } from './sparkInvoice'
import { parseZap } from './history'
import type {
  HistoryAsset,
  HistoryConversion,
  HistoryConversionSide,
  HistoryConversionStatus,
  HistoryItem,
  HistoryLink,
  HistoryStatus,
  HistorySuccessAction,
  PaymentMethod,
} from './payment'
import { PRIMARY_ID, loadPassphraseFor, loadSeedFor } from './seed'
import {
  BatchInDoubt,
  BatchLinesRefused,
  BatchMismatch,
  BatchNotReady,
  BatchOutcomeUnknown,
  ChargeInDoubt,
  ChargeNotPrepared,
  ReaderHeldByExit,
  ReaderTaken,
  ReaderUnread,
  ReceiveHeldByExit,
  SparkNameReadTimeout,
  SpendHeldByExit,
  SpendNotNoted,
  StreetCheckNeeded,
  AllowanceIdentityMismatch,
  AllowanceNotReady,
  AllowanceRefused,
  AllowanceTransferUnknown,
  CardNotPayable,
  WalletNotActive,
  WalletNotConnected,
  cardReadFailure,
  errorKind,
  sdkWords,
} from './errors'
import { exitHoldOnSigner } from './exitHold'
import { BATCH_MAX_LINES, addressIssue, batchPayGate, matchResolved, type BatchOrder } from './batch'
import {
  batchSendUnderWay,
  clearBatch,
  endBatchSend,
  noteBatchInFlight,
  readBatchInDoubt,
  type BatchInDoubtRecord,
  type SendTicket,
} from './batchInDoubt'
import { isLivePlan, loadExitPlan } from './exitPlan'
import {
  beginPullResume,
  clearPullInDoubt,
  endPull,
  notePullInFlight,
  readPullInDoubt,
  samePair,
  setAsidePullInDoubt,
  type PreparedPull,
  type PullInDoubtRead,
  type PullPair,
  type PullRecord,
  type PullTicket,
} from './pullInDoubt'
import { readBootClock } from './relock'
import { admitSend, approvalKey, checkSend, readSent, readStreet, type StreetApproval } from './streetGuard'
import {
  WINDOW_MS as STREET_WINDOW_MS,
  type AskReason,
  type HistoryRead,
  type OutgoingRecord,
  type Rates,
  type Spend,
} from './streetLimit'
import { authActionOf, type LnurlAuthAction } from './lnurlAuth'
import { couldBeAddress, defaultAddressDescription, lnurlText, randomUsername } from './lnaddress'
import { bip353DnsFirst, proveName } from './bip353'
import { ensureRegistered, getActiveWalletId } from './walletRegistry'
import { fingerprintFromMnemonicAsync } from './fingerprint'
import {
  ALLOWANCE_TOKEN,
  activityLabel,
  allowancesLive,
  classifyPullOutcome,
  isPlainAddressOf,
  pullDeadlinePassed,
  refuseSpender,
  streetSpendOf,
  type Account2Answer,
  type AllowanceActivity,
  type AllowanceActivityRow,
  type AllowanceBalance,
  type AllowanceDraft,
  type AllowanceStatus,
  type AllowanceView,
  type MainTxHashes,
  type PullAnswer,
  type PullCall,
  type PullOutcome,
  type PullWritten,
  type RevokeAnswer,
} from './allowance'
import { accountIdentities, isAllowanceIdentity, type AccountIdentities } from './allowanceIdentity'
import { allowanceLegIds, noteAllowanceLeg, type AllowanceLegIds } from './allowanceLegs'
import { onSessionChanged } from './session'
import { STABLE_BALANCE_LABEL, USDB } from './tokens'
import { CHARGE_DESCRIPTION, CHARGE_EXPIRY_SECS, type ChargeRecord } from './merchant'
import type { AskedPayment, HtlcState, OwnPayment, ReceiptInvoice } from './receiptCheck'
import { BOLT11 } from './receiptLink'
import { announceResumed } from './resumeNotice'
import {
  depositMark,
  handedOutEra,
  hasNewDeposit,
  needsNewAddress,
  noteAddress,
  noteDepositSeen,
  readHandedOut,
  retireAddress,
  wasHandedOut,
  type HandedOut,
} from './onchainAddresses'
import {
  dropUnknownSend,
  notePendingSend,
  readPendingSends,
  rebuildPendingSends,
  settlePendingSend,
} from './pendingSends'
import { announceSendSettled, sendSettledHeard } from './sendNotice'
import type { NoticeRail, PaymentFacts } from './paymentNotice'

// Sole boundary between the app and the Breez Spark SDK, so no screen imports the binding itself.

// Keyed by wallet id, never by the seed, so no plaintext mnemonic sits in the JS heap for the session.
//
// Each connect makes a new record, so the identity one connection answered never vouches for
// another, even when the binding hands back an object it returned before. The same holds for
// `synced`: getInfo answers the account state stored at the last sync however old it is, and the
// lastSyncedAt it carries is kept across connects, so it says nothing of this connection. A connection
// counts as synced only once it has heard its own first SdkEvent.Synced, and again only after a Synced
// heard since the app last came back from the background (sparkNoteResumed), or since a pull that
// heard none or a read that reported a failed sync (markNotCurrent). lastSyncError is the opposite
// evidence and stands alone, though unset it proves nothing, since each connect clears it. It outranks
// a Synced at every stage: one that follows a reported failure proves nothing, however marked the
// connection already was.
type Connection = {
  sdk: BreezSdkInterface
  // The wallet this instance signs for, so what it hears is told only to that wallet.
  walletId: string
  // The domain the SDK itself was given, its default included, which connectedLnurlDomain leaves out.
  addressDomain: string | undefined
  identity: string | null
  synced: boolean
  // When the current wait for a sync began: the connect, or the latest return from the background.
  connectedAt: number
  // Every Synced heard, marked or not. syncWallet resolves whether or not the sync reached anyone, so
  // this count moving is the one evidence a pull has.
  heard: number
  // Set by the pull in flight, which ends at the next Synced.
  onHeard: (() => void) | null
  // Whether the SDK may spend leaves nobody asked it to: the optimizer swaps them after a payment
  // (guide/optimize.html), and an active stable balance converts excess sats on receive
  // (guide/stable_balance.html, "On receive"). Both are off on a connection opened while the exit holds,
  // and such a connection is replaced once the hold reads none (liveToKeep).
  spendsOnItsOwn: boolean
  // The deposits this connection's events named, each as its output. An automatic claim takes a deposit
  // off the waiting list before its payment is stored (sdk/sync.rs), and in between only this has it.
  deposits: Set<string>
}
let live: Connection | null = null
let connectedWalletId: string | null = null
// Connections that have marked a Synced of their own at least once. A resume or a failed sync clears
// `synced` and leaves this, since the second account waits for the main connection's first sync only.
const syncedOnce = new WeakSet<Connection>()

// How long a balance screen waits for a connection's first sync before it shows the stored figure,
// marked as not yet updated. A database weeks behind took about 10 s from connect to Synced on the
// iPhone 17 simulator, so an online open lands as a plain figure, and an offline one is not left on a
// skeleton for good.
export const SYNC_WAIT_MS = 12_000

// What a balance read can claim. `waiting` is a connection inside SYNC_WAIT_MS without a sync,
// `stale` one past it.
export type BalanceSync = 'synced' | 'waiting' | 'stale'

function syncOf(connection: Connection): BalanceSync {
  if (connection.synced) {
    return 'synced'
  }
  return Date.now() - connection.connectedAt >= SYNC_WAIT_MS ? 'stale' : 'waiting'
}

// Past the wait at once, so a screen marks its figure now rather than 12 s from now. The next Synced
// that follows no failure marks the connection again and brings the re-read, with nothing further here.
function markNotCurrent(connection: Connection): void {
  connection.synced = false
  connection.connectedAt = Date.now() - SYNC_WAIT_MS
}

const syncedListeners = new Set<() => void>()

// Fires when the live connection hears its first sync, or its first since a return from the
// background or a pull that heard none, after the flag is set, so a read made in the callback counts
// as synced.
export function onSparkSynced(cb: () => void): () => void {
  syncedListeners.add(cb)
  return () => {
    syncedListeners.delete(cb)
  }
}

// The SDK fires RecoverableFunds only when funds join the total, and nothing when they leave it, so
// this only brings a read forward. getInfo stays the source of the figure.
const recoverableListeners = new Set<() => void>()

export function onSparkRecoverableFunds(cb: () => void): () => void {
  recoverableListeners.add(cb)
  return () => {
    recoverableListeners.delete(cb)
  }
}

// The app came back from the background. The live connection kept its record through the
// suspension, and the figure its database holds can predate it until the SDK syncs again, so it
// counts as unsynced and waits SYNC_WAIT_MS afresh, as at connect; the next Synced marks it again.
// Only the live connection and the second account open beside it are touched: a replaced one is no
// screen's source.
export function sparkNoteResumed(): void {
  allowanceResumed()
  const connection = live
  if (!connection) {
    return
  }
  connection.synced = false
  connection.connectedAt = Date.now()
  announceResumed()
  sweepPendingSends(connection)
}

// What a screen with no figure of its own can claim, such as the payment list. Taken before the read
// it qualifies, as in sparkGetWalletInfo.
export function sparkSyncState(): BalanceSync {
  return live ? syncOf(live) : 'waiting'
}

// Milliseconds until the live connection's wait runs out, and 0 once it synced, once the wait is over,
// or with nothing connected.
export function sparkSyncWaitLeftMs(): number {
  if (!live || live.synced) {
    return 0
  }
  return Math.max(0, live.connectedAt + SYNC_WAIT_MS - Date.now())
}

// A read that fails says nothing of the sync, and counts as no proof of one.
async function syncReportsFailure(connection: Connection): Promise<boolean> {
  try {
    const info = await connection.sdk.getInfo({ ensureSynced: false })
    return noteSyncFailure(connection, info.lastSyncError)
  } catch {
    return true
  }
}

// The reason itself stays here: its message is for logs, and only `sync` reaches a screen.
function noteSyncFailure(connection: Connection, error: SyncError | undefined): boolean {
  if (error === undefined) {
    return false
  }
  markNotCurrent(connection)
  return true
}

// A listener's failure costs that one event's handling, never the process, and is logged rather than
// lost. Only the error's kind is logged (errorKind), since a subscriber's message can carry an
// address, an amount or a name.
function warnListener(err: unknown): void {
  console.warn(`sdk listener failed: ${errorKind(err)}`)
}

// The binding hands a listener's rejection to Rust as an unexpected error, which panics in a library
// built to abort (uniffiTraitInterfaceCallAsync), so every listener the app registers is built here
// or in `detached`, and nothing it runs throws out of it. This one awaits its body, which only the
// connection's own listeners use, since the SDK awaits each listener in turn.
function shielded(onEvent: (event: SdkEvent) => Promise<void> | void): {
  onEvent: (event: SdkEvent) => Promise<void>
} {
  return {
    onEvent: async event => {
      try {
        await onEvent(event)
      } catch (err) {
        warnListener(err)
      }
    },
  }
}

// A subscriber is started and not awaited. The SDK awaits each listener in turn under its listener
// lock (`emit`, events.rs at 0.32.0), so a promise a subscriber returned would hold the other listeners and the sync behind it. Its
// synchronous throw and its rejection are both caught, the rejection after this listener resolved.
function detached(onEvent: (event: SdkEvent) => unknown): { onEvent: (event: SdkEvent) => Promise<void> } {
  return {
    onEvent: async event => {
      try {
        Promise.resolve(onEvent(event)).catch(warnListener)
      } catch (err) {
        warnListener(err)
      }
    },
  }
}

// Registered on the record before it is published, which is the earliest the binding allows, since
// connect takes no listener. A Synced that still slipped past is followed by the next periodic one.
// The callback holds its own record, so an older connection's event never marks a newer one. Once
// marked, a further event only reads for a failure, until a return from the background, a pull that
// heard no sync or a failure clears the mark.
async function watchFirstSync(connection: Connection): Promise<void> {
  try {
    await connection.sdk.addEventListener(
      shielded(async event => {
        if (event.tag === SdkEvent_Tags.RecoverableFunds && live === connection) {
          recoverableListeners.forEach(cb => cb())
        }
        heardDeposits(connection, event)
        heardSendEnd(connection, event)
        heardForRefunds(connection, event)
        if (event.tag !== SdkEvent_Tags.Synced) {
          return
        }
        connection.heard += 1
        connection.onHeard?.()
        // Synced is sent for any part of a sync that worked, and the error is set before it is sent,
        // so the wallet's own failure is read first. A resume or a failure noted meanwhile moves the
        // wait, and this event then speaks for the wait before it.
        const wait = connection.connectedAt
        const failed = await syncReportsFailure(connection)
        if (failed || connection.synced || connection.connectedAt !== wait) {
          return
        }
        connection.synced = true
        syncedOnce.add(connection)
        if (live === connection) {
          syncedListeners.forEach(cb => cb())
          sweepPendingSends(connection)
        }
      }),
    )
  } catch {
    // Without the listener the connection never counts as synced, so screens fall back to the stored
    // figure marked as not updated once the wait runs out.
  }
}

const connectListeners = new Set<() => void>()

export function onSparkConnected(cb: () => void): () => void {
  connectListeners.add(cb)
  if (connectedWalletId !== null) {
    cb()
  }
  return () => {
    connectListeners.delete(cb)
  }
}

// The wallet every signature comes from. The registry's active id can name another one after a
// switch that did not reconnect, so a request that must be signed by one wallet checks this.
export function sparkConnectedWalletId(): string | null {
  return connectedWalletId
}

// The JS catch only sees one opaque string, so in dev the SDK's own log is forwarded. initLogging
// throws if called twice, hence the latch.
let sdkLoggingStarted = false
function initSdkLogging(): void {
  if (sdkLoggingStarted || !__DEV__) {
    return
  }
  sdkLoggingStarted = true
  try {
    initLogging(undefined, { log: entry => console.log(`[spark:${entry.level}] ${entry.line}`) }, 'info')
  } catch {
    // A missing diagnostic log must never block connecting.
  }
}

// The per wallet domain the live connection was built with, published together with it, since the SDK
// reads the domain once at connect.
let lnurlDomainInUse: string | undefined

// The domain the connected SDK is actually serving, which is what an address has to match. Undefined
// with nothing connected.
export function connectedLnurlDomain(): string | undefined {
  return lnurlDomainInUse
}

// The ceiling of a claim the person approved on the card: the fee they saw, in sats, and nothing on
// top. proportionalPpm and fixedSats would each add to `onchain`, so both stay unset.
function flatClaimCeiling(amountSat: bigint): MaxFee {
  return { onchain: new MaxOnchainFee.Fixed({ amount: amountSat }), proportionalPpm: undefined, fixedSats: undefined }
}

// The outside readers `parse` asks about text the SDK does not read itself, both at MoneyBadger, which turns
// a South African shop's own code into a Lightning charge. They are the SDK's two
// (DEFAULT_EXTERNAL_INPUT_PARSERS, core/src/models/mod.rs at 0.32.0) with every dot escaped, since a bare dot
// takes any character and the whole text is sent to the host (docs/trust-model.md). An SDK upgrade reads that
// list again (__tests__/shopCodeReaders.test.ts).
export const SHOP_CODE_READERS: readonly ExternalInputParser[] = [
  {
    providerId: 'picknpay',
    inputRegex: '(.*)(za\\.co\\.electrum\\.picknpay)(.*)',
    parserUrl: 'https://cryptoqr.net/.well-known/lnurlp/<input>',
  },
  {
    providerId: 'bootleggers',
    inputRegex: '(.*)(wigroup\\.co|yoyogroup\\.co)(.*)',
    parserUrl: 'https://cryptoqr.net/.well-known/lnurlw/<input>',
  },
]

// What every instance starts from, the wallet's and the second account's.
function baseConfig(): Config {
  return {
    ...defaultConfig(Network.Mainnet),
    apiKey: getBreezSparkApiKey(),
    useDefaultExternalInputParsers: false,
    externalInputParsers: [...SHOP_CODE_READERS],
  }
}

function buildConfig(lnurlDomain: string | undefined, exitHeld: boolean): Config {
  const config = baseConfig()
  // The optimizer swaps leaves after any payment (guide/optimize.html, swap_minimizing_leaves in
  // leaf_optimizer.rs), and a swap of a leaf an exit is spending wastes the fees paid for its steps. While
  // the wallet's exit is alive, or its plan cannot be read, it is off; the multiplicity stays as it was.
  if (exitHeld) {
    config.leafOptimizationConfig = { ...config.leafOptimizationConfig, autoEnabled: false }
  }
  // The SDK claims a deposit without asking whenever the claim's fee fits the fastest recommended
  // network fee rate plus 1 sat/vbyte, plus 0.1% of the amount, as Breez recommends
  // (guide/onchain_claims.html). An instant or expedited claim, which the provider offers per deposit,
  // runs under the same ceiling, so a deposit is credited before maturity whenever that fee fits. The
  // ceiling follows the mempool, so during a fee spike a small deposit can be claimed at a fee that is a
  // large share of it. Above it the SDK emits UnclaimedDeposits, and the card asks the person to accept
  // the quoted fee or send the deposit back.
  config.maxDepositClaimFee = {
    onchain: new MaxOnchainFee.NetworkRecommended({ leewaySatPerVbyte: 1n }),
    proportionalPpm: 1000,
    fixedSats: undefined,
  }
  // Assigning undefined blanks out the SDK's default domain (breez.tips), so only assign when set.
  if (lnurlDomain) {
    config.lnurlDomain = lnurlDomain
  }
  // An active stable balance sells the sats of any receive above its threshold on its own
  // (guide/stable_balance.html, "On receive"), spending Available leaves an exit may be taking. While the
  // exit holds the wallet the SDK gets no stable balance at all, so it builds neither the middleware nor
  // its conversion worker (build_stable_balance in sdk_builder.rs). The chosen label stays in the SDK's
  // own storage and comes back with the config on the first connect after the exit.
  if (exitHeld) {
    config.stableBalanceConfig = undefined
  } else {
    // defaultActiveLabel stays unset because a default would auto-convert the wallet's sats without
    // consent.
    // Only USDB, the one token behind STABLE_BALANCE_LABEL; the SDK refuses a second token under the
    // same label ("tokens contains duplicate label").
    config.stableBalanceConfig = {
      tokens: [{ label: STABLE_BALANCE_LABEL, tokenIdentifier: USDB.identifier }],
      defaultActiveLabel: undefined,
      thresholdSats: undefined,
      // The SDK's default of 10 bps is also the least it takes. Past this figure the provider refunds the
      // conversion rather than deliver short.
      maxSlippageBps: CONVERT_MAX_SLIPPAGE_BPS,
    }
  }
  // Cross-chain sends stay disabled unless this config is passed. Undefined fields keep the SDK defaults.
  config.crossChainConfig = { defaultSlippageBps: undefined, defaultTargetOverpayBps: undefined }
  // Set rather than left to the SDK's default (false in 0.32.0): with it on, every invoice the wallet
  // makes carries a Spark route hint, a payer that prefers Spark pays by a plain transfer, and the
  // record of that receive names no invoice, so charge mode could no longer tie "Paid" to its code
  // (docs/merchant-mode.md). It also publishes the wallet's Spark address in each invoice.
  config.preferSparkOverLightning = false
  return config
}

// The second account's instance, opened only for authorized charges. lnurlDomain is assigned undefined
// on purpose, which blanks out the SDK's default domain (breez.tips), so this account never registers or
// mints an address. Nothing on it spends on its own (no stable balance, no automatic leaf optimization),
// its invoices carry no Spark route hint, and the SDK does not turn private mode on at its first connect;
// whether private mode is on is read at each opening instead (allowancePublic).
function buildAllowanceConfig(): Config {
  const config = baseConfig()
  config.lnurlDomain = undefined
  config.privateEnabledDefault = false
  config.preferSparkOverLightning = false
  config.leafOptimizationConfig = { ...config.leafOptimizationConfig, autoEnabled: false }
  config.stableBalanceConfig = undefined
  return config
}

// Every wallet shares one storage directory, and the SDK requires each running instance to have its
// own (guide/initializing.html). These rules keep the live connection on the wallet the newest request
// wants, and keep one seed from running twice:
//
// - Connect requests are served one at a time, in the order they were asked for. Before a connect
//   opens an instance, the live one is disconnected and the SDK has answered that disconnect.
// - A request is cut loose when a newer one wants another wallet, or a disconnect. Whatever a cut
//   request is waiting on, it rejects with SparkConnectSuperseded at once and the next request is
//   served. A cut request never publishes: a native connect already under way still lands, and its
//   instance disconnects itself. An instance whose landing check cannot read the registry does too.
// - A request for a wallet whose instance is still landing waits for it to land and disconnect itself
//   before opening another. The wait is bounded by LANDING_WAIT_MS and then fails as a connection
//   error the person can retry, never by opening the second instance.
// - disconnectSpark never waits for a connect: it cuts every request loose and disconnects the live
//   instance.
//
// A connect of another wallet does not wait for a cut instance still landing, so a native connect that
// never answers cannot stall the next wallet. Two wallets' instances can then run at once, on the same
// directory, until the late one lands and disconnects itself.
//
// A request names a wallet, or ACTIVE for whichever wallet the registry points at when its turn comes,
// which is what Home, the asset screen and every switch ask for.
const ACTIVE = Symbol('active wallet')
type Want = string | typeof ACTIVE

// How long a request waits for its wallet's earlier instance to land before it gives up. A native
// connect answers in seconds, so the wait only runs out on one that hangs.
export const LANDING_WAIT_MS = 30_000

type Turn = {
  seq: number
  own: Want
  // For ACTIVE, the registry's wallet when the request was made, and again once its turn comes.
  walletId: string
  cut: boolean
  // Rejects with SparkConnectSuperseded when the turn is cut loose.
  cutSignal: Promise<never>
  cutLoose: () => void
}

let connectTurn: Promise<void> = Promise.resolve()
let requestSeq = 0
let newest: { seq: number; want: Want | null } = { seq: 0, want: null }
// Turns queued or served and not cut loose, so the fast path knows nothing can still replace `live`.
const pendingTurns = new Set<Turn>()
// Native connects that have not landed, by wallet. Each settles once its instance is published or has
// disconnected itself.
const opening = new Map<string, Promise<void>>()
// The disconnect of the last live instance, settled whatever the SDK answered.
let closing: Promise<void> = Promise.resolve()

// What a connect throws when a later request wanted another wallet, or a disconnect, before it could
// be published. Nothing was connected for the caller, and the newer request settles the connection.
export class SparkConnectSuperseded extends Error {
  constructor() {
    super('spark connect superseded')
    this.name = 'SparkConnectSuperseded'
  }
}

// What a connect throws when its wallet's earlier instance is still landing after LANDING_WAIT_MS.
// Nothing was opened. The message carries "connection timeout" so screens classify it as offline and
// offer to try again.
export class SparkConnectBusy extends Error {
  constructor() {
    super('spark connection timeout: an earlier connect of this wallet has not landed')
    this.name = 'SparkConnectBusy'
  }
}

// Cuts loose every turn for another wallet, or every turn when walletId is null (a disconnect).
function noteRequest(want: Want | null, walletId: string | null): number {
  requestSeq += 1
  newest = { seq: requestSeq, want }
  pendingTurns.forEach(turn => {
    if (turn.walletId !== walletId) {
      turn.cutLoose()
    }
  })
  return requestSeq
}

// A `yielding` request is one nobody asked for (reconnectWallet, sparkStopSpendsOnItsOwn). It cuts no
// turn and does not become the newest request, so every request already pending keeps what it asked for
// and runs first; any later request for another wallet still cuts it.
function inConnectTurn<T>(
  want: Want,
  walletId: string,
  work: (turn: Turn) => Promise<T>,
  yielding = false,
): Promise<T> {
  if (erasing > 0) {
    return Promise.reject(new SparkConnectSuperseded())
  }
  const seq = yielding ? ++requestSeq : noteRequest(want, walletId)
  let cut!: (reason: Error) => void
  const cutSignal = new Promise<never>((_resolve, reject) => {
    cut = reject
  })
  cutSignal.catch(() => undefined)
  const turn: Turn = {
    seq,
    own: want,
    walletId,
    cut: false,
    cutSignal,
    cutLoose: () => {
      if (!turn.cut) {
        turn.cut = true
        pendingTurns.delete(turn)
        cut(new SparkConnectSuperseded())
      }
    },
  }
  pendingTurns.add(turn)
  const previous = connectTurn
  const run = Promise.race([previous, cutSignal]).then(() => {
    stopIfCut(turn)
    return work(turn)
  })
  const over = run.then(
    () => undefined,
    () => undefined,
  )
  over.then(() => pendingTurns.delete(turn))
  // Every wait of a cut turn ends at once, so its run settles and hands the turn on even while the
  // binding still holds its native connect.
  connectTurn = previous.then(() => over)
  return run
}

// Called right before every write a turn makes, since a cut can come between an answer and the
// continuation that reads it. A turn of either queue, the live connection's or the second account's.
function stopIfCut(turn: Pick<Turn, 'cut'>): void {
  if (turn.cut) {
    throw new SparkConnectSuperseded()
  }
}

// Awaits work for a turn, ending at once when the turn is cut loose. Work left behind only reads, except
// a native connect, which disconnects its own instance when it lands.
async function untilCut<T>(turn: Pick<Turn, 'cut' | 'cutSignal'>, work: Promise<T>): Promise<T> {
  const value = await Promise.race([work, turn.cutSignal])
  stopIfCut(turn)
  return value
}

async function activeWalletId(): Promise<string> {
  return (await getActiveWalletId()) ?? PRIMARY_ID
}

// Whether the turn may go on: not cut loose, and its wallet is the one the newest request wants, which
// for ACTIVE is what the registry says now.
async function stillWanted(turn: Turn): Promise<boolean> {
  // Spares the registry read for a turn already cut. At the landing check in openInstance it is
  // redundant, since the cut check there after the read sees this case too.
  if (turn.cut) {
    return false
  }
  const want = newest.seq > turn.seq ? newest.want : turn.own
  if (want === ACTIVE) {
    return (await activeWalletId()) === turn.walletId
  }
  return want === turn.walletId
}

function disconnectInstance(sdk: BreezSdkInterface): Promise<void> {
  return Promise.resolve().then(() => sdk.disconnect())
}

// Readers stop seeing the live connection at once, so nothing reads or signs on an instance being
// closed. Resolves once the SDK has answered the disconnect, and with nothing live, once the last
// disconnect has.
function dropLive(): Promise<void> {
  // The second account belongs to the connection it opened beside, so it never outlives it, whichever
  // path drops it. Closing never rejects, and the next opening waits for its disconnect.
  closeAllowanceAccount()
  const connection = live
  if (!connection) {
    return closing
  }
  live = null
  connectedWalletId = null
  lnurlDomainInUse = undefined
  nameReads.clear()
  const disconnecting = disconnectInstance(connection.sdk)
  closing = disconnecting.then(
    () => undefined,
    () => undefined,
  )
  return disconnecting
}

// One seed never runs twice. The wallet's instance still landing belongs to a cut turn, since a turn
// that is not cut holds the turn until its connect lands, so it disconnects itself.
async function waitForLanding(turn: Turn): Promise<void> {
  if (!opening.has(turn.walletId)) {
    return
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const bound = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new SparkConnectBusy()), LANDING_WAIT_MS)
  })
  bound.catch(() => undefined)
  try {
    for (let landing = opening.get(turn.walletId); landing; landing = opening.get(turn.walletId)) {
      await untilCut(turn, Promise.race([landing, bound]))
    }
  } finally {
    clearTimeout(timer)
  }
}

// The native connect and its landing, which run to the end even once the turn is cut loose, since
// only this code holds the instance the binding hands back.
async function openInstance(
  turn: Turn,
  seed: Seed,
  lnurlDomain: string | undefined,
  storageDir: string,
  exitHeld: boolean,
): Promise<BreezSdkInterface> {
  const walletId = turn.walletId
  let landed!: () => void
  const done = new Promise<void>(resolve => {
    landed = resolve
  })
  opening.set(walletId, done)
  try {
    const config = buildConfig(lnurlDomain, exitHeld)
    const sdk = await connect({ config, seed, storageDir })
    const connection: Connection = {
      sdk,
      walletId,
      addressDomain: config.lnurlDomain,
      identity: null,
      synced: false,
      connectedAt: Date.now(),
      heard: 0,
      onHeard: null,
      spendsOnItsOwn: !exitHeld,
      deposits: new Set(),
    }
    await watchFirstSync(connection)
    // A registry that cannot be read leaves no instance running unpublished, and the request fails
    // with the read's error: no newer request is behind it to bring the screen's next load, so a
    // superseded rejection would leave the screen waiting until it is focused again.
    let wanted: boolean
    try {
      wanted = await stillWanted(turn)
    } catch (error) {
      await disconnectInstance(sdk).catch(() => undefined)
      throw error
    }
    // Checked again after the read, since a cut landing while stillWanted awaits the registry is seen
    // only here. The check that opens stillWanted is redundant at this call and only spares the read.
    if (!wanted || turn.cut) {
      await disconnectInstance(sdk).catch(() => undefined)
      throw new SparkConnectSuperseded()
    }
    // The record, its wallet id and its domain are set together here and cleared together in dropLive,
    // so no reader sees one without the others, nor a domain while nothing is connected.
    live = connection
    connectedWalletId = walletId
    lnurlDomainInUse = lnurlDomain
    connectListeners.forEach(cb => cb())
    sweepPendingSends(connection)
    if (!exitHeld) {
      keepPrivate(connection)
    }
    return sdk
  } finally {
    if (opening.get(walletId) === done) {
      opening.delete(walletId)
    }
    landed()
  }
}

// Private mode keeps the wallet's balance and payments out of what the Spark operators show the public
// about it. The SDK turns it on once, at the first connect of a wallet's storage, and marks that done
// (private_enabled_default, sdk/init.rs at 0.32.0), so a wallet first opened under an SDK that did not,
// or switched off since, stays public. Each connect reads it and turns it on when off. A failure is
// logged by kind and the next connect tries again, and nothing waits for it. A wallet an exit holds is
// left alone, since the settings change is a request signed by the wallet in the middle of the exit.
async function keepPrivate(connection: Connection): Promise<void> {
  try {
    const settings = await connection.sdk.getUserSettings()
    if (settings.sparkPrivateModeEnabled || live !== connection || !connection.spendsOnItsOwn) {
      return
    }
    await connection.sdk.updateUserSettings({
      sparkPrivateModeEnabled: true,
      // Undefined leaves each of these as it is.
      stableBalanceActiveLabel: undefined,
      sparkMasterIdentityPublicKey: undefined,
    })
  } catch (err) {
    console.warn(`private mode not checked: ${errorKind(err)}`)
  }
}

async function connectInTurn(
  turn: Turn,
  seed: () => Promise<string | null>,
): Promise<BreezSdkInterface> {
  const walletId = turn.walletId
  if (!(await untilCut(turn, stillWanted(turn)))) {
    throw new SparkConnectSuperseded()
  }
  await waitForLanding(turn)
  stopIfCut(turn)
  // Asked on every connect, the fast path's included, since a connection built under the other answer
  // is replaced (liveToKeep).
  const exitHeld = (await untilCut(turn, exitHoldOnSigner(walletId))) !== 'none'
  stopIfCut(turn)
  const keptEarly = liveToKeep(walletId, exitHeld)
  if (keptEarly) {
    return keptEarly
  }
  const mnemonic = await untilCut(turn, seed())
  if (!mnemonic) {
    throw new Error('no wallet stored')
  }
  initSdkLogging()
  const lnurlDomain = await untilCut(turn, domainFor(walletId))
  const storageDir = SPARK_STORAGE_DIR
  // Out of iCloud and computer backups before the SDK writes in it, since it holds the payments, the
  // contacts and the address in the clear and the network gives them all back. The flag is set on every
  // connect, so a folder an earlier version made is taken out too. Android backs up nothing.
  await untilCut(
    turn,
    RNFS.mkdir(storageDir, { NSURLIsExcludedFromBackupKey: true }).catch((err: unknown) => {
      console.warn(`SDK folder not kept out of backups: ${(err as Error)?.message ?? String(err)}`)
    }),
  )
  // The optional BIP39 passphrase selects a different derived wallet, not just a different unlock.
  const passphrase = await untilCut(turn, loadPassphraseFor(walletId))
  // Asked again after the reads and before the live connection is dropped, so a request the person
  // has moved on from never takes down the wallet they are on.
  if (!(await untilCut(turn, stillWanted(turn)))) {
    throw new SparkConnectSuperseded()
  }
  stopIfCut(turn)
  // Asked again in the step that drops, since a send may have started during the reads above.
  const kept = liveToKeep(walletId, exitHeld)
  if (kept) {
    return kept
  }
  await untilCut(turn, dropLive())
  stopIfCut(turn)
  return untilCut(
    turn,
    openInstance(turn, Seed.Mnemonic.new({ mnemonic, passphrase }), lnurlDomain, storageDir, exitHeld),
  )
}

// The live connection when it is this wallet's and may stay under the hold just read. One that spends
// leaves on its own never stays while the exit holds the wallet or its plan is unread. One opened while
// it held is replaced once the hold reads none, so the stable balance and the optimizer the settings ask
// for come back, except while a send, a prepare or an address change runs on it, since a dropped
// instance takes that call down with it; the first request after that replaces it.
function liveToKeep(walletId: string, exitHeld: boolean): BreezSdkInterface | null {
  if (!live || connectedWalletId !== walletId) {
    return null
  }
  if (exitHeld) {
    return live.spendsOnItsOwn ? null : live.sdk
  }
  return live.spendsOnItsOwn || busy() ? live.sdk : null
}

// The SDK's own folder, shared by every wallet it opened on this device.
const SPARK_STORAGE_DIR = `${RNFS.DocumentDirectoryPath}/spark`
// The second account's folder. The SDK keys what it stores by identity (sdk_builder.rs), so one folder
// serves the second account of every wallet, as long as one instance runs at a time.
const ALLOWANCE_STORAGE_DIR = `${RNFS.DocumentDirectoryPath}/spark-allowance`

// Payment history, contacts and the lightning address sit here in the clear under a name taken from
// each key, so erasing every wallet has to take the folder too. It runs inside whileSparkErasing, where
// no connection is open or can open, and the seeds are gone by then, so what is left here opens nothing.
export async function sparkEraseLocalData(): Promise<void> {
  await closeAllowanceAccount()
  for (const dir of [SPARK_STORAGE_DIR, ALLOWANCE_STORAGE_DIR]) {
    if (await RNFS.exists(dir)) {
      await RNFS.unlink(dir)
    }
  }
}

export function connectSpark(
  mnemonic: string,
  walletId: string = PRIMARY_ID,
): Promise<BreezSdkInterface> {
  return inConnectTurn(walletId, walletId, turn => connectInTurn(turn, async () => mnemonic))
}

// Stale entries stay harmless because the fast path also gates on connectedWalletId, which disconnect nulls.
const registeredWallets = new Set<string>()

// Erases of every wallet under way (whileSparkErasing). The next first wallet takes the erased primary
// id, so a connect landing on the erased seed would be kept by the fast path and never replaced. While
// one runs no connect starts, on any path, since each enters through inConnectTurn.
let erasing = 0
// connectActiveSpark calls not settled, so an erase starts only once each has ended, its registry
// write included.
const activeConnects = new Set<Promise<void>>()

// Runs `work`, the erase of every wallet, with every connect refused from its first step to its last.
// Turns already queued are cut loose, and a call already past its turn is waited for, so none
// reconnects or registers the wallet whose seed is going.
export async function whileSparkErasing<T>(work: () => Promise<T>): Promise<T> {
  erasing += 1
  try {
    noteRequest(null, null)
    await Promise.all(activeConnects)
    registeredWallets.clear()
    return await work()
  } finally {
    erasing -= 1
  }
}

export function connectActiveSpark(): Promise<void> {
  if (erasing > 0) {
    return Promise.reject(new SparkConnectSuperseded())
  }
  const run = connectActive()
  const settled = run.then(
    () => undefined,
    () => undefined,
  )
  activeConnects.add(settled)
  settled.then(() => activeConnects.delete(settled))
  return run
}

async function connectActive(): Promise<void> {
  const current = await activeWalletId()
  // Called on every focus and payment event, so the connected case skips the Keychain read and PBKDF2.
  // Only with no turn held, since a queued request can still replace the live connection, and only for
  // a connection that may stay under the hold read now: one built under the other answer goes through
  // connectInTurn, which replaces it (liveToKeep).
  const kept = (): boolean =>
    pendingTurns.size === 0 && connectedWalletId === current && registeredWallets.has(current)
  if (kept()) {
    const exitHeld = (await exitHoldOnSigner(current)) !== 'none'
    if (kept() && liveToKeep(current, exitHeld)) {
      return
    }
  }
  let mnemonic: string | null = null
  const activeId = await inConnectTurn(ACTIVE, current, async turn => {
    turn.walletId = await untilCut(turn, activeWalletId())
    await connectInTurn(turn, async () => {
      mnemonic = await loadSeedFor(turn.walletId)
      return mnemonic
    })
    return turn.walletId
  })
  // Onboarding stores the seed without registering, so the first wallet enters the registry here. The
  // fingerprint must derive from mnemonic+passphrase, else a passphrase wallet lands on the wrong id.
  try {
    const words = mnemonic ?? (await loadSeedFor(activeId))
    if (!words) {
      return
    }
    const passphrase = await loadPassphraseFor(activeId)
    await ensureRegistered(activeId, await fingerprintFromMnemonicAsync(words, passphrase))
    registeredWallets.add(activeId)
  } catch {
    // The connection already succeeded, so a failed registry update is not fatal.
  }
}

// Whether the live connection is this wallet's and spends no leaf on its own, replacing one that does
// first. The binding has no call that stops a running instance's optimizer or stable balance (both are
// read at connect, guide/config.html), so the connection is replaced by one connectInTurn opens with
// both off while the wallet's exit is alive or unread. An exit transmits only after this answers true.
// It yields, as reconnectWallet does: a switch to another wallet asked first runs and is never cut, and
// this turn then finds `connection` gone, replaces nothing and answers false, so the pass sends nothing.
export async function sparkStopSpendsOnItsOwn(walletId: string): Promise<boolean> {
  const connection = live
  if (connection && connectedWalletId === walletId && connection.spendsOnItsOwn) {
    await inConnectTurn(
      walletId,
      walletId,
      async turn => {
        if (live === connection) {
          await connectInTurn(turn, () => loadSeedFor(walletId))
        }
      },
      true,
    ).catch(() => undefined)
  }
  return live !== null && connectedWalletId === walletId && !live.spendsOnItsOwn
}

export async function disconnectSpark(): Promise<void> {
  noteRequest(null, null)
  await dropLive()
  // dropLive closed the second account, or found it closed; this waits for its disconnect as well, for
  // as long as closeAllowanceAccount waits.
  await closeAllowanceAccount()
}

// Sends and prepares in flight. A dropped instance takes the call it runs down with it, and a send that
// already left then reads as failed, so a reconnect nobody asked for (the refresh after a refund, the
// domain move after a deletion) is skipped while one runs and left for the next sweep or focus, never
// queued to fire mid-send. Every path that prepares or sends money enters through `sending`, and so
// does the stable balance switch, which converts the balance either way, and a site's sign-in, whose
// call would otherwise be cut and read as unconfirmed.
let sendsInFlight = 0
// Address changes asked for and not settled, counted from the moment they queue for the address turn,
// since each holds the connection it was asked on (inAddressTurn). Such a reconnect skips for them too.
let addressWorks = 0

async function sending<T>(work: () => Promise<T>): Promise<T> {
  sendsInFlight += 1
  try {
    return await work()
  } finally {
    sendsInFlight -= 1
  }
}

// As sending, but the count is held at most `ms`, since a native call that never answers would keep every
// background reconnect off for good. Only for a call whose late landing is harmless, as a revoke.
async function sendingAtMost<T>(ms: number, work: () => Promise<T>): Promise<T> {
  sendsInFlight += 1
  let held = true
  const release = () => {
    if (held) {
      held = false
      sendsInFlight -= 1
    }
  }
  const timer = setTimeout(release, ms)
  try {
    return await work()
  } finally {
    clearTimeout(timer)
    release()
  }
}

// Read in the same step as the drop it guards, so nothing can start in between.
function busy(): boolean {
  return sendsInFlight > 0 || addressWorks > 0
}

// Whether anything a dropped connection would take down runs now, the wait an unlock and a notice's
// wallet switch make before replacing the connection.
export function sparkBusy(): boolean {
  return busy()
}

// Whether a send, a prepare or the stable balance switch is running now, for a prompt that must never
// come up over one.
export function sparkSpendInFlight(): boolean {
  return sendsInFlight > 0
}

// What a reconnect nobody asked for rejects with when a send, a prepare or an address change is in
// flight. Nothing was dropped, and the reconnect is left for whoever asks next.
export class SparkReconnectBusy extends Error {
  constructor() {
    super('spark reconnect skipped: a send or an address change is in flight')
    this.name = 'SparkReconnectBusy'
  }
}

// disconnectSpark for a reconnect nobody asked for, refused while a send, a prepare or an address change
// is in flight.
export function disconnectSparkWhenIdle(): Promise<void> {
  if (busy()) {
    return Promise.reject(new SparkReconnectBusy())
  }
  return disconnectSpark()
}

function requireConnection(): Connection {
  if (!live) {
    throw new Error('spark not connected')
  }
  return live
}

function requireSdk(): BreezSdkInterface {
  return requireConnection().sdk
}

// The guard every call that reaches the live connection for a wallet a screen names runs before any SDK
// call. Switching wallets does not reconnect, so after a switch the live connection signs for the
// wallet before it until the next focus connects.
export function requireConnected(walletId: string): void {
  if (!live || connectedWalletId !== walletId) {
    throw new WalletNotConnected(walletId)
  }
}

// The second account (withAccountNumber(2)) of the active wallet's own words, opened beside the live
// connection for authorized charges and closed with it. Its openings have their own queue, so the queue
// of the live connection never waits on them, and follow the live connection's rules:
//
// - Openings are served one at a time, in the order they were asked for.
// - A close cuts every opening loose. Whatever a cut opening waits on, it rejects with
//   SparkConnectSuperseded at once and the next opening is served, so a native call that never answers
//   holds nothing past a close. A cut opening keeps no instance and writes no setting.
// - A native build under way when its opening is cut still lands, and its instance disconnects itself,
//   since only that code holds it.
// - One folder serves every identity, so one instance runs at a time. A build waits for an earlier build
//   still landing and for the last instance's disconnect, bounded by LANDING_WAIT_MS, and then fails
//   with AllowanceNotReady('busy') rather than open a second instance beside the first.
const ALLOWANCE_ACCOUNT = 2

// The second account's first Synced took from 6.8 to 25.6 s in 13 openings beside a live connection, so
// its figures wait longer than SYNC_WAIT_MS before they count as stale.
export const ALLOWANCE_SYNC_WAIT_MS = 30_000

type AllowanceConnection = {
  sdk: BreezSdkInterface
  walletId: string
  // Both accounts' identity keys, derived from the words that built the instance, so a leg between the
  // two pays only an address it proved belongs to the other account of these words.
  ids: AccountIdentities
  listenerId: string | null
  synced: boolean
  // When the wait for a sync began, or a moment ALLOWANCE_SYNC_WAIT_MS ago once a sync reported failure.
  openedAt: number
  lastSyncedAt: number | null
}
let allowanceLive: AllowanceConnection | null = null
// The last instance's disconnect, settled whatever the SDK answered.
let allowanceClosing: Promise<void> = Promise.resolve()
let allowanceTurn: Promise<void> = Promise.resolve()
type AllowanceTurn = Pick<Turn, 'cut' | 'cutSignal' | 'cutLoose'>
// Openings queued or served and not settled, each cut loose by the next close.
const allowanceTurns = new Set<AllowanceTurn>()
// A native build that has not landed. It settles once its instance is handed to an opening still
// standing, or has disconnected itself.
let allowanceOpening: Promise<void> | null = null

// `read` opens the account to show what it holds and writes nothing on it. `prepare` also turns private
// mode off on it, for the paths that fund or create a charge.
export type AllowancePurpose = 'read' | 'prepare'

export type AllowanceSync = { state: BalanceSync; lastSyncedAt: number | null }

function inAllowanceTurn<T>(work: (turn: AllowanceTurn) => Promise<T>): Promise<T> {
  let cut!: (reason: Error) => void
  const cutSignal = new Promise<never>((_resolve, reject) => {
    cut = reject
  })
  cutSignal.catch(() => undefined)
  const turn: AllowanceTurn = {
    cut: false,
    cutSignal,
    cutLoose: () => {
      if (!turn.cut) {
        turn.cut = true
        allowanceTurns.delete(turn)
        cut(new SparkConnectSuperseded())
      }
    },
  }
  allowanceTurns.add(turn)
  const previous = allowanceTurn
  const run = Promise.race([previous, cutSignal]).then(() => {
    stopIfCut(turn)
    return work(turn)
  })
  const over = run.then(
    () => undefined,
    () => undefined,
  )
  over.then(() => allowanceTurns.delete(turn))
  // Every wait of a cut opening ends at once, so it settles and hands the queue on even while the
  // binding still holds one of its native calls.
  allowanceTurn = previous.then(() => over)
  return run
}

async function releaseAllowance(connection: AllowanceConnection): Promise<void> {
  const { sdk, listenerId } = connection
  if (listenerId !== null) {
    await Promise.resolve()
      .then(() => sdk.removeEventListener(listenerId))
      .catch(() => undefined)
  }
  await disconnectInstance(sdk).catch(() => undefined)
}

// Readers stop seeing the open instance at once, and the next build waits for its disconnect. Cuts no
// opening, so an opening can replace the instance of another wallet.
function dropAllowance(): void {
  const connection = allowanceLive
  if (connection) {
    allowanceLive = null
    clearTimeout(allowanceWaitTimer)
    allowanceClosing = releaseAllowance(connection)
  }
}

// Readers stop seeing the instance at once, as in dropLive, and every opening is cut loose. Never
// rejects, since the lock, a switch and the erase close it and none of them may fail on it. Resolves once
// the SDK has answered the disconnect and a build already asked has landed and disconnected itself, so
// the erase removes a folder nothing still writes in, or after LANDING_WAIT_MS, so a native call that
// never answers holds neither disconnectSpark nor the erase. The next build still waits for both.
export function closeAllowanceAccount(): Promise<void> {
  allowanceTurns.forEach(turn => turn.cutLoose())
  dropAllowance()
  // Read once the cut openings have settled, since one that held an instance hands its disconnect to
  // allowanceClosing on its way out.
  const released = allowanceTurn.then(() => Promise.all([allowanceOpening, allowanceClosing]))
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<void>(resolve => {
    timer = setTimeout(resolve, LANDING_WAIT_MS)
  })
  return Promise.race([released, late]).then(() => clearTimeout(timer))
}

// A PIN that opens another session leaves nothing of the session before open.
onSessionChanged(() => {
  closeAllowanceAccount()
})

// Every refusal comes before any SDK call, in this order: the switch is off, the wallet is not the
// session's active one, the live connection signs for another wallet, or the live connection has not had
// its first sync yet.
async function allowanceGates(walletId: string): Promise<void> {
  if (!allowancesLive()) {
    throw new AllowanceNotReady('off')
  }
  if ((await activeWalletId()) !== walletId) {
    throw new WalletNotActive(walletId)
  }
  requireConnected(walletId)
  if (!live || !syncedOnce.has(live)) {
    throw new AllowanceNotReady('mainNotSynced')
  }
  if (erasing > 0) {
    throw new SparkConnectSuperseded()
  }
}

// Asked before every call on an open instance and after it answers, so an answer from an instance closed
// or replaced meanwhile, or for a wallet no longer active or connected, is discarded.
async function allowanceStillCurrent(connection: AllowanceConnection, walletId: string): Promise<void> {
  if (allowanceLive !== connection) {
    throw new SparkConnectSuperseded()
  }
  if ((await activeWalletId()) !== walletId) {
    throw new WalletNotActive(walletId)
  }
  if (allowanceLive !== connection) {
    throw new SparkConnectSuperseded()
  }
  requireConnected(walletId)
}

// The SDK sends Synced for any part of a sync that worked and sets the error first, so the account's own
// failure is read before the event counts. Registered on this instance alone: nothing it hears reaches
// the live connection's listeners, its sync state or anything that reads requireSdk().
async function heardOnAllowance(connection: AllowanceConnection, event: SdkEvent): Promise<void> {
  if (event.tag !== SdkEvent_Tags.Synced) {
    return
  }
  const wait = connection.openedAt
  let failed: boolean
  try {
    failed = (await connection.sdk.getInfo({ ensureSynced: false })).lastSyncError !== undefined
  } catch {
    failed = true
  }
  if (failed) {
    connection.synced = false
    connection.openedAt = Date.now() - ALLOWANCE_SYNC_WAIT_MS
    clearTimeout(allowanceWaitTimer)
    tellAllowanceSync(connection)
    return
  }
  // A return from the background while the read was out moves the wait, and this event then speaks for
  // the wait before it.
  if (connection.openedAt !== wait) {
    return
  }
  connection.synced = true
  connection.lastSyncedAt = Date.now()
  clearTimeout(allowanceWaitTimer)
  tellAllowanceSync(connection)
}

type AllowanceSyncListener = { walletId: string; cb: (sync: AllowanceSync) => void }
const allowanceSyncListeners = new Set<AllowanceSyncListener>()

/**
 * Calls `cb` each time account 2 of `walletId` changes what its figures can claim, with synced after a
 * Synced that followed no failure, stale at once after one that did, stale when ALLOWANCE_SYNC_WAIT_MS
 * passes with no Synced, and waiting again on a return from the background. Fires after the state is
 * set, so a read made in the callback sees it, and only while the instance is open for `walletId` and
 * that wallet is connected. Returns the unsubscribe.
 */
export function onAllowanceSync(walletId: string, cb: (sync: AllowanceSync) => void): () => void {
  const listener: AllowanceSyncListener = { walletId, cb }
  allowanceSyncListeners.add(listener)
  return () => {
    allowanceSyncListeners.delete(listener)
  }
}

// Nothing but the clock turns waiting into stale, so a timer tells listeners when the wait runs out
// without a Synced. One at a time, for the one instance; a Synced, a failure or a close clears it.
let allowanceWaitTimer: ReturnType<typeof setTimeout> | undefined

function waitForAllowanceSync(connection: AllowanceConnection): void {
  clearTimeout(allowanceWaitTimer)
  const since = connection.openedAt
  allowanceWaitTimer = setTimeout(
    () => {
      if (allowanceLive !== connection || connection.synced || connection.openedAt !== since) {
        return
      }
      // A timer may run a moment before the wall clock says the wait is over, which would still read waiting.
      if (Date.now() - since < ALLOWANCE_SYNC_WAIT_MS) {
        waitForAllowanceSync(connection)
        return
      }
      tellAllowanceSync(connection)
    },
    Math.max(0, since + ALLOWANCE_SYNC_WAIT_MS - Date.now()),
  )
}

function tellAllowanceSync(connection: AllowanceConnection): void {
  if (allowanceLive !== connection) {
    return
  }
  const sync = sparkAllowanceSync(connection.walletId)
  if (sync === null) {
    return
  }
  for (const listener of [...allowanceSyncListeners]) {
    if (listener.walletId === connection.walletId) {
      try {
        listener.cb(sync)
      } catch (err) {
        console.warn(`allowance sync listener failed: ${errorKind(err)}`)
      }
    }
  }
}

// Returns from the background so far. An opening compares it across its own landing, since a return
// while it opens reaches no instance yet.
let allowanceResumes = 0

// The second account's database can hold a figure from before a suspension, as the live connection's
// can, so it counts as unsynced and waits ALLOWANCE_SYNC_WAIT_MS afresh until its own next Synced.
function allowanceResumed(): void {
  allowanceResumes += 1
  const connection = allowanceLive
  if (connection) {
    connection.synced = false
    connection.openedAt = Date.now()
    waitForAllowanceSync(connection)
    tellAllowanceSync(connection)
  }
}

// Opens the second account of `walletId`, or keeps the one open for it, and proves it is that account
// before anything is read or written on it. An open instance of another wallet is closed first.
export function sparkOpenAllowanceAccount(walletId: string, purpose: AllowancePurpose): Promise<void> {
  return inAllowanceTurn(turn => openAllowanceInTurn(turn, walletId, purpose))
}

// An earlier build still landing, then the last instance's disconnect, each waited for so that one
// folder never has two instances open.
async function waitForAllowanceLanding(turn: AllowanceTurn): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const bound = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new AllowanceNotReady('busy')), LANDING_WAIT_MS)
  })
  bound.catch(() => undefined)
  try {
    for (let landing = allowanceOpening; landing; landing = allowanceOpening) {
      await untilCut(turn, Promise.race([landing, bound]))
    }
    await untilCut(turn, Promise.race([allowanceClosing, bound]))
  } finally {
    clearTimeout(timer)
  }
}

async function openAllowanceInTurn(turn: AllowanceTurn, walletId: string, purpose: AllowancePurpose): Promise<void> {
  await untilCut(turn, allowanceGates(walletId))
  // In the step that reads the words, since a close can come after the first gates' own check.
  stopIfCut(turn)
  const current = allowanceLive
  if (current && current.walletId === walletId) {
    if (purpose === 'prepare') {
      await allowancePublic(turn, current, walletId)
    }
    return
  }
  dropAllowance()
  const mnemonic = await untilCut(turn, loadSeedFor(walletId))
  if (!mnemonic) {
    throw new Error('no wallet stored')
  }
  const passphrase = await untilCut(turn, loadPassphraseFor(walletId))
  // Derived from the words that build the instance, never read from a connection, so the proof holds
  // whichever wallet the live connection signs for.
  const ids = await untilCut(turn, accountIdentities(mnemonic, passphrase))
  // In the step that makes the folder, since a close can come after the read's own check.
  stopIfCut(turn)
  // Out of iCloud and computer backups before the SDK writes in it, as the live connection's folder.
  await untilCut(
    turn,
    RNFS.mkdir(ALLOWANCE_STORAGE_DIR, { NSURLIsExcludedFromBackupKey: true }).catch((err: unknown) => {
      console.warn(`allowance folder not kept out of backups: ${errorKind(err)}`)
    }),
  )
  // Asked again after the reads, since the person may have switched, locked or erased meanwhile.
  await untilCut(turn, allowanceGates(walletId))
  await waitForAllowanceLanding(turn)
  // Once build() is asked, the build and its landing run to the end even when the opening is cut loose,
  // since only this code holds the instance the binding hands back until the opening takes it. Before
  // that nothing is held, so a cut opening stops ahead of each builder call and writes no folder.
  let landed!: () => void
  const done = new Promise<void>(resolve => {
    landed = resolve
  })
  // In the step that starts the build, since a close can come after the landing wait's own check.
  stopIfCut(turn)
  allowanceOpening = done
  const landing = (async () => {
    try {
      const builder = new SdkBuilder(buildAllowanceConfig(), Seed.Mnemonic.new({ mnemonic, passphrase }))
      await builder.withAccountNumber(ALLOWANCE_ACCOUNT)
      stopIfCut(turn)
      await builder.withDefaultStorage(ALLOWANCE_STORAGE_DIR)
      stopIfCut(turn)
      const built = await builder.build()
      // Checked in the step that hands the instance over, so it is either the opening's or gone.
      if (turn.cut) {
        await disconnectInstance(built).catch(() => undefined)
        throw new SparkConnectSuperseded()
      }
      return built
    } finally {
      if (allowanceOpening === done) {
        allowanceOpening = null
      }
      landed()
    }
  })()
  // Raced without untilCut, since once the build answers the instance is this opening's to release, even
  // when a cut comes before the line below runs.
  const sdk = await Promise.race([landing, turn.cutSignal])
  const resumes = allowanceResumes
  const connection: AllowanceConnection = {
    sdk,
    walletId,
    ids,
    listenerId: null,
    synced: false,
    openedAt: Date.now(),
    lastSyncedAt: null,
  }
  try {
    stopIfCut(turn)
    try {
      connection.listenerId = await untilCut(
        turn,
        sdk.addEventListener(shielded(event => heardOnAllowance(connection, event))),
      )
    } catch {
      stopIfCut(turn)
      // Without the listener the account never counts as synced, and its figures go stale after the wait.
    }
    // withAccountNumber resolves to nothing, so the identity the instance answers is the only proof of the
    // account it opened. Any other answer, account 1 of the same words included, closes it unused.
    let identity: string | null
    try {
      identity = (await untilCut(turn, sdk.getInfo({ ensureSynced: false }))).identityPubkey
    } catch {
      stopIfCut(turn)
      identity = null
    }
    if (identity === null || !isAllowanceIdentity(identity, ids)) {
      throw new AllowanceIdentityMismatch()
    }
    await untilCut(turn, allowanceGates(walletId))
    // Inside the try so the catch releases the instance, and in the step that publishes.
    stopIfCut(turn)
  } catch (err) {
    allowanceClosing = releaseAllowance(connection)
    // A cut opening rejects at once; the next build waits for this disconnect either way.
    await Promise.race([allowanceClosing, turn.cutSignal]).catch(() => undefined)
    throw err
  }
  allowanceLive = connection
  // A Synced heard before a return from the background during the opening speaks for the time before it.
  if (allowanceResumes !== resumes) {
    connection.synced = false
    connection.openedAt = Date.now()
  }
  if (!connection.synced) {
    waitForAllowanceSync(connection)
  }
  if (purpose === 'prepare') {
    await allowancePublic(turn, connection, walletId)
  }
}

// Private mode off on the proven second account, checked in this opening, since the operators pull a
// charge from a public payer only. Read first and written only when on, so an opening never writes a
// setting it does not change. The one writer of `false`; keepPrivate on the live connection writes only
// `true`. A read or write that fails stores nothing, and the next opening asks again.
async function allowancePublic(
  turn: AllowanceTurn,
  connection: AllowanceConnection,
  walletId: string,
): Promise<void> {
  await untilCut(turn, allowanceStillCurrent(connection, walletId))
  let privateOn: boolean
  try {
    privateOn = (await untilCut(turn, connection.sdk.getUserSettings())).sparkPrivateModeEnabled
  } catch {
    stopIfCut(turn)
    throw new AllowanceNotReady('settings')
  }
  await untilCut(turn, allowanceStillCurrent(connection, walletId))
  if (!privateOn) {
    return
  }
  // Checked in the same step as the write, since a close can come between the check above and here.
  if (allowanceLive !== connection) {
    throw new SparkConnectSuperseded()
  }
  try {
    await untilCut(
      turn,
      connection.sdk.updateUserSettings({
        sparkPrivateModeEnabled: false,
        // Undefined leaves each of these as it is.
        stableBalanceActiveLabel: undefined,
        sparkMasterIdentityPublicKey: undefined,
      }),
    )
  } catch {
    stopIfCut(turn)
    throw new AllowanceNotReady('settings')
  }
}

// What the second account's figures can claim, as sparkSyncState does for the live connection, with the
// time of its last sync. Null with no proven instance of this wallet open.
export function sparkAllowanceSync(walletId: string): AllowanceSync | null {
  const connection = allowanceLive
  if (!connection || connection.walletId !== walletId || connectedWalletId !== walletId) {
    return null
  }
  const { lastSyncedAt } = connection
  if (connection.synced) {
    return { state: 'synced', lastSyncedAt }
  }
  const stale = Date.now() - connection.openedAt >= ALLOWANCE_SYNC_WAIT_MS
  return { state: stale ? 'stale' : 'waiting', lastSyncedAt }
}

// --- Authorized charges, the payer's side (account 2 owns every allowance it grants) ---
// Each function opens account 2 of `walletId` through sparkOpenAllowanceAccount, so it meets the same
// refusals as the opener, and asks allowanceStillCurrent around each call on the instance. Only these
// functions call the SDK's allowance methods (allowanceSource.test.ts).

// The open account 2 instance of `walletId`, or a superseded opening when it was closed or replaced
// since the opener answered.
function allowanceOf(walletId: string): AllowanceConnection {
  const connection = allowanceLive
  if (!connection || connection.walletId !== walletId) {
    throw new SparkConnectSuperseded()
  }
  return connection
}

const ALLOWANCE_STATUS: Record<TokenAllowanceStatus, AllowanceStatus> = {
  [TokenAllowanceStatus.Active]: 'active',
  [TokenAllowanceStatus.Exhausted]: 'exhausted',
  [TokenAllowanceStatus.Expired]: 'expired',
  [TokenAllowanceStatus.Revoked]: 'revoked',
}

// Null is Unlimited, which Voltz never grants but another wallet's allowance can carry.
function limitOf(limit: TokenAllowanceLimit): bigint | null {
  return limit.tag === TokenAllowanceLimit_Tags.Amount ? limit.inner.amount : null
}

function allowanceView(allowance: TokenAllowance): AllowanceView {
  return {
    id: allowance.id,
    ownerAddress: allowance.ownerAddress,
    spenderAddress: allowance.spenderAddress,
    tokenIdentifier: allowance.tokenIdentifier,
    maxPerPayment: limitOf(allowance.maxPerPayment),
    maxTotal: limitOf(allowance.maxTotal),
    spentAmount: allowance.spentAmount,
    expiryTime: allowance.expiryTime,
    createdAt: allowance.createdAt,
    status: ALLOWANCE_STATUS[allowance.status],
  }
}

// The SDK answers 100 per page when asked for no limit (sdk/token_allowances.rs, DEFAULT_LIST_LIMIT), so
// the list is paged, and a list cut at the last page says it is not complete rather than end there.
const GRANTED_PAGE = 100
const GRANTED_PAGES = 10

export type GrantedList = { allowances: AllowanceView[]; complete: boolean }

// Every USDB allowance account 2 granted, the revoked, spent and expired included.
export async function sparkListGranted(walletId: string): Promise<GrantedList> {
  requireConnected(walletId)
  await sparkOpenAllowanceAccount(walletId, 'read')
  const connection = allowanceOf(walletId)
  const allowances: AllowanceView[] = []
  for (let page = 0; page < GRANTED_PAGES; page++) {
    await allowanceStillCurrent(connection, walletId)
    const res = await connection.sdk.listTokenAllowances({
      role: TokenAllowanceRole.Owner,
      counterpartyAddress: undefined,
      tokenIdentifier: ALLOWANCE_TOKEN.identifier,
      includeInactive: true,
      offset: page * GRANTED_PAGE,
      limit: GRANTED_PAGE,
    })
    // An answer for an instance closed or another wallet's meanwhile is discarded.
    await allowanceStillCurrent(connection, walletId)
    allowances.push(...res.allowances.map(allowanceView))
    if (res.allowances.length < GRANTED_PAGE) {
      return { allowances, complete: true }
    }
  }
  return { allowances, complete: false }
}

// What a removal of the connected wallet warns of: whether account 2 lists an active authorization, and
// its USDB in base units, read only once its own sync says synced. Null when either cannot be proven.
export type AllowanceRemovalRead = { active: boolean; balance: bigint } | null

const REMOVAL_SYNC_POLL_MS = 250

// Whether account 2 of `walletId` reaches synced before the deadline. A figure read while waiting or
// stale can be an old one, or the zero of a folder that never synced.
async function allowanceSyncedBy(walletId: string, deadline: number): Promise<boolean> {
  for (;;) {
    const sync = sparkAllowanceSync(walletId)
    if (sync === null) {
      return false
    }
    if (sync.state === 'synced') {
      return true
    }
    if (Date.now() >= deadline) {
      return false
    }
    await new Promise<void>(resolve => setTimeout(resolve, REMOVAL_SYNC_POLL_MS))
  }
}

async function readForRemoval(walletId: string, deadline: number): Promise<AllowanceRemovalRead> {
  const list = await sparkListGranted(walletId)
  const active = list.allowances.some(allowance => allowance.status === 'active')
  // A list cut short may hold the active one past its last page.
  if (!active && !list.complete) {
    return null
  }
  if (!(await allowanceSyncedBy(walletId, deadline))) {
    return null
  }
  const info = await account2Info(walletId)
  if (info.syncFailed) {
    return null
  }
  return { active, balance: info.usdb }
}

// What account 2's database holds, as its own getInfo answers it. An answer for an instance closed, or
// for a wallet no longer connected, meanwhile is discarded. `syncFailed` when the SDK keeps a sync
// error, so the figures can be old whatever the state says.
async function account2Info(walletId: string): Promise<{ usdb: bigint; sats: bigint; syncFailed: boolean }> {
  const connection = allowanceOf(walletId)
  await allowanceStillCurrent(connection, walletId)
  const info = await connection.sdk.getInfo({ ensureSynced: false })
  await allowanceStillCurrent(connection, walletId)
  return {
    usdb: info.tokenBalances.get(ALLOWANCE_TOKEN.identifier)?.balance ?? 0n,
    sats: info.balanceSats,
    syncFailed: info.lastSyncError !== undefined,
  }
}

/**
 * Reads, for the warning before a removal, what account 2 of the connected wallet holds. Never rejects,
 * and answers null within ALLOWANCE_SYNC_WAIT_MS when anything is unproven: another wallet connected,
 * so account 2 is never opened for it, a refusal or failure, a list cut short with no active entry, a
 * sync not synced by then, or a wallet switch before the answer. A read still out at the deadline keeps
 * running and its answer goes nowhere.
 */
export async function sparkAllowanceRemovalCheck(walletId: string): Promise<AllowanceRemovalRead> {
  // sparkListGranted refuses another wallet before account 2 opens.
  const deadline = Date.now() + ALLOWANCE_SYNC_WAIT_MS
  return answerWithin(readForRemoval(walletId, deadline).catch(() => null), ALLOWANCE_SYNC_WAIT_MS)
}

// Errors that mean the instance or the wallet a read was made for is gone, so its answer is no one's.
function supersededRead(err: unknown): boolean {
  return err instanceof SparkConnectSuperseded || err instanceof WalletNotActive || err instanceof WalletNotConnected
}

// Runs a read of account 2 for the screen of `walletId`, never rejecting. The answer is `discarded`
// once the connected wallet is another one or the instance was replaced (I22), whenever that happens
// during the read, so a switch mid-read shows nothing of the old wallet; `unanswered` past
// ALLOWANCE_SYNC_WAIT_MS, with the read left to finish on its own.
async function account2Answer<T extends object>(walletId: string, read: () => Promise<T>): Promise<Account2Answer<T>> {
  const answered = read().then(
    (value): Account2Answer<T> => ({ kind: 'read', ...value }),
    (cause: unknown): Account2Answer<T> => (supersededRead(cause) ? { kind: 'discarded' } : { kind: 'failed', cause }),
  )
  const answer = (await answerWithin(answered, ALLOWANCE_SYNC_WAIT_MS)) ?? { kind: 'unanswered' }
  return connectedWalletId === walletId ? answer : { kind: 'discarded' }
}

// Account 2's sync as a figure read now may claim it. A sync error the SDK keeps makes it stale at once.
function account2SyncOf(walletId: string, syncFailed: boolean): AllowanceSync {
  const sync = sparkAllowanceSync(walletId)
  if (sync === null) {
    throw new SparkConnectSuperseded()
  }
  return syncFailed && sync.state === 'synced' ? { ...sync, state: 'stale' } : sync
}

/**
 * Account 2's balance for the screen of its charges (T2), its USDB and sats with the sync they were read
 * under, opening account 2 for reading when it is not open. Never rejects. The switch off and a main
 * account not synced answer `failed` with the gate's refusal as the cause, before any account 2 is built.
 * A wallet that is not the active and connected one, which in the decoy session is every wallet but the
 * decoy's, answers `discarded` before any account 2 is built, and so does a wallet switch or a close
 * during the read. No answer within ALLOWANCE_SYNC_WAIT_MS is `unanswered`.
 */
export function sparkAllowanceBalance(walletId: string): Promise<Account2Answer<AllowanceBalance>> {
  return account2Answer(walletId, async () => {
    await sparkOpenAllowanceAccount(walletId, 'read')
    const info = await account2Info(walletId)
    return { sync: account2SyncOf(walletId, info.syncFailed), usdb: info.usdb, sats: info.sats }
  })
}

/**
 * The wallet's own two Spark addresses, the main account's and account 2's, for the form's "that address
 * is yours" (T3), opening account 2 for reading when it is not open. Never rejects, and answers as the
 * other reads of account 2: `discarded` for a wallet that is not the connected one, which keeps the decoy
 * session to its own wallet's addresses, or for a switch during the read (I22); `unanswered` past
 * ALLOWANCE_SYNC_WAIT_MS.
 */
export function sparkOwnAllowanceAddresses(walletId: string): Promise<Account2Answer<{ addresses: string[] }>> {
  return account2Answer(walletId, async () => {
    await sparkOpenAllowanceAccount(walletId, 'read')
    return { addresses: await ownSparkAddresses(allowanceOf(walletId), walletId) }
  })
}

const ACTIVITY_PAGE = 100
const ACTIVITY_PAGES = 10

// Every USDB payment of one instance newest first, in pages, and whether the read reached the end.
async function usdbPayments(
  sdk: BreezSdkInterface,
  stillCurrent: () => Promise<void>,
): Promise<{ payments: Payment[]; complete: boolean }> {
  const payments: Payment[] = []
  for (let page = 0; page < ACTIVITY_PAGES; page += 1) {
    const res = await sdk.listPayments({
      typeFilter: undefined,
      statusFilter: undefined,
      assetFilter: new AssetFilter.Token({ tokenIdentifier: ALLOWANCE_TOKEN.identifier }),
      paymentDetailsFilter: undefined,
      fromTimestamp: undefined,
      toTimestamp: undefined,
      offset: page * ACTIVITY_PAGE,
      limit: ACTIVITY_PAGE,
      sortAscending: false,
    })
    await stillCurrent()
    payments.push(...res.payments)
    if (res.payments.length < ACTIVITY_PAGE) {
      return { payments, complete: true }
    }
  }
  return { payments, complete: false }
}

// The main account's token payment hashes, which tell account 2's legs with its own wallet apart from a
// payment with anyone else. Null when the read failed, so no label can be proven.
async function mainTxHashes(walletId: string): Promise<{ hashes: MainTxHashes; complete: boolean } | null> {
  const connection = live
  if (!connection || connectedWalletId !== walletId) {
    throw new WalletNotConnected(walletId)
  }
  const current = async (): Promise<void> => {
    if (live !== connection || connectedWalletId !== walletId) {
      throw new SparkConnectSuperseded()
    }
  }
  let read: { payments: Payment[]; complete: boolean }
  try {
    read = await usdbPayments(connection.sdk, current)
  } catch (err) {
    if (supersededRead(err)) {
      throw err
    }
    return null
  }
  const sent = new Set<string>()
  const received = new Set<string>()
  for (const payment of read.payments) {
    const hash = tokenTxHash(payment)
    if (hash !== undefined) {
      ;(payment.paymentType === PaymentType.Send ? sent : received).add(hash)
    }
  }
  return { hashes: { sent, received }, complete: read.complete && syncOf(connection) === 'synced' }
}

function activityStatus(status: PaymentStatus): AllowanceActivityRow['status'] {
  if (status === PaymentStatus.Completed) {
    return 'completed'
  }
  return status === PaymentStatus.Failed ? 'failed' : 'pending'
}

/**
 * Account 2's USDB payments for its activity screen (T7), newest first, each named by activityLabel
 * against the main account's token payments. Same answers and refusals as sparkAllowanceBalance.
 * `mayMiss` when account 2 is not synced or keeps a sync error, either list was cut short, or the main
 * account's list failed or is not synced; only a read with `mayMiss` false proves an empty list.
 */
export function sparkAllowanceActivity(walletId: string): Promise<Account2Answer<AllowanceActivity>> {
  return account2Answer(walletId, async () => {
    await sparkOpenAllowanceAccount(walletId, 'read')
    const connection = allowanceOf(walletId)
    await allowanceStillCurrent(connection, walletId)
    const own = await usdbPayments(connection.sdk, () => allowanceStillCurrent(connection, walletId))
    const main = await mainTxHashes(walletId)
    const info = await account2Info(walletId)
    const sync = account2SyncOf(walletId, info.syncFailed)
    const hashes: MainTxHashes = main?.hashes ?? { sent: new Set(), received: new Set() }
    const rows = own.payments.map(
      (payment): AllowanceActivityRow => ({
        id: payment.id,
        label: activityLabel(
          { direction: payment.paymentType === PaymentType.Send ? 'send' : 'receive', txHash: tokenTxHash(payment) ?? null },
          hashes,
        ),
        amount: BigInt(payment.amount.toString()),
        fees: BigInt(payment.fees.toString()),
        atSec: Number(payment.timestamp),
        status: activityStatus(payment.status),
      }),
    )
    const mayMiss = sync.state !== 'synced' || !own.complete || main === null || !main.complete
    return { sync, rows, mayMiss }
  })
}

// The total as the street protection counts it, read from the request itself rather than from the
// draft's own spend, so the ledger notes what is created.
function allowanceSpend(draft: AllowanceDraft): Spend {
  const street = streetSpendOf(draft.maxTotal)
  if ('error' in street) {
    throw new AllowanceRefused(street.error)
  }
  return street.spend
}

// An approval is made for one request: this wallet, this spender, both limits and the expiry. The spend
// adds the token and the total to the key (approvalKey).
function allowanceHandle(walletId: string, draft: AllowanceDraft): string {
  return `allowance|${walletId}|${draft.spenderAddress}|${draft.maxPerPayment}|${draft.maxTotal}|${draft.expiryTime}`
}

export async function sparkStreetCheckAllowance(walletId: string, draft: AllowanceDraft): Promise<StreetPrecheck> {
  requireConnected(walletId)
  return streetPrecheck(allowanceSpend(draft), allowanceHandle(walletId, draft))
}

// The wallet's two Spark addresses, account 1's on the live connection and account 2's, each read from
// the instance that owns it.
async function ownSparkAddresses(connection: AllowanceConnection, walletId: string): Promise<string[]> {
  await allowanceStillCurrent(connection, walletId)
  const method = { paymentMethod: new ReceivePaymentMethod.SparkAddress() }
  const [one, two] = await Promise.all([requireSdk().receivePayment(method), connection.sdk.receivePayment(method)])
  await allowanceStillCurrent(connection, walletId)
  return [one.paymentRequest, two.paymentRequest]
}

/**
 * Grants `draft.spenderAddress` an allowance over account 2's USDB, with both limits in amounts and no
 * recipient list. Refused before the SDK is asked to create when the spender is not a plain Spark
 * address, is Voltz's or the wallet's own (AllowanceRefused), when the wallet's exit is alive or its plan
 * unreadable (SpendHeldByExit), when private mode cannot be turned off on account 2 now
 * (AllowanceNotReady), and above the street limit without an approval made for this request
 * (StreetCheckNeeded). The street ledger notes the whole total before the call.
 */
export async function sparkCreateAllowance(
  walletId: string,
  draft: AllowanceDraft,
  street: StreetOptions = {},
): Promise<AllowanceView> {
  requireConnected(walletId)
  const spend = allowanceSpend(draft)
  // The refusals an address carries on its own come before account 2 is opened; the wallet's own two
  // addresses are read once it is.
  const early = refuseSpender(draft.spenderAddress, [])
  if (early) {
    throw new AllowanceRefused(early)
  }
  return sending(async () => {
    // Before account 2 opens and before the wallet's own address is read, which a live exit holds as a
    // receive, so a create held here leaves no trace: no private mode written, nothing in the ledger. One
    // held by the late check below leaves the ledger's note, made before the call (I9), and account 2's
    // private mode off.
    const hold = await exitHoldOnSigner(walletId)
    if (hold !== 'none') {
      throw new SpendHeldByExit(hold)
    }
    await sparkOpenAllowanceAccount(walletId, 'read')
    const own = await ownSparkAddresses(allowanceOf(walletId), walletId)
    const refused = refuseSpender(draft.spenderAddress, own)
    if (refused) {
      throw new AllowanceRefused(refused)
    }
    await sparkOpenAllowanceAccount(walletId, 'prepare')
    const connection = allowanceOf(walletId)
    await passStreet(allowanceHandle(walletId, draft), spend, street.approval)
    await allowanceStillCurrent(connection, walletId)
    // An exit can begin while account 2 opens and nothing else waits for the create, so the hold is
    // asked again last.
    const late = await exitHoldOnSigner(walletId)
    if (late !== 'none') {
      throw new SpendHeldByExit(late)
    }
    // In the step that creates, since account 2 or the live connection can close while the hold is read.
    if (allowanceLive !== connection) {
      throw new SparkConnectSuperseded()
    }
    requireConnected(walletId)
    const res = await connection.sdk.createTokenAllowance({
      spenderAddress: draft.spenderAddress,
      tokenIdentifier: ALLOWANCE_TOKEN.identifier,
      maxPerPayment: new TokenAllowanceLimit.Amount({ amount: draft.maxPerPayment }),
      maxTotal: new TokenAllowanceLimit.Amount({ amount: draft.maxTotal }),
      expiryTime: draft.expiryTime,
      allowedRecipients: [],
    })
    return allowanceView(res.allowance)
  })
}

const revokesInFlight = new Map<string, Promise<RevokeAnswer>>()

/**
 * Revokes one allowance on account 2. Revoking only lowers what a spender can take, so neither the exit
 * hold nor the street protection stands in its way. It never rejects. It answers `resolved` when the SDK
 * confirmed, `rejected` with the cause when the SDK or a gate refused (WalletNotConnected,
 * AllowanceNotReady, SparkConnectSuperseded), and `unanswered` when no answer came within
 * ALLOWANCE_SYNC_WAIT_MS, after which the call may still land and its answer reaches no one. A second
 * call for the same allowance while one is out shares its answer and sends nothing; once answered,
 * unanswered included, a new call revokes again, which is safe since revoking a revoked allowance
 * changes nothing. A call counts as a send in flight until it answers or until ALLOWANCE_SYNC_WAIT_MS,
 * whichever comes first, so one that never answers does not hold background reconnects off.
 */
export function sparkRevokeAllowance(walletId: string, allowanceId: string): Promise<RevokeAnswer> {
  const key = `${walletId}\n${allowanceId}`
  const inFlight = revokesInFlight.get(key)
  if (inFlight) {
    return inFlight
  }
  const revoke = async (): Promise<RevokeAnswer> => {
    requireConnected(walletId)
    await sendingAtMost(ALLOWANCE_SYNC_WAIT_MS, async () => {
      await sparkOpenAllowanceAccount(walletId, 'read')
      const connection = allowanceOf(walletId)
      await allowanceStillCurrent(connection, walletId)
      await connection.sdk.revokeTokenAllowance({ allowanceId })
    })
    return { outcome: 'resolved' }
  }
  const answer = answerWithin(
    revoke().catch((cause: unknown): RevokeAnswer => ({ outcome: 'rejected', cause })),
    ALLOWANCE_SYNC_WAIT_MS,
  )
    .then((answered): RevokeAnswer => answered ?? { outcome: 'unanswered' })
    .finally(() => revokesInFlight.delete(key))
  revokesInFlight.set(key, answer)
  return answer
}

/**
 * The revokes of `walletId` still out, by allowance id, each with the answer its caller gets, for a
 * screen other than the one that sent them to say the allowance is being cancelled. Sends nothing.
 */
export function sparkRevokesInFlight(walletId: string): ReadonlyMap<string, Promise<RevokeAnswer>> {
  const prefix = `${walletId}\n`
  const out = new Map<string, Promise<RevokeAnswer>>()
  revokesInFlight.forEach((answer, key) => {
    if (key.startsWith(prefix)) {
      out.set(key.slice(prefix.length), answer)
    }
  })
  return out
}

// The legs between the wallet's two accounts move its own USDB, so neither takes a destination: each
// reads the other account's Spark address and pays it only when it carries the key derived from the
// words for that account. A token transfer has no idempotency key (P17), so a leg is never retried here.

// A wallet whose Add or Move between its two accounts is still out, kept until the SDK's send settles,
// however long after a screen's wait gave up on it, so neither T4 nor T6 sends a second leg beside it.
const transfersInFlight = new Set<string>()

/** What an Add or Move rejects with while another of the same wallet is still out. Nothing was sent. */
export class AllowanceTransferBusy extends Error {
  constructor() {
    super('allowance transfer refused: another one of this wallet is still out')
    this.name = 'AllowanceTransferBusy'
  }
}

// Taken before the first await, so two calls in one tick cannot both pass.
async function oneTransferAtATime<T>(walletId: string, work: () => Promise<T>): Promise<T> {
  if (transfersInFlight.has(walletId)) {
    throw new AllowanceTransferBusy()
  }
  transfersInFlight.add(walletId)
  try {
    return await work()
  } finally {
    transfersInFlight.delete(walletId)
  }
}

function refuseTransferUnits(baseUnits: bigint): void {
  if (typeof baseUnits !== 'bigint' || baseUnits <= 0n) {
    throw new AllowanceRefused('allowance.form.err.zero')
  }
}

// The plain Spark address `sdk` receives at, refused unless it carries `identity`.
async function provenSparkAddress(sdk: BreezSdkInterface, identity: string): Promise<string> {
  const { paymentRequest } = await sdk.receivePayment({ paymentMethod: new ReceivePaymentMethod.SparkAddress() })
  if (!isPlainAddressOf(paymentRequest, identity)) {
    throw new AllowanceIdentityMismatch()
  }
  return paymentRequest
}

// Prepared on `sdk` and checked to be what was asked, a plain USDB transfer of `baseUnits` to the
// address of `identity` with no conversion, before anything is signed.
async function prepareTransfer(
  sdk: BreezSdkInterface,
  destination: string,
  identity: string,
  baseUnits: bigint,
): Promise<PrepareSendPaymentResponse> {
  const prepared = await sdk.prepareSendPayment({
    paymentRequest: new PaymentRequest.Input({ input: destination }),
    amount: baseUnits,
    tokenIdentifier: ALLOWANCE_TOKEN.identifier,
    conversionOptions: undefined,
    feePolicy: undefined,
  })
  const method = prepared.paymentMethod
  const asked =
    method.tag === SendPaymentMethod_Tags.SparkAddress &&
    isPlainAddressOf(method.inner.address, identity) &&
    method.inner.tokenIdentifier === ALLOWANCE_TOKEN.identifier &&
    prepared.tokenIdentifier === ALLOWANCE_TOKEN.identifier &&
    prepared.conversionEstimate === undefined &&
    prepared.amount === baseUnits
  if (!asked) {
    throw new Error('allowance transfer prepared another payment')
  }
  return prepared
}

function tokenTxHash(payment: Payment): string | undefined {
  const details = payment.details
  return details?.tag === 'Token' && details.inner.txHash !== '' ? details.inner.txHash : undefined
}

/**
 * Moves `baseUnits` of the wallet's USDB from its main account to its own account 2, which pays every
 * charge it authorized. Refused before anything is sent when the wallet is not the connected one
 * (WalletNotConnected), its exit is alive or its plan unreadable (SpendHeldByExit), private mode cannot
 * be turned off on account 2 now (AllowanceNotReady), account 2's address does not carry its proven
 * key (AllowanceIdentityMismatch), or another Add or Move of the wallet is still out
 * (AllowanceTransferBusy). The money stays the wallet's, so the street protection neither asks
 * nor notes it: once the send answered, allowanceLegs keeps it out of the history's sum, and an Add the
 * file does not hold counts. A send that did not answer rejects with AllowanceTransferUnknown.
 */
export async function sparkAddToAllowance(walletId: string, baseUnits: bigint): Promise<SparkSendStatus> {
  requireConnected(walletId)
  refuseTransferUnits(baseUnits)
  return oneTransferAtATime(walletId, () => sending(async () => {
    // Before account 2 opens, so a held Add writes no private mode and reads no address.
    const hold = await exitHoldOnSigner(walletId)
    if (hold !== 'none') {
      throw new SpendHeldByExit(hold)
    }
    await sparkOpenAllowanceAccount(walletId, 'prepare')
    const connection = allowanceOf(walletId)
    await allowanceStillCurrent(connection, walletId)
    const destination = await provenSparkAddress(connection.sdk, connection.ids.id2)
    await allowanceStillCurrent(connection, walletId)
    const sdk = await signerFreeOfExit()
    requireConnected(walletId)
    const prepared = await prepareTransfer(sdk, destination, connection.ids.id2, baseUnits)
    await allowanceStillCurrent(connection, walletId)
    if ((await signerFreeOfExit()) !== sdk) {
      throw new SparkConnectSuperseded()
    }
    requireConnected(walletId)
    let payment: Payment
    try {
      payment = (await sdk.sendPayment({ prepareResponse: prepared, options: undefined, idempotencyKey: undefined }))
        .payment
    } catch (cause) {
      // Any answer short of a payment may still have moved the amount.
      throw new AllowanceTransferUnknown('add', cause)
    }
    try {
      await noteAllowanceLeg(walletId, {
        paymentId: payment.id,
        txHash: tokenTxHash(payment),
        atSec: Math.floor(Date.now() / 1000),
      })
    } catch (cause) {
      console.warn(`allowance leg not recorded, the Add counts toward the street limit: ${errorKind(cause)}`)
    }
    if (payment.status === PaymentStatus.Pending) {
      notePendingSend(walletId, payment.id).catch(() => undefined)
    }
    return toSendStatus(payment.status)
  }))
}

/**
 * Moves `baseUnits` of USDB from account 2 back to the wallet's main account, signed on account 2.
 * Refused before anything is sent when the wallet is not the connected one (WalletNotConnected), its
 * exit is alive or its plan unreadable, which holds every receive into it (ReceiveHeldByExit), the
 * main account's address does not carry account 1's key of these words (AllowanceIdentityMismatch), or
 * another Add or Move of the wallet is still out (AllowanceTransferBusy). Nothing leaves the main account, so the street protection has nothing to count. A send that did not
 * answer rejects with AllowanceTransferUnknown.
 */
export async function sparkMoveFromAllowance(walletId: string, baseUnits: bigint): Promise<SparkSendStatus> {
  requireConnected(walletId)
  refuseTransferUnits(baseUnits)
  return oneTransferAtATime(walletId, () => sending(async () => {
    // Before account 2 opens, as every receive into a held wallet waits.
    const hold = await exitHoldOnSigner(walletId)
    if (hold !== 'none') {
      throw new ReceiveHeldByExit(hold)
    }
    await sparkOpenAllowanceAccount(walletId, 'read')
    const connection = allowanceOf(walletId)
    await allowanceStillCurrent(connection, walletId)
    const main = await receiverFreeOfExit()
    requireConnected(walletId)
    const destination = await provenSparkAddress(main, connection.ids.id1)
    await allowanceStillCurrent(connection, walletId)
    const prepared = await prepareTransfer(connection.sdk, destination, connection.ids.id1, baseUnits)
    await allowanceStillCurrent(connection, walletId)
    // Asked again last, as create and Add do, since an exit can begin while the transfer is prepared.
    if ((await receiverFreeOfExit()) !== main) {
      throw new SparkConnectSuperseded()
    }
    // In the step that sends, since account 2 or the live connection can close while the hold is read.
    if (allowanceLive !== connection) {
      throw new SparkConnectSuperseded()
    }
    requireConnected(walletId)
    try {
      const { payment } = await connection.sdk.sendPayment({
        prepareResponse: prepared,
        options: undefined,
        idempotencyKey: undefined,
      })
      return toSendStatus(payment.status)
    } catch (cause) {
      throw new AllowanceTransferUnknown('move', cause)
    }
  }))
}

// --- Authorized charges, the charging side (account 1 receives every charge it makes) ---
// The wallet charges allowances other wallets granted to its main address, so these calls run on the
// live connection after requireConnected, never on account 2. A pull brings money in, so nothing here
// passes the street protection, and a receive into a wallet whose exit is alive waits as every other
// receive does (receiverFreeOfExit). The record of a charge in doubt is pullInDoubt.ts.

// Every USDB allowance granted to this wallet's main address, the revoked, spent and expired included.
export async function sparkListGrantedToMe(walletId: string): Promise<GrantedList> {
  requireConnected(walletId)
  if (!allowancesLive()) {
    throw new AllowanceNotReady('off')
  }
  const connection = requireConnection()
  const allowances: AllowanceView[] = []
  for (let page = 0; page < GRANTED_PAGES; page++) {
    const res = await connection.sdk.listTokenAllowances({
      role: TokenAllowanceRole.Spender,
      counterpartyAddress: undefined,
      tokenIdentifier: ALLOWANCE_TOKEN.identifier,
      includeInactive: true,
      offset: page * GRANTED_PAGE,
      limit: GRANTED_PAGE,
    })
    // An answer from a connection replaced meanwhile, or for a wallet no longer connected, is discarded.
    if (live !== connection) {
      throw new SparkConnectSuperseded()
    }
    requireConnected(walletId)
    allowances.push(...res.allowances.map(allowanceView))
    if (res.allowances.length < GRANTED_PAGE) {
      return { allowances, complete: true }
    }
  }
  return { allowances, complete: false }
}

/**
 * The main account's Spark address, the one payers grant allowances to, for the screen that shows it.
 * Refused before the SDK when the wallet is not the connected one (WalletNotConnected) or the switch is off
 * (AllowanceNotReady), and while the wallet's exit is alive or its plan unreadable (ReceiveHeldByExit),
 * since a shown address is a new way to receive into it. sparkOwnSparkAddress checks an identity rather
 * than a wallet id and keeps an answer that comes late, so it does not serve here.
 */
export async function sparkChargeAddress(walletId: string): Promise<string> {
  requireConnected(walletId)
  if (!allowancesLive()) {
    throw new AllowanceNotReady('off')
  }
  const sdk = await receiverFreeOfExit()
  requireConnected(walletId)
  const res = await sdk.receivePayment({ paymentMethod: new ReceivePaymentMethod.SparkAddress() })
  // An answer from a connection replaced meanwhile, or for a wallet no longer connected, is discarded.
  if (live?.sdk !== sdk) {
    throw new SparkConnectSuperseded()
  }
  requireConnected(walletId)
  return res.paymentRequest
}

// A new prepare for a pair whose pull may still land could charge it twice, so the pair waits for its
// record. A file that cannot be read names no pair and holds them all, and a read the platform refused
// proves nothing either way.
async function refuseWhileChargeInDoubt(walletId: string, pair: PullPair): Promise<void> {
  let read: PullInDoubtRead
  try {
    read = await readPullInDoubt(walletId)
  } catch (cause) {
    throw new ChargeInDoubt('unread', cause)
  }
  if (read.kind === 'torn') {
    throw new ChargeInDoubt('torn')
  }
  if (read.records.some(record => samePair(record.response, pair))) {
    throw new ChargeInDoubt('pair')
  }
}

/**
 * Prepares a charge of `baseUnits` of USDB on an allowance granted to this wallet, paid to its own main
 * account (the receiver's address left unset). Refused before the SDK when the wallet is not the
 * connected one (WalletNotConnected), the switch is off (AllowanceNotReady), the amount is not positive
 * or the allowance is in another token (AllowanceRefused), the payer and token already have a charge in
 * doubt or the record cannot be read (ChargeInDoubt), or the wallet's exit is alive or its plan unreadable
 * (ReceiveHeldByExit). The SDK's own refusal rejects as it came, and an answer for another payer, token
 * or amount than the one asked rejects. Nothing is written and nothing moves, since the answer is what
 * sparkCharge sends.
 */
export async function sparkPrepareCharge(
  walletId: string,
  allowance: AllowanceView,
  baseUnits: bigint,
): Promise<PreparedPull> {
  requireConnected(walletId)
  if (!allowancesLive()) {
    throw new AllowanceNotReady('off')
  }
  refuseTransferUnits(baseUnits)
  if (allowance.tokenIdentifier !== ALLOWANCE_TOKEN.identifier) {
    throw new AllowanceRefused('allowance.charge.invalid')
  }
  const pair: PullPair = {
    payerAddress: allowance.ownerAddress,
    tokenIdentifier: allowance.tokenIdentifier,
  }
  return sending(async () => {
    await refuseWhileChargeInDoubt(walletId, pair)
    const sdk = await receiverFreeOfExit()
    requireConnected(walletId)
    // The SDK stamps the pull's window from the wall clock inside the prepare. The wall clock read before
    // the call comes no later than that stamp and the boot clock read after it no earlier, so the wait on
    // the boot clock (pullDeadlinePassed) can only be longer.
    const writtenAtSec = Math.floor(Date.now() / 1000)
    const prepared = await sdk.preparePullPayment({
      payerAddress: pair.payerAddress,
      tokenIdentifier: pair.tokenIdentifier,
      receivers: [{ amount: baseUnits, receiverAddress: undefined }],
    })
    const writtenBoot = readBootClock()
    // An answer from a connection replaced meanwhile, or for a wallet no longer connected, is discarded.
    if (live?.sdk !== sdk) {
      throw new SparkConnectSuperseded()
    }
    requireConnected(walletId)
    // The record keeps the answer's pair and the operator charges the answer's amount, so an answer that
    // names another payer, token or amount than the one asked is never sent.
    const [receiver, ...others] = prepared.receivers
    if (
      !samePair(prepared, pair) ||
      prepared.amount !== baseUnits ||
      receiver?.amount !== baseUnits ||
      others.length > 0
    ) {
      throw new Error('spark charge answered another pull')
    }
    preparedCharges.set(prepared, { walletId, written: { writtenAtSec, writtenBoot } })
    return prepared
  })
}

// The wallet each prepared charge was made for, so a charge sends only an answer this module prepared
// for the wallet it charges into, and the clocks its prepare read, which the record keeps.
const preparedCharges = new WeakMap<PreparedPull, { walletId: string; written: PullWritten }>()

export type SparkPullCharge = { record: PullRecord; outcome: PullOutcome }

// What a resume found. `torn` is a record that cannot be read, which holds every pair until the person
// starts over on it; `read` lists each charge in doubt with what its call came to, empty when none is.
export type SparkPullResume = { kind: 'torn' } | { kind: 'read'; charges: SparkPullCharge[] }

// The pull call of each wallet now under way, shared by every caller that meets it, so two taps and a
// focus resume at the same instant send one call and read one outcome. `prepared` is the charge's own
// answer, or null for a resume.
const pullsInFlight = new Map<string, { prepared: PreparedPull | null; run: Promise<SparkPullResume> }>()

function sharePull(walletId: string, prepared: PreparedPull | null, run: Promise<SparkPullResume>): Promise<SparkPullResume> {
  const entry = { prepared, run }
  pullsInFlight.set(walletId, entry)
  const done = () => {
    if (pullsInFlight.get(walletId) === entry) {
      pullsInFlight.delete(walletId)
    }
  }
  run.then(done, done)
  return run
}

function chargeOutcome(result: SparkPullResume): PullOutcome {
  if (result.kind !== 'read' || result.charges.length !== 1) {
    throw new Error('spark charge answered no outcome')
  }
  return result.charges[0].outcome
}

function pullStatus(status: PaymentStatus): 'completed' | 'pending' | 'failed' {
  if (status === PaymentStatus.Completed) {
    return 'completed'
  }
  return status === PaymentStatus.Failed ? 'failed' : 'pending'
}

// One call on a noted record, always the record as stored, so the first call and every resume send the
// same bytes and the operator never charges the response twice. `reaching` is told just before the call,
// since until then nothing reached the operator. The record is cleared only on an outcome that ends it;
// every other answer keeps it for the next resume.
async function pullOnRecord(
  walletId: string,
  record: PullRecord,
  ticket: PullTicket,
  call: PullCall,
  reaching: () => void = () => {},
): Promise<PullOutcome> {
  // A connection gone or replaced before the call charged nothing, so it refuses as one, by its type,
  // and the charge screen never reads it as a record that could not be saved.
  requireConnected(walletId)
  const sdk = await receiverFreeOfExit().catch((cause: unknown) => {
    throw cause instanceof ReceiveHeldByExit ? cause : new WalletNotConnected(walletId)
  })
  requireConnected(walletId)
  let answer: PullAnswer
  try {
    reaching()
    const res = await sdk.pullPayment({ prepareResponse: record.response })
    answer = { status: pullStatus(res.status) }
  } catch (error) {
    answer = { error }
  }
  // An answer from a connection replaced meanwhile is discarded, and the record stays for the resume.
  if (live?.sdk !== sdk) {
    throw new SparkConnectSuperseded()
  }
  requireConnected(walletId)
  const passed = pullDeadlinePassed(record.response.expiryTime, record, {
    wallMs: Date.now(),
    boot: readBootClock(),
  })
  const outcome = classifyPullOutcome(answer, call, passed)
  if (outcome.kind === 'received' || outcome.kind === 'notCharged' || outcome.kind === 'refused') {
    // A clear that fails leaves the record, and the resume sends the same response again.
    await clearPullInDoubt(walletId, record, { ticket }).catch(() => false)
  }
  return outcome
}

/**
 * Sends a charge sparkPrepareCharge made for this wallet. The record of the pair is written first, and a
 * write that fails sends nothing. Refused before anything is written when the wallet is not the connected
 * one (WalletNotConnected), the switch is off (AllowanceNotReady), or another call of this wallet is under
 * way, the pair already has a record or the record cannot be read (ChargeInDoubt); a platform error on the
 * record rejects as it came. A wallet whose exit is alive or whose plan is unreadable refuses
 * (ReceiveHeldByExit) and its record goes, since nothing was sent. Once sent, the answer is classified as
 * a first call (classifyPullOutcome); an answer from a replaced connection rejects with
 * SparkConnectSuperseded and the record stays for sparkResumeCharge. A second charge of the same answer
 * while this one is under way reads this one's outcome; once it settled, the answer is spent and a charge
 * of it is refused as not prepared (ChargeNotPrepared), as is an answer not prepared here for this wallet.
 */
export async function sparkCharge(walletId: string, prepared: PreparedPull): Promise<PullOutcome> {
  requireConnected(walletId)
  if (!allowancesLive()) {
    throw new AllowanceNotReady('off')
  }
  const running = pullsInFlight.get(walletId)
  // Read before the answer is looked up, since the charge under way consumed it.
  if (running && running.prepared === prepared) {
    return chargeOutcome(await running.run)
  }
  const made = preparedCharges.get(prepared)
  if (made?.walletId !== walletId) {
    throw new ChargeNotPrepared()
  }
  if (running) {
    throw new ChargeInDoubt('busy')
  }
  const { written } = made
  // Consumed as the send starts, so an answer goes out once whatever later becomes of its record.
  preparedCharges.delete(prepared)
  const run = sending(async (): Promise<SparkPullResume> => {
    const { record, ticket } = await notePullInFlight(walletId, prepared, written)
    let reached = false
    try {
      const outcome = await pullOnRecord(walletId, record, ticket, 'first', () => {
        reached = true
      })
      return { kind: 'read', charges: [{ record, outcome }] }
    } catch (cause) {
      // Nothing reached the operator, so the record shows no doubt.
      if (!reached) {
        await clearPullInDoubt(walletId, record, { ticket }).catch(() => false)
      }
      throw cause
    } finally {
      endPull(ticket)
    }
  })
  return chargeOutcome(await sharePull(walletId, prepared, run))
}

/**
 * Sends each charge in doubt of this wallet again, its stored response byte for byte, one call each, and
 * answers what each came to as a resume. A record is cleared only by an outcome that ends it. While a
 * charge or resume of this wallet is under way, answers that call's outcome instead of making another;
 * records of other pairs wait for the next resume. Refused before the SDK as sparkCharge is; a record that
 * the platform will not read rejects with ChargeInDoubt('unread'). A wallet whose exit is alive or whose
 * plan is unreadable rejects with ReceiveHeldByExit, sends nothing and keeps every record.
 */
export async function sparkResumeCharge(walletId: string): Promise<SparkPullResume> {
  requireConnected(walletId)
  if (!allowancesLive()) {
    throw new AllowanceNotReady('off')
  }
  const running = pullsInFlight.get(walletId)
  if (running) {
    return running.run
  }
  const run = sending(async (): Promise<SparkPullResume> => {
    // The turn is taken before the read, so nothing clears a record between the read and its call.
    const ticket = await beginPullResume(walletId)
    if (!ticket) {
      throw new ChargeInDoubt('busy')
    }
    try {
      let read: PullInDoubtRead
      try {
        read = await readPullInDoubt(walletId)
      } catch (cause) {
        throw new ChargeInDoubt('unread', cause)
      }
      if (read.kind === 'torn') {
        return read
      }
      const charges: SparkPullCharge[] = []
      for (const record of read.records) {
        charges.push({ record, outcome: await pullOnRecord(walletId, record, ticket, 'resume') })
      }
      return { kind: 'read', charges }
    } finally {
      endPull(ticket)
    }
  })
  return sharePull(walletId, null, run)
}

/**
 * Takes a charge in doubt away once its deadline has passed (pullDeadlinePassed), so the pair can be
 * charged again; before it, nothing goes. `torn` sets aside a record that cannot be read, at any time.
 * Answers whether the record went, and false while a call of this wallet holds its turn.
 */
export async function sparkStartChargeOver(walletId: string, what: PullRecord | 'torn'): Promise<boolean> {
  requireConnected(walletId)
  if (!allowancesLive()) {
    throw new AllowanceNotReady('off')
  }
  if (what === 'torn') {
    return setAsidePullInDoubt(walletId)
  }
  return clearPullInDoubt(walletId, what, { afterDeadline: true })
}

// A spend can take the sat leaves an emergency exit under way is moving on-chain, and a plan does not
// record which leaves it named, so nothing is signed while the signing wallet holds a live plan or one
// that could not be read. Every call that signs a spend out of the wallet asks here first, inside
// `sending`; receiving, claiming a deposit and the exit's own calls do not. The SDK handed back is the
// connection that was asked about, since one replaced during the read belongs to a wallet nobody asked.
async function signerFreeOfExit(): Promise<BreezSdkInterface> {
  const connection = requireConnection()
  const hold = await exitHoldOnSigner(connectedWalletId)
  if (hold !== 'none') {
    throw new SpendHeldByExit(hold)
  }
  if (live !== connection) {
    throw new Error('spark not connected')
  }
  return connection.sdk
}

// A receive into a wallet whose exit is alive, or whose plan could not be read, waits until the exit
// ends: Receive and every other screen that makes or claims one meet this here, before the SDK is
// called, as spends meet signerFreeOfExit. The wallet asked is the connected one, the one the SDK
// receives into, and a connection replaced during the read receives nothing.
async function receiverFreeOfExit(): Promise<BreezSdkInterface> {
  const connection = requireConnection()
  const hold = await exitHoldOnSigner(connectedWalletId)
  if (hold !== 'none') {
    throw new ReceiveHeldByExit(hold)
  }
  if (live !== connection) {
    throw new Error('spark not connected')
  }
  return connection.sdk
}

// A lightning address registered, claimed or handed to a screen for a wallet whose exit is alive, or
// whose plan could not be read, is a new way to receive into it, so it waits as every other receive
// does. Asked of the wallet the name would serve, before the SDK is called.
async function addressFreeOfExit(walletId: string | null | undefined): Promise<void> {
  const hold = await exitHoldOnSigner(walletId ?? null)
  if (hold !== 'none') {
    throw new ReceiveHeldByExit(hold)
  }
}

// balanceSats is a bigint in the binding, narrowed here because screens deal in number.
export async function sparkGetBalanceSat(): Promise<number> {
  const info = await requireSdk().getInfo({ ensureSynced: false })
  return Number(info.balanceSats)
}

// Resolves when the connection hears its sync, or when its SYNC_WAIT_MS runs out first.
async function firstSyncOrWait(connection: Connection): Promise<void> {
  if (connection.synced) {
    return
  }
  let finish!: () => void
  const over = new Promise<void>(resolve => {
    finish = resolve
  })
  const timer = setTimeout(finish, Math.max(0, connection.connectedAt + SYNC_WAIT_MS - Date.now()))
  const off = onSparkSynced(finish)
  await over
  clearTimeout(timer)
  off()
}

// The bitcoin balance a payment may be decided on, read once the live connection has heard its first
// sync, or its first since the app came back from the background, waiting for it as a balance screen
// does. Null when the wait runs out first or the connection is replaced meanwhile: the figure stored
// at the last sync can be days old, or predate a suspension, so it neither refuses nor allows a
// payment.
export async function sparkSyncedBalanceSat(): Promise<number | null> {
  const connection = requireConnection()
  await firstSyncOrWait(connection)
  if (live !== connection || !connection.synced) {
    return null
  }
  const info = await connection.sdk.getInfo({ ensureSynced: false })
  return noteSyncFailure(connection, info.lastSyncError) ? null : Number(info.balanceSats)
}

export type SparkToken = {
  identifier: string
  ticker: string
  name: string
  decimals: number
  balanceBaseUnits: number
}

// `sync` belongs to the connection that answered. A screen shows the figure as current only when it
// is 'synced'. A sync the SDK reports as failed makes it 'stale' at once, whatever the wait says.
//
// recoverableSat left balanceSat for the chain, so it is its own figure and joins no balance or total.
// On a restored wallet it can count funds already recovered until the SDK's chain check ends, which
// nothing announces (recover_funds.md).
export type SparkWalletInfo = {
  balanceSat: number
  recoverableSat: number
  tokens: SparkToken[]
  sync: BalanceSync
}

// ensureSynced stays false because true blocks until the first sync, which never comes offline.
export async function sparkGetWalletInfo(): Promise<SparkWalletInfo> {
  const connection = requireConnection()
  // Taken before the read, so a sync landing while it runs leaves this answer unsynced and the sync's
  // own notice brings the re-read.
  const sync = syncOf(connection)
  const info = await connection.sdk.getInfo({ ensureSynced: false })
  const tokens: SparkToken[] = []
  info.tokenBalances.forEach((tb, identifier) => {
    tokens.push({
      identifier,
      ticker: tb.tokenMetadata.ticker,
      name: tb.tokenMetadata.name,
      decimals: tb.tokenMetadata.decimals,
      balanceBaseUnits: Number(tb.balance),
    })
  })
  return {
    balanceSat: Number(info.balanceSats),
    recoverableSat: Number(info.recoverableFundsSats),
    tokens,
    sync: noteSyncFailure(connection, info.lastSyncError) ? 'stale' : sync,
  }
}

export async function sparkGetTokenBalances(): Promise<SparkToken[]> {
  return (await sparkGetWalletInfo()).tokens
}

// Results are not guaranteed in input order, so the match is by identifier rather than by position.
export async function sparkResolveToken(
  identifier: string,
): Promise<{ identifier: string; name: string; ticker: string; decimals: number } | null> {
  const res = await requireSdk().getTokensMetadata({ tokenIdentifiers: [identifier] })
  const meta = res.tokensMetadata.find(entry => entry.identifier === identifier)
  if (!meta) {
    return null
  }
  return { identifier: meta.identifier, name: meta.name, ticker: meta.ticker, decimals: meta.decimals }
}

// The answer is kept on the connection that gave it, which may no longer be the live one when it
// arrives, and then vouches for nothing else.
async function identityOf(connection: Connection): Promise<string> {
  const pubkey = (await connection.sdk.getInfo({ ensureSynced: false })).identityPubkey
  connection.identity = pubkey
  return pubkey
}

export async function sparkGetIdentityPubkey(): Promise<string> {
  return identityOf(requireConnection())
}

// The connected wallet's id and identity, read from one connection, so a record kept by wallet id
// always belongs to the identity that signed for it, even across a switch landing between two reads.
export async function sparkConnectedIdentity(): Promise<{ walletId: string; pubkey: string }> {
  const connection = requireConnection()
  const pubkey = connection.identity ?? (await identityOf(connection))
  return { walletId: connection.walletId, pubkey }
}

// Signs with the wallet's identity key, DER hex, which is the encoding both the Breez LNURL server
// and the Voltz gateway parse. `compact: false` therefore is not a default worth changing.
//
// `as` is the pubkey the signed request sends. The connection live at the call is taken once, its
// identity is read from it when not yet known, and the signature is refused, as without a
// connection, when that identity is another, so no request carries one wallet's signature over
// another's pubkey. The signature is made on that same connection even if another replaces it
// meanwhile, and a connection only ever holds its own wallet's key. The SDK answers the key it signed
// with, and a signature it says another key made is refused the same way, so the pubkey sent is the
// signer's whatever path the identity read and the signing key take.
export async function sparkSignMessage(message: string, as: string): Promise<string> {
  // Satsfaction's prefix is signed in its one template and only by sparkSatsfactionLink, compact, so
  // no request signed here can pass for a link to the purchase page.
  if (startsAsWidgetStatement(message)) {
    throw new Error('not signed here')
  }
  const signer = requireConnection()
  const identity = signer.identity ?? (await identityOf(signer))
  if (identity !== as) {
    throw new Error('spark connected as another identity')
  }
  const signed = await signer.sdk.signMessage({ message, compact: false })
  if (typeof signed.pubkey !== 'string' || signed.pubkey.toLowerCase() !== as.toLowerCase()) {
    throw new Error('spark connected as another identity')
  }
  return signed.signature
}

// --- The Voltz reader, for the notice of Spark payments with the app closed (docs/spark-notice.md) ---

// Which reader the wallet names at the operators: none, the Voltz key this build carries, a Voltz key an
// earlier build carried, or someone else's.
export type SparkReaderState = 'none' | 'voltz' | 'retired' | 'other'

// The read gives up after this long and the write after its own wait; neither call is cut, and a write
// that gave no answer may still land (measured in Node, DESIGN-395 P9), so its caller reads again.
export const READER_READ_MS = 10_000
export const READER_WRITE_MS = 15_000

export function readerStateOf(named: string | undefined, voltz: string, retired: readonly string[]): SparkReaderState {
  const key = named?.trim().toLowerCase()
  if (!key) {
    return 'none'
  }
  if (key === voltz) {
    return 'voltz'
  }
  return retired.includes(key) ? 'retired' : 'other'
}

// The live connection, refused as without one when it is another wallet's, so a setting is never read
// from or written to a wallet the caller did not name.
async function connectionAs(as: string): Promise<Connection> {
  const connection = requireConnection()
  const identity = connection.identity ?? (await identityOf(connection))
  if (identity !== as) {
    throw new Error('spark connected as another identity')
  }
  return connection
}

function voltzReader(): string {
  const voltz = getSparkReaderPubkey()
  if (!voltz) {
    throw new Error('this build names no reader')
  }
  return voltz
}

async function readerOn(connection: Connection, voltz: string): Promise<SparkReaderState> {
  const settings = await answerWithin(connection.sdk.getUserSettings().catch(() => null), READER_READ_MS)
  if (!settings) {
    throw new ReaderUnread()
  }
  return readerStateOf(settings.sparkMasterIdentityPublicKey, voltz, getRetiredSparkReaders())
}

/** The reader the wallet whose identity is `as` names, or ReaderUnread when the operators did not answer. */
export async function sparkReadReader(as: string): Promise<SparkReaderState> {
  const voltz = voltzReader()
  return readerOn(await connectionAs(as), voltz)
}

/**
 * Whether an exit under way on the wallet whose identity is `as` holds a change of its reader, as
 * sparkSetVoltzReader would refuse it. False for a plan that could not be read, which holds the change
 * too but may be no exit at all.
 */
export async function sparkReaderHeldByExit(as: string): Promise<boolean> {
  const connection = await connectionAs(as)
  return (await exitHoldOnSigner(connection.walletId)) === 'exit'
}

/**
 * Names the Voltz reader on the wallet whose identity is `as` (`on`), or removes it. The one call in the
 * app that passes a defined master identity key, and the key is always the one this build carries.
 *
 * Reads first and writes only over no reader or a Voltz one: naming the Voltz key replaces nothing but a
 * retired Voltz key, and removing never touches someone else's reader (ReaderTaken). A wallet already in
 * the asked state is left alone. Held while an exit is alive, since the change is a request the wallet
 * signs. Answers `noAnswer` when the write gave none in time, which says nothing about whether it landed.
 */
export async function sparkSetVoltzReader(as: string, on: boolean): Promise<'answered' | 'noAnswer'> {
  const voltz = voltzReader()
  const connection = await connectionAs(as)
  const hold = await exitHoldOnSigner(connection.walletId)
  if (hold !== 'none') {
    throw new ReaderHeldByExit(hold)
  }
  const now = await readerOn(connection, voltz)
  if (now === 'other') {
    throw new ReaderTaken()
  }
  if ((on && now === 'voltz') || (!on && now === 'none')) {
    return 'answered'
  }
  if (live !== connection) {
    throw new Error('spark not connected')
  }
  const write = connection.sdk.updateUserSettings({
    sparkPrivateModeEnabled: undefined,
    stableBalanceActiveLabel: undefined,
    sparkMasterIdentityPublicKey: on
      ? new SparkMasterIdentityPublicKey.Set({ publicKey: voltz })
      : new SparkMasterIdentityPublicKey.Unset(),
  })
  const answered = await answerWithin(write.then(() => true as const), READER_WRITE_MS)
  return answered ? 'answered' : 'noAnswer'
}

// The Spark address of the wallet whose identity is `as`, read on one connection and refused, as
// without a connection, when that connection is another wallet's, so sats owed back to one wallet
// are never sent to the address of the wallet switched to.
export async function sparkOwnSparkAddress(as: string): Promise<string> {
  const connection = requireConnection()
  const identity = connection.identity ?? (await identityOf(connection))
  if (identity !== as) {
    throw new Error('spark connected as another identity')
  }
  const sdk = await receiverFreeOfExit()
  if (sdk !== connection.sdk) {
    throw new Error('spark connected as another identity')
  }
  const res = await sdk.receivePayment({ paymentMethod: new ReceivePaymentMethod.SparkAddress() })
  return res.paymentRequest
}

export async function sparkGetFiatRates(coins: string[]): Promise<Record<string, number>> {
  const res = await requireSdk().listFiatRates()
  const result: Record<string, number> = {}
  for (const coin of coins) {
    const found = res.rates.find(rate => rate.coin === coin)
    if (found) {
      result[coin] = found.value
    }
  }
  return result
}

// `uniqSymbol` is the disambiguated glyph such as A$ or CN¥, and wins over the ambiguous `symbol`.
// The feed's placement of the symbol (`template`, `position`) is not carried, since the app language
// places every currency (fiat.ts).
export type FiatCurrencyOption = {
  id: string
  name: string
  symbol: string
  fractionSize: number
}

export async function sparkListFiatCurrencies(): Promise<FiatCurrencyOption[]> {
  const res = await requireSdk().listFiatCurrencies()
  return res.currencies.map(c => {
    const sym = c.info.uniqSymbol?.grapheme ? c.info.uniqSymbol : c.info.symbol ?? c.info.uniqSymbol
    return {
      id: c.id,
      name: c.info.name,
      symbol: sym?.grapheme ?? c.id,
      fractionSize: c.info.fractionSize,
    }
  })
}

export async function sparkAddEventListener(onEvent: (event: SdkEvent) => void): Promise<() => void> {
  const id = await requireSdk().addEventListener(detached(onEvent))
  return () => {
    live?.sdk.removeEventListener(id).catch(() => undefined)
  }
}

export type SparkReceiveMethod = 'lightning' | 'onchain' | 'spark'
// feeSat is in sats, except on a token invoice, which the SDK denominates in the token's base units.
// `mayBeUsed` is on an on-chain address a deposit can already have paid, so nothing keeps it for a later
// request.
export type SparkReceiveQuote = { destination: string; feeSat: number; mayBeUsed?: true }

// `amount` is in sats, except when tokenIdentifier is set, where it is that token's base units, as a
// bigint when typed, since a double cannot carry an 18-place figure. Held while the wallet's exit is
// alive or unread, since what it hands out is a way to pay this wallet.
export async function sparkReceive(
  method: SparkReceiveMethod,
  amount?: number | bigint,
  description?: string,
  tokenIdentifier?: string,
): Promise<SparkReceiveQuote> {
  const connection = requireConnection()
  const sdk = await receiverFreeOfExit()
  return method === 'onchain'
    ? handOutOnchain(connection)
    : receiveOn(sdk, method, amount, description, tokenIdentifier)
}

// How long a hand-out waits for the deposits that say whether the active address was used, the wait for the
// connection's sync included. A connection past its own wait is not waited for (firstSyncOrWait), so this
// holds no receive with the network down.
const DEPOSITS_WAIT_MS = 3_000
// How long a hand-out or a purchase waits for a record to reach the disk.
const RECORD_WAIT_MS = 2_000

const outputOf = (txid: string, vout: number): string => `${txid}:${vout}`

// A deposit in the history, as the output it paid, which is how the waiting list names it too (both
// carry the transaction id and the index, at 0.29.0 and 0.32.0). The SDK stores one with no details until
// its provider answers for it, and that one goes by its own id: it can cost one address more once the
// output is known, where passing it over would hand out an address that was used.
function depositOf(payment: Payment): string[] {
  if (payment.paymentType !== PaymentType.Receive || payment.method !== SdkPaymentMethod.Deposit) {
    return []
  }
  const details = payment.details
  return [details?.tag === 'Deposit' ? outputOf(details.inner.txId, details.inner.vout) : payment.id]
}

function depositsIn(event: SdkEvent): string[] {
  switch (event.tag) {
    case SdkEvent_Tags.NewDeposits:
      return event.inner.newDeposits.map(d => outputOf(d.txid, d.vout))
    case SdkEvent_Tags.ClaimedDeposits:
      return event.inner.claimedDeposits.map(d => outputOf(d.txid, d.vout))
    case SdkEvent_Tags.PaymentPending:
    case SdkEvent_Tags.PaymentSucceeded:
      return depositOf(event.inner.payment)
    default:
      return []
  }
}

function heardDeposits(connection: Connection, event: SdkEvent): void {
  const heard = depositsIn(event).filter(id => !connection.deposits.has(id))
  if (heard.length > 0) {
    heard.forEach(id => connection.deposits.add(id))
    noteDepositSeen()
  }
}

type HandOutRead = { record: HandedOut; deposits: string[] }

// Every deposit this connection can see, stored or heard. Rejects when a list cannot be read.
async function visibleDeposits(connection: Connection): Promise<string[]> {
  // In this order, since a claim moves a deposit from the first list to the second.
  const { deposits } = await connection.sdk.listUnclaimedDeposits({})
  // One read with no page, for the reason sparkReadHistoryForExport gives.
  const { payments } = await connection.sdk.listPayments({
    typeFilter: [PaymentType.Receive],
    statusFilter: undefined,
    assetFilter: new AssetFilter.Bitcoin(),
    paymentDetailsFilter: undefined,
    fromTimestamp: undefined,
    toTimestamp: undefined,
    offset: undefined,
    limit: undefined,
    sortAscending: undefined,
  })
  return [...connection.deposits, ...deposits.map(d => outputOf(d.txid, d.vout)), ...payments.flatMap(depositOf)]
}

// The wallet's deposits beside what its record knew. A list read before the sync can lack a deposit and
// never holds one that was not made, so one the record did not know answers at once, and only finding none
// waits for the sync. Null when one can still be missing: the connection is not synced, or its sync failed.
async function readForHandOut(connection: Connection): Promise<HandOutRead | null> {
  const record = await readHandedOut(connection.walletId)
  // Before the read, since a sync that lands during it can bring what it missed.
  const complete = connection.synced
  const early = { record, deposits: await visibleDeposits(connection) }
  if (hasNewDeposit(record, early.deposits)) {
    return early
  }
  await firstSyncOrWait(connection)
  if (live !== connection || !connection.synced || (await syncReportsFailure(connection))) {
    return null
  }
  return complete ? early : { record, deposits: await visibleDeposits(connection) }
}

// Whether a write of the record was kept in time.
async function keptInTime(write: Promise<void>): Promise<boolean> {
  return (await answerWithin(write.then(() => true, () => false), RECORD_WAIT_MS)) === true
}

// The gate every receive passes, asked again for one that has been waiting: an exit can have started or
// the wallet been switched meanwhile.
async function stillReceiving(walletId: string): Promise<BreezSdkInterface> {
  const sdk = await receiverFreeOfExit()
  if (connectedWalletId !== walletId) {
    throw new Error('spark not connected')
  }
  return sdk
}

// Requests that overlap share one hand-out, or each would find the same deposit and make an address for
// it. One made after a deposit was heard waits for the hand-out before it instead, whose answer can be the
// address that deposit paid. The SDK ends a call to the operators after 60 s (grpc_client.rs), so none is
// shared for good.
let handingOut: { connection: Connection; mark: number; quote: Promise<SparkReceiveQuote> } | null = null

function handOutOnchain(connection: Connection): Promise<SparkReceiveQuote> {
  const mark = depositMark()
  const earlier = handingOut?.connection === connection ? handingOut : null
  if (earlier?.mark === mark) {
    return earlier.quote
  }
  // Taken now, so a request that waits writes nothing for a wallet removed meanwhile.
  const era = handedOutEra(connection.walletId)
  const handOut = () => activeOrNewAddress(connection, era)
  const started = earlier === null ? handOut() : earlier.quote.then(handOut, handOut)
  const quote = started.finally(() => {
    if (handingOut?.quote === quote) {
      handingOut = null
    }
  })
  handingOut = { connection, mark, quote }
  return quote
}

// The wallet's active address, or a new one when the active one was used (onchainAddresses.ts). Anything
// uncertain hands out the active one, which the SDK answered for this request either way. An address the
// SDK archives keeps receiving, so a new one never costs a payment on its way.
async function activeOrNewAddress(connection: Connection, era: number): Promise<SparkReceiveQuote> {
  const { sdk, walletId } = connection
  if (connectedWalletId !== walletId) {
    throw new Error('spark not connected')
  }
  const [active, read] = await Promise.all([
    onchainAddress(sdk, false),
    answerWithin(readForHandOut(connection).catch(() => null), DEPOSITS_WAIT_MS),
  ])
  const used = read !== null && needsNewAddress(read.record, read.deposits, active.destination)
  let retired = false
  if (read !== null && used) {
    noteDepositSeen()
    retired = await keptInTime(retireAddress(walletId, active.destination, read.deposits, era))
  }
  const receiver = await stillReceiving(walletId)
  const fresh = retired ? await onchainAddress(receiver, true).catch(() => null) : null
  const mayBeUsed = fresh === null && (read === null || used)
  const handed: SparkReceiveQuote = fresh ?? (mayBeUsed ? { ...active, mayBeUsed } : active)
  await keptInTime(noteAddress(walletId, handed.destination, era))
  if (connectedWalletId !== walletId) {
    throw new Error('spark not connected')
  }
  return handed
}

// A charge of the charge mode is a BOLT11 invoice for the amount, payable for CHARGE_EXPIRY_SECS, with
// the neutral description every charge carries and no receiver key of another wallet. The SDK's default
// expiry is 30 days, too long for a price in a currency. Held while the wallet's exit is alive or
// unread, as every receive is.
export async function sparkCreateCharge(amountSat: number): Promise<string> {
  const sdk = await receiverFreeOfExit()
  const res = await sdk.receivePayment({
    paymentMethod: new ReceivePaymentMethod.Bolt11Invoice({
      description: new Bolt11InvoiceDescription.Memo({ memo: CHARGE_DESCRIPTION }),
      amountSats: BigInt(amountSat),
      expirySecs: CHARGE_EXPIRY_SECS,
      paymentHash: undefined,
      receiverIdentityPublicKey: undefined,
      preimage: undefined,
    }),
  })
  return res.paymentRequest
}

// What a record says that bears on a charge (merchant.ts decides which charge it pays). Only a
// Lightning record names an invoice. Paid waits on this, so a hash, a preimage or a time the record lacks
// reads as null and never throws, whatever the binding's types promise. A pending receive already carries
// its preimage, which stands for a proof only once the money is in, so it is handed on with a completed
// record alone. The record's own id stays behind: the receipt built from this never states it.
export function chargeRecordOf(p: Payment): ChargeRecord {
  const lightning = p.details?.tag === 'Lightning' ? p.details.inner : null
  const completed = p.status === PaymentStatus.Completed
  return {
    direction: p.paymentType === PaymentType.Receive ? 'receive' : 'send',
    completed,
    invoice: lightning?.invoice ?? null,
    amountSat: Number(p.amount),
    paymentHash: lightning?.htlcDetails?.paymentHash || null,
    preimage: completed ? lightning?.htlcDetails?.preimage || null : null,
    madeAt: p.timestamp > 0n ? Number(p.timestamp) : null,
  }
}

// Every receive that succeeds on the live connection, read again by its id before it is handed on, so
// the status handed on is the stored one rather than the event's. A read that fails hands on nothing:
// the sweep after the next Synced reads the history for the same charges. Pending events are not
// handed on; one of a charge's invoice is not yet money.
export async function sparkWatchCharges(onRecord: (record: ChargeRecord) => void): Promise<() => void> {
  const connection = requireConnection()
  let stopped = false
  const off = await sparkAddEventListener(event => {
    if (event.tag !== SdkEvent_Tags.PaymentSucceeded || event.inner.payment.paymentType !== PaymentType.Receive) {
      return
    }
    const id = event.inner.payment.id
    connection.sdk
      .getPayment({ paymentId: id })
      .then(res => {
        if (!stopped && live === connection) {
          onRecord(chargeRecordOf(res.payment))
        }
      })
      .catch(() => undefined)
  })
  return () => {
    stopped = true
    off()
  }
}

const CHARGE_PAGE = 100
// The history's timestamps and the device clock can disagree by a little; a minute before the oldest
// charge reads everything that could pay it.
const CHARGE_SKEW_SECS = 60

// The completed Lightning receives since `fromSec`, for the charges a restart, a return to the front or
// a Synced reads again. Rejects when the history cannot be read, which proves nothing either way.
export async function sparkFindChargeRecords(fromSec: number): Promise<ChargeRecord[]> {
  const sdk = requireSdk()
  const records: ChargeRecord[] = []
  for (let offset = 0; ; offset += CHARGE_PAGE) {
    const { payments } = await sdk.listPayments({
      typeFilter: [PaymentType.Receive],
      statusFilter: [PaymentStatus.Completed],
      assetFilter: undefined,
      paymentDetailsFilter: [new PaymentDetailsFilter.Lightning({ htlcStatus: undefined })],
      fromTimestamp: BigInt(Math.max(0, fromSec - CHARGE_SKEW_SECS)),
      toTimestamp: undefined,
      offset,
      limit: CHARGE_PAGE,
      sortAscending: undefined,
    })
    records.push(...payments.map(chargeRecordOf))
    if (payments.length < CHARGE_PAGE) {
      return records
    }
  }
}

// The connection is not on the session's active wallet, or stopped being while a read was out, so what the read
// says is about a wallet the person is not looking at.
export class ReceiptWalletNotActive extends Error {
  constructor() {
    super('the connected wallet is not the active one')
    this.name = 'ReceiptWalletNotActive'
  }
}

/** What a read for a receipt answered, and the wallet it is about. */
export type ReceiptRead<T> = { walletId: string; answer: T }

// Every read for a receipt goes through here. A switch does not reconnect (docs/traps.md, 17), and in the decoy
// session the SDK can still be on the wallet before it, so the wallet is held to the active one on both sides.
async function readForReceipt<T>(read: (sdk: BreezSdkInterface) => Promise<T>): Promise<ReceiptRead<T>> {
  const connection = requireConnection()
  const { sdk, walletId } = connection
  // The registry first, so a connection that moved while it was read is seen too.
  const stillActive = async () => (await getActiveWalletId()) === walletId && live === connection
  if (!(await stillActive())) {
    throw new ReceiptWalletNotActive()
  }
  const answer = await read(sdk)
  if (!(await stillActive())) {
    throw new ReceiptWalletNotActive()
  }
  return { walletId, answer }
}

const PAYMENT_HASH = /^[0-9a-f]{64}$/i

/**
 * The invoice of a receipt, or null for one that does not read. The SDK reads a bare BOLT11 on the device and
 * asks nobody (input/parser/mod.rs at 0.32.0), and any other text can send a request, so only one of that shape
 * reaches it. It accepts an invoice changed after it was signed when no signer is named in it, so nothing here
 * vouches for the amount.
 */
export async function sparkReadReceiptInvoice(invoice: string): Promise<ReceiptRead<ReceiptInvoice | null>> {
  return readForReceipt(async sdk => {
    const parsed = BOLT11.test(invoice) ? await sdk.parse(invoice).catch(() => null) : null
    if (parsed?.tag !== 'Bolt11Invoice') {
      return null
    }
    const { paymentHash, network, amountMsat, timestamp } = parsed.inner[0]
    if (!PAYMENT_HASH.test(paymentHash)) {
      return null
    }
    return {
      invoice,
      paymentHash,
      mainnet: network === BitcoinNetwork.Bitcoin,
      amountMsat: amountMsat ?? null,
      madeAt: Number(timestamp),
    }
  })
}

const HTLC_STATE: Record<SparkHtlcStatus, HtlcState> = {
  [SparkHtlcStatus.WaitingForPreimage]: 'held',
  [SparkHtlcStatus.PreimageShared]: 'shared',
  [SparkHtlcStatus.Returned]: 'returned',
}

// A record of the hash as the check reads it, or null for a record of another one or of none. A Lightning record
// and a direct Spark HTLC both carry a hash. The status is the record's own: `legStatus` says when dollar mode is
// done with a receive, and the money is in before that.
function ownPaymentOf(p: Payment, hash: string): OwnPayment | null {
  const details = p.details?.tag === 'Lightning' || p.details?.tag === 'Spark' ? p.details.inner : null
  const htlc = details?.htlcDetails
  if (htlc?.paymentHash?.toLowerCase() !== hash.toLowerCase()) {
    return null
  }
  return {
    id: p.id,
    direction: p.paymentType === PaymentType.Receive ? 'received' : 'sent',
    status: historyStatus(p.status),
    amountSat: Number(p.amount),
    madeAt: p.timestamp > 0n ? Number(p.timestamp) : null,
    invoice: details && 'invoice' in details ? details.invoice : null,
    htlc: HTLC_STATE[htlc.status] ?? null,
  }
}

/**
 * This wallet's payments of a hash, in every status and both ways, from its record on the device. One read with no
 * limit, page, filter or time, for the reason sparkReadHistoryForExport gives and because each filter hides rows. A
 * record is only as whole as the last sync, so finding none proves nothing. Rejects when it cannot be read.
 */
export async function sparkFindByPaymentHash(hash: string): Promise<ReceiptRead<OwnPayment[]>> {
  return readForReceipt(async sdk => {
    const { payments } = await sdk.listPayments({
      typeFilter: undefined,
      statusFilter: undefined,
      assetFilter: undefined,
      paymentDetailsFilter: undefined,
      fromTimestamp: undefined,
      toTimestamp: undefined,
      offset: undefined,
      limit: undefined,
      sortAscending: undefined,
    })
    return payments.flatMap(p => ownPaymentOf(p, hash) ?? [])
  })
}

// Throws on an item that is not what was asked for, so an answer that does not read is never taken as empty.
function askedPaymentOf(p: HtlcPayment, hash: string): AskedPayment {
  const htlc = HTLC_STATE[p.htlcDetails.status]
  const known = p.paymentType === PaymentType.Receive || p.paymentType === PaymentType.Send
  if (p.htlcDetails.paymentHash.toLowerCase() !== hash.toLowerCase() || !htlc || !known) {
    throw new Error('unreadable answer to a payment hash')
  }
  return {
    id: p.id,
    direction: p.paymentType === PaymentType.Receive ? 'received' : 'sent',
    amountSat: Number(p.amountSats),
    madeAt: p.timestamp > 0n ? Number(p.timestamp) : null,
    htlc,
  }
}

/**
 * This wallet's payments of a hash as the Spark operators hold them, which does not wait for the device's record to
 * be whole. The hash is all it sends, to the operators the wallet already talks to. Rejects when they do not
 * answer, or when the answer does not read. The SDK gives up after 60 s.
 */
export async function sparkAskPaymentHash(hash: string): Promise<ReceiptRead<AskedPayment[]>> {
  return readForReceipt(async sdk => {
    const { payments } = await sdk.fetchHtlcPayments({ paymentHash: hash })
    return payments.map(p => askedPaymentOf(p, hash))
  })
}

/** The device's record of a payment sparkAskPaymentHash named, or null when the record is not of that hash. */
export async function sparkReadPaymentOfHash(paymentId: string, hash: string): Promise<ReceiptRead<OwnPayment | null>> {
  return readForReceipt(async sdk => ownPaymentOf((await sdk.getPayment({ paymentId })).payment, hash))
}

/**
 * Runs `onChange` at each Synced of the live connection and at each receive that succeeds on it, after either of
 * which the record can hold a payment it lacked. Nothing of the event is handed on, since the record is what a
 * receipt is judged by. Resolves to what stops it, and rejects with nothing connected.
 */
export async function sparkWatchReceipt(onChange: () => void): Promise<() => void> {
  const connection = requireConnection()
  let stopped = false
  const off = await sparkAddEventListener(event => {
    const received =
      event.tag === SdkEvent_Tags.PaymentSucceeded && event.inner.payment.paymentType === PaymentType.Receive
    if ((received || event.tag === SdkEvent_Tags.Synced) && !stopped && live === connection) {
      onChange()
    }
  })
  return () => {
    stopped = true
    off()
  }
}

// The wallet's own Spark address read for the app's use alone, never shown: a conversion's, whose spend
// is held at its confirm.
function ownReceive(method: 'spark'): Promise<SparkReceiveQuote> {
  return receiveOn(requireSdk(), method)
}

// The active on-chain address, or a new one, which archives it.
async function onchainAddress(sdk: BreezSdkInterface, newAddress: boolean): Promise<SparkReceiveQuote> {
  const res = await sdk.receivePayment({ paymentMethod: new ReceivePaymentMethod.BitcoinAddress({ newAddress }) })
  return { destination: res.paymentRequest, feeSat: Number(res.fee) }
}

async function receiveOn(
  sdk: BreezSdkInterface,
  method: Exclude<SparkReceiveMethod, 'onchain'>,
  amount?: number | bigint,
  description?: string,
  tokenIdentifier?: string,
): Promise<SparkReceiveQuote> {
  let paymentMethod: ReceivePaymentMethod
  if (method === 'lightning') {
    paymentMethod = new ReceivePaymentMethod.Bolt11Invoice({
      description: new Bolt11InvoiceDescription.Memo({ memo: description ?? '' }),
      amountSats: amount === undefined ? undefined : BigInt(amount),
      expirySecs: undefined,
      paymentHash: undefined,
      receiverIdentityPublicKey: undefined,
      preimage: undefined,
    })
  } else if (amount !== undefined && BigInt(amount) > 0n) {
    paymentMethod = new ReceivePaymentMethod.SparkInvoice({
      amount: BigInt(amount),
      tokenIdentifier,
      expiryTime: undefined,
      description: description && description.length > 0 ? description : undefined,
      senderPublicKey: undefined,
    })
  } else {
    paymentMethod = new ReceivePaymentMethod.SparkAddress()
  }
  const res = await sdk.receivePayment({ paymentMethod })
  return { destination: res.paymentRequest, feeSat: Number(res.fee) }
}

export type SparkDestinationKind =
  | 'bolt11'
  | 'bitcoinAddress'
  // BIP-352. An on-chain send like the one above, for a refund and an exit it is not an address at all.
  | 'silentPaymentAddress'
  | 'sparkAddress'
  | 'lightningAddress'
  | 'lnurlPay'
  | 'lnurlWithdraw'
  // A site's sign-in request (LUD-04), which neither pays nor receives.
  | 'lnurlAuth'
  | 'crossChainAddress'
  | 'other'
  // A destination that names a server the wallet could not read, which says nothing about it.
  | 'unread'
  // Read whole and for another network, which is a fact about the text whatever the connection is.
  | 'wrongNetwork'
  // A name whose read did not answer within NAME_READ_LIMIT_MS, which says nothing about the name.
  | 'timedOut'
  // A BIP-353 name whose record lists a BOLT12 offer and nothing else this SDK pays.
  | 'offerOnly'
  // A BIP-353 name whose record lists nothing this SDK pays, an offer neither.
  | 'nameUnpayable'
  // A BIP-353 record the SDK found and could not read as a payment request.
  | 'nameUnverified'

function kindOfTag(tag: string): SparkDestinationKind {
  switch (tag) {
    case 'Bolt11Invoice':
      return 'bolt11'
    case 'BitcoinAddress':
      return 'bitcoinAddress'
    case 'SilentPaymentAddress':
      return 'silentPaymentAddress'
    case 'SparkAddress':
    case 'SparkInvoice':
      return 'sparkAddress'
    case 'LightningAddress':
      return 'lightningAddress'
    case 'LnurlPay':
      return 'lnurlPay'
    case 'LnurlWithdraw':
      return 'lnurlWithdraw'
    case 'LnurlAuth':
      return 'lnurlAuth'
    case 'CrossChainAddress':
      return 'crossChainAddress'
    default:
      return 'other'
  }
}

const silentPaymentDetails = (parsed: { inner?: unknown }): BitcoinAddressDetails =>
  (parsed.inner as readonly [BitcoinAddressDetails])[0]

// `parse` takes a tsp1 or sprt1 address on any wallet and names its network, and the send refuses it
// only at prepare, so this refuses it first, as the exit does for a Bitcoin address.
function kindOfInput(parsed: { tag: string; inner?: unknown }): SparkDestinationKind {
  if (parsed.tag === 'SilentPaymentAddress' && silentPaymentDetails(parsed).network !== BitcoinNetwork.Bitcoin) {
    return 'wrongNetwork'
  }
  return kindOfTag(parsed.tag)
}

// An LNURL whose server stayed silent comes back as an InvalidInput, with only its words to tell it
// from text that is no destination. An answer cut mid-body, or a failure the SDK files under Other,
// says as little (ServiceConnectivityError). A server that answered badly has spoken, so it stays
// `other`. A lightning address gives no such words, since the SDK drops the reason
// (probeLightningAddress).
const LNURL_UNREAD = /error calling lnurl endpoint: (?:timeout|request|connect|body|other) error/

// A BIP-353 record that is found and does not read as a BIP-21 URI fails the whole parse with the
// SDK's Display of ParseError::Bip21Error (input/error.rs). Only a record that answered says this, so
// it is a fact about the name. A missing record, a DNSSEC proof that failed and a DNS server out of
// reach all end in the same "invalid input" (parse_bip_353 answers None for each).
const BIP353_RECORD_UNREAD = /^bip-21 error: /

// A record this device proved and the SDK could not read as a payment request, which is a fact about
// the name whatever the connection is.
class NameRecordUnread extends Error {
  constructor() {
    super('name record unread')
    this.name = 'NameRecordUnread'
  }
}

function kindOfRefusal(cause: unknown, input: string): SparkDestinationKind {
  if (cause instanceof SparkNameReadTimeout) {
    return 'timedOut'
  }
  if (cause instanceof NameRecordUnread) {
    return 'nameUnverified'
  }
  const words = sdkWords(cause)
  if (readsAsName(input) && BIP353_RECORD_UNREAD.test(words)) {
    return 'nameUnverified'
  }
  return LNURL_UNREAD.test(words) ? 'unread' : 'other'
}

// A name is read in two parts. First its BIP-353 record, proved on the device within NAME_DNS_LIMIT_MS
// (bip353.ts), and the SDK's parse of exactly the text proved, which reads offline. A live invoice
// there pays before the lightning address is asked. Otherwise the SDK parses the name itself, which
// asks the lightning address at its domain first, waiting up to 60 s, and only when that answers
// nothing reads the record again, through its own DNSSEC proof over plain TCP to 1.1.1.1 with no time
// limit (parse_core and parse_bip_353, input/parser/mod.rs at 0.32.0). That parse never starts before
// the record's read ends, and what the record offers after the lightning address still pays when the
// parse fails or runs past NAME_READ_LIMIT_MS. A record that is absent or not proved is never read:
// the SDK is handed the name, as every read was before the device proved records.
//
// The reads of one name are kept together for NAME_READ_KEPT_MS, or less when a proved record's chain
// allows less: Classify, the review and the LNURL step each ask, and the name costs one proof, one
// LNURL request and one SDK proof. Which leg pays is chosen on each ask, since an invoice runs out. A
// read past NAME_READ_LIMIT_MS counts as unread for the one who asked and keeps running for the next
// ask; a parse of the name that fails is never kept, so the next ask reads again. Other text parses
// offline, or as a URL whose answer is a handle.
const NAME_READ_LIMIT_MS = 10_000
const NAME_READ_KEPT_MS = 60_000
// Every text typed with an @ that can be an address is a read, so the kept ones are capped. Send asks
// at most once per typing pause (400 ms), which holds at most 25 reads awaited within NAME_READ_LIMIT_MS.
const NAME_READS_KEPT_MAX = 32

// The name and the SDK's parse of the record proved for it, null when the SDK does not read the record
// as a BIP-21. `until` is when the record stops being usable, by the cache limit of its chain or its
// proof's window, which binds every ask, the one that waited longest included.
type ProvedName = { name: string; parsed: InputType | null; until: number }

// `until` is when the read stops being kept. `name` is the SDK's parse of the name, started on the
// first ask that needs it. `waiting` counts the asks still awaiting the read, each for at most
// NAME_READ_LIMIT_MS.
type NameRead = {
  sdk: BreezSdkInterface
  at: number
  until: number
  proved: Promise<ProvedName | null>
  name: Promise<InputType> | null
  waiting: number
}
const nameReads = new Map<string, NameRead>()

// Jest keeps one module and one SDK double across a file's cases, so a case starts with no read kept.
export function __forgetNameReadsForTests(): void {
  nameReads.clear()
}

export function __nameReadsKeptForTests(): number {
  return nameReads.size
}

// Room for one more kept read, made on each new read. A read past its time that nobody awaits goes,
// since the next ask would read again anyway, then the oldest that nobody awaits. A read someone
// awaits stays, or the next ask for its text would start a second parse, so with every kept read
// awaited there is no room and the new read answers its own ask unkept.
function roomForNameRead(now: number): boolean {
  for (const [text, kept] of nameReads) {
    if (kept.waiting === 0 && now >= kept.until) {
      nameReads.delete(text)
    }
  }
  for (const [text, kept] of nameReads) {
    if (nameReads.size < NAME_READS_KEPT_MAX) {
      break
    }
    if (kept.waiting === 0) {
      nameReads.delete(text)
    }
  }
  return nameReads.size < NAME_READS_KEPT_MAX
}

function readsAsName(input: string): boolean {
  return input.includes('@') && !isBitcoinUri(input) && couldBeAddress(input)
}

// What a destination reads as. `recordOf` names the name whose record this device proved when `parsed`
// is the SDK's parse of that record, which carries no name of its own (parse_bip_21 sets none).
type DestinationRead = { parsed: InputType; recordOf?: string }

async function proveRecord(sdk: BreezSdkInterface, input: string, read: NameRead): Promise<ProvedName | null> {
  if (!bip353DnsFirst()) {
    return null
  }
  const record = await proveName(input)
  if (!record) {
    return null
  }
  // BIP-353 keeps a record no longer than the lowest TTL in its chain, nor past its proof's window.
  const until = Math.min(read.until, read.at + record.maxCacheTtl * 1000, record.expires * 1000)
  read.until = until
  try {
    const parsed = await sdk.parse(record.uri)
    return { name: input, parsed: parsed.tag === 'Bip21' ? parsed : null, until }
  } catch (cause) {
    // Only the SDK's refusal of the text as a BIP-21 is a fact about the record. Any other failure, an
    // SDK torn down mid read among them, says nothing of it, so the name is read as with no record.
    return BIP353_RECORD_UNREAD.test(sdkWords(cause)) ? { name: input, parsed: null, until } : null
  }
}

function keptNameRead(sdk: BreezSdkInterface, input: string): NameRead {
  const now = Date.now()
  const kept = nameReads.get(input)
  if (kept && kept.sdk === sdk && now < kept.until) {
    return kept
  }
  nameReads.delete(input)
  const read: NameRead = {
    sdk,
    at: now,
    until: now + NAME_READ_KEPT_MS,
    proved: Promise.resolve(null),
    name: null,
    waiting: 0,
  }
  read.proved = proveRecord(sdk, input, read)
  if (roomForNameRead(now)) {
    nameReads.set(input, read)
  }
  return read
}

function parseOfName(read: NameRead, input: string): Promise<InputType> {
  if (!read.name) {
    const parse = read.sdk.parse(input)
    read.name = parse
    parse.catch(() => {
      if (nameReads.get(input) === read) {
        nameReads.delete(input)
      }
    })
  }
  return read.name
}

// After the lightning address, a proved record still pays with what it offers, and one the SDK could not
// read refuses the name in its own words. Without one, the parse's own failure stands.
function recordAfterLnurl(proved: ProvedName | null, cause: unknown): DestinationRead {
  if (!proved) {
    throw cause
  }
  if (!proved.parsed) {
    throw new NameRecordUnread()
  }
  return { parsed: proved.parsed, recordOf: proved.name }
}

async function readName(sdk: BreezSdkInterface, input: string): Promise<DestinationRead> {
  const deadline = Date.now() + NAME_READ_LIMIT_MS
  const read = keptNameRead(sdk, input)
  read.waiting += 1
  try {
    const answered = await answerWithin(read.proved, deadline - Date.now())
    // Read at each use, since the name's own read can outlast the record's limit.
    const usable = () => (answered && Date.now() < answered.until ? answered : null)
    const proved = usable()
    if (proved?.parsed && liveBolt11Of(bip21DetailsOf(proved.parsed).paymentMethods)) {
      return { parsed: proved.parsed, recordOf: proved.name }
    }
    let answer: InputType | null
    try {
      answer = await answerWithin(parseOfName(read, input), deadline - Date.now())
    } catch (cause) {
      return recordAfterLnurl(usable(), cause)
    }
    return answer === null ? recordAfterLnurl(usable(), new SparkNameReadTimeout()) : { parsed: answer }
  } finally {
    read.waiting -= 1
  }
}

async function parseDestination(destination: string): Promise<DestinationRead> {
  const sdk = requireSdk()
  const input = paymentInput(destination)
  if (!readsAsName(input)) {
    return { parsed: await sdk.parse(input) }
  }
  return readName(sdk, input)
}

// The leg Send would pay for what a destination reads as, or null for a kind that is no BIP-21. Any
// `bitcoin:` text parses as Bip21, an address alone included, and so does a name's record, so the kind
// of one is the kind of the leg Send would pay, and a code the scanner hands on is the one Send pays.
function legOfRead(read: DestinationRead, input: string): SparkDestinationInfo | null {
  const { parsed, recordOf } = read
  if (parsed.tag !== 'Bip21') {
    return null
  }
  if (recordOf !== undefined) {
    return recordLeg(parsed, () => recordOf)
  }
  return readsAsName(input) ? recordLeg(parsed, bip353NameOf) : bip21Leg(parsed)
}

export async function sparkClassify(destination: string): Promise<SparkDestinationKind> {
  try {
    const read = await parseDestination(destination)
    return legOfRead(read, paymentInput(destination))?.kind ?? kindOfInput(read.parsed)
  } catch (cause) {
    return kindOfRefusal(cause, paymentInput(destination))
  }
}

// --- Cross-chain sends (sats -> USDC/USDT on Solana / Tron / an EVM chain) ---
// Voltz never touches the funds and takes no cut, as the SDK talks to the provider and the device signs.

// One address usually resolves to several routes, since an EVM address exists on every EVM chain.
export type SparkCrossChainRoute = {
  /** Opaque id, scoped to its address so a stale one fails to resolve instead of paying the wrong payee. */
  id: string
  chain: string
  asset: string
  decimals: number
  provider: 'orchestra' | 'boltz'
  /** The Spark assets the route takes, USDB by its identifier and never by a name. */
  accepts: { btc: boolean; usdb: boolean }
  /** The token's contract on its chain. Absent for a coin native to it. */
  contractAddress?: string
  // Bounds for a send funded with sats, as the route publishes them. A route may enforce tighter ones
  // at prepare, so these only spare a quote that is bound to be refused.
  minSat?: number
  maxSat?: number
  minUsdCents?: number
  maxUsdCents?: number
  // The same for a send funded with USDB, in dollars. Its own bounds, never the sats ones. USDB's
  // six places fit a double, which the sheet's dollar figures are.
  usdbMin?: number
  usdbMax?: number
}

// Routes kept behind their id so preparing needs neither a re-parse nor raw SDK types on screen.
const crossChainRoutes = new Map<string, { address: string; pair: CrossChainRoutePair }>()

// The SDK tells routes apart by chain, asset and contract, and two contracts of one asset are two
// tokens, so the id holds what the SDK's key holds.
function crossChainRouteId(address: string, pair: CrossChainRoutePair): string {
  return `${address}|${pair.chain}|${pair.asset}|${pair.contractAddress ?? ''}|${pair.provider}`
}

const toNumber = (v: bigint | undefined) => (v === undefined ? undefined : Number(v))
const usdbDollars = (v: bigint | undefined) =>
  v === undefined ? undefined : Number(formatBaseUnitsExact(v, USDB.decimals))

function acceptsUsdb(a: CrossChainAcceptedAsset): boolean {
  return a.asset.tag === SparkAsset_Tags.Token && a.asset.inner.tokenIdentifier === USDB.identifier
}

// CrossChainProvider is a numeric enum where Orchestra is 0 and Boltz the only non-zero value.
const providerOf = (pair: CrossChainRoutePair): SparkCrossChainRoute['provider'] =>
  pair.provider === 0 ? 'orchestra' : 'boltz'

function toRoute(address: string, pair: CrossChainRoutePair): SparkCrossChainRoute {
  // Bounds are per Spark asset paid in.
  const bitcoin = pair.acceptedAssets.find(a => a.asset.tag === SparkAsset_Tags.Bitcoin)
  const usdb = pair.acceptedAssets.find(acceptsUsdb)
  const limits = bitcoin?.limits
  const usdbBounds = receiveBounds(usdb?.limits, USDB.decimals)
  return {
    id: crossChainRouteId(address, pair),
    chain: pair.chain,
    asset: pair.asset,
    decimals: pair.decimals,
    provider: providerOf(pair),
    accepts: { btc: bitcoin !== undefined, usdb: usdb !== undefined },
    contractAddress: pair.contractAddress || undefined,
    minSat: toNumber(limits?.minAmount),
    maxSat: toNumber(limits?.maxAmount),
    minUsdCents: toNumber(limits?.minUsdCents),
    maxUsdCents: toNumber(limits?.maxUsdCents),
    usdbMin: usdbDollars(usdbBounds.min),
    usdbMax: usdbDollars(usdbBounds.max),
  }
}

// The assets a send goes out in. At 0.32.0 the SDK lists only dollar stables (`list_routes` keeps
// `is_usd_stable_asset`, cross_chain/mod.rs), but its quote for any other asset puts the provider's
// fee inside `amountIn` and answers a `feeAmount` of 0 that the review would state as the delivery
// fee (`send_prepared`, orchestra/mod.rs), so the app keeps its own list in case the SDK's widens.
// A route left out here is never kept, so it cannot be prepared either.
const SEND_ASSETS = new Set(['USDC', 'USDT', 'USDT0'])

async function loadCrossChainRoutes(
  details: CrossChainAddressDetails,
): Promise<SparkCrossChainRoute[]> {
  const pairs = await requireSdk().getCrossChainRoutes(
    // Unset lists the routes paid from the Spark balance, which is the balance the send spends.
    new CrossChainRouteFilter.Send({ addressDetails: details, deliveryMethod: undefined }),
  )
  const routes: SparkCrossChainRoute[] = []
  for (const pair of pairs) {
    // Wire symbols carry no fixed case, and the SDK compares them ignoring it.
    if (!SEND_ASSETS.has(pair.asset.toUpperCase())) {
      continue
    }
    crossChainRoutes.set(crossChainRouteId(details.address, pair), { address: details.address, pair })
    routes.push(toRoute(details.address, pair))
  }
  return routes
}

export type SparkDestinationInfo = {
  kind: SparkDestinationKind
  /** Payable string picked out of a unified BIP21 URI. The screen prepares this, not the raw input. */
  resolved?: string
  /** The token a Spark invoice bills in. Absent means it bills in Bitcoin. */
  tokenIdentifier?: string
  /** Amount a Spark invoice embeds. Already part of `resolved`, so never pass it to prepare again. */
  amount?: number
  /** BIP21 amount for a leg whose own string embeds none. External to `resolved`, so it must be passed
   *  to prepare and the amount sheet skipped. */
  requestedAmount?: number
  /** A unified URI's Lightning invoice ran out and `resolved` is the on-chain leg beside it, which is
   *  slower and may belong to the request that expired, so the screen pays it only when asked to. */
  expiredInvoice?: true
  /** The BIP-353 name the chosen leg came from, as typed. Set only when its record was proved: by the
   *  SDK, read from that leg's own source, or on the device, carried beside the record's parse. */
  bip353Name?: string
  /** A BIP-353 record that also lists a BOLT12 offer, which this SDK cannot pay, beside the on-chain
   *  leg chosen, so the review says why the payment goes on-chain. */
  skippedOffer?: true
  /** The leg is the Spark address of a name's record, chosen since neither an invoice nor the lightning
   *  address pays, whatever else the record lists, so the review says the receiver will see this
   *  wallet's Spark address. */
  paysRecordSpark?: true
  routes?: SparkCrossChainRoute[]
}

// The source the SDK wrote on a payment method of a BIP-21, where a BIP-353 name is kept
// (PaymentRequestSource). An invoice and an offer keep it one level down.
function sourceOf(method: { tag: string; inner?: unknown }): PaymentRequestSource | undefined {
  const details = (method.inner as readonly [Record<string, unknown>] | undefined)?.[0]
  if (!details) {
    return undefined
  }
  const nested = method.tag === 'Bolt11Invoice' ? details.invoice : method.tag === 'Bolt12Offer' ? details.offer : details
  return (nested as { source?: PaymentRequestSource } | undefined)?.source
}

function bip353NameOf(method: { tag: string; inner?: unknown } | undefined): string | undefined {
  const name = method ? sourceOf(method)?.bip353Address : undefined
  return name ? name : undefined
}

const bip21DetailsOf = (parsed: { inner?: unknown }): Bip21Details => (parsed.inner as readonly [Bip21Details])[0]

type Method = { tag: string; inner?: unknown }

function onMainnet(method: Method): boolean {
  const details = (method.inner as readonly [{ network?: BitcoinNetwork }] | undefined)?.[0]
  return details?.network === BitcoinNetwork.Bitcoin
}

// A mainnet invoice that has not run out.
function liveBolt11Of(methods: readonly Method[]): Bolt11InvoiceDetails | undefined {
  for (const method of methods) {
    if (method.tag !== 'Bolt11Invoice' || !onMainnet(method)) {
      continue
    }
    const invoice = (method.inner as readonly [Bolt11InvoiceDetails])[0]
    if (Date.now() < (Number(invoice.timestamp) + Number(invoice.expiry)) * 1000) {
      return invoice
    }
  }
  return undefined
}

// A name's record pays by the first of these it lists on mainnet: a live invoice, the lightning address
// (asked apart, between the two, by readName), the Spark address, a silent payment address, an address
// on-chain. Paying by Spark hands the receiver this wallet's Spark identity, so it comes after both
// Lightning legs. A Spark invoice is passed over, since what it bills a static record cannot carry,
// an offer since this SDK has no BOLT12 send (0.32.0), and an invoice that ran out in silence, since
// the warning that one expired is for someone who pasted it. `nameOf` says whose record a leg is of.
function recordLeg(parsed: { inner?: unknown }, nameOf: (method: Method) => string | undefined): SparkDestinationInfo {
  const details = bip21DetailsOf(parsed)
  const methods = details.paymentMethods
  const amount = details.amountSat === undefined ? undefined : Number(details.amountSat)
  const named = (method: Method) => {
    const bip353Name = nameOf(method)
    return bip353Name ? { bip353Name } : {}
  }

  const bolt11 = liveBolt11Of(methods)
  if (bolt11) {
    const method = methods.find(m => m.tag === 'Bolt11Invoice' && (m.inner as readonly [Bolt11InvoiceDetails])[0] === bolt11)
    return { kind: 'bolt11', resolved: bolt11.invoice.bolt11, ...(method ? named(method) : {}) }
  }

  const spark = methods.find(m => m.tag === 'SparkAddress' && onMainnet(m))
  if (spark) {
    return {
      kind: 'sparkAddress',
      // Bech32m is one case, so an address in capitals is taken in lower case, as from a QR code.
      resolved: (spark.inner as readonly [SparkAddressDetails])[0].address.toLowerCase(),
      requestedAmount: amount,
      ...named(spark),
      paysRecordSpark: true,
    }
  }

  const silent = methods.find(m => m.tag === 'SilentPaymentAddress' && onMainnet(m))
  const onchain = silent ?? methods.find(m => m.tag === 'BitcoinAddress' && onMainnet(m))
  const offer = methods.find(m => m.tag === 'Bolt12Offer')
  if (onchain) {
    const name = named(onchain)
    const skipped = offer && name.bip353Name ? { skippedOffer: true as const } : {}
    return {
      kind: onchain === silent ? 'silentPaymentAddress' : 'bitcoinAddress',
      resolved: (onchain.inner as readonly [BitcoinAddressDetails])[0].address,
      requestedAmount: amount,
      ...name,
      ...skipped,
    }
  }
  const nameOfRecord = methods.map(nameOf).find(Boolean)
  if (nameOfRecord && offer) {
    return { kind: 'offerOnly', bip353Name: nameOfRecord }
  }
  const foreign = methods.some(m => m.tag !== 'Bolt12Offer' && m.tag !== 'SparkInvoice' && !onMainnet(m))
  if (foreign) {
    return { kind: 'wrongNetwork' }
  }
  return nameOfRecord ? { kind: 'nameUnpayable', bip353Name: nameOfRecord } : { kind: 'other' }
}

// A unified BIP-21 carries several rails. They are tried cheapest and most instant first, Spark before a
// still-valid bolt11, bolt11 before the on-chain address. A BIP-353 record is one of these, and its
// name travels with the leg chosen, read from that leg's source. A BOLT12 offer is never chosen, since
// this SDK has no BOLT12 send (0.32.0).
function bip21Leg(parsed: { inner?: unknown }): SparkDestinationInfo {
  const details = (parsed.inner as readonly [Bip21Details])[0]
  const amount = details.amountSat === undefined ? undefined : Number(details.amountSat)
  const methods = details.paymentMethods
  const offer = methods.find(m => m.tag === 'Bolt12Offer')
  const named = (method: { tag: string; inner?: unknown } | undefined) => {
    const bip353Name = bip353NameOf(method)
    return bip353Name ? { bip353Name } : {}
  }

  // The Spark leg is read from the raw URI, so it wins whatever the SDK lists beside it. A BIP-21 key
  // matches in any case, as the SDK's parser matches it (input/parser/mod.rs, parse_bip_21), and a
  // Spark address is bech32m, which is one case, so an all-caps QR's address is taken in lower case.
  const sparkParam = details.uri.match(/[?&]spark=([^&]+)/i)
  if (sparkParam) {
    const spark = methods.find(m => m.tag === 'SparkAddress' || m.tag === 'SparkInvoice')
    return {
      kind: 'sparkAddress',
      resolved: sparkParam[1].toLowerCase(),
      requestedAmount: amount,
      ...named(spark),
    }
  }

  // An expired bolt11 never shadows a still-payable on-chain leg in a stale link, and the leg carries
  // the expiry, since its address may belong to the same request and settle it only late.
  const bolt11 = details.paymentMethods.find(m => m.tag === 'Bolt11Invoice')
  let expired = false
  if (bolt11) {
    const inv = (bolt11.inner as readonly [Bolt11InvoiceDetails])[0]
    const expiresAtMs = (Number(inv.timestamp) + Number(inv.expiry)) * 1000
    if (Date.now() < expiresAtMs) {
      return { kind: 'bolt11', resolved: inv.invoice.bolt11, ...named(bolt11) }
    }
    expired = true
  }
  const ranOut = expired ? { expiredInvoice: true as const } : {}

  // The plain address beside it is the fallback for a wallet that cannot pay this one.
  const silent = details.paymentMethods.find(
    m => m.tag === 'SilentPaymentAddress' && kindOfInput(m) === 'silentPaymentAddress',
  )
  const onchain = silent ?? details.paymentMethods.find(m => m.tag === 'BitcoinAddress')
  if (onchain) {
    const name = named(onchain)
    // An offer beside the address of a name would be paid over Lightning by a wallet with BOLT12, so
    // the review says why this one goes on-chain.
    const skipped = offer && name.bip353Name ? { skippedOffer: true as const } : {}
    return {
      kind: onchain === silent ? 'silentPaymentAddress' : 'bitcoinAddress',
      resolved:
        onchain === silent
          ? silentPaymentDetails(silent).address
          : (onchain.inner as readonly [BitcoinAddressDetails])[0].address,
      requestedAmount: amount,
      ...ranOut,
      ...name,
      ...skipped,
    }
  }
  // Nothing left to pay. A name says why in its own words: its record is real, the SDK proved it.
  const nameOfRecord = methods.map(m => bip353NameOf(m)).find(Boolean)
  if (nameOfRecord && offer) {
    return { kind: 'offerOnly', bip353Name: nameOfRecord }
  }
  const foreign = details.paymentMethods.some(m => m.tag === 'SilentPaymentAddress')
  if (foreign) {
    return { kind: 'wrongNetwork' }
  }
  return nameOfRecord ? { kind: 'nameUnpayable', bip353Name: nameOfRecord } : { kind: 'other' }
}

export async function sparkInspectDestination(destination: string): Promise<SparkDestinationInfo> {
  let read
  try {
    read = await parseDestination(destination)
  } catch (cause) {
    return { kind: kindOfRefusal(cause, paymentInput(destination)) }
  }
  const leg = legOfRead(read, paymentInput(destination))
  if (leg) {
    return leg
  }
  const { parsed } = read
  const kind = kindOfInput(parsed)
  if (parsed.tag === 'SilentPaymentAddress' && kind === 'silentPaymentAddress') {
    // The SDK's lowercase form, since a QR code carries these in capitals and the review groups them.
    return { kind, resolved: silentPaymentDetails(parsed).address }
  }
  if (parsed.tag === 'SparkInvoice') {
    // The SDK rejects a send whose tokenIdentifier disagrees with the invoice, so the asset comes from here.
    const details = (parsed.inner as readonly [SparkInvoiceDetails])[0]
    return {
      kind,
      tokenIdentifier: details.tokenIdentifier ?? undefined,
      amount: details.amount === undefined ? undefined : Number(details.amount),
    }
  }
  if (parsed.tag === 'CrossChainAddress') {
    const details = (parsed.inner as [CrossChainAddressDetails])[0]
    // A parseable address with no route is still cross-chain, so a failed lookup must not change the kind.
    const routes = await loadCrossChainRoutes(details).catch(() => [] as SparkCrossChainRoute[])
    return { kind, routes }
  }
  return { kind }
}

// Prepared sends kept behind an opaque handle, so only display fields cross to the screens.
const preparedSends = new Map<string, PrepareSendPaymentResponse>()
let sendHandleSeq = 0

// An on-chain withdrawal pays two legs from the SDK quote, the L1 miner fee (l1BroadcastFeeSat) and
// the Spark operator's cooperative exit fee (userFeeSat). Voltz adds nothing to either.
export type SparkOnchainFeeTier = { minerSat: number; sparkSat: number; totalSat: number }
export type SparkOnchainFees = {
  fast: SparkOnchainFeeTier
  medium: SparkOnchainFeeTier
  slow: SparkOnchainFeeTier
  /** The SDK estimated rather than quoted: the wallet holds no bitcoin and a token conversion will
   *  fund the send. The provider quotes nothing against zero leaves. The send refreshes the quote
   *  itself and never pays more than the tier shown, stepping down in speed if the rate rose. */
  estimate: boolean
}
export type OnchainSpeed = 'fast' | 'medium' | 'slow'

export type SparkSendQuote = {
  handle: string
  /** Amount leaving, in sats or in the token's base units when tokenIdentifier is set. */
  amount: number
  /** `amount` as the SDK gave it when tokenIdentifier is set, since a double drops a token's digits
   *  past about 15 and a figure drawn from it can differ from what is signed. */
  amountBase?: bigint
  /** Sender-paid fee in the same unit as `amount`. Undefined on-chain, where onchainFees is tiered. */
  fee: number | undefined
  onchainFees?: SparkOnchainFees
  description?: string
  /** Set when the send moves a Spark token. Absent means a Bitcoin send. */
  tokenIdentifier?: string
  /** `amount` is everything that leaves, fees inside it, so nothing is added on top. */
  feesIncluded?: boolean
  /** What reaches the recipient of a send with fees included, in the unit of `amount`. Undefined
   *  on-chain, where it follows the speed: see sendReceives in sendAll.ts. */
  receives?: number
  /** The fee if this invoice is paid over Spark instead of Lightning. `fee` stays the Lightning one,
   *  since the route is chosen at confirm: see routedQuote in sendAll.ts. */
  sparkRouteFeeSat?: number
  /** Present when the SDK funds a Bitcoin send by converting a token first, which stable balance does
   *  on its own. `amount` stays the sats leaving, so a balance check must read conversion.amountIn. */
  conversion?: SparkSendConversion
  /** A Lightning payment the person chose to fund from USDB, sized in sats: the recipient's figure is
   *  exact and the USDB the sale takes is an estimate, since the SDK quotes it again at send. */
  fromDollars?: true
}

/** The token leg of a Bitcoin send funded by a token (stable balance). */
export type SparkSendConversion = {
  tokenIdentifier: string
  /** Token base units leaving the wallet. */
  amountIn: number
  /** Sats the conversion produces, or at least produces when `expectedOut` is set. */
  amountOut: number
  /** What the provider is expected to give when `amountOut` is the floor of an exact input. */
  expectedOut?: number
  /** Conversion fee, in the token's base units, since the SDK denominates it on the input side. */
  fee: number
  /** Set when the send will size the conversion for another sats figure than this estimate did, so
   *  `amountIn` is near what converts rather than what converts: see routedQuote in sendAll.ts. */
  approximate?: boolean
  /** Why the SDK sold more than the payment needs: the conversion minimum, or the whole balance since
   *  what would remain is under that minimum. The surplus stays in the wallet as sats. */
  adjustment?: 'flooredToMin' | 'wholeBalance'
}

// Both prepare responses carry the same estimate, so the mapping is shared rather than duplicated:
// paying a lightning address out of a dollar balance is the same conversion as any other send.
function sendConversionOf(
  prepared: { conversionEstimate?: ConversionEstimate },
  exactInput = false,
  resized = false,
): SparkSendConversion | undefined {
  const est = prepared.conversionEstimate
  if (!est) {
    return undefined
  }
  const conversionType = est.options.conversionType
  // Only a token -> BTC leg is spendable from the token, FromBitcoin being the opposite direction.
  if (conversionType.tag !== ConversionType_Tags.ToBitcoin) {
    return undefined
  }
  return {
    tokenIdentifier: conversionType.inner.fromTokenIdentifier,
    amountIn: Number(est.amountIn),
    amountOut: Number(est.amountOut),
    ...(exactInput ? { expectedOut: expectedOfFloor(est.amountOut) } : {}),
    fee: Number(est.fee),
    ...(resized ? { approximate: true } : {}),
    ...(est.amountAdjustment === AmountAdjustmentReason.FlooredToMinLimit
      ? { adjustment: 'flooredToMin' as const }
      : est.amountAdjustment === AmountAdjustmentReason.IncreasedToAvoidDust
      ? { adjustment: 'wholeBalance' as const }
      : {}),
  }
}

// Prepared answers of a Lightning payment funded from USDB at the person's choice. Held by identity, so
// the confirm knows the source without trusting anything the screen hands back.
const dollarSourced = new WeakSet<object>()

// A token batch under way spends the same USDB through its own record, and a sale started beside it
// could take what the batch counted on. Checked before street protection, so a refusal notes nothing
// and keeps the handle.
function refuseDollarSendDuringBatch(prepared: object | undefined): void {
  if (prepared && dollarSourced.has(prepared) && connectedWalletId !== null && batchSendUnderWay(connectedWalletId)) {
    throw new BatchInDoubt()
  }
}

// On-chain has no flat fee, its feeQuote being tiered, so it returns undefined and the review picks.
// An invoice is the Lightning fee alone: the SDK pays one route, so the two fees never add up.
function sendFeeSat(method: SendPaymentMethod): number | undefined {
  if ('lightningFeeSats' in method.inner) {
    return Number(method.inner.lightningFeeSats)
  }
  if ('fee' in method.inner) {
    return Number(method.inner.fee)
  }
  return undefined
}

// Present only on an invoice that names a Spark address, which is what makes the route possible.
function sparkRouteFeeOf(method: SendPaymentMethod): number | undefined {
  const fee = 'sparkTransferFeeSats' in method.inner ? method.inner.sparkTransferFeeSats : undefined
  return fee === undefined ? undefined : Number(fee)
}

function onchainFeesOf(method: SendPaymentMethod): SparkOnchainFees | undefined {
  if (!('feeQuote' in method.inner)) {
    return undefined
  }
  const q = method.inner.feeQuote
  const tier = (s: { l1BroadcastFeeSat: bigint; userFeeSat: bigint }): SparkOnchainFeeTier => ({
    minerSat: Number(s.l1BroadcastFeeSat),
    sparkSat: Number(s.userFeeSat),
    totalSat: Number(s.l1BroadcastFeeSat + s.userFeeSat),
  })
  return { fast: tier(q.speedFast), medium: tier(q.speedMedium), slow: tier(q.speedSlow), estimate: q.isEstimate }
}

// Only the Spark methods carry the field, every other rail settling in BTC.
function sendTokenIdentifier(method: SendPaymentMethod): string | undefined {
  return 'tokenIdentifier' in method.inner ? (method.inner.tokenIdentifier ?? undefined) : undefined
}

// A bare bitcoin or spark address has no invoiceDetails, hence no payee memo.
function sendDescription(method: SendPaymentMethod): string | undefined {
  if ('invoiceDetails' in method.inner) {
    return method.inner.invoiceDetails?.description ?? undefined
  }
  return undefined
}

// The recipe for a dollar wallet's whole balance: the full token balance in, fees included, sold to
// bitcoin. With the mode on the SDK adds the sats held and sends what the sale leaves.
function dollarSale(): ConversionOptions {
  return ConversionOptions.create({
    conversionType: new ConversionType.ToBitcoin({ fromTokenIdentifier: USDB.identifier }),
    maxSlippageBps: CONVERT_MAX_SLIPPAGE_BPS,
  })
}

function feesIncludedQuote(
  amount: number,
  fee: number | undefined,
): Pick<SparkSendQuote, 'feesIncluded' | 'receives'> {
  return { feesIncluded: true, ...(fee === undefined ? {} : { receives: amount - fee }) }
}

// Step 1 of a send, which moves nothing. With tokenIdentifier set, amount and fee are that token's
// base units, and only Spark destinations can carry a token. `dollarBalance` asks for a dollar
// wallet's whole balance: `amount` then goes in as USDB base units, and the quote comes back in sats.
// `fromDollars` pays an invoice in sats out of a sale of USDB: the request names no token and keeps
// fees excluded, so the SDK sizes the sale to the sats the payment needs (prepare/bolt11.rs,
// prepare_sats_denominated). A fixed invoice goes with no amount, the invoice naming it.
// A typed token amount comes as a bigint, since a double cannot carry an 18-place figure.
export async function sparkPrepareSend(
  destination: string,
  amount?: number | bigint,
  tokenIdentifier?: string,
  spendAll = false,
  dollarBalance = false,
  fromDollars = false,
): Promise<SparkSendQuote> {
  const dollars = fromDollars && !dollarBalance
  const prepared = await sending(() =>
    requireSdk().prepareSendPayment({
      paymentRequest: new PaymentRequest.Input({ input: paymentInput(destination) }),
      amount: amount === undefined ? undefined : BigInt(amount),
      tokenIdentifier: dollars ? undefined : dollarBalance ? USDB.identifier : tokenIdentifier,
      conversionOptions: dollarBalance || dollars ? dollarSale() : undefined,
      feePolicy: !dollars && (spendAll || dollarBalance) ? FeePolicy.FeesIncluded : undefined,
    }),
  )
  const handle = `spark_send_${++sendHandleSeq}`
  preparedSends.set(handle, prepared)
  if (dollars) {
    dollarSourced.add(prepared)
  }
  const fee = sendFeeSat(prepared.paymentMethod)
  // What the SDK answered is sats on a dollar sale, whatever token went in.
  const sentToken = dollarBalance || dollars
    ? undefined
    : sendTokenIdentifier(prepared.paymentMethod) ?? tokenIdentifier
  return {
    handle,
    amount: Number(prepared.amount),
    ...(sentToken === undefined ? {} : { amountBase: prepared.amount }),
    fee,
    ...(spendAll || dollarBalance ? feesIncludedQuote(Number(prepared.amount), fee) : {}),
    sparkRouteFeeSat: sparkRouteFeeOf(prepared.paymentMethod),
    onchainFees: onchainFeesOf(prepared.paymentMethod),
    description: sendDescription(prepared.paymentMethod),
    tokenIdentifier: sentToken,
    conversion: sendConversionOf(prepared, dollarBalance, dollars),
    ...(dollars ? { fromDollars: true as const } : {}),
  }
}

// Two units meet here. What leaves is in the source's unit, what arrives in the destination asset's.
export type SparkCrossChainQuote = {
  handle: string
  routeId: string
  /** What the answer spends, which names the unit of amountIn and can differ from what was asked. */
  source: CrossChainSource
  /** What leaves, fees inside it: USDB base units with source usdb, otherwise sats. */
  amountIn: number
  feeSat: number
  /** What the recipient gets, in the destination asset's base units. */
  estimatedOut: number
  /** Provider spread + bridge/gas + slippage, in the destination asset's base units. */
  feeAmount: number
  chain: string
  asset: string
  decimals: number
  provider: SparkCrossChainRoute['provider']
  contractAddress?: string
  /** When the quote lapses, RFC3339 from Orchestra and unix seconds from Boltz: see quoteExpiryMs. */
  expiresAt: string
  /** Present when the SDK funds a sats source by converting a token first. amountIn stays in sats. */
  conversion?: SparkSendConversion
}

// What a cross-chain answer spends. Asked in sats the wallet cannot cover, a dollar wallet is answered in
// USDB on a route that takes it (direct_stable_token in prepare/cross_chain.rs, 0.32.0), with every figure
// in USDB's base units, so the answer's own token names the unit and never the request. A token other
// than USDB has no unit the review draws, so its quote is refused rather than drawn as sats.
function crossChainSourceOf(prepared: PrepareSendPaymentResponse): CrossChainSource {
  if (prepared.tokenIdentifier === undefined) {
    return 'sats'
  }
  if (prepared.tokenIdentifier !== USDB.identifier) {
    throw new Error('cross-chain quote in a token the review cannot draw')
  }
  return 'usdb'
}

// Step 2 of a cross-chain send. Confirm goes through sparkConfirmSend like any other prepared send.
// `amount` is in the source's unit. On a route that takes only sats the SDK reads a token's amount in
// the route's own decimals, 12 orders of magnitude off on an 18-decimal route, so a token goes in only
// where the route lists it.
export async function sparkPrepareCrossChainSend(
  routeId: string,
  amount: number,
  source: CrossChainSource,
): Promise<SparkCrossChainQuote> {
  const entry = crossChainRoutes.get(routeId)
  if (!entry) {
    throw new Error('cross-chain route not found')
  }
  if (source === 'usdb' && !entry.pair.acceptedAssets.some(acceptsUsdb)) {
    throw new Error('cross-chain route does not take USDB')
  }
  const prepared = await sending(() =>
    requireSdk().prepareSendPayment({
      paymentRequest: new PaymentRequest.CrossChain({
        address: entry.address,
        route: entry.pair,
        maxSlippageBps: undefined,
        targetOverpayBps: undefined,
      }),
      amount: BigInt(amount),
      tokenIdentifier: source === 'usdb' ? USDB.identifier : undefined,
      conversionOptions: undefined,
      feePolicy: undefined,
    }),
  )
  const spends = crossChainSourceOf(prepared)
  const handle = `spark_xchain_${++sendHandleSeq}`
  preparedSends.set(handle, prepared)
  const method = prepared.paymentMethod
  const inner = 'estimatedOut' in method.inner ? method.inner : undefined
  return {
    handle,
    routeId,
    source: spends,
    amountIn: inner ? Number(inner.amountIn) : Number(prepared.amount),
    feeSat: inner ? Number(inner.sourceTransferFeeSats) : 0,
    estimatedOut: inner ? Number(inner.estimatedOut) : 0,
    feeAmount: inner ? Number(inner.feeAmount) : 0,
    chain: entry.pair.chain,
    asset: entry.pair.asset,
    decimals: entry.pair.decimals,
    provider: providerOf(entry.pair),
    contractAddress: entry.pair.contractAddress || undefined,
    expiresAt: inner ? inner.expiresAt : '',
    conversion: sendConversionOf(prepared),
  }
}

// A quote compared and not chosen, so what it holds goes without a send.
export function sparkDiscardSendQuote(handle: string): void {
  preparedSends.delete(handle)
  lnurlPayPrepared.delete(handle)
}

// --- Cross-chain receives (USDT/USDC paid in on another chain, delivered to this wallet) ---
// The provider (Orchestra) holds the payer's deposit, converts it and pays this wallet's Spark
// address. Voltz is in no leg and adds no fee.

export type SparkReceiveRoute = {
  /** Opaque. Carries the contract, since one chain can list the same asset under two. */
  id: string
  chain: string
  asset: string
  decimals: number
  landing: ReceiveLanding
  /** In the paid asset's base units, since its 18 places can be past a double's reach. */
  min?: bigint
  max?: bigint
}

const receiveRoutes = new Map<string, { pair: CrossChainRoutePair; landing: SparkAsset }>()

// What lands follows the dollar wallet, which is why the list is asked for with it.
export async function sparkListReceiveRoutes(dollarMode: boolean): Promise<SparkReceiveRoute[]> {
  const pairs = await requireSdk().getCrossChainRoutes(
    // Unset lists the routes that land on the Spark balance, which is the balance the list offers.
    new CrossChainRouteFilter.Receive({ contractAddress: undefined, deliveryMethod: undefined }),
  )
  receiveRoutes.clear()
  const routes: SparkReceiveRoute[] = []
  for (const pair of pairs) {
    const btc = pair.acceptedAssets.find(a => a.asset.tag === SparkAsset_Tags.Bitcoin)
    const usdb = pair.acceptedAssets.find(acceptsUsdb)
    const landing = pickReceiveLanding({ btc: btc !== undefined, usdb: usdb !== undefined }, dollarMode)
    if (landing === null) {
      continue
    }
    const id = `receive|${pair.chain}|${pair.asset}|${pair.contractAddress ?? ''}|${pair.provider}`
    receiveRoutes.set(id, {
      pair,
      landing:
        landing === 'usdb'
          ? new SparkAsset.Token({ tokenIdentifier: USDB.identifier })
          : new SparkAsset.Bitcoin(),
    })
    const bounds = receiveBounds((landing === 'usdb' ? usdb : btc)?.limits, pair.decimals)
    routes.push({ id, chain: pair.chain, asset: pair.asset, decimals: pair.decimals, landing, ...bounds })
  }
  return sortRoutes(routes)
}

export type SparkStableReceive = {
  /** The QR payload, an EIP-681 URI on EVM chains and the bare address elsewhere. */
  qr: string
  /** What copying carries, since an exchange withdrawal form takes an address, not a URI. */
  address: string
  /** Exactly what the payer sends, in the paid asset. It covers the provider's fees. */
  sendAmount: string
  chain: string
  asset: string
  landing: ReceiveLanding
  /** What lands after fees, in sats for bitcoin and in dollars for USDB. */
  receiveAmount: number
  /** After this the price is gone; a payment sent later is repriced when it arrives. */
  expiresAtMs: number
}

// `amount` is the display amount the wallet receives (the SDK's default FeesExcluded), in the paid
// asset. Each call mints a single-use deposit address, so a quote is never reused.
export async function sparkReceiveStable(routeId: string, amount: string): Promise<SparkStableReceive> {
  const entry = receiveRoutes.get(routeId)
  if (!entry) {
    throw new Error('cross-chain receive route not found')
  }
  const base = toBaseUnitsExact(amount, entry.pair.decimals)
  if (base === null) {
    throw new Error('invalid amount')
  }
  const res = await (await receiverFreeOfExit()).receivePayment({
    paymentMethod: new ReceivePaymentMethod.CrossChain({
      route: entry.pair,
      amount: base,
      destination: entry.landing,
      feeMode: undefined,
      maxSlippageBps: undefined,
      targetOverpayBps: undefined,
      // No refund address, as before 0.28.6: the receiver cannot know the payer's address on the other chain.
      refundAddress: undefined,
    }),
  })
  const info = res.crossChainInfo
  if (!info) {
    throw new Error('cross-chain receive returned no deposit')
  }
  const usdb = entry.landing.tag === SparkAsset_Tags.Token
  return {
    qr: res.paymentRequest,
    address: info.depositAddress,
    sendAmount: formatBaseUnitsExact(info.depositAmount, entry.pair.decimals),
    chain: entry.pair.chain,
    asset: entry.pair.asset,
    landing: usdb ? 'usdb' : 'btc',
    receiveAmount: usdb
      ? Number(formatBaseUnitsExact(info.expectedReceivedAmount, USDB.decimals))
      : Number(info.expectedReceivedAmount),
    expiresAtMs: Number(info.expiresAt) * 1000,
  }
}

export type SparkSendStatus = 'complete' | 'pending' | 'failed'

function toSendStatus(status: PaymentStatus): SparkSendStatus {
  if (status === PaymentStatus.Failed) {
    return 'failed'
  }
  if (status === PaymentStatus.Pending) {
    return 'pending'
  }
  return 'complete'
}

// The send a confirm just left pending, for sparkFollowSend to name by its handle. The confirms keep
// answering a bare status, which is all the callers that never follow want. One slot, since a follow
// comes right after its own confirm, and a confirm that overwrites it only leaves that follow reading
// pending, which is what the send was.
let unsettledSend: { handle: string; paymentId: string } | null = null

// The rail each recent confirm's record went over, by its handle, for the screen that shows the send.
// The quote's kind does not say it, since an invoice can be paid over Spark. Bounded, because a handle
// is read once, right after its confirm answers.
const sentRails = new Map<string, NoticeRail>()
const SENT_RAILS_KEPT = 8

export function sparkSentRail(handle: string): NoticeRail | undefined {
  return sentRails.get(handle)
}

// A send left pending also goes to the wallet's record, which follows it to its end however late.
function sentStatus(handle: string, payment: Payment, walletId: string | null): SparkSendStatus {
  const status = toSendStatus(payment.status)
  const rail = detailMethod(payment)
  sentRails.delete(handle)
  if (rail) {
    sentRails.set(handle, rail)
    if (sentRails.size > SENT_RAILS_KEPT) {
      sentRails.delete(sentRails.keys().next().value as string)
    }
  }
  if (status === 'pending') {
    unsettledSend = { handle, paymentId: payment.id }
    if (walletId !== null) {
      notePendingSend(walletId, payment.id).catch(() => undefined)
    }
  }
  return status
}

const ONCHAIN_SPEED = {
  fast: OnchainConfirmationSpeed.Fast,
  medium: OnchainConfirmationSpeed.Medium,
  slow: OnchainConfirmationSpeed.Slow,
} as const

// Step 2 of a send, signed on device and consuming the handle. onchainSpeed applies only on-chain,
// Lightning and Spark having no fee tiers.
// `idempotencyKey` names the payment for the SDK: re-using one returns the first payment instead of
// making a second, and the key becomes the payment's id. A charge carries the name the gateway
// minted. Send carries one drawn for its prepared request (sendKey.ts) through
// sparkConfirmSendHeld, which keeps that request for Try again if the send throws.
//
// Shape-checked here rather than trusted, since the SDK documents that the key must be a valid UUID
// and a malformed one would fail a send on the money path. Anything else falls back to undefined,
// which sends without a key.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// An invoice's send always names its route. With no options the SDK takes the route from
// `preferSparkOverLightning` in its config (payments/send/bolt11.rs), which no quote priced, so the
// route the review priced is the one asked for, and anything that passes no preference asks for
// Lightning. A charge of ours passes false on purpose: the gateway and the treasury settle it by its
// invoice's payment hash, and a Spark transfer carries none. A timeout left unset is what the SDK
// does with no options.
function sendOptionsFor(
  prepared: PrepareSendPaymentResponse,
  onchainSpeed: OnchainSpeed | undefined,
  preferSpark: boolean,
): SendPaymentOptions | undefined {
  if (prepared.paymentMethod.tag === SendPaymentMethod_Tags.Bolt11Invoice) {
    return new SendPaymentOptions.Bolt11Invoice({ preferSpark, completionTimeoutSecs: undefined })
  }
  if (onchainSpeed) {
    return new SendPaymentOptions.BitcoinAddress({ confirmationSpeed: ONCHAIN_SPEED[onchainSpeed] })
  }
  return undefined
}

// --- Street protection ---
// Above the limit the person set, a spend goes to the SDK only with a biometric approval made for that
// very send (streetGuard.ts). Every SDK call that takes money out of the wallet passes `passStreet` (or
// `passExit`) first, inside the function that makes the call, which decides and notes the spend in one
// turn of the guard; the screen's precheck only decides when to ask, and the confirm is what holds. A
// conversion is not gated: the money stays in the wallet.
//
// For the screens (shapes kept stable):
// - `sparkStreetCheck(handle, onchainSpeed?)` for a prepared send, cross-chain send or LNURL pay,
//   `sparkStreetCheckRefund(txid, vout, destination, feeSat)` and `sparkStreetCheckExit(quote)` answer
//   StreetPrecheck. With `ask`, the screen calls `approveSend(key, prompt)` from streetGuard and hands
//   the approval to the confirm in its last argument, `{ approval }`, within APPROVAL_MS.
// - A confirm without a good approval throws StreetCheckNeeded, keeps the prepared send under its
//   handle, and has noted and sent nothing.
export type StreetPrecheck = { ask: false } | { ask: true; reason: AskReason; key: string }

export type StreetOptions = { approval?: StreetApproval }

// What a send takes out, or null when the prepared response does not say in a unit the protection
// reads, which asks while the protection is on and leaves the ledger blind once sent.
type StreetSpend = Spend | 'everything' | null

const STREET_READ_MS = 5_000
const STREET_PAGE = 100
const STREET_PAGES = 5

function streetKey(handle: string, spend: StreetSpend): string {
  return spend === null ? `${handle}|unknown` : approvalKey(handle, spend)
}

// The SDK's current rates, or null when they cannot be had now, which values every send as unknown.
function streetRates(sdk: BreezSdkInterface): Promise<Rates | null> {
  const read = Promise.resolve()
    .then(() => sdk.listFiatRates())
    .then(
      res => Object.fromEntries(res.rates.map(rate => [rate.coin, rate.value])) as Rates,
      () => null,
    )
  return answerWithin(read, STREET_READ_MS)
}

// A send's amount and fee in the unit its record names. A token payment whose record lacks the token's
// metadata carries base units nothing here can tell from sats, so it is unknown, as is a record whose
// method says nothing.
function spendOfPayment(p: Payment): Spend | null {
  const out = Number(p.amount + p.fees)
  const details = p.details
  if (details && details.tag === 'Token') {
    return 'metadata' in details.inner
      ? { kind: 'token', tokenIdentifier: details.inner.metadata.identifier, baseUnits: out }
      : null
  }
  if (p.method === SdkPaymentMethod.Token || p.method === SdkPaymentMethod.Unknown) {
    return null
  }
  return { kind: 'sats', sats: out }
}

function outgoingOf(p: Payment): OutgoingRecord {
  const status =
    p.status === PaymentStatus.Completed ? 'complete' : p.status === PaymentStatus.Failed ? 'failed' : 'pending'
  return { timestampSec: Number(p.timestamp), status, spend: spendOfPayment(p) }
}

// The sends of the last window that the SDK's store lists, newest first. A conversion's own leg is not
// a send (the money stayed), nor is an Add to account 2 the connected wallet's legs file holds, while a
// send an automatic conversion funded is one. The store answers
// before the first sync too, so a read right after a restart counts what this wallet last synced; the
// ledger covers this phone's own sends. A page that comes back full has not said what lies past it,
// so a read that stops on one never claims to have reached past the window.
async function streetHistory(connection: Connection): Promise<HistoryRead> {
  const { sdk, walletId } = connection
  const read = async (): Promise<HistoryRead> => {
    const fromTimestamp = BigInt(Math.floor((Date.now() - STREET_WINDOW_MS) / 1000))
    const legs = await allowanceLegIds(walletId)
    const records: OutgoingRecord[] = []
    for (let page = 0; page < STREET_PAGES; page++) {
      const { payments } = await sdk.listPayments({
        typeFilter: [PaymentType.Send],
        statusFilter: undefined,
        assetFilter: undefined,
        paymentDetailsFilter: undefined,
        fromTimestamp,
        toTimestamp: undefined,
        offset: page * STREET_PAGE,
        limit: STREET_PAGE,
        sortAscending: undefined,
      })
      records.push(...payments.filter(p => !isConversionLeg(p) && !isAllowanceLeg(p, legs)).map(outgoingOf))
      if (payments.length < STREET_PAGE) {
        return { records, reachedPastWindow: true }
      }
    }
    return { records, reachedPastWindow: false }
  }
  const answer = await answerWithin(read(), STREET_READ_MS)
  if (answer === null) {
    throw new Error('history read timed out')
  }
  return answer
}

// An Add moves the wallet's own USDB to its account 2, so the street sum leaves it out as it leaves out a
// conversion leg. Matched by the id `sendPayment` answered, or by the transfer's hash should the
// history list it under another id.
function isAllowanceLeg(p: Payment, legs: AllowanceLegIds): boolean {
  if (legs.paymentIds.has(p.id)) {
    return true
  }
  const details = p.details
  return details?.tag === 'Token' && legs.txHashes.has(details.inner.txHash)
}

// A history that says nothing, so a sum taken from it is unknown and asks.
const noHistory = async (): Promise<HistoryRead> => ({ records: [], reachedPastWindow: false })

// The rates and the history a decision values a spend with, read before the guard's turn so that its
// queue never waits on the network. The history adds only what other devices sent, and the rates only
// value it; this phone's own sends are in the ledger, which the turn reads. Nothing is read while the
// protection is off or for a spend that asks whatever the sum, so a send with the protection off never
// waits on the rates, and one turned on in between finds no rates in the turn and asks.
async function streetReads(spend: StreetSpend): Promise<{ rates: Rates | null; history: () => Promise<HistoryRead> }> {
  if (spend === null || spend === 'everything' || (await readStreet()).state !== 'on') {
    return { rates: null, history: noHistory }
  }
  const connection = requireConnection()
  const [rates, history] = await Promise.all([
    streetRates(connection.sdk),
    streetHistory(connection).then(
      read => () => Promise.resolve(read),
      (cause: unknown) => () => Promise.reject(cause),
    ),
  ])
  return { rates, history }
}

// What left in street protection's window, in its limit's currency, for the settings screen. Null with
// the protection off, with no wallet connected, or when the rates or the history do not answer: a sum
// that cannot be known is never shown as zero.
export async function sparkStreetSent(): Promise<number | null> {
  let connection: Connection
  try {
    connection = requireConnection()
  } catch {
    return null
  }
  return readSent({ rates: await streetRates(connection.sdk), history: () => streetHistory(connection) })
}

async function streetPrecheck(spend: StreetSpend, handle: string): Promise<StreetPrecheck> {
  const decision = await checkSend({ spend, ...(await streetReads(spend)) })
  return decision.ask ? { ask: true, reason: decision.reason, key: streetKey(handle, spend) } : { ask: false }
}

// Lets a send through street protection and notes it in the ledger, in one turn of the guard
// (admitSend), before the SDK is called. Throws StreetCheckNeeded, with nothing noted and the approval
// unspent, when the send asks and `approval` is not good for this handle and spend now; a good approval
// is spent here, so it never approves a second send. `take` runs in the same turn, once the send may go
// and before the note. A note that cannot be written rejects and the send never reaches the SDK; once
// `take` ran, `giveBack` puts the send back under its handle and the rejection is SpendNotNoted.
async function passStreet(
  handle: string,
  spend: Spend | null,
  approval: StreetApproval | undefined,
  take?: () => void,
  giveBack?: () => void,
): Promise<void> {
  let taken = false
  let admission: Awaited<ReturnType<typeof admitSend>>
  try {
    admission = await admitSend({
      spend,
      ...(await streetReads(spend)),
      key: () => streetKey(handle, spend),
      approval,
      claim:
        take &&
        (() => {
          take()
          taken = true
        }),
    })
  } catch (cause) {
    // Past the claim only the note can fail.
    if (taken) {
      giveBack?.()
      throw new SpendNotNoted(cause)
    }
    throw cause
  }
  if (!admission.admitted) {
    throw new StreetCheckNeeded(admission.reason)
  }
}

function bigMax(...values: bigint[]): bigint {
  return values.reduce((a, b) => (b > a ? b : a))
}

// The fee a prepared method charges in sats, or in the token's base units on a token send. Lightning
// counts the dearer of its two routes and on-chain the tier asked for, or the dearest when none is, so
// the figure never falls below what the send can cost.
function feeOfMethod(method: SendPaymentMethod, onchainSpeed: OnchainSpeed | undefined): bigint | null {
  const inner = method.inner as Record<string, unknown>
  if ('lightningFeeSats' in inner) {
    const route = typeof inner.sparkTransferFeeSats === 'bigint' ? inner.sparkTransferFeeSats : 0n
    return bigMax(inner.lightningFeeSats as bigint, route)
  }
  if ('feeQuote' in method.inner) {
    const q = method.inner.feeQuote
    const tier = (t: { l1BroadcastFeeSat: bigint; userFeeSat: bigint }) => t.l1BroadcastFeeSat + t.userFeeSat
    const tiers = { fast: tier(q.speedFast), medium: tier(q.speedMedium), slow: tier(q.speedSlow) }
    return onchainSpeed ? tiers[onchainSpeed] : bigMax(tiers.fast, tiers.medium, tiers.slow)
  }
  if ('fee' in inner && typeof inner.fee === 'bigint') {
    return inner.fee
  }
  return null
}

// What a prepared send takes out of the wallet. A send funded by selling a token is counted as the sats
// it sends, which is how its record lists it; with fees included the amount already holds the fee. A
// cross-chain send moves `amountIn` in its source's unit, plus the transfer to the provider in sats when
// the source is sats; from a token the SDK reports the wallet's whole token debit as `amountIn`. The
// answer's own `tokenIdentifier` names that source, whatever the request named: a dollar wallet short of
// sats is answered in USDB where the route takes it (prepare/cross_chain.rs, 0.32.0). With a conversion
// ahead of it `amountIn` is the provider's invoice in sats and the answer names no token.
function spendOfPrepared(prepared: PrepareSendPaymentResponse, onchainSpeed?: OnchainSpeed): Spend | null {
  const method = prepared.paymentMethod
  const estimate = prepared.conversionEstimate
  if (estimate && estimate.options.conversionType.tag !== ConversionType_Tags.ToBitcoin) {
    return null
  }
  if ('estimatedOut' in method.inner) {
    const x = method.inner
    if (prepared.tokenIdentifier !== undefined && !estimate) {
      return { kind: 'token', tokenIdentifier: prepared.tokenIdentifier, baseUnits: Number(x.amountIn) }
    }
    return { kind: 'sats', sats: Number(x.amountIn + x.sourceTransferFeeSats) }
  }
  const fee = feeOfMethod(method, onchainSpeed)
  if (fee === null) {
    return null
  }
  const out = prepared.feePolicy === FeePolicy.FeesIncluded ? prepared.amount : prepared.amount + fee
  if (prepared.tokenIdentifier !== undefined && !estimate) {
    return { kind: 'token', tokenIdentifier: prepared.tokenIdentifier, baseUnits: Number(out) }
  }
  return { kind: 'sats', sats: Number(out) }
}

// An LNURL pay is always in sats, a token sale ahead of it included.
function spendOfLnurl(prepared: PrepareLnurlPayResponse): Spend {
  const out =
    prepared.feePolicy === FeePolicy.FeesIncluded ? prepared.amountSats : prepared.amountSats + prepared.feeSats
  return { kind: 'sats', sats: Number(out) }
}

// The precheck of a prepared send, cross-chain send or LNURL pay, by its handle. `onchainSpeed` is the
// tier the confirm will name, which a bitcoin address prices.
export async function sparkStreetCheck(handle: string, onchainSpeed?: OnchainSpeed): Promise<StreetPrecheck> {
  const prepared = preparedSends.get(handle)
  if (prepared) {
    return streetPrecheck(spendOfPrepared(prepared, onchainSpeed), handle)
  }
  const lnurl = lnurlPayPrepared.get(handle)
  if (lnurl) {
    return streetPrecheck(spendOfLnurl(lnurl), handle)
  }
  throw new Error('spark send not prepared')
}

// Takes the prepared send out of its handle in the turn of street protection that lets it through and
// notes it, so a refusal keeps it for the confirm that brings the approval, and two confirms of one
// handle never both send nor both note.
async function takePrepared(
  handle: string,
  onchainSpeed: OnchainSpeed | undefined,
  street: StreetOptions,
  admit: (prepared: PrepareSendPaymentResponse) => void = () => undefined,
): Promise<PrepareSendPaymentResponse> {
  const prepared = preparedSends.get(handle)
  if (!prepared) {
    throw new Error('spark send not prepared')
  }
  admit(prepared)
  const spend = spendOfPrepared(prepared, onchainSpeed)
  await sending(() =>
    passStreet(handle, spend, street.approval, () => {
      if (preparedSends.get(handle) !== prepared) {
        throw new Error('spark send not prepared')
      }
      preparedSends.delete(handle)
    }, () => {
      if (!preparedSends.has(handle)) {
        preparedSends.set(handle, prepared)
      }
    }),
  )
  return prepared
}

export async function sparkConfirmSend(
  handle: string,
  onchainSpeed?: OnchainSpeed,
  idempotencyKey?: string,
  preferSpark = false,
  street: StreetOptions = {},
): Promise<SparkSendStatus> {
  refuseDollarSendDuringBatch(preparedSends.get(handle))
  const prepared = await takePrepared(handle, onchainSpeed, street)
  const walletId = connectedWalletId
  const res = await sending(async () =>
    (await signerFreeOfExit()).sendPayment({
      prepareResponse: prepared,
      options: sendOptionsFor(prepared, onchainSpeed, preferSpark),
      idempotencyKey: idempotencyKey && UUID.test(idempotencyKey) ? idempotencyKey : undefined,
    }),
  )
  return sentStatus(handle, res.payment, walletId)
}

// Whether a caller's key may go with this prepared send. The SDK refuses one with InvalidInput on any
// send with a token leg, a token sent directly or a conversion ahead of the send
// (payments/send/mod.rs, orchestrate_send), so such a send goes without one. A cross-chain send goes
// without one too, since the SDK names its deposit transfer after the key (cross_chain/orchestra) and
// Try again is not offered for it.
export function sparkSendTakesKey(handle: string): boolean {
  const prepared = preparedSends.get(handle)
  if (prepared) {
    return (
      prepared.paymentMethod.tag !== SendPaymentMethod_Tags.CrossChainAddress &&
      prepared.tokenIdentifier === undefined &&
      prepared.conversionEstimate === undefined
    )
  }
  const lnurl = lnurlPayPrepared.get(handle)
  return lnurl !== undefined && lnurl.conversionEstimate === undefined
}

type HeldAnswer = { payment: Payment; successAction?: HistorySuccessAction }

// A keyed send from Send whose confirm threw, kept under its handle so that Try again sends the very
// request the confirm sent, under the very key, and nothing else. `resend` closes over both. A normal
// confirm never reaches it: the prepared maps lose the handle at the first confirm as before, and
// only sparkRetryHeldSend, given the handle and its key, reads this. Send drops it when it lets the
// quote go, and a restart drops it with the process.
type HeldSend = {
  key: string
  walletId: string | null
  /** Set while a retry of this send runs, so a second one never runs beside it. */
  retrying: boolean
  resend: (sdk: BreezSdkInterface) => Promise<HeldAnswer>
}
const heldSends = new Map<string, HeldSend>()

// Reached only after the caller passed street protection, which noted the spend before anything is
// held, and a note that fails throws there, so no retry can send what the ledger never saw. A held send
// is therefore always one that passed and was noted, which is why a retry of it is not asked again: it
// sends the same request under the same key, which the SDK answers with the first payment if that one
// went out.
async function sendHeld(
  handle: string,
  key: string,
  walletId: string | null,
  resend: (sdk: BreezSdkInterface) => Promise<HeldAnswer>,
): Promise<HeldAnswer> {
  try {
    return await sending(async () => resend(await signerFreeOfExit()))
  } catch (cause) {
    heldSends.set(handle, { key, walletId, retrying: false, resend })
    throw cause
  }
}

// sparkConfirmSend for Send, under a key drawn for this prepared request. A send that throws stays
// held for sparkRetryHeldSend. Refused, with the handle left prepared, when the send takes no key
// (sparkSendTakesKey) or the key is not a UUID, since that send has no safe retry.
export async function sparkConfirmSendHeld(
  handle: string,
  key: string,
  onchainSpeed?: OnchainSpeed,
  preferSpark = false,
  street: StreetOptions = {},
): Promise<SparkSendStatus> {
  const prepared = await takePrepared(handle, onchainSpeed, street, () => {
    if (!sparkSendTakesKey(handle) || !UUID.test(key)) {
      throw new Error('spark send takes no key')
    }
  })
  const walletId = connectedWalletId
  // Built once and closed over, so Try again asks for the route the first attempt asked for.
  const options = sendOptionsFor(prepared, onchainSpeed, preferSpark)
  const res = await sendHeld(handle, key, walletId, async sdk => ({
    payment: (await sdk.sendPayment({ prepareResponse: prepared, options, idempotencyKey: key })).payment,
  }))
  return sentStatus(handle, res.payment, walletId)
}

export function sparkDropHeldSend(handle: string): void {
  heldSends.delete(handle)
}

// --- A batch: one token transaction paying several Spark addresses ---
// The SDK's prepare resolves each line and checks neither the balance nor the address's network
// (payments/send/prepare_batch.rs), so the lines are checked here again before it, and its answer is
// matched to the list before a handle exists. A token transfer has no idempotency key, so `sendBatch`
// is called at most once per prepare, and only once the batch's record is on disk (batchInDoubt.ts);
// while a wallet's record stands, nothing new is prepared or paid from it.
//
// The screen holds the handle `sparkPrepareSendBatch` answers; `sparkStreetCheckBatch` and
// `sparkSendBatch` take it as a prepared send's are taken, and `sparkFindBatch` looks for a batch in
// doubt among the wallet's payments.

type PreparedBatch = {
  prepared: PrepareSendBatchResponse
  walletId: string
  tokenIdentifier: string
  orders: BatchOrder[]
  total: bigint
}
const preparedBatches = new Map<string, PreparedBatch>()

// `lines` are the orders the handle pays, which is what a review shows.
export type SparkBatchQuote = { handle: string; total: bigint; count: number; lines: BatchOrder[] }

export type SparkBatchStatus = 'complete' | 'pending' | 'failed'

export type SparkBatchSent = { status: SparkBatchStatus; count: number }

// Every line valid on its own, so a caller that skipped the list's check still sends no sats, no other
// network and no invoice (batch.ts).
function batchOrdersValid(tokenIdentifier: string, orders: readonly BatchOrder[]): boolean {
  return (
    tokenIdentifier !== '' &&
    orders.length > 0 &&
    orders.length <= BATCH_MAX_LINES &&
    orders.every(order => addressIssue(order.address) === null && order.amount > 0n && order.amount < 2n ** 128n)
  )
}

// A send under way holds the wallet even once its record is gone from disk (batchInDoubt.ts).
async function refuseWhileInDoubt(walletId: string): Promise<void> {
  if (batchSendUnderWay(walletId) || (await readBatchInDoubt(walletId)).kind !== 'none') {
    throw new BatchInDoubt()
  }
}

// The lines a prepare's InvalidInput names: its sentences end with the payment request as given
// (prepare_batch.rs, resolve), which is the line's address.
function batchLinesNamed(cause: unknown, orders: readonly BatchOrder[]): number[] {
  if ((cause as { tag?: unknown } | null)?.tag !== SdkError_Tags.InvalidInput) {
    return []
  }
  const words = sdkWords(cause)
  return orders.map((order, i) => (words.includes(order.address) ? i : -1)).filter(i => i >= 0)
}

/**
 * Step 1 of a batch, which moves nothing: the token and its lines, each amount in the token's base
 * units. Refused before the SDK while the connected wallet has a batch in doubt (`BatchInDoubt`) or an
 * exit alive or unread (`SpendHeldByExit`). A prepare that refuses lines by their text throws
 * `BatchLinesRefused`, and an answer that differs from the list `BatchMismatch`.
 */
export async function sparkPrepareSendBatch(
  tokenIdentifier: string,
  orders: readonly BatchOrder[],
): Promise<SparkBatchQuote> {
  if (!batchOrdersValid(tokenIdentifier, orders)) {
    throw new Error('batch list not valid')
  }
  const list = orders.map(order => ({ address: order.address, amount: order.amount }))
  return sending(async () => {
    const connection = requireConnection()
    await refuseWhileInDoubt(connection.walletId)
    const sdk = await signerFreeOfExit()
    if (sdk !== connection.sdk) {
      throw new Error('spark not connected')
    }
    let prepared: PrepareSendBatchResponse
    try {
      prepared = await sdk.prepareSendBatch({
        recipients: list.map(order => ({ paymentRequest: order.address, amount: order.amount, tokenIdentifier })),
      })
    } catch (cause) {
      const lines = batchLinesNamed(cause, list)
      throw lines.length > 0 ? new BatchLinesRefused(lines) : cause
    }
    const mismatch = matchResolved(prepared, tokenIdentifier, list)
    if (mismatch) {
      throw new BatchMismatch(mismatch.kind, mismatch.lines)
    }
    const total = list.reduce((sum, order) => sum + order.amount, 0n)
    const handle = `spark_batch_${++sendHandleSeq}`
    preparedBatches.set(handle, { prepared, walletId: connection.walletId, tokenIdentifier, orders: list, total })
    return { handle, total, count: list.length, lines: list.map(order => ({ ...order })) }
  })
}

/** Lets a reviewed batch go without paying it. */
export function sparkDiscardBatch(handle: string): void {
  preparedBatches.delete(handle)
}

function spendOfBatch(batch: PreparedBatch): Spend {
  return { kind: 'token', tokenIdentifier: batch.tokenIdentifier, baseUnits: Number(batch.total) }
}

export async function sparkStreetCheckBatch(handle: string): Promise<StreetPrecheck> {
  const batch = preparedBatches.get(handle)
  if (!batch) {
    throw new Error('spark batch not prepared')
  }
  return streetPrecheck(spendOfBatch(batch), handle)
}

/**
 * The token balance a batch may be decided on, read on the live connection, with the sync it carries.
 * The figure is exact, which a Number is not past 2^53 base units.
 */
export async function sparkTokenBalance(tokenIdentifier: string): Promise<{ balance: bigint; sync: BalanceSync }> {
  const connection = requireConnection()
  const sync = syncOf(connection)
  const info = await connection.sdk.getInfo({ ensureSynced: false })
  return {
    balance: info.tokenBalances.get(tokenIdentifier)?.balance ?? 0n,
    sync: noteSyncFailure(connection, info.lastSyncError) ? 'stale' : sync,
  }
}

// A batch is paid only from a synced balance that covers it, read on the connection of the wallet that
// prepared it; the SDK's send would refuse a short balance only after the record is written, as an
// outcome it cannot prove.
async function batchMayGo(batch: PreparedBatch): Promise<void> {
  const connection = requireConnection()
  if (connection.walletId !== batch.walletId) {
    throw new Error('spark connected as another wallet')
  }
  const { balance, sync } = await sparkTokenBalance(batch.tokenIdentifier)
  const gate = batchPayGate(batch.total, balance, live === connection ? sync : 'stale')
  if (gate !== 'ok') {
    throw new BatchNotReady(gate)
  }
}

// The only refusals of sendBatch that prove nothing left: the two of to_token_recipients, made before
// the transfer is built (payments/send/batch.rs). Other InvalidInputs reach the binding from the wallet
// library's ServiceError and from a storage NotFound while the sent payments are persisted
// (error.rs, From<SparkWalletError> and From<persist::StorageError>), the second after the transaction
// left, so neither clears a batch of doubt.
function isBatchRefusal(cause: unknown): boolean {
  if (!SdkError.instanceOf(cause) || (cause as { tag?: unknown }).tag !== SdkError_Tags.InvalidInput) {
    return false
  }
  const words = sdkWords(cause)
  return words === 'invalid spark address' || words.startsWith('a batch cannot send sats yet, so address ')
}

// One transaction, so the lines share one end. Any Failed is failed, never paid, and a batch is
// complete only when every line is.
function batchStatus(payments: readonly Payment[]): SparkBatchStatus {
  if (payments.some(p => p.status === PaymentStatus.Failed)) {
    return 'failed'
  }
  return payments.every(p => p.status === PaymentStatus.Completed) ? 'complete' : 'pending'
}

// A pending line goes to the wallet's record of pending sends, which follows it to its end.
async function notePendingBatch(walletId: string, payments: readonly Payment[]): Promise<void> {
  for (const p of payments) {
    if (p.status === PaymentStatus.Pending) {
      await notePendingSend(walletId, p.id)
    }
  }
}

/**
 * Step 2 of a batch, signed on the device and consuming the handle. Refused with nothing noted or sent
 * when the balance is not a synced figure that covers the total (`BatchNotReady`), when a batch of
 * the wallet is in doubt (`BatchInDoubt`), and above the street limit without an approval made for it
 * (`StreetCheckNeeded`, the handle kept). The record of the batch is written before `sendBatch`; a write
 * that fails sends nothing. A refusal that proves nothing left (before the SDK was reached, or the
 * send's own InvalidInput) clears the record and is rethrown; any other failure keeps it and throws
 * `BatchOutcomeUnknown`, and the screen never offers to send it again.
 */
export async function sparkSendBatch(handle: string, street: StreetOptions = {}): Promise<SparkBatchSent> {
  const batch = preparedBatches.get(handle)
  if (!batch) {
    throw new Error('spark batch not prepared')
  }
  await batchMayGo(batch)
  await refuseWhileInDoubt(batch.walletId)
  await sending(() =>
    passStreet(handle, spendOfBatch(batch), street.approval, () => {
      if (preparedBatches.get(handle) !== batch) {
        throw new Error('spark batch not prepared')
      }
      preparedBatches.delete(handle)
    }, () => {
      if (!preparedBatches.has(handle)) {
        preparedBatches.set(handle, batch)
      }
    }),
  )
  const walletId = batch.walletId
  const count = batch.orders.length
  const record: BatchInDoubtRecord = {
    walletId,
    at: Math.floor(Date.now() / 1000),
    tokenIdentifier: batch.tokenIdentifier,
    total: batch.total,
    lines: batch.orders,
  }
  // The ticket of this send, held until its end is decided, so nothing else clears its record meanwhile.
  const held: { ticket: SendTicket | undefined } = { ticket: undefined }
  try {
    const payments = await sending(async () => {
      try {
        held.ticket = await noteBatchInFlight(record)
      } catch (cause) {
        // A write can land and then fail its sync; nothing is sent, so its record must not show a doubt.
        if (!(cause instanceof BatchInDoubt)) {
          await clearBatch(walletId, record).catch(() => false)
        }
        throw cause
      }
      let reached = false
      try {
        const sdk = await signerFreeOfExit()
        const connection = requireConnection()
        if (connection.sdk !== sdk || connection.walletId !== walletId) {
          throw new Error('spark connected as another wallet')
        }
        reached = true
        return (await sdk.sendBatch({ prepareResponse: batch.prepared })).payments
      } catch (cause) {
        if (!reached || isBatchRefusal(cause)) {
          await clearBatch(walletId, record, held.ticket).catch(() => false)
          throw cause
        }
        throw new BatchOutcomeUnknown(cause, record)
      }
    })
    await notePendingBatch(walletId, payments)
    // The SDK answers one payment per line; an answer short of that says nothing of the rest.
    if (payments.length !== count) {
      throw new BatchOutcomeUnknown(new Error('batch answered another count'), record)
    }
    await clearBatch(walletId, record, held.ticket).catch(() => false)
    return { status: batchStatus(payments), count }
  } finally {
    if (held.ticket) {
      endBatchSend(held.ticket)
    }
  }
}

export type SparkBatchFound =
  // No batch of this wallet is in doubt.
  | { state: 'none' }
  // The batch's payments are in the wallet's history, none failed, and its record is cleared.
  | { state: 'found'; status: 'complete' | 'pending'; count: number }
  // A complete read of the window, synced, holds none of them, or only failed transactions of them.
  | { state: 'notFound' }
  // Anything less than a complete synced read of this wallet's own record and history, or more than
  // one transaction of the same amounts, failed ones included.
  | { state: 'unknown' }

// Seconds before the record's time that the search starts, for a payment stamped by another clock.
const BATCH_LOOKBACK_SEC = 600

// The vout a token payment id ends with (`<txHash>:<vout>`), which is the line's place in the batch.
function voutOf(id: string): number {
  const vout = Number(id.slice(id.lastIndexOf(':') + 1))
  return Number.isInteger(vout) ? vout : Number.MAX_SAFE_INTEGER
}

// The token sends of the window grouped by transaction, or null when the pages did not reach its end.
async function batchGroups(sdk: BreezSdkInterface, record: BatchInDoubtRecord): Promise<Payment[][] | null> {
  const groups = new Map<string, Payment[]>()
  for (let page = 0; page < STREET_PAGES; page++) {
    const { payments } = await sdk.listPayments({
      typeFilter: [PaymentType.Send],
      statusFilter: undefined,
      assetFilter: undefined,
      paymentDetailsFilter: undefined,
      fromTimestamp: BigInt(Math.max(0, record.at - BATCH_LOOKBACK_SEC)),
      toTimestamp: undefined,
      offset: page * STREET_PAGE,
      limit: STREET_PAGE,
      sortAscending: undefined,
    })
    for (const p of payments) {
      const details = p.details
      if (
        details?.tag === 'Token' &&
        details.inner.metadata.identifier === record.tokenIdentifier &&
        details.inner.conversionInfo === undefined
      ) {
        groups.set(details.inner.txHash, [...(groups.get(details.inner.txHash) ?? []), p])
      }
    }
    if (payments.length < STREET_PAGE) {
      return [...groups.values()]
    }
  }
  return null
}

/**
 * Looks for the connected wallet's batch in doubt among its payments: one transaction of this token
 * with as many payments as lines and the same amounts in line order. Read only on a synced connection
 * of that same wallet, and only a complete read says it is not there. More than one such transaction
 * leaves it unknown, since an earlier batch of the same list would match as well. Found clears the
 * record and notes pending lines; nothing here ever sends.
 */
export async function sparkFindBatch(walletId: string): Promise<SparkBatchFound> {
  try {
    const connection = requireConnection()
    if (connection.walletId !== walletId) {
      return { state: 'unknown' }
    }
    const read = await readBatchInDoubt(walletId)
    if (read.kind === 'none') {
      return { state: 'none' }
    }
    if (read.kind === 'torn' || syncOf(connection) !== 'synced' || (await syncReportsFailure(connection))) {
      return { state: 'unknown' }
    }
    const record = read.record
    const groups = await answerWithin(batchGroups(connection.sdk, record).catch(() => null), STREET_READ_MS)
    if (groups === null || live !== connection) {
      return { state: 'unknown' }
    }
    const amounts = record.lines.map(line => line.amount)
    const matching = groups
      .map(group => [...group].sort((a, b) => voutOf(a.id) - voutOf(b.id)))
      .filter(group => group.length === amounts.length && group.every((p, i) => p.amount === amounts[i]))
    // A failed transaction paid no one, so it never stands for the batch in doubt. It still counts as a
    // second candidate: the doubtful batch itself may be the failed one (a cancelled token transaction
    // reads as Failed, adaptors.rs), and an earlier batch of the same list must not be taken for it.
    if (matching.every(group => batchStatus(group) === 'failed')) {
      return { state: 'notFound' }
    }
    if (matching.length > 1) {
      return { state: 'unknown' }
    }
    const [payments] = matching
    await notePendingBatch(walletId, payments)
    // Only the record this search read is cleared; one written by a later batch meanwhile stays. A
    // record already gone was taken by another search or by Start over, so only a record standing
    // after the clear belongs to another batch.
    if (!(await clearBatch(walletId, record)) && (await readBatchInDoubt(walletId)).kind !== 'none') {
      return { state: 'unknown' }
    }
    const status = batchStatus(payments) === 'complete' ? 'complete' : 'pending'
    return { state: 'found', status, count: payments.length }
  } catch {
    return { state: 'unknown' }
  }
}

// --- LNURL-pay, paying a Lightning address or LNURL ---
// Three steps rather than two, since the endpoint mints the invoice between parse and pay.

export type SparkLnurlPay = {
  handle: string
  /** Minimum sendable, in sats, the endpoint quoting in millisats. */
  minSat: number
  maxSat: number
  /** Max comment length the endpoint accepts, where 0 means no comment field. */
  commentAllowed: number
  /** The lightning address the endpoint came from, else the service's domain. */
  payee: string
  /** The service's own text/plain description, for an endpoint that names no one. */
  description?: string
}

const lnurlPayRequests = new Map<string, LnurlPayRequestDetails>()
const lnurlPayPrepared = new Map<string, PrepareLnurlPayResponse>()
let lnurlHandleSeq = 0

export async function sparkParseLnurlPay(destination: string): Promise<SparkLnurlPay> {
  const { parsed } = await parseDestination(destination)
  // A lightning address parses as `LightningAddress` and nests its pay request under `.payRequest`,
  // not as `LnurlPay`. Both kinds reach here, so both must be accepted.
  let details: LnurlPayRequestDetails
  if (parsed.tag === 'LnurlPay') {
    details = (parsed.inner as [LnurlPayRequestDetails])[0]
  } else if (parsed.tag === 'LightningAddress') {
    details = (parsed.inner as [LightningAddressDetails])[0].payRequest
  } else {
    throw new Error('not an lnurl-pay destination')
  }
  const handle = `lnurl_pay_${++lnurlHandleSeq}`
  lnurlPayRequests.set(handle, details)
  return {
    handle,
    minSat: Math.ceil(Number(details.minSendable) / 1000),
    maxSat: Math.floor(Number(details.maxSendable) / 1000),
    commentAllowed: details.commentAllowed,
    payee: details.address ?? details.domain,
    description: lnurlText(details.metadataStr),
  }
}

// Step 1 of an LNURL pay, where the endpoint mints the invoice this quote covers. `dollarBalance` is
// as in sparkPrepareSend, with the amount in USDB base units. `fromDollars` is as there too: the
// amount stays sats, and the SDK sizes the sale to it and the fee (lnurl/pay.rs, MinAmountOut).
export async function sparkPrepareLnurlPay(
  handle: string,
  amount: number,
  comment?: string,
  spendAll = false,
  dollarBalance = false,
  fromDollars = false,
): Promise<SparkSendQuote> {
  const dollars = fromDollars && !dollarBalance
  const payRequest = lnurlPayRequests.get(handle)
  if (!payRequest) {
    throw new Error('lnurl-pay not parsed')
  }
  const prepared = await sending(() =>
    requireSdk().prepareLnurlPay({
      amount: BigInt(amount),
      payRequest,
      comment: comment && comment.length > 0 ? comment : undefined,
      validateSuccessActionUrl: undefined,
      tokenIdentifier: dollarBalance ? USDB.identifier : undefined,
      conversionOptions: dollarBalance || dollars ? dollarSale() : undefined,
      feePolicy: !dollars && (spendAll || dollarBalance) ? FeePolicy.FeesIncluded : undefined,
    }),
  )
  const payHandle = `lnurl_prep_${++lnurlHandleSeq}`
  lnurlPayPrepared.set(payHandle, prepared)
  if (dollars) {
    dollarSourced.add(prepared)
  }
  const invoiceMsat = prepared.invoiceDetails?.amountMsat
  return {
    handle: payHandle,
    amount: Number(prepared.amountSats),
    fee: Number(prepared.feeSats),
    // The second invoice is what the payee was asked for, so it is the figure that arrives.
    ...(spendAll || dollarBalance
      ? {
          ...feesIncludedQuote(Number(prepared.amountSats), Number(prepared.feeSats)),
          ...(invoiceMsat === undefined ? {} : { receives: Math.floor(Number(invoiceMsat) / 1000) }),
        }
      : {}),
    description: prepared.invoiceDetails?.description ?? undefined,
    // Without this a wallet holding only dollars reads as out of funds: the SDK has already prepared
    // the token sale, but the screen checks the balance against a conversion it never sees.
    conversion: sendConversionOf(prepared, dollarBalance, dollars),
    ...(dollars ? { fromDollars: true as const } : {}),
  }
}

export type SparkLnurlPaid = { status: SparkSendStatus; successAction?: HistorySuccessAction }

// `key` as in sparkConfirmSendHeld: the SDK pays an LNURL through the same send, under the invoice this
// prepare minted, so the key guards it the same way (lnurl/pay.rs, send). Given one, a pay that throws
// stays held for sparkRetryHeldSend; refused, with the handle left prepared, when the pay takes no key.
export async function sparkConfirmLnurlPay(
  handle: string,
  key?: string,
  street: StreetOptions = {},
): Promise<SparkLnurlPaid> {
  const prepared = lnurlPayPrepared.get(handle)
  if (!prepared) {
    throw new Error('lnurl-pay not prepared')
  }
  if (key !== undefined && (!sparkSendTakesKey(handle) || !UUID.test(key))) {
    throw new Error('lnurl-pay takes no key')
  }
  refuseDollarSendDuringBatch(prepared)
  await sending(() =>
    passStreet(handle, spendOfLnurl(prepared), street.approval, () => {
      if (lnurlPayPrepared.get(handle) !== prepared) {
        throw new Error('lnurl-pay not prepared')
      }
      lnurlPayPrepared.delete(handle)
    }, () => {
      if (!lnurlPayPrepared.has(handle)) {
        lnurlPayPrepared.set(handle, prepared)
      }
    }),
  )
  const walletId = connectedWalletId
  const pay = async (sdk: BreezSdkInterface): Promise<HeldAnswer> => {
    const res = await sdk.lnurlPay({ prepareResponse: prepared, idempotencyKey: key })
    return { payment: res.payment, successAction: successActionOf(res.successAction) }
  }
  const res =
    key === undefined
      ? await sending(async () => pay(await signerFreeOfExit()))
      : await sendHeld(handle, key, walletId, pay)
  return { status: sentStatus(handle, res.payment, walletId), successAction: res.successAction }
}

// How long Try again waits for the read by key before it counts as no answer.
export const KEY_READ_MS = 5_000

// What the SDK's storage holds under a send's key, which is the id of the payment it names. `none` is
// the storage's answer that it holds no row (isUnknownPayment); any other failure, or no answer within
// KEY_READ_MS, is `unknown`.
function paymentByKey(key: string): Promise<Payment | 'none' | 'unknown'> {
  const read = Promise.resolve()
    .then(() => requireSdk().getPayment({ paymentId: key }))
    .then(
      (answer): Payment | 'none' | null => answer.payment,
      (cause: unknown) => (isUnknownPayment(cause) ? 'none' : null),
    )
  return answerWithin(read, KEY_READ_MS).then(found => found ?? 'unknown')
}

export type SparkRetried =
  | { read: 'unknown' }
  | { status: SparkSendStatus; successAction?: HistorySuccessAction }

// Try again on a held send. The payment under its key decides first, since a send that threw may have
// gone out: a payment found is answered as the confirm would have answered it and nothing is signed. Only
// the storage's own word that it holds no row sends again, the same request under the same key, which
// the SDK and the operators answer with the first payment if it did go out (payments/send/mod.rs, the
// key check; the transfer id is the key). A read that fails or does not answer, another wallet in front,
// or a send dropped while the read was out signs nothing and answers `unknown`. A send that throws again
// stays held. Refused when nothing is held under this handle and key, or a retry of it is running.
export async function sparkRetryHeldSend(handle: string, key: string): Promise<SparkRetried> {
  const held = heldSends.get(handle)
  if (!held || held.key !== key || held.retrying) {
    throw new Error('spark send not held')
  }
  held.retrying = true
  const stillHeld = () => heldSends.get(handle) === held
  try {
    return await sending(async (): Promise<SparkRetried> => {
      if (connectedWalletId !== held.walletId) {
        return { read: 'unknown' }
      }
      const found = await paymentByKey(key)
      if (found === 'unknown' || !stillHeld()) {
        return { read: 'unknown' }
      }
      // An LNURL pay found by its key carries the payee's success action, read as History reads it.
      if (found !== 'none') {
        heldSends.delete(handle)
        return {
          status: sentStatus(handle, found, held.walletId),
          successAction: detailEnrichment(found).successAction,
        }
      }
      const sdk = await signerFreeOfExit()
      if (!stillHeld() || connectedWalletId !== held.walletId) {
        return { read: 'unknown' }
      }
      const res = await held.resend(sdk)
      heldSends.delete(handle)
      return { status: sentStatus(handle, res.payment, held.walletId), successAction: res.successAction }
    })
  } finally {
    held.retrying = false
  }
}

// How long a confirmed send holds the screen for the SDK's own word. An invoice comes back pending at
// once (no `completionTimeoutSecs` is passed) and an LNURL pay has no such option at all, so the wait
// lives here, the same for both. The figure is the SDK's own example, not a measured payment.
export const SEND_WAIT_MS = 10_000

// The SDK's last word on one send, or null when this event is not that. The SDK sends PaymentSucceeded
// only for a Completed payment and PaymentFailed only for a Failed one (events.rs, from_payment).
export function sendOutcomeFromEvent(event: SdkEvent, paymentId: string): 'complete' | 'failed' | null {
  if (event.tag === SdkEvent_Tags.PaymentSucceeded && event.inner.payment.id === paymentId) {
    return 'complete'
  }
  if (event.tag === SdkEvent_Tags.PaymentFailed && event.inner.payment.id === paymentId) {
    return 'failed'
  }
  return null
}

// Sends whose end the confirm screen is still waiting to show itself. The record stays silent about
// them until the wait ends, so one end is never told twice.
const heldByScreen = new Set<string>()

// Tells the end of a recorded send, once, to the wallet that sent it, on the connection that sent it.
// The record gives the send up before anything is announced, so a process killed in between tells
// nothing rather than twice. A registry that cannot be read, a moved wallet, or nobody listening
// leaves the send in the record for a later read.
async function tellSettled(connection: Connection, payment: Payment, outcome: 'complete' | 'failed'): Promise<void> {
  const walletId = connection.walletId
  const paymentId = payment.id
  if (heldByScreen.has(paymentId) || !sendSettledHeard()) {
    return
  }
  const active = await getActiveWalletId()
  const here = () => live === connection && connectedWalletId === walletId && !heldByScreen.has(paymentId)
  if (!here() || (active ?? PRIMARY_ID) !== walletId) {
    return
  }
  if ((await settlePendingSend(walletId, paymentId)) && here()) {
    announceSendSettled(outcome, paymentFacts(payment))
  }
}

// What the SDK's SQLite storage answers for a payment id it holds no row for. rusqlite's
// QueryReturnedNoRows becomes StorageError::Implementation (persist/sqlite.rs, get_payment_by_id),
// and SdkError::StorageError carries it in its display form (error.rs).
const NO_PAYMENT_ROW = 'Underlying implementation error: Query returned no rows'

function isUnknownPayment(cause: unknown): boolean {
  if (!SdkError.instanceOf(cause)) {
    return false
  }
  const { tag, inner } = cause as { tag?: unknown; inner?: unknown }
  return tag === SdkError_Tags.StorageError && Array.isArray(inner) && inner[0] === NO_PAYMENT_ROW
}

// What the SDK stored for one recorded send. The SDK writes a payment before it sends its event
// (payments.rs, record_payment_update), so a read after an event never answers older than it.
//
// A send the storage holds no row for leaves the record, with no notice, only while the connection
// counts as synced from before the read until after it. The SDK logs and drops a failed write of a
// payment (utils/payments.rs, record_payment_update), so a missing row alone does not say the
// operators never saw the send. A synced connection is the closest sign that a sync could have
// stored it, not a proof: the SDK reports only a failed wallet sync, and a payment sync that fails
// beside one that passes is only logged (sdk/sync.rs), so such a send is dropped without its notice
// and no money moves. Any other failure keeps the send for a later read.
async function checkPendingSend(connection: Connection, paymentId: string): Promise<void> {
  const syncedBefore = connection.synced
  const payment = await connection.sdk.getPayment({ paymentId }).then(
    answer => answer.payment,
    async (cause: unknown) => {
      if (syncedBefore && connection.synced && isUnknownPayment(cause)) {
        await dropUnknownSend(connection.walletId, paymentId)
        return null
      }
      throw cause
    },
  )
  if (payment === null) {
    return
  }
  const status = toSendStatus(payment.status)
  if (status !== 'pending') {
    await tellSettled(connection, payment, status)
  }
}

function heardSendEnd(connection: Connection, event: SdkEvent): void {
  if (event.tag !== SdkEvent_Tags.PaymentSucceeded && event.tag !== SdkEvent_Tags.PaymentFailed) {
    return
  }
  const payment = event.inner.payment
  const outcome = sendOutcomeFromEvent(event, payment.id)
  if (payment.paymentType !== PaymentType.Send || outcome === null) {
    return
  }
  tellSettled(connection, payment, outcome).catch(() => undefined)
}

const PENDING_PAGE = 100

// Every send the SDK holds pending, conversion legs aside, which the screen never shows as a send.
async function stillPendingSends(connection: Connection): Promise<string[]> {
  const ids: string[] = []
  for (let offset = 0; ; offset += PENDING_PAGE) {
    const { payments } = await connection.sdk.listPayments({
      typeFilter: [PaymentType.Send],
      statusFilter: [PaymentStatus.Pending],
      assetFilter: undefined,
      paymentDetailsFilter: undefined,
      fromTimestamp: undefined,
      toTimestamp: undefined,
      offset,
      limit: PENDING_PAGE,
      sortAscending: undefined,
    })
    ids.push(...payments.filter(p => !isConversionLeg(p)).map(p => p.id))
    if (payments.length < PENDING_PAGE) {
      return ids
    }
  }
}

// Reads the end of every recorded send from what the SDK stored. The first sync of each connect
// stores an end reached while the app was away and sends no event for it (sdk/sync.rs,
// initial_synced_watcher; sync.rs, reconcile_pending_payments), so this runs at connect, at each
// first Synced and on a return from the background, and the events cover the rest. A torn record is
// rebuilt from the sends the SDK still holds pending and tells nothing; a read the platform refuses
// tells nothing and touches nothing.
function sweepPendingSends(connection: Connection): void {
  const sweep = async () => {
    const read = await readPendingSends(connection.walletId)
    if (read.kind === 'torn') {
      await rebuildPendingSends(connection.walletId, await stillPendingSends(connection))
      return
    }
    for (const paymentId of read.ids) {
      await checkPendingSend(connection, paymentId).catch(() => undefined)
    }
  }
  sweep().catch(() => undefined)
}

// Follows a send a confirm left pending for SEND_WAIT_MS. Resolves `complete` or `failed` when the
// SDK's word comes within the wait, and the screen shows it; `pending` when it does not, and from then
// on the wallet's record follows the send to its end.
//
// The SDK polls a Lightning send for about 185 s (lightning_sender.rs, MAX_POLL_ATTEMPTS) and then
// stops with no event and no write. Past that only a sync moves the row (sync.rs,
// reconcile_pending_payments), and a receiver holding the HTLC keeps it pending for days.
export function sparkFollowSend(handle: string): Promise<SparkSendStatus> {
  const connection = live
  const paymentId = unsettledSend?.handle === handle ? unsettledSend.paymentId : undefined
  if (!connection || paymentId === undefined) {
    return Promise.resolve('pending')
  }
  unsettledSend = null
  heldByScreen.add(paymentId)
  return new Promise(resolve => {
    let over = false
    let listener: string | undefined
    const remove = (id: string) => {
      connection.sdk.removeEventListener(id).catch(() => undefined)
    }
    const finish = (outcome: SparkSendStatus) => {
      if (over) {
        return
      }
      over = true
      clearTimeout(timer)
      if (listener !== undefined) {
        remove(listener)
      }
      resolve(outcome)
      if (outcome === 'pending') {
        heldByScreen.delete(paymentId)
        // A word the record skipped while the screen held the send is read back here.
        checkPendingSend(connection, paymentId).catch(() => undefined)
        return
      }
      // The screen shows this end itself, so the record lets the send go without a notice.
      settlePendingSend(connection.walletId, paymentId)
        .catch(() => false)
        .finally(() => heldByScreen.delete(paymentId))
    }
    const timer = setTimeout(() => finish('pending'), SEND_WAIT_MS)
    const follow = async () => {
      const id = await connection.sdk.addEventListener(
        shielded(event => {
          const outcome = sendOutcomeFromEvent(event, paymentId)
          if (outcome) {
            finish(outcome)
          }
        }),
      )
      if (over) {
        remove(id)
        return
      }
      listener = id
      // Read only now, since the word may have come between the send's return and the listener, and
      // from here on neither side of that gap can miss it.
      const { payment } = await connection.sdk.getPayment({ paymentId })
      const status = toSendStatus(payment.status)
      if (status !== 'pending') {
        finish(status)
      }
    }
    // A read that fails stays pending: the listener and the timer still end this.
    follow().catch(() => undefined)
  })
}

// LNURL-withdraw per LUD-03 pulls sats in, the invoice minted on the device and paid by the endpoint.
export type SparkLnurlWithdraw = {
  handle: string
  /** Minimum withdrawable, in sats, the endpoint quoting in millisats. */
  minSat: number
  maxSat: number
  description: string
}

const lnurlWithdrawRequests = new Map<string, LnurlWithdrawRequestDetails>()

// Held at the read as well as at the pull, so a voucher opened on a held wallet says so before an amount
// is asked for.
export async function sparkParseLnurlWithdraw(destination: string): Promise<SparkLnurlWithdraw> {
  const parsed = await (await receiverFreeOfExit()).parse(paymentInput(destination))
  const tag: string = parsed.tag
  if (tag !== 'LnurlWithdraw') {
    throw new Error('not an lnurl-withdraw voucher')
  }
  const details = (parsed.inner as [LnurlWithdrawRequestDetails])[0]
  const handle = `lnurl_wd_${++lnurlHandleSeq}`
  lnurlWithdrawRequests.set(handle, details)
  return {
    handle,
    minSat: Math.ceil(Number(details.minWithdrawable) / 1000),
    maxSat: Math.floor(Number(details.maxWithdrawable) / 1000),
    description: details.defaultDescription,
  }
}

// With completionTimeoutSecs unset the call returns at once, so an undefined payment is pending, not failed.
export async function sparkConfirmLnurlWithdraw(
  handle: string,
  amountSat: number,
): Promise<SparkSendStatus> {
  const details = lnurlWithdrawRequests.get(handle)
  if (!details) {
    throw new Error('lnurl-withdraw not parsed')
  }
  lnurlWithdrawRequests.delete(handle)
  const res = await sending(async () =>
    (await receiverFreeOfExit()).lnurlWithdraw({
      amountSats: BigInt(amountSat),
      withdrawRequest: details,
      completionTimeoutSecs: undefined,
    }),
  )
  return res.payment === undefined ? 'pending' : toSendStatus(res.payment.status)
}

// The first answer of a Lightning card's server, as it came, amounts in millisats. Charge mode sends that
// server the charge's own invoice (cardTap.ts), because `lnurlWithdraw` takes none and mints another,
// which would leave two payable invoices for one sale.
export type SparkCardRequest = {
  /** The URL the SDK fetched, which says whose answer this is. */
  url: string
  callback: string
  k1: string
  minMsat: bigint
  maxMsat: bigint
}

// Reads a card from its `lnurlw://` text, the one form the SDK takes a card in, since it reads a bare
// `https://` URL as no destination at all. The request carries the card's own URL and nothing of the
// charge. Throws CardRefused, CardNotPayable, or whatever kept the server from being read.
export async function sparkReadCard(input: string): Promise<SparkCardRequest> {
  const sdk = await receiverFreeOfExit()
  const parsed = await sdk.parse(input).catch((cause: unknown) => {
    throw cardReadFailure(cause)
  })
  const tag: string = parsed.tag
  if (tag !== 'LnurlWithdraw') {
    throw new CardNotPayable()
  }
  const { url, callback, k1, minWithdrawable, maxWithdrawable } = (
    parsed.inner as [LnurlWithdrawRequestDetails]
  )[0]
  return { url, callback, k1, minMsat: minWithdrawable, maxMsat: maxWithdrawable }
}

// LNURL-auth per LUD-04 and LUD-05: the SDK derives a key for the site's domain from the wallet's
// words, signs the site's challenge with it and calls the site once. Nothing is spent or received, so
// the emergency exit's holds, which guard funds, do not apply: the SDK's lnurl_auth reaches only its
// signer and that one call (sdk/lnurl/mod.rs at 0.29.0).
export type SparkLnurlAuth = {
  handle: string
  /** The site's host as the SDK read it, lower case and in its ASCII form, which LUD-04 says to show. */
  domain: string
  action: LnurlAuthAction
  /** The wallet whose key signs, the one connected at the read. */
  walletId: string
}

// What the site said. `unconfirmed` is a call that failed or an answer that did not read, after which
// the site may or may not hold the signature, so nothing may say the person is signed in.
export type SparkLnurlAuthOutcome = 'ok' | 'refused' | 'unconfirmed'

// The connection the read came from signs or nothing does: another one is another wallet, whose key is
// another account on the site, and the screen named the first. Nothing was signed or sent.
export class SparkSignerMoved extends Error {
  constructor() {
    super('spark signer moved between the read and the sign-in')
    this.name = 'SparkSignerMoved'
  }
}

const lnurlAuthRequests = new Map<string, { details: LnurlAuthRequestDetails; connection: Connection }>()

// The SDK reads a sign-in request from its URL alone and asks the site nothing (resolve_lnurl), so this
// sends nothing anywhere.
export async function sparkParseLnurlAuth(destination: string): Promise<SparkLnurlAuth> {
  const connection = requireConnection()
  const parsed = await connection.sdk.parse(paymentInput(destination))
  if (live !== connection) {
    throw new SparkSignerMoved()
  }
  const tag: string = parsed.tag
  if (tag !== 'LnurlAuth') {
    throw new Error('not an lnurl-auth request')
  }
  const details = (parsed.inner as [LnurlAuthRequestDetails])[0]
  // A URL without tag=login is fetched, and a body that only has k1 deserializes as a sign-in whose
  // domain and url the SDK never fills (input/models.rs at 0.29.0). Such a request names no site and
  // cannot be signed, so it is no sign-in at all.
  if (details.domain === '' || details.url === '') {
    throw new Error('not an lnurl-auth request')
  }
  const handle = `lnurl_auth_${++lnurlHandleSeq}`
  lnurlAuthRequests.set(handle, { details, connection })
  return { handle, domain: details.domain, action: authActionOf(details.action), walletId: connection.walletId }
}

// A read the screen no longer shows, so its request is not kept for a tap that cannot come.
export function sparkForgetLnurlAuth(handle: string): void {
  lnurlAuthRequests.delete(handle)
}

// One read signs once: the handle is spent before the call, so a second tap finds nothing. The site's
// k1 is single use anyway, and a second signature would only meet its refusal.
export async function sparkLnurlAuth(handle: string): Promise<SparkLnurlAuthOutcome> {
  const request = lnurlAuthRequests.get(handle)
  if (!request) {
    throw new Error('lnurl-auth not parsed')
  }
  lnurlAuthRequests.delete(handle)
  if (live !== request.connection) {
    throw new SparkSignerMoved()
  }
  let tag: string
  try {
    tag = (await sending(() => request.connection.sdk.lnurlAuth(request.details))).tag
  } catch {
    return 'unconfirmed'
  }
  if (tag === 'Ok') {
    return 'ok'
  }
  return tag === 'ErrorStatus' ? 'refused' : 'unconfirmed'
}

// --- On-chain deposits, claiming or refunding what the deposit address received ---
// A deposit the SDK did not auto-claim stays stuck until claimed by hand, so Home surfaces it.

// Refused on price alone the deposit is still claimable, so the quoted fee travels with it to be
// approved by hand. Any other claim error is the latest attempt's, and the claim is tried again: by
// the card's Try again, and by the SDK on each sync for a mature deposit (sdk/sync.rs,
// check_and_claim_static_deposits).
export type SparkDeposit = {
  txid: string
  vout: number
  amountSat: number
  claimable: boolean
  quotedFeeSat?: number
  stage: DepositStage
  // Can go back to a Bitcoin address. A mature deposit with no error belongs to the automatic claim.
  refundable: boolean
  refundTxId?: string
  // `pending` is signed and stored but not seen on the network, `broadcast` was accepted by it.
  refundState?: 'pending' | 'broadcast'
  // Why the network refused the refund, which only a new one at a higher fee can fix.
  refundError?: string
}

// Where a pending deposit stands. `arriving` is on its way with nothing to do, `needsFee` waits for a
// fee to be accepted, `tooSmall` would credit under the dust limit after the claim fee, which no ceiling
// changes and the SDK's next pass clears if fees fall, `stuck` failed for another reason, and `returning`
// is being sent back. `stuck` is the last pass's failure, not a verdict: the SDK claims every deposit
// again on each sync and overwrites it, and a quote or fee read that failed on the network lands here
// too (`mature_quote_error`, sdk/deposits.rs, 0.28).
export type DepositStage = 'arriving' | 'needsFee' | 'tooSmall' | 'stuck' | 'returning'

function quotedClaimFee(error: DepositClaimError | undefined): number | undefined {
  return error?.tag === DepositClaimError_Tags.MaxDepositClaimFeeExceeded
    ? Number(error.inner.requiredFeeSats)
    : undefined
}

// A deposit credited early stays listed until the provider spends its output, and the operators' feed
// later marks it mature with no error, so maturity alone would offer money that already arrived.
function creditedEarly(d: DepositInfo): boolean {
  const tag = d.instantClaimStatus?.tag
  return tag === InstantClaimStatus_Tags.Claimed || tag === InstantClaimStatus_Tags.Submitted
}

function refundStateOf(d: DepositInfo): Pick<SparkDeposit, 'refundState' | 'refundError'> {
  if (d.refundState === undefined) {
    return {}
  }
  if (d.refundState.tag === RefundState_Tags.Broadcast) {
    return { refundState: 'broadcast' }
  }
  const { lastError } = d.refundState.inner
  return lastError === undefined
    ? { refundState: 'pending' }
    : { refundState: 'pending', refundError: lastError }
}

// A refused claim is recorded on a mature deposit only, so anything younger is still on its way.
function depositStage(d: DepositInfo, quotedFeeSat: number | undefined): DepositStage {
  if (d.refundTxId !== undefined) {
    return 'returning'
  }
  if (creditedEarly(d) || !d.isMature || d.claimError === undefined) {
    return 'arriving'
  }
  if (d.claimError.tag === DepositClaimError_Tags.DepositTooSmall) {
    return 'tooSmall'
  }
  return quotedFeeSat === undefined ? 'stuck' : 'needsFee'
}

export async function sparkListUnclaimedDeposits(): Promise<SparkDeposit[]> {
  const res = await requireSdk().listUnclaimedDeposits({})
  // Claimed is already a payment in the history, so it stays out or the money shows twice. Submitted
  // has no payment yet, so it stays in or the money shows nowhere.
  const pending = res.deposits.filter(
    d => d.instantClaimStatus?.tag !== InstantClaimStatus_Tags.Claimed,
  )
  return pending.map(d => {
    const quotedFeeSat = quotedClaimFee(d.claimError)
    return {
      txid: d.txid,
      vout: d.vout,
      amountSat: Number(d.amountSats),
      // claim_deposit does not refuse a deposit being refunded, so the refund has to rule it out here.
      claimable:
        d.isMature &&
        !creditedEarly(d) &&
        d.refundTxId === undefined &&
        (d.claimError === undefined || quotedFeeSat !== undefined),
      quotedFeeSat,
      stage: depositStage(d, quotedFeeSat),
      refundable:
        d.isMature && d.claimError !== undefined && d.refundTxId === undefined && !creditedEarly(d),
      ...(d.refundTxId === undefined ? {} : { refundTxId: d.refundTxId }),
      ...refundStateOf(d),
    }
  })
}

// Without an explicit ceiling the SDK falls back to the configured one, so a manual claim could never
// clear what the automatic pass refused. The ceiling given is stored on the deposit: a later automatic
// claim of it once mature runs under the larger of this and the configured one, and an early claim
// under this alone (`mature_claim_ceiling`, sdk/sync.rs, 0.27.2). Claiming without one clears it.
//
// 'deferred' means nothing was claimed and no call is needed: the automatic pass retries it. A mature
// deposit never defers, it settles or throws.
export async function sparkClaimDeposit(
  txid: string,
  vout: number,
  maxFeeSat?: number,
): Promise<SparkSendStatus | 'deferred'> {
  const res = await sending(async () =>
    (await receiverFreeOfExit()).claimDeposit({
      txid,
      vout,
      maxFee: maxFeeSat === undefined ? undefined : flatClaimCeiling(BigInt(maxFeeSat)),
    }),
  )
  switch (res.outcome.tag) {
    case ClaimDepositOutcome_Tags.Settled:
      return toSendStatus(res.outcome.inner.payment.status)
    // An early claim is accepted before it settles, so there is no payment yet.
    case ClaimDepositOutcome_Tags.Submitted:
      return 'pending'
    case ClaimDepositOutcome_Tags.Deferred:
      return 'deferred'
  }
}

// Fixed rather than a rate, so what arrives is exactly the amount less feeSat, the figure the person
// confirmed. The SDK stores the signed refund before it broadcasts and throws if the network refuses,
// so a throw here does not mean nothing happened: read the deposit again to see where it stands.
// A refund pays the whole deposit away, its fee out of it, so what leaves is the deposit's value as the
// SDK lists it. A deposit the list does not answer for is unknown.
async function refundSpend(txid: string, vout: number): Promise<Spend | null> {
  try {
    const { deposits } = await requireSdk().listUnclaimedDeposits({})
    const deposit = deposits.find(d => d.txid === txid && d.vout === vout)
    return deposit ? { kind: 'sats', sats: Number(deposit.amountSats) } : null
  } catch {
    return null
  }
}

function refundHandle(txid: string, vout: number, destinationAddress: string, feeSat: number): string {
  return `refund|${txid}:${vout}|${destinationAddress}|${feeSat}`
}

export async function sparkStreetCheckRefund(
  txid: string,
  vout: number,
  destinationAddress: string,
  feeSat: number,
): Promise<StreetPrecheck> {
  return streetPrecheck(await refundSpend(txid, vout), refundHandle(txid, vout, destinationAddress, feeSat))
}

export async function sparkRefundDeposit(
  txid: string,
  vout: number,
  destinationAddress: string,
  feeSat: number,
  street: StreetOptions = {},
): Promise<string> {
  const res = await sending(async () => {
    await passStreet(refundHandle(txid, vout, destinationAddress, feeSat), await refundSpend(txid, vout), street.approval)
    return requireSdk().refundDeposit({
      txid,
      vout,
      destinationAddress,
      fee: new Fee.Fixed({ amount: BigInt(feeSat) }),
    })
  })
  return res.txId
}

// The Bitcoin address a refund may pay, or null for anything else. A BIP21 that names a Spark leg or an
// invoice resolves to that leg, so it is refused here rather than paid on-chain against its intent.
export async function sparkRefundAddress(input: string): Promise<string | null> {
  const info = await sparkInspectDestination(input)
  return info.kind === 'bitcoinAddress' ? (info.resolved ?? input.trim()) : null
}

// Rates in sat/vByte, mapping the SDK's fastest/half-hour/economy tiers onto fast/medium/slow.
export type SparkFeeRates = { fast: number; medium: number; slow: number }

export async function sparkRecommendedFees(): Promise<SparkFeeRates> {
  const fees = await requireSdk().recommendedFees()
  return {
    fast: Number(fees.fastestFee),
    medium: Number(fees.halfHourFee),
    slow: Number(fees.economyFee),
  }
}

// --- Recovering funds onto the chain ---
// The quote and the recovery go through unchanged: `recoverFunds` wants the quote it gave, and
// `checkRecoverFunds` the recovery it returned, which the SDK does not keep.

export type SparkRecoverQuote = PrepareRecoverFundsResponse
export type SparkRecovery = RecoverFundsResponse

// `done` is the SDK's word that every transaction confirmed, `redo` that these can no longer finish.
export type SparkRecoveryVerdict = 'valid' | 'done' | 'redo'
export type SparkRecoveryCheck = { recovery: SparkRecovery; verdict: SparkRecoveryVerdict }

// `ready` is broadcast now. `waiting` needs something it depends on to confirm first, `timelock` a block
// that has yet to come, and `unverified` is a step the chain could not be read for.
export type SparkRecoveryStage = 'confirmed' | 'ready' | 'waiting' | 'timelock' | 'unverified'

export type SparkRecoveryStep = {
  txid: string
  txHex: string
  // The child that pays for this step, which goes out with it as a pair.
  cpfpTxHex: string | undefined
  stage: SparkRecoveryStage
  cooperative: boolean
  spendableAtHeight: number | undefined
}

function recoveryStep(tx: SparkRecovery['transactions'][number]): SparkRecoveryStep {
  const stage = (): SparkRecoveryStage => {
    switch (tx.status.tag) {
      case ExitTransactionStatus_Tags.Confirmed:
        return 'confirmed'
      case ExitTransactionStatus_Tags.Ready:
        return 'ready'
      case ExitTransactionStatus_Tags.WaitingForTimelock:
        return 'timelock'
      case ExitTransactionStatus_Tags.Unverified:
        return 'unverified'
      default:
        return 'waiting'
    }
  }
  return {
    txid: tx.txid,
    txHex: tx.txHex,
    cpfpTxHex: tx.cpfpTxHex,
    stage: stage(),
    cooperative: tx.kind === RecoveryTxKind.Cooperative,
    spendableAtHeight:
      tx.status.tag === ExitTransactionStatus_Tags.WaitingForTimelock ? tx.status.inner.spendableAtHeight : undefined,
  }
}

// The transactions that pay the destination, which is what a relay's dust limit is held against.
export function sparkRecoveryPayouts(recovery: SparkRecovery): string[] {
  return recovery.transactions
    .filter(tx => tx.kind === RecoveryTxKind.Cooperative || tx.kind === RecoveryTxKind.Sweep)
    .map(tx => tx.txHex)
}

export const sparkLeafIsCooperative = (leaf: SparkRecovery['leaves'][number]): boolean =>
  leaf.method === RecoveryMethod.Cooperative

export function sparkRecoverySteps(recovery: SparkRecovery): SparkRecoveryStep[] {
  return recovery.transactions.map(recoveryStep)
}

// Why leaves stayed out of a quote. Unverified, FundsNotFound and NotRecoverable all come down to the
// device not holding, or not finding, what a recovery needs, whatever the fee rate. OperatorsUnavailable
// is the one that only asks to prepare again later, whatever else the quote holds.
export function sparkSkippedReasons(quote: SparkRecoverQuote): {
  feeTooHigh: boolean
  noData: boolean
  operators: boolean
} {
  const tags = quote.skipped.map(leaf => leaf.reason.tag)
  return {
    feeTooHigh: tags.includes(SkippedLeafReason_Tags.FeeExceedsValue),
    noData: tags.some(
      tag => tag !== SkippedLeafReason_Tags.FeeExceedsValue && tag !== SkippedLeafReason_Tags.OperatorsUnavailable,
    ),
    operators: tags.includes(SkippedLeafReason_Tags.OperatorsUnavailable),
  }
}

// A leaf out for either of these stayed out on a read that failed, not on anything the SDK knows of it.
export const sparkLeafUnverified = (quote: SparkRecoverQuote): boolean =>
  quote.skipped.some(
    leaf =>
      leaf.reason.tag === SkippedLeafReason_Tags.Unverified ||
      leaf.reason.tag === SkippedLeafReason_Tags.OperatorsUnavailable,
  )

export type SparkFundingStrategy = CpfpFundingStrategy

// 'all' reaches the leaves still in the balance, which is for the day the operators are gone. A repeat
// of a recovery names its leaves, the only selection that keeps one a new fee rate would drop.
export type SparkRecoverSelection = 'recoverable' | 'all' | { leafIds: string[] }

function exitLeaves(selection: SparkRecoverSelection): ExitLeafSelection {
  if (selection === 'recoverable') {
    return new ExitLeafSelection.RecoverableOnly()
  }
  return selection === 'all'
    ? new ExitLeafSelection.All()
    : new ExitLeafSelection.Specific({ leafIds: selection.leafIds })
}

// The rate a recovery is prepared at, or null when the SDK cannot say. A recovery is built for that one
// rate, and a guess below the relay minimum goes nowhere, so the caller stops instead of choosing.
export async function sparkExitFeeRate(tier: 'medium' | 'fast' = 'medium'): Promise<bigint | null> {
  try {
    const rate = (await sparkRecommendedFees())[tier]
    return Number.isFinite(rate) && rate > 0 ? BigInt(Math.ceil(rate)) : null
  } catch {
    return null
  }
}

// Funding is always P2WPKH, the address exitFeeKey derives. The SDK ignores the kind when the quote
// has nothing to fund.
export async function sparkPrepareRecoverFunds(request: {
  feeRateSatPerVbyte: bigint
  destination: string
  selection: SparkRecoverSelection
  // Unset funds one UTXO per branch. A plan hands back the strategy it was built with.
  fundingStrategy?: SparkFundingStrategy
}): Promise<SparkRecoverQuote> {
  return sending(() =>
    requireSdk().prepareRecoverFunds({
      feeRateSatPerVbyte: request.feeRateSatPerVbyte,
      destination: request.destination,
      fundingKind: new CpfpFundingKind.P2wpkh(),
      fundingStrategy: request.fundingStrategy,
      selection: exitLeaves(request.selection),
    }),
  )
}

export type SparkExitFunding = {
  utxos: { txid: string; vout: number; valueSat: number }[]
  // Compressed, in hex, as the SDK's P2wpkh input asks.
  publicKey: string
  secretKey: Uint8Array
}

// A quote with no `funding` takes neither inputs nor a signer, as the doc says. The bytes the signer
// is built from are a copy, wiped once the call ends.
// What an exit's approval is bound to: the leaves it moves, where to and at what rate.
function exitHandle(quote: SparkRecoverQuote): string {
  const leaves = quote.leaves.map(leaf => leaf.leafId).sort()
  return `exit|${quote.destination}|${quote.feeRateSatPerVbyte}|${leaves.join(',')}`
}

export function sparkStreetCheckExit(quote: SparkRecoverQuote): Promise<StreetPrecheck> {
  return streetPrecheck('everything', exitHandle(quote))
}

// A build for an exit already under way: a live plan of the connected wallet, read from disk, that pays
// where this quote pays. Only an approved first build writes a plan (exitPass.ts, startExit), so its
// rebuilds, for a fee or a redo, move the same funds to the same place and are not asked again.
async function exitContinues(quote: SparkRecoverQuote): Promise<boolean> {
  const walletId = connectedWalletId
  if (walletId === null) {
    return false
  }
  try {
    const plan = await loadExitPlan(walletId)
    return isLivePlan(plan) && plan.walletId === walletId && plan.recovery.destination === quote.destination
  } catch {
    return false
  }
}

// While street protection is on, an exit always asks, whatever the limit: it moves everything. The
// approved first build is noted at the value it recovers, in the same turn of the guard as its
// decision (admitSend); its continuations are not noted again. Unlike a send's, that note is best
// effort: the exit is the way out when nothing else works, the biometric has just approved moving
// everything, and a Keychain that refuses the entry must not keep the funds in. Every other spend
// still sends nothing when its note fails.
async function passExit(quote: SparkRecoverQuote, approval: StreetApproval | undefined): Promise<void> {
  const admission = await admitSend({
    spend: 'everything',
    rates: null,
    history: noHistory,
    key: () => streetKey(exitHandle(quote), 'everything'),
    approval,
    note: { kind: 'sats', sats: Number(quote.recoverableValueSats) },
    noteFailed: (err: unknown) => console.warn(`exit not noted for street protection: ${errorKind(err)}`),
  })
  if (!admission.admitted && !(await exitContinues(quote))) {
    throw new StreetCheckNeeded(admission.reason)
  }
}

export async function sparkRecoverFunds(
  quote: SparkRecoverQuote,
  funding?: SparkExitFunding,
  street: StreetOptions = {},
): Promise<SparkRecovery> {
  const sdk = requireSdk()
  await sending(() => passExit(quote, street.approval))
  if (quote.funding === undefined || funding === undefined) {
    return sending(() => sdk.recoverFunds({ prepared: quote, fundingInputs: [] }, undefined))
  }
  const secret = Uint8Array.from(funding.secretKey)
  const fundingInputs = funding.utxos.map(
    utxo =>
      new CpfpInput.P2wpkh({
        txid: utxo.txid,
        vout: utxo.vout,
        valueSats: BigInt(utxo.valueSat),
        pubkey: funding.publicKey,
      }),
  )
  try {
    return await sending(() =>
      sdk.recoverFunds({ prepared: quote, fundingInputs }, singleKeyCpfpSigner(secret.buffer)),
    )
  } finally {
    secret.fill(0)
  }
}

export async function sparkCheckRecoverFunds(recovery: SparkRecovery): Promise<SparkRecoveryCheck> {
  const answer = await requireSdk().checkRecoverFunds({ recovery })
  const verdict: SparkRecoveryVerdict =
    answer.verdict.tag === RecoveryVerdict_Tags.Done
      ? 'done'
      : answer.verdict.tag === RecoveryVerdict_Tags.Redo
        ? 'redo'
        : 'valid'
  return { recovery: answer.recovery, verdict }
}

// The utxos a recovery was built from, in the form a new build of it takes. A funding input is always
// P2WPKH here, so any other kind reads as absent rather than as an input of the wrong shape.
export function sparkRecoveryFundingUtxos(recovery: SparkRecovery): SparkExitFunding['utxos'] {
  return recovery.fundingInputs.flatMap(input =>
    input.tag === CpfpInput_Tags.P2wpkh
      ? [{ txid: input.inner.txid, vout: input.inner.vout, valueSat: Number(input.inner.valueSats) }]
      : [],
  )
}

// The funding a recovery asks for at the least, as the SDK says when what it was given falls short.
export function sparkMissingFunding(cause: unknown): number | null {
  const { tag, inner } = (cause ?? {}) as { tag?: unknown; inner?: { requiredSats?: unknown } }
  return tag === SdkError_Tags.InsufficientCpfpFunds && typeof inner?.requiredSats === 'bigint'
    ? Number(inner.requiredSats)
    : null
}

// A kept recovery the SDK cannot take back, as after an upgrade: the check refuses it as input, and
// what it names is still good for building again.
export function sparkRecoveryRefused(cause: unknown): boolean {
  return (cause as { tag?: unknown } | null)?.tag === SdkError_Tags.InvalidInput
}

// A Bitcoin address of the network the wallet runs on, as typed, for the end of an exit. Anything
// around it is refused rather than read: a BIP21 can carry other legs, and an exit pays only an address.
export type SparkExitDestination =
  | { status: 'ok'; address: string }
  // The address parsed, and the wallet could not read its own to compare it with.
  | { status: 'unchecked'; address: string }
  | { status: 'refused'; reason: 'notAddress' | 'uri' | 'own' }

const NOT_A_BARE_ADDRESS = /[:?=&\s]/

// The shape of a mainnet address: bech32 data after `bc1`, all in one case, or base58 after the 1 of a P2PKH
// or the 3 of a P2SH. The SDK reads such text on the device, and other text can send a request
// (input/parser/mod.rs at 0.32.0), so only text of this shape reaches `parse`. The length and the checksum
// are left to the SDK, so no address it reads is refused here.
const BITCOIN_ADDRESS_TEXT = /^(?:bc1[02-9ac-hj-np-z]+|BC1[02-9AC-HJ-NP-Z]+|[13][1-9A-HJ-NP-Za-km-z]+)$/
const OWN_ADDRESS_WAIT_MS = 10_000

export async function sparkExitDestination(input: string): Promise<SparkExitDestination> {
  const text = input.trim()
  if (NOT_A_BARE_ADDRESS.test(text)) {
    return { status: 'refused', reason: 'uri' }
  }
  const { sdk, walletId } = requireConnection()
  const parsed = BITCOIN_ADDRESS_TEXT.test(text) ? await sdk.parse(text).catch(() => null) : null
  if (parsed?.tag !== 'BitcoinAddress') {
    return { status: 'refused', reason: 'notAddress' }
  }
  const { address, network } = (parsed.inner as readonly [BitcoinAddressDetails])[0]
  if (network !== BitcoinNetwork.Bitcoin) {
    return { status: 'refused', reason: 'notAddress' }
  }
  // Paying an address of the wallet's own hands the funds back to the operators the exit is leaving, and
  // one the SDK archived is as much the wallet's as the active one. The list of those handed out here is
  // on the device and refuses with the operators gone.
  const listed = await answerWithin(wasHandedOut(walletId, address), OWN_ADDRESS_WAIT_MS)
  if (listed) {
    return { status: 'refused', reason: 'own' }
  }
  // The operators answer this read, so with them gone it fails. That says nothing about the address and
  // must not stop the exit on the day it exists for, so the person gets the choice. So does a list that
  // could not be read.
  const own = await answerWithin(onchainAddress(sdk, false).catch(() => null), OWN_ADDRESS_WAIT_MS)
  if (own !== null && own.destination.toLowerCase() === address.toLowerCase()) {
    return { status: 'refused', reason: 'own' }
  }
  return own === null || listed === null ? { status: 'unchecked', address } : { status: 'ok', address }
}

// --- Contacts (an address book of saved payees) ---
// The SDK owns the storage, and a saved payee pays through the LNURL-pay flow.

export type SparkContact = {
  id: string
  name: string
  /** A Lightning address (user@domain), the SDK's paymentIdentifier. */
  address: string
}

export async function sparkListContacts(): Promise<SparkContact[]> {
  const contacts = await requireSdk().listContacts({ offset: undefined, limit: undefined })
  return contacts.map(c => ({ id: c.id, name: c.name, address: c.paymentIdentifier }))
}

export async function sparkAddContact(name: string, address: string): Promise<SparkContact> {
  const c = await requireSdk().addContact({ name, paymentIdentifier: address })
  return { id: c.id, name: c.name, address: c.paymentIdentifier }
}

export async function sparkUpdateContact(id: string, name: string, address: string): Promise<void> {
  await requireSdk().updateContact({ id, name, paymentIdentifier: address })
}

export async function sparkDeleteContact(id: string): Promise<void> {
  await requireSdk().deleteContact(id)
}

export type SparkAddressRead = { status: 'ok'; address: string } | { status: 'wrong' } | { status: 'unread' }

// Only text of a bare Spark address's shape reaches `parse`, so the parse is the SDK's offline bech32m
// decode and never a server: an invoice, a lightning address, a URI or a Bitcoin address is refused
// before it, with no network to be down.
const SPARK_ADDRESS_TEXT = /^spark(?:rt|t|s)?1[02-9ac-hj-np-z]+$/i

/**
 * What a contact's Spark address field holds: a mainnet Spark address, as the SDK reads it, or not one.
 * A Spark invoice, another network's address and anything else is `wrong`. `unread` is a wallet not
 * connected yet, which says nothing about the text.
 */
export async function sparkReadSparkAddress(text: string): Promise<SparkAddressRead> {
  const input = text.trim()
  if (!SPARK_ADDRESS_TEXT.test(input)) {
    return { status: 'wrong' }
  }
  let sdk: BreezSdkInterface
  try {
    sdk = requireSdk()
  } catch {
    return { status: 'unread' }
  }
  let parsed: InputType
  try {
    parsed = await sdk.parse(input)
  } catch {
    return { status: 'wrong' }
  }
  if (parsed.tag !== 'SparkAddress') {
    return { status: 'wrong' }
  }
  const details = (parsed.inner as readonly [SparkAddressDetails])[0]
  // Bech32m is one case, so the kept form is lower case whatever case was pasted.
  const address = details.address.toLowerCase()
  if (details.network !== BitcoinNetwork.Bitcoin || address !== input.toLowerCase()) {
    return { status: 'wrong' }
  }
  return { status: 'ok', address }
}

// A webhook the Spark provider holds for the wallet, which it POSTs the wallet's payment events to,
// signed with the secret it was registered with (guide/webhooks.html). `events` are the binding's tags,
// and an event this binding does not know reads as `Unknown:<name>`.
export type SparkWebhook = {
  id: string
  url: string
  events: string[]
}

function listWebhooksOn(sdk: BreezSdkInterface): Promise<SparkWebhook[]> {
  return sdk.listWebhooks().then(hooks =>
    hooks.map(h => ({
      id: h.id,
      url: h.url,
      events: h.eventTypes.map(e => (e.tag === WebhookEventType_Tags.Unknown ? `Unknown:${e.inner[0]}` : e.tag)),
    })),
  )
}

// Every payment event the provider has: a Lightning receive on an invoice the wallet made, a Lightning
// send that finished either way (a hold invoice settling hours later included), an on-chain send, and
// an on-chain deposit claimed. Resolves to the provider's id for the webhook.
async function registerWebhookOn(sdk: BreezSdkInterface, url: string, secret: string): Promise<string> {
  const { webhookId } = await sdk.registerWebhook({
    url,
    secret,
    eventTypes: [
      new WebhookEventType.LightningReceiveFinished(),
      new WebhookEventType.LightningSendFinished(),
      new WebhookEventType.CoopExitFinished(),
      new WebhookEventType.StaticDepositFinished(),
    ],
  })
  return webhookId
}

export function sparkListWebhooks(): Promise<SparkWebhook[]> {
  return listWebhooksOn(requireSdk())
}

export function sparkRegisterWebhook(url: string, secret: string): Promise<string> {
  return registerWebhookOn(requireSdk(), url, secret)
}

export async function sparkUnregisterWebhook(webhookId: string): Promise<void> {
  await requireSdk().unregisterWebhook({ webhookId })
}

export type SparkWebhookSession = {
  list(): Promise<SparkWebhook[]>
  register(url: string, secret: string): Promise<string>
  unregister(webhookId: string): Promise<void>
}

// The webhook calls of one connection, refused when that connection is not `walletId`'s, refused at
// each call when its identity is not `pubkey`, and refused again once it is no longer live. A pass
// that started on one wallet therefore never lists, removes or registers on the wallet switched to,
// nor on the same id opened with other words, whose webhooks, secret and removal marker are their own.
export function sparkWebhookSession(walletId: string, pubkey: string): SparkWebhookSession {
  const connection = requireConnection()
  if (connection.walletId !== walletId) {
    throw new Error('spark connected as another wallet')
  }
  const sdk = async (): Promise<BreezSdkInterface> => {
    const identity = live === connection ? (connection.identity ?? (await identityOf(connection))) : null
    if (live !== connection) {
      throw new Error('spark not connected')
    }
    if (identity !== pubkey) {
      throw new Error('spark connected as another identity')
    }
    return connection.sdk
  }
  return {
    list: async () => listWebhooksOn(await sdk()),
    register: async (url, secret) => registerWebhookOn(await sdk(), url, secret),
    unregister: async webhookId => {
      await (await sdk()).unregisterWebhook({ webhookId })
    },
  }
}

// Every conversion has bitcoin on one side, so one token and the direction name both.
type PreparedConversion = {
  prepared: PrepareSendPaymentResponse
  tokenId: string | undefined
  fromBitcoin: boolean
}

const preparedConversions = new Map<string, PreparedConversion>()
let convHandleSeq = 0

export type SparkConvertQuote = {
  handle: string
  /** What leaves, in base units of the source asset, so sats from BTC and token units from a token. */
  spentBaseUnits: number
  /** What arrives, in base units of the destination asset. */
  receivedBaseUnits: number
  /** The two figures above as the SDK gave them, since a double drops a token's digits past about 15. */
  spentExact?: bigint
  receivedExact?: bigint
  /** What the provider is expected to give when `receivedBaseUnits` is the floor of an exact input. */
  expectedBaseUnits?: number
  /** Conversion fee, in sats when converting from BTC, else in token base units. */
  feeBaseUnits: number | undefined
}

// On an exact input the SDK's amountOut is the floor it accepts, the provider's estimate cut by the
// slippage allowed (ConversionAmount::AmountIn in token_conversion/orchestra), so a cost read from it
// counts the whole allowance as if the provider had charged it. The two exact-input calls here allow
// the same.
function expectedOfFloor(floor: bigint): number {
  return Math.round((Number(floor) * 10_000) / (10_000 - CONVERT_MAX_SLIPPAGE_BPS))
}

// One prepared conversion for a desired OUTPUT in destination base units. Direction is inferred from
// which side is BTC, so an undefined `toTokenId` means a conversion to BTC.
async function prepareConvertForOutput(
  selfAddress: string,
  fromTokenId: string | undefined,
  toTokenId: string | undefined,
  outBaseUnits: number | bigint,
): Promise<SparkConvertQuote> {
  const conversionType =
    toTokenId === undefined
      ? new ConversionType.ToBitcoin({ fromTokenIdentifier: fromTokenId ?? '' })
      : new ConversionType.FromBitcoin()
  const prepared = await requireSdk().prepareSendPayment({
    paymentRequest: new PaymentRequest.Input({ input: selfAddress }),
    // A typed output is exact already, while the search's own steps are doubles to round.
    amount:
      typeof outBaseUnits === 'bigint'
        ? outBaseUnits > 0n
          ? outBaseUnits
          : 1n
        : BigInt(Math.max(1, Math.round(outBaseUnits))),
    tokenIdentifier: toTokenId,
    conversionOptions: ConversionOptions.create({
      conversionType,
      maxSlippageBps: CONVERT_MAX_SLIPPAGE_BPS,
    }),
    feePolicy: undefined,
  })
  const est = prepared.conversionEstimate
  const handle = `spark_conv_${++convHandleSeq}`
  preparedConversions.set(handle, {
    prepared,
    tokenId: toTokenId ?? fromTokenId,
    fromBitcoin: toTokenId !== undefined,
  })
  return {
    handle,
    spentBaseUnits: est ? Number(est.amountIn) : 0,
    receivedBaseUnits: est ? Number(est.amountOut) : Number(prepared.amount),
    ...(est ? { spentExact: est.amountIn } : {}),
    receivedExact: est ? est.amountOut : prepared.amount,
    feeBaseUnits: est ? Number(est.fee) : undefined,
  }
}

// The SDK has no standalone convert, so this is a send to the wallet's own Spark address carrying a
// conversion step. The conversion is exact-OUT, hence `receiveBaseUnits` is the desired output, a bigint
// when typed in a token, since a double cannot carry an 18-place figure.
export function sparkPrepareConvert(
  fromTokenId: string | undefined,
  toTokenId: string | undefined,
  receiveBaseUnits: number | bigint,
): Promise<SparkConvertQuote> {
  return sending(async () => {
    const selfAddress = (await ownReceive('spark')).destination
    return prepareConvertForOutput(selfAddress, fromTokenId, toTokenId, receiveBaseUnits)
  })
}

// A token spent into sats takes its exact input. Sats are whole, so an exact output reaches the spend
// only to within one sat of token, left behind as a remainder. With the token id and an amount in its
// base units the SDK quotes the sats out for that input, the shape Breez's own mainnet tests use, and
// at confirm it converts exactly that input (AmountIn) and, to the wallet's own address, sends nothing.
async function prepareConvertForInput(
  selfAddress: string,
  fromTokenId: string,
  spendBaseUnits: number | bigint,
): Promise<SparkConvertQuote> {
  const prepared = await requireSdk().prepareSendPayment({
    paymentRequest: new PaymentRequest.Input({ input: selfAddress }),
    amount: BigInt(spendBaseUnits),
    tokenIdentifier: fromTokenId,
    conversionOptions: ConversionOptions.create({
      conversionType: new ConversionType.ToBitcoin({ fromTokenIdentifier: fromTokenId }),
      maxSlippageBps: CONVERT_MAX_SLIPPAGE_BPS,
    }),
    feePolicy: undefined,
  })
  const est = prepared.conversionEstimate
  // Without an estimate the SDK would send the token to the wallet's own address, not convert it.
  if (!est) {
    throw new Error('conversion estimate missing')
  }
  const handle = `spark_conv_${++convHandleSeq}`
  preparedConversions.set(handle, { prepared, tokenId: fromTokenId, fromBitcoin: false })
  return {
    handle,
    spentBaseUnits: Number(est.amountIn),
    receivedBaseUnits: Number(est.amountOut),
    spentExact: est.amountIn,
    receivedExact: est.amountOut,
    expectedBaseUnits: expectedOfFloor(est.amountOut),
    feeBaseUnits: Number(est.fee),
  }
}

// One `sending` for the whole search, since a reconnect between two of its prepares fails the quote.
// A token spent into sats goes in exactly, as a bigint when typed; the search over sats reads a double.
export function sparkPrepareConvertBySpend(
  fromTokenId: string | undefined,
  toTokenId: string | undefined,
  spendBaseUnits: number | bigint,
  initialOut: number,
): Promise<SparkConvertQuote> {
  return sending(() => prepareConvertBySpend(fromTokenId, toTokenId, spendBaseUnits, initialOut))
}

// The provider delivers USDB in whole cents, so a finer output is the next cent's quote asked twice.
const USDB_CENT = 10 ** (USDB.decimals - 2)

// Each prepare is several price requests to the provider, and the person waits for them all.
const MAX_SPEND_PREPARES = 3

// Sats into a token have no exact input in the SDK, so the output is stepped until what it costs fits
// the spend. The price is a fixed fee plus a rate. Scaled up from a quote that fits it still fits,
// while scaled down from one that does not it can miss by part of the fee, hence the cent of margin.
// Missing again means the price is moving between the prepares, so the last step goes two overshoots
// below the spend. A quote over the spend is never an answer.
async function prepareConvertBySpend(
  fromTokenId: string | undefined,
  toTokenId: string | undefined,
  exactSpend: number | bigint,
  initialOut: number,
): Promise<SparkConvertQuote> {
  const selfAddress = (await ownReceive('spark')).destination
  if (fromTokenId !== undefined && toTokenId === undefined) {
    return prepareConvertForInput(selfAddress, fromTokenId, exactSpend)
  }
  const spend = Number(exactSpend)
  const created: string[] = []
  let best: { quote: SparkConvertQuote; cents: number } | null = null
  let chosen: string | null = null
  let missed = false
  let cents = Math.max(1, Math.floor(initialOut / USDB_CENT))
  try {
    for (let prepares = 0; prepares < MAX_SPEND_PREPARES; prepares++) {
      const quote = await prepareConvertForOutput(selfAddress, fromTokenId, toTokenId, cents * USDB_CENT)
      created.push(quote.handle)
      const spent = quote.spentBaseUnits
      // No estimate means the SDK would send, not convert.
      if (spent <= 0) {
        break
      }
      if (spent <= spend) {
        best = { quote, cents }
        cents = Math.floor((cents * spend) / spent)
      } else {
        cents = Math.floor((cents * (missed ? 3 * spend - 2 * spent : spend)) / spent) - 1
        missed = true
      }
      // Nothing between the best and the spend, or nothing left to ask for.
      if (cents <= (best?.cents ?? 0)) {
        break
      }
    }
    if (best === null) {
      throw new Error('no conversion fits the spend')
    }
    chosen = best.quote.handle
    return best.quote
  } finally {
    for (const handle of created) {
      if (handle !== chosen) {
        preparedConversions.delete(handle)
      }
    }
  }
}

// Frees a quote the UI dropped, so re-quoting on each keystroke does not pile responses up in memory.
export function sparkDiscardConvertQuote(handle: string): void {
  preparedConversions.delete(handle)
}

export async function sparkConfirmConvert(handle: string): Promise<SparkSendStatus> {
  return (await sparkConfirmConvertLeg(handle)).status
}

// What the SDK quoted, for the row of a conversion it says little about. Detached, since the money has
// moved by now: a conversion never waits on its note nor fails with it. The log carries no amount and
// no id. The estimate's fee is in the asset going in (ConversionEstimate.fee).
function noteConversion(
  sdk: BreezSdkInterface,
  walletId: string | null,
  { prepared, tokenId, fromBitcoin }: PreparedConversion,
  paymentId: string | undefined,
  era: number,
): void {
  const estimate = prepared.conversionEstimate
  if (!estimate || !walletId || !paymentId || tokenId === undefined) {
    return
  }
  const write = async () => {
    const res = await sdk.getTokensMetadata({ tokenIdentifiers: [tokenId] })
    const meta = res.tokensMetadata.find(entry => entry.identifier === tokenId)
    if (!meta) {
      throw new Error('token not known')
    }
    const token = { ticker: meta.ticker, decimals: meta.decimals, identifier: tokenId }
    const bitcoin = { ticker: null, decimals: 0 }
    const [from, to] = fromBitcoin ? [bitcoin, token] : [token, bitcoin]
    await keepConversionNote(
      walletId,
      paymentId,
      {
        from: { ...from, baseUnits: estimate.amountIn.toString() },
        to,
        fee: { ...from, baseUnits: estimate.fee.toString() },
      },
      era,
    )
  }
  write().catch(() => console.warn('conversion note not kept'))
}

// A conversion to the wallet's own address returns once the converted side has landed, so the
// payment's amount is what arrived, in the destination's base units. That payment is the leg that
// arrived, the one row the conversion has in the list. It also throws with the provider already paid,
// when the delivery outlasts the SDK's wait, so a throw is read through convertThrow.
export async function sparkConfirmConvertLeg(
  handle: string,
): Promise<{ status: SparkSendStatus; receivedBaseUnits: number }> {
  const quote = preparedConversions.get(handle)
  if (!quote) {
    throw new Error('spark conversion not prepared')
  }
  preparedConversions.delete(handle)
  // Read before the send, since the wallet can change while it runs and the note belongs to this one.
  // The signer comes from the same connection, or the exit check refuses.
  const walletId = connectedWalletId
  const era = conversionNotesEra(walletId)
  let sdk!: BreezSdkInterface
  const res = await sending(async () => {
    sdk = await signerFreeOfExit()
    return sdk.sendPayment({
      prepareResponse: quote.prepared,
      options: undefined,
      idempotencyKey: undefined,
    })
  })
  const status = toSendStatus(res.payment.status)
  if (status !== 'failed') {
    noteConversion(sdk, walletId, quote, res.payment.id, era)
  }
  return { status, receivedBaseUnits: Number(res.payment.amount ?? 0) }
}

const CONVERSION_LEGS_READ_MS = 5_000

// The conversions to the wallet's own address whose deposit left and whose end is not known, each by the
// id of the leg that left. A conversion that settled has its leg folded under the side that arrived, and
// one the wallet runs by itself has another purpose. Read to the last page, since a leg that settles
// leaves the list and a fixed window would let an older one slide in as if it were new. Null is a read
// that failed or did not answer in time, which says nothing about what left.
export function sparkConversionsInFlight(): Promise<ReadonlySet<string> | null> {
  const read = async () => {
    const { sdk } = requireConnection()
    const ids = new Set<string>()
    for (let offset = 0; ; offset += PENDING_PAGE) {
      const { payments } = await sdk.listPayments({
        typeFilter: [PaymentType.Send],
        // The leg's own transfer completes at once, while the conversion it paid for is still pending.
        statusFilter: undefined,
        assetFilter: undefined,
        paymentDetailsFilter: undefined,
        fromTimestamp: undefined,
        toTimestamp: undefined,
        offset,
        limit: PENDING_PAGE,
        sortAscending: undefined,
      })
      for (const p of payments) {
        const info = ammInfo(p)
        if (info?.status === ConversionStatus.Pending && info.purpose?.tag === ConversionPurpose_Tags.SelfTransfer) {
          ids.add(p.id)
        }
      }
      if (payments.length < PENDING_PAGE) {
        return ids
      }
    }
  }
  return answerWithin(read().catch(() => null), CONVERSION_LEGS_READ_MS)
}

// minFrom is the least spendable in source base units, minTo the least receivable in destination units.
export type SparkConvertLimits = { minFromBaseUnits?: number; minToBaseUnits?: number }

export async function sparkConversionLimits(
  fromTokenId: string | undefined,
  toTokenId: string | undefined,
): Promise<SparkConvertLimits> {
  const conversionType =
    toTokenId === undefined
      ? new ConversionType.ToBitcoin({ fromTokenIdentifier: fromTokenId ?? '' })
      : new ConversionType.FromBitcoin()
  const res = await requireSdk().fetchConversionLimits({ conversionType, tokenIdentifier: toTokenId })
  return {
    minFromBaseUnits: res.minFromAmount === undefined ? undefined : Number(res.minFromAmount),
    minToBaseUnits: res.minToAmount === undefined ? undefined : Number(res.minToAmount),
  }
}

// --- Stable balance, holding the wallet's value in a dollar token instead of in BTC ---
// Eligible tokens are declared at connect in buildConfig, and this is the runtime switch. Each direction
// is a conversion whose deposit the device signs, and the provider holds the value from that deposit
// until it delivers or refunds (docs/trust-model.md, Conversions). Voltz holds it at no point.

export async function sparkGetStableBalance(): Promise<boolean> {
  const settings = await requireSdk().getUserSettings()
  return settings.stableBalanceActiveLabel !== undefined
}

// Turning it off converts the token balance back to BTC, so both directions move user funds.
// Notified right after the stable balance is switched, so chrome that follows the mode repaints on
// the spot rather than waiting for the next payment or reconnect.
const stableBalanceListeners = new Set<(active: boolean) => void>()

export function onStableBalanceChanged(cb: (active: boolean) => void): () => void {
  stableBalanceListeners.add(cb)
  return () => {
    stableBalanceListeners.delete(cb)
  }
}

// Counted as a send, since the switch converts the balance on the instance a reconnect would drop.
// Turning it on sells the wallet's sats, so it waits out an exit. Turning it off sells only the token,
// whose fee is the token's, so it is not held; a connection opened during an exit has no stable balance
// (buildConfig), reads it as off, and the SDK refuses a change to it until the exit ends.
export async function sparkSetStableBalance(active: boolean): Promise<void> {
  await sending(async () =>
    (active ? await signerFreeOfExit() : requireSdk()).updateUserSettings({
      sparkPrivateModeEnabled: undefined,
      stableBalanceActiveLabel: active
        ? new StableBalanceActiveLabel.Set({ label: STABLE_BALANCE_LABEL })
        : new StableBalanceActiveLabel.Unset(),
      // Undefined leaves the setting unchanged, as with sparkPrivateModeEnabled above.
      sparkMasterIdentityPublicKey: undefined,
    }),
  )
  stableBalanceListeners.forEach(cb => cb(active))
}

function historyStatus(status: PaymentStatus): HistoryStatus {
  if (status === PaymentStatus.Failed) {
    return 'failed'
  }
  if (status === PaymentStatus.Pending) {
    return 'pending'
  }
  return 'complete'
}

// What a notice may say about a payment: its rail, its raw amount, and a token's amount in the token's
// unit. A token payment whose record carries no metadata has no unit to read, and says so rather than
// passing its base units off as sats.
// A send past Spark (Orchestra or Boltz) leaves on a Spark transfer and is delivered on another chain,
// so the transfer's rail is not how it went, and the card names none, as the send overlay does.
function paymentFacts(p: Payment): PaymentFacts {
  const crossChain = detailCrossChainSend(p).crossChainSend !== undefined
  const rail = crossChain ? undefined : detailMethod(p)
  const asset = detailAsset(p)
  const token = p.method === SdkPaymentMethod.Token || p.details?.tag === 'Token'
  return {
    sat: Number(p.amount),
    ...(rail ? { rail } : {}),
    ...(crossChain ? { crossChain: true } : {}),
    ...(asset ? { asset: { assetId: asset.assetId, amount: asset.amount } } : token ? { tokenUnread: true } : {}),
  }
}

// The SDK notes payment details can be empty, hence the fallback to the p.method enum.
function detailMethod(p: Payment): PaymentMethod | undefined {
  const details = p.details
  if (details) {
    const tag: string = details.tag
    if (tag === 'Lightning') {
      return 'lightning'
    }
    if (tag === 'Withdraw' || tag === 'Deposit') {
      return 'bitcoin'
    }
    if (tag === 'Spark' || tag === 'Token') {
      return 'spark'
    }
  }
  switch (p.method) {
    case SdkPaymentMethod.Lightning:
      return 'lightning'
    case SdkPaymentMethod.Deposit:
    case SdkPaymentMethod.Withdraw:
      return 'bitcoin'
    case SdkPaymentMethod.Spark:
    case SdkPaymentMethod.Token:
      return 'spark'
    default:
      return undefined
  }
}

// Also read for the answer to a send, which carries the same processed action. An encrypted action
// the SDK could not open has nothing to show, and neither has one it has no preimage for yet.
export function successActionOf(action: SuccessActionProcessed | undefined): HistorySuccessAction | undefined {
  if (action?.tag === SuccessActionProcessed_Tags.Message) {
    return { kind: 'message', text: action.inner.data.message }
  }
  if (action?.tag === SuccessActionProcessed_Tags.Url) {
    const { url, description, matchesCallbackDomain } = action.inner.data
    return { kind: 'url', url, description, ...(matchesCallbackDomain ? {} : { foreignHost: true }) }
  }
  if (action?.tag === SuccessActionProcessed_Tags.Aes) {
    const { result } = action.inner
    return result.tag === AesSuccessActionDataResult_Tags.Decrypted
      ? { kind: 'message', text: result.inner.data.plaintext, description: result.inner.data.description }
      : undefined
  }
  return undefined
}

// A receive has no counterparty to name: the Lightning node key is the wallet's own side, and a Spark
// invoice is what it asked for, so that one reads as the invoice. A token's txHash is a Spark hash and
// a Spark payment's id is its transfer id. Neither is a Bitcoin txid, so neither is surfaced as txId.
function detailEnrichment(p: Payment): Pick<
  HistoryItem,
  | 'txId'
  | 'vout'
  | 'description'
  | 'destination'
  | 'lnAddress'
  | 'invoice'
  | 'transferRef'
  | 'paymentHash'
  | 'preimage'
  | 'comment'
  | 'successAction'
> {
  const details = p.details
  if (!details) {
    return {}
  }
  const sent = p.paymentType === PaymentType.Send
  const inner = details.inner
  if ('destinationPubkey' in inner) {
    const pay = sent ? inner.lnurlPayInfo : undefined
    return {
      description: inner.description ?? undefined,
      // The lightning address takes priority over the raw node pubkey as the counterparty.
      destination: sent ? pay?.lnAddress ?? inner.destinationPubkey : undefined,
      lnAddress: pay?.lnAddress,
      // A QR code carries it in capitals, which BOLT 11 reads the same, so one paid from a scan is put back in
      // small letters, as every other place writes it.
      invoice: inner.invoice?.toLowerCase() || undefined,
      paymentHash: inner.htlcDetails?.paymentHash || undefined,
      preimage: inner.htlcDetails?.preimage || undefined,
      comment: pay?.comment?.trim() ? pay.comment : undefined,
      successAction: successActionOf(pay?.processedSuccessAction),
    }
  }
  // An on-chain send names the address it paid; a deposit's details have no address, and the one it
  // reached is the wallet's own.
  if ('txId' in inner) {
    const paid = sent && 'destinationAddress' in inner ? inner.destinationAddress || undefined : undefined
    return { txId: inner.txId, ...(paid ? { destination: paid, vout: inner.vout } : {}) }
  }
  if ('invoiceDetails' in inner) {
    const invoice = inner.invoiceDetails?.invoice
    return {
      description: inner.invoiceDetails?.description ?? undefined,
      destination: sent ? invoice : undefined,
      invoice: sent ? undefined : invoice,
      transferRef: 'txHash' in inner ? inner.txHash : p.id,
    }
  }
  return {}
}

// `p.amount` on a token payment is that token's base units, so without this 10 USDB reads as "10 sats".
function detailAsset(p: Payment): HistoryAsset | null {
  const details = p.details
  if (details && details.tag === 'Token' && 'metadata' in details.inner) {
    const meta = details.inner.metadata
    return {
      assetId: meta.identifier,
      ticker: meta.ticker,
      amount: formatAssetAmount(Number(p.amount), meta.decimals),
      fee: positiveBaseUnits(p.fees, meta.decimals),
      baseUnits: p.amount.toString(),
      decimals: meta.decimals,
    }
  }
  return null
}

// A cross-chain receive arrives as a plain transfer the SDK later annotates with its source. On a send
// the same info names the destination, so it is read on receives only. One the provider refunded never
// arrived: from SDK 0.28.6 it is a Failed receive under the quote's id, whose info carries the status and
// the refund's transaction (cross_chain/orchestra/mod.rs, failed_receive_payment).
function detailCrossChain(p: Payment): Pick<HistoryItem, 'crossChain'> {
  if (p.paymentType !== PaymentType.Receive) {
    return {}
  }
  const details = p.details
  const info = details && 'conversionInfo' in details.inner ? details.inner.conversionInfo : undefined
  if (info?.tag !== ConversionInfo_Tags.Orchestra) {
    return {}
  }
  const o = info.inner
  const refundTxHash = o.refundTxHash || undefined
  const refunded = o.status === ConversionStatus.Refunded
  return {
    crossChain: {
      chain: o.chain,
      asset: o.asset,
      amountIn: o.assetAmountIn === undefined ? undefined : formatBaseUnitsExact(o.assetAmountIn, o.assetDecimals),
      txHash: o.externalTxHash,
      ...(refunded ? { refund: refundTxHash === undefined ? {} : { txHash: refundTxHash } } : {}),
    },
  }
}

// A send's info names where it went and how far it got. Boltz has no transaction to name: its
// `bridgeRef` is a bridge's tracking handle, not a transaction on the chain.
function detailCrossChainSend(p: Payment): Pick<HistoryItem, 'crossChainSend' | 'destination'> {
  if (p.paymentType !== PaymentType.Send) {
    return {}
  }
  const details = p.details
  const info = details && 'conversionInfo' in details.inner ? details.inner.conversionInfo : undefined
  if (!info || info.tag === ConversionInfo_Tags.Amm) {
    return {}
  }
  const o = info.inner
  const figure = (value: bigint) => formatBaseUnitsExact(value, o.assetDecimals)
  const refundHash = refundHashOf(p)
  return {
    destination: o.recipientAddress,
    crossChainSend: {
      chain: o.chain,
      asset: o.asset,
      estimatedOut: figure(o.estimatedOut),
      deliveredAmount: o.deliveredAmount === undefined ? undefined : figure(o.deliveredAmount),
      // A zero is a provider's unset figure as often as a real one, and "0 USDT" would call it free.
      feeAmount: o.feeAmount ? figure(o.feeAmount) : undefined,
      txHash: 'externalTxHash' in o ? o.externalTxHash : undefined,
      // With no hash nothing can name the refund, so it stays not found (guide/cross_chain.md, the hash
      // is there only "when the provider reports one").
      ...(refundHash === undefined
        ? {}
        : { refund: refundHash === null ? { absent: true as const } : { txHash: refundHash } }),
    },
  }
}

const PROVIDER_NAME: Record<ConversionProvider, string> = {
  [ConversionProvider.Amm]: 'Flashnet',
  [ConversionProvider.Orchestra]: 'Orchestra',
  [ConversionProvider.Boltz]: 'Boltz',
}

// The cross-chain provider wins over the conversion that funded the same send, since it is the one that
// delivered it. A conversion to the wallet's own address has only the info, with no step listed.
function detailProvider(p: Payment): string | undefined {
  const details = p.details
  const info = details && 'conversionInfo' in details.inner ? details.inner.conversionInfo : undefined
  if (info?.tag === ConversionInfo_Tags.Orchestra) {
    return PROVIDER_NAME[ConversionProvider.Orchestra]
  }
  if (info?.tag === ConversionInfo_Tags.Boltz) {
    return PROVIDER_NAME[ConversionProvider.Boltz]
  }
  const steps = p.conversionDetails?.conversions ?? []
  const step = steps.find(c => c.provider !== ConversionProvider.Amm) ?? steps[0]
  if (step) {
    return PROVIDER_NAME[step.provider]
  }
  return info ? PROVIDER_NAME[ConversionProvider.Amm] : undefined
}

// A plain LUD-12 comment on a non-zap receive stays hidden by policy, so a value here always means a zap.
function detailZap(p: Payment): { zap?: { comment?: string } } {
  const details = p.details
  if (!details || !('destinationPubkey' in details.inner)) {
    return {}
  }
  const meta = details.inner.lnurlReceiveMetadata
  const { isZap, comment } = parseZap(meta?.nostrZapRequest, meta?.senderComment)
  return isZap ? { zap: { comment } } : {}
}

// The conversion info of one of a conversion's own legs, which is what the SDK itself reads a
// conversion child by (`Payment::is_conversion_child`). A send or a receive that a conversion only
// funded or followed carries none, and neither does a cross-chain arrival.
function ammInfo(p: Payment) {
  const details = p.details
  const info = details && 'conversionInfo' in details.inner ? details.inner.conversionInfo : undefined
  return info?.tag === ConversionInfo_Tags.Amm ? info.inner : undefined
}

// conversionDetails alone cannot tell a self-conversion from a real receive that stable balance then
// converted. The payment is the conversion when its asset is the conversion's destination, not its source.
// Only an AMM step is the wallet swapping its own balance: the SDK also writes a cross-chain arrival
// as a step (the paid asset on another chain in, the Spark asset out), and that is money arriving.
// The legs of a conversion to the wallet's own address, which is how Convert runs, carry the AMM info
// and its purpose on their details. A receive whose info says Refunded is what the provider sent back,
// which copies the conversion's purpose (settle_refunded in orchestra.rs, 0.32.0; a refund written before
// 0.30 has none), and it stays a receive. The leg that left is listed only until the SDK links it under
// the one that arrived, or for good when the conversion did not finish, and a conversion is all it is.
function isConversionLeg(p: Payment): boolean {
  const info = ammInfo(p)
  if (info) {
    return (
      p.paymentType === PaymentType.Send ||
      (info.purpose !== undefined && info.status !== ConversionStatus.Refunded)
    )
  }
  if (p.paymentType !== PaymentType.Receive) {
    return false
  }
  const steps = p.conversionDetails?.conversions.filter(step => step.provider === ConversionProvider.Amm)
  if (!steps || steps.length === 0) {
    return false
  }
  // `identifier` is undefined for sats and the token id otherwise, matching what detailAsset yields.
  const asset = detailAsset(p)?.assetId
  return steps.some(step => step.to.asset.identifier === asset && step.from.asset.identifier !== asset)
}

// The leg the provider sent back carries the AMM info on its own details. A real receive reaches the
// same status only through the step of a child leg, which says nothing about the money it brought in.
function isPoolRefund(p: Payment): boolean {
  return (
    p.paymentType === PaymentType.Receive &&
    !isConversionLeg(p) &&
    ammInfo(p)?.status === ConversionStatus.Refunded
  )
}

function positiveBaseUnits(value: bigint, decimals: number): string | undefined {
  return value > 0n ? formatBaseUnitsExact(value, decimals) : undefined
}

function conversionSide(side: ConversionSide): HistoryConversionSide {
  const { identifier, decimals, ticker } = side.asset
  return {
    ticker: identifier === undefined ? null : ticker,
    assetId: identifier,
    amount: formatBaseUnitsExact(side.amount, decimals),
    fee: positiveBaseUnits(side.fee, decimals),
  }
}

// The conversion's fee sits on the token's leg and is in that token's base units, whichever way the
// conversion ran (token_conversion/orchestra.rs at 0.32.0), so a sats leg has only its own transfer fee.
function ownSide(p: Payment, feeOnLeg: bigint | undefined): HistoryConversionSide {
  const details = p.details
  if (details?.tag === 'Token' && 'metadata' in details.inner) {
    const { ticker, decimals, identifier } = details.inner.metadata
    return {
      ticker,
      assetId: identifier,
      amount: formatBaseUnitsExact(p.amount, decimals),
      fee: positiveBaseUnits(p.fees + (feeOnLeg ?? 0n), decimals),
    }
  }
  return { ticker: null, amount: formatBaseUnitsExact(p.amount, 0), fee: positiveBaseUnits(p.fees, 0) }
}

function conversionStatusOf(status: ConversionStatus): HistoryConversionStatus {
  switch (status) {
    case ConversionStatus.Completed:
      return 'complete'
    case ConversionStatus.Pending:
      return 'pending'
    case ConversionStatus.RefundNeeded:
      return 'refundPending'
    case ConversionStatus.Refunded:
      return 'refunded'
    default:
      return 'failed'
  }
}

function detailConversion(p: Payment): HistoryConversion | undefined {
  const info = ammInfo(p)
  const conversions = p.conversionDetails?.conversions
  const step = conversions?.find(c => c.provider === ConversionProvider.Amm)
  // An empty list is a receive dollar mode has queued or given up on: the status is all there is yet.
  // A list with no AMM step is a cross-chain payment, whose status is not a conversion of the wallet's.
  const status = step?.status ?? info?.status ?? (conversions?.length === 0 ? p.conversionDetails?.status : undefined)
  if (status === undefined) {
    return undefined
  }
  const conversion: HistoryConversion = {
    status: conversionStatusOf(status),
    automatic: info?.purpose?.tag === ConversionPurpose_Tags.AutoConversion,
  }
  if (step) {
    return { ...conversion, from: conversionSide(step.from), to: conversionSide(step.to) }
  }
  if (!isConversionLeg(p)) {
    return conversion
  }
  const own = ownSide(p, info?.fee)
  if (p.paymentType === PaymentType.Send) {
    return { ...conversion, from: own }
  }
  // A conversion has bitcoin on one side, so a token that arrived was bought with sats, while sats
  // that arrived do not say which token paid for them.
  return own.ticker === null ? { ...conversion, to: own } : { ...conversion, from: { ticker: null }, to: own }
}

// Where the far side of a cross-chain send stands. The SDK tracks it apart from the Spark transfer
// (guide/cross_chain.html, Status lifecycle). The info is on the details from the start, and the step
// exists once the SDK rebuilds conversionDetails from it. conversionDetails.status is not read: on a
// send the dollar wallet funded it is the funding conversion's.
function sendDelivery(p: Payment): HistoryConversionStatus | undefined {
  if (p.paymentType !== PaymentType.Send) {
    return undefined
  }
  const details = p.details
  const info = details && 'conversionInfo' in details.inner ? details.inner.conversionInfo : undefined
  const status =
    info && info.tag !== ConversionInfo_Tags.Amm
      ? info.inner.status
      : p.conversionDetails?.conversions.find(step => step.provider !== ConversionProvider.Amm)?.status
  return status === undefined ? undefined : conversionStatusOf(status)
}

// How long a receive reads as pending for the conversion queued after it. The SDK waits 60 s for the
// provider and takes a conversion it could not settle up again after 120 s, at every sync, for as long as
// no leg says how it ended (`Undetermined` in stable_balance/conversions.rs, 0.32.0), which can be for
// good. So past this the receive's own status stands, and the detail still names the conversion's. The
// figure is a choice rather than a measure, well past both waits.
export const RECEIVE_CONVERSION_PENDING_MS = 10 * 60 * 1000

function conversionStillRunning(p: Payment, conversion: HistoryConversion | undefined): boolean {
  return (
    p.paymentType === PaymentType.Receive &&
    conversion?.status === 'pending' &&
    Date.now() - Number(p.timestamp) * 1000 < RECEIVE_CONVERSION_PENDING_MS
  )
}

function undelivered(status: HistoryConversionStatus | undefined): boolean {
  return status === 'failed' || status === 'refundPending' || status === 'refunded'
}

// A payment's own status says the transfer settled, and on the leg of a conversion that left, that is the
// deposit reaching the provider, which holds the value until it delivers or refunds. So a leg reads as
// pending while its conversion is, and as what it became when the conversion did not deliver.
// A cross-chain send is the same on the provider's leg. A receive that a conversion failed after is
// still money in, in sats, so only a conversion in flight holds it back.
function legStatus(
  p: Payment,
  conversion: HistoryConversion | undefined,
  delivery: HistoryConversionStatus | undefined,
): HistoryStatus {
  const own = historyStatus(p.status)
  if (isConversionLeg(p)) {
    if (undelivered(conversion?.status)) {
      return 'failed'
    }
    return own === 'complete' && conversion?.status === 'pending' ? 'pending' : own
  }
  if (undelivered(delivery)) {
    return 'failed'
  }
  if (own !== 'complete') {
    return own
  }
  return delivery === 'pending' || conversionStillRunning(p, conversion) ? 'pending' : own
}

function sparkPaymentToHistory(p: Payment): HistoryItem {
  const conversion = detailConversion(p)
  const delivery = sendDelivery(p)
  return {
    id: p.id,
    direction: isConversionLeg(p) ? 'converted' : p.paymentType === PaymentType.Receive ? 'received' : 'sent',
    status: legStatus(p, conversion, delivery),
    amountSat: Number(p.amount),
    feesSat: Number(p.fees),
    timestamp: Number(p.timestamp),
    asset: detailAsset(p),
    method: detailMethod(p),
    ...detailEnrichment(p),
    ...detailZap(p),
    ...detailCrossChain(p),
    ...detailCrossChainSend(p),
    provider: detailProvider(p),
    ...(conversion ? { conversion } : {}),
    ...(isPoolRefund(p) ? { poolRefund: true as const } : {}),
    ...(delivery ? { delivery } : {}),
  }
}

// For a status refetch of one payment, or a notification deep-link that carries only the id.
export async function sparkGetPayment(paymentId: string): Promise<HistoryItem> {
  const connection = requireConnection()
  const walletId = connectedWalletId
  const res = await connection.sdk.getPayment({ paymentId })
  const linked = await withCrossChainRefunds(connection, walletId, [res.payment], [sparkPaymentToHistory(res.payment)])
  const items = await withConversionNotes(linked, walletId)
  const [item] = await withNotesOf(items, walletId)
  return item
}

/**
 * The payment a detail's link names, or null when the wallet it was read on is no longer the connected
 * one, before or after the read, so a tap after a switch opens nothing. A read that fails rejects.
 */
export async function sparkGetLinkedPayment(link: HistoryLink): Promise<HistoryItem | null> {
  const connection = live
  if (!connection || connectedWalletId !== link.walletId) {
    return null
  }
  const item = await sparkGetPayment(link.paymentId)
  return live === connection && connectedWalletId === link.walletId && item.id === link.paymentId ? item : null
}

/**
 * The wallet whose payment notes may be read or written now: the connected one, and only while it is
 * the session's active wallet. Null otherwise, so the decoy session, with the SDK still on the wallet
 * before it, never reaches another wallet's notes.
 */
export async function sparkNotesWalletId(): Promise<string | null> {
  const walletId = connectedWalletId
  if (walletId === null) {
    return null
  }
  return (await getActiveWalletId()) === walletId ? walletId : null
}

// The notes of the wallet the rows were read from, when it is still the session's active one. A read
// that fails leaves the rows without notes and never fails the list.
async function withNotesOf(items: HistoryItem[], walletId: string | null): Promise<HistoryItem[]> {
  if (walletId === null) {
    return items
  }
  try {
    return (await getActiveWalletId()) === walletId ? await withPaymentNotes(items, walletId) : items
  } catch {
    return items
  }
}

// The export's notes, on the list's terms except that a read that fails rejects, and so does a wallet
// no longer active, so the export fails rather than make a file without the notes it should carry.
async function withExportNotesOf(items: HistoryItem[], walletId: string): Promise<HistoryItem[]> {
  if ((await getActiveWalletId()) !== walletId) {
    throw new ExportWalletNotActive()
  }
  return withPaymentNotes(items, walletId, exportNotesFor)
}

export type HistoryAssetFilter = 'bitcoin' | { tokenIdentifier: string }

function toAssetFilter(filter: HistoryAssetFilter | undefined): AssetFilter | undefined {
  if (filter === undefined) {
    return undefined
  }
  return filter === 'bitcoin'
    ? new AssetFilter.Bitcoin()
    : new AssetFilter.Token({ tokenIdentifier: filter.tokenIdentifier })
}

// Newest-first, since sortAscending is unset. `asset` narrows the query, which matters at a small limit.
export async function sparkListHistory(
  limit = 50,
  asset?: HistoryAssetFilter,
  offset?: number,
): Promise<HistoryItem[]> {
  const connection = requireConnection()
  const walletId = connectedWalletId
  const res = await connection.sdk.listPayments({
    typeFilter: undefined,
    statusFilter: undefined,
    assetFilter: toAssetFilter(asset),
    paymentDetailsFilter: undefined,
    fromTimestamp: undefined,
    toTimestamp: undefined,
    offset,
    limit,
    sortAscending: undefined,
  })
  const items = await withCrossChainRefunds(connection, walletId, res.payments, res.payments.map(sparkPaymentToHistory))
  return withNotesOf(await withConversionNotes(items, walletId), walletId)
}

// What the history export may claim. Only a synced connection reads: a history read before the sync
// can lack payments the network holds, and a file says nothing of what it lacks.
export type HistoryExportRead =
  | { state: 'waiting' }
  | { state: 'stale' }
  | { state: 'read'; walletId: string; items: HistoryItem[] }

// The connection is not the session's active wallet, so its history is not this session's to export.
export class ExportWalletNotActive extends Error {
  constructor() {
    super('the connected wallet is not the active one')
    this.name = 'ExportWalletNotActive'
  }
}

/**
 * Every payment of the connected wallet, oldest first, for the history export, with the same rows the
 * list shows (conversion notes and payment notes included) and every status, since `legStatus` can
 * make an SDK `Completed` leg failed or pending. Refuses unless the connection is the session's active
 * wallet, so the decoy session never exports the wallet the SDK was left on, again unless the
 * connection is still the one it started on once the read answers, and again unless the wallet is still
 * the active one when its notes are read. One read, ascending, under an upper
 * bound taken at the start and with no page: the SDK orders by timestamp alone (persist/sqlite.rs,
 * list_payments, at 0.32.0), so two payments of one second can change places between two pages and one
 * of them be read twice while the other is never read. A read that fails rejects.
 */
export async function sparkReadHistoryForExport(): Promise<HistoryExportRead> {
  const connection = requireConnection()
  const walletId = connectedWalletId
  if (walletId === null || (await getActiveWalletId()) !== walletId) {
    throw new ExportWalletNotActive()
  }
  const sync = syncOf(connection)
  if (sync !== 'synced') {
    return { state: sync }
  }
  if (await syncReportsFailure(connection)) {
    return { state: 'stale' }
  }
  // Seconds, and exclusive in the SDK, so the bound takes in every payment of the current second.
  const toTimestamp = BigInt(Math.floor(Date.now() / 1000) + 1)
  // Without a limit the SDK's query takes u32::MAX rows (persist/sqlite.rs), every payment under the bound.
  const { payments } = await connection.sdk.listPayments({
    typeFilter: undefined,
    statusFilter: undefined,
    assetFilter: undefined,
    paymentDetailsFilter: undefined,
    fromTimestamp: undefined,
    toTimestamp,
    offset: undefined,
    limit: undefined,
    sortAscending: true,
  })
  // A switch or a disconnect while the read was out leaves rows of a wallet no longer in front.
  if (live !== connection || connectedWalletId !== walletId) {
    throw new ExportWalletNotActive()
  }
  // Every payment is in hand, so each refund and its send name each other with no read of their own.
  const named = refundsNamedBy(payments)
  const found = new Map<string, string>()
  for (const p of payments) {
    const origin = namedRefundOf(p, named)
    if (origin) {
      found.set(origin.sendId, p.id)
    }
  }
  const linked = withRefundLinks(payments.map(sparkPaymentToHistory), payments, walletId, named, id => found.get(id) ?? null)
  const items = await withConversionNotes(linked, walletId)
  return { state: 'read', walletId, items: await withExportNotesOf(items, walletId) }
}

export async function sparkSyncWallet(): Promise<void> {
  const connection = requireConnection()
  const answer = await connection.sdk.syncWallet({})
  noteSyncFailure(connection, answer.lastSyncError)
}

async function refreshOnce(connection: Connection): Promise<void> {
  const before = connection.heard
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<void>(resolve => {
    timer = setTimeout(resolve, SYNC_WAIT_MS)
  })
  await new Promise<void>(resolve => {
    const finish = () => resolve()
    connection.onHeard = finish
    limit.then(finish)
    // In a wrapper so a call that throws ends the wait as a rejection does.
    const syncing = async () => connection.sdk.syncWallet({})
    // The answer can land after a Synced ended the wait, and it still speaks for this pull's sync.
    syncing().then(answer => {
      noteSyncFailure(connection, answer.lastSyncError)
      finish()
    }, finish)
  })
  connection.onHeard = null
  // Read here as well as on the event, since the screen reads the state as soon as this ends. The SDK
  // sets a failure before the Synced for the part that worked, and the answer that also carries it
  // lands only after the exit data collection. The same limit holds, and a read past it is no proof.
  const failed =
    connection.heard === before ||
    (await Promise.race([syncReportsFailure(connection), limit.then(() => true)]))
  clearTimeout(timer)
  if (failed) {
    markNotCurrent(connection)
  }
}

let refresh: { connection: Connection; done: Promise<void> } | null = null

// A pull to refresh: resolves at the first of a Synced, syncWallet answering, or SYNC_WAIT_MS, plus one
// read, and the screen reads after it. Only Synced counts as a sync. The SDK resolves Ok over a failed
// wallet sync and reports it in the read and the answer (docs/breez-sdk-binding.md), so a reported
// failure, a read that fails, or a resolve or a rejection with no Synced, leaves the connection
// unsynced, past its wait. It never reconnects and
// never counts as a send, and two pulls share one sync, since a sync costs network each time.
export function sparkRefreshWallet(): Promise<void> {
  const connection = live
  if (!connection) {
    return Promise.resolve()
  }
  if (refresh?.connection === connection) {
    return refresh.done
  }
  const done: Promise<void> = refreshOnce(connection).finally(() => {
    if (refresh?.done === done) {
      refresh = null
    }
  })
  refresh = { connection, done }
  return done
}

// The lists open on each connection, told also when the recheck of a bare transfer learns that the SDK named
// it, since naming a conversion's refund or delivery raises no event the app hears (the middleware drops
// PaymentMetadataUpdated of a conversion leg, token_conversion/middleware.rs, 0.32.0).
const paymentLists = new Set<{ connection: Connection; onChange: () => void }>()

function paymentsNamed(connection: Connection): void {
  paymentLists.forEach(list => {
    if (list.connection === connection) {
      list.onChange()
    }
  })
}

// Fires on any SDK event, broad on purpose, favouring correctness over minimal refetches. A list needs
// PaymentMetadataUpdated above all: a settled conversion raises no other event once its leg that left is
// nested under the one that arrived, and two rows become one.
export async function sparkSubscribeToPayments(onChange: () => void): Promise<() => void> {
  const connection = requireConnection()
  const off = await sparkAddEventListener(() => onChange())
  const list = { connection, onChange }
  paymentLists.add(list)
  return () => {
    paymentLists.delete(list)
    off()
  }
}

// Only money arriving from someone produces an update. Extracted from the subscriber so it can be
// unit-tested.
export type ReceiveStage = 'incoming' | 'received' | 'failed'
// `sat` is the payment's raw amount, which for a token is its base units, so a token receive also
// carries `asset` and is shown in its own unit.
export type ReceiveUpdate = {
  id: string
  stage: ReceiveStage
  sat: number
  asset?: HistoryAsset
  // The rail the record says the payment came over, absent when it names none.
  rail?: NoticeRail
  zap?: { comment?: string }
}

// A receive the provider brought from another chain ends on a Spark transfer, so the transfer's rail
// is not how it came, and the notice names none.
function withAssetAndRail(p: Payment): { asset?: HistoryAsset; rail?: NoticeRail } {
  const asset = detailAsset(p)
  const rail = detailCrossChain(p).crossChain ? undefined : detailMethod(p)
  return { ...(asset ? { asset } : {}), ...(rail ? { rail } : {}) }
}

// A conversion's value comes back as a Spark or token transfer, and its first events can come before the
// SDK has written the conversion's info on it (guide/token_conversion.html, "Converting your own
// balance"), which on another install of the wallet and for a refund is the rule.
// A pending event of such a transfer announces nothing, and sparkSubscribeToReceives reads its success
// again before announcing. The delivery pays an invoice the SDK makes with no memo and no amount
// (delivery_invoice in orchestra.rs, 0.32.0), so an invoice that has either is someone's payment.
function mayBeConversionDelivery(p: Payment): boolean {
  const details = p.details
  if (details?.tag !== 'Spark' && details?.tag !== 'Token') {
    return false
  }
  const { invoiceDetails, conversionInfo } = details.inner
  const htlc = 'htlcDetails' in details.inner ? details.inner.htlcDetails : undefined
  const asked =
    invoiceDetails !== undefined &&
    (Boolean(invoiceDetails.description) || sparkInvoiceNamesAmount(invoiceDetails.invoice))
  return !asked && conversionInfo === undefined && htlc === undefined
}

// Money the wallet already had, coming back from a conversion as its delivery or as its refund.
function returnsOwnMoney(p: Payment): boolean {
  return isConversionLeg(p) || isPoolRefund(p)
}

function receivedUpdate(p: Payment): ReceiveUpdate {
  return { id: p.id, stage: 'received', sat: Number(p.amount), ...withAssetAndRail(p), ...detailZap(p) }
}

export function receiveUpdateFromEvent(event: SdkEvent): ReceiveUpdate | null {
  if (event.tag === SdkEvent_Tags.PaymentSucceeded && event.inner.payment.paymentType === PaymentType.Receive) {
    const p = event.inner.payment
    return returnsOwnMoney(p) ? null : receivedUpdate(p)
  }
  if (event.tag === SdkEvent_Tags.PaymentPending && event.inner.payment.paymentType === PaymentType.Receive) {
    const p = event.inner.payment
    return returnsOwnMoney(p) || mayBeConversionDelivery(p)
      ? null
      : { id: p.id, stage: 'incoming', sat: Number(p.amount), ...withAssetAndRail(p) }
  }
  if (event.tag === SdkEvent_Tags.PaymentFailed && event.inner.payment.paymentType === PaymentType.Receive) {
    const p = event.inner.payment
    return returnsOwnMoney(p) ? null : { id: p.id, stage: 'failed', sat: Number(p.amount) }
  }
  return null
}

// How long a transfer that may be a conversion's waits, once settled, before it is announced. It can
// settle on another install before real-time sync brings the conversion's info, and an overlay once up
// cannot be taken back. This figure is a judgement rather than a measured bound: info later than it
// announces the transfer as a payment, and a transfer from someone with no memo or amount is announced
// that much later.
export const CONVERSION_INFO_WAIT_MS = 3_000

// A refund is a plain transfer until the SDK reads the order that names it. So a bare transfer is held while a
// conversion with no end yet could be giving it back, for as long as the provider can take to say so and
// another install to name its own (it reads orders every 150 s, run_conversion_refunder in
// sdk/runtime/client.rs, 0.32.0). No longer, since a quote whose deposit never left, and an order that
// failed with nothing returned, are counted for 24 h.
const REFUND_READ_EVERY_MS = 10_000
export const REFUND_NAMED_WITHIN_MS = 180_000

// How many conversions could still be giving this transfer back. Asked of the SDK, which names what the
// provider has refunded by now and counts the rest: each one this install placed, from before its deposit
// leaves, and each deposit of another install once its info has synced, nested ones included, since the
// SDK's own filter lists them (AmmUnsettled in persist/mod.rs, refund_local_pending in orchestra.rs, 0.32.0).
// The history cannot answer, since dollar mode nests a deposit under the receive it converts, out of the list
// the app can ask for.
// No answer, once the subscription ended or the connection changed, and nothing further is asked. A pass that
// names a refund tells the open lists, which hear no event of it.
async function conversionsStillOpen(
  sdk: BreezSdkInterface,
  received: Payment,
  here: () => boolean,
  named: () => void,
): Promise<number | null> {
  // Dollar mode converts a payment from someone too, and the SDK counts that one. Its deposit open both
  // before and after is what says it was in the count.
  const ownOpen = () =>
    sdk.getPayment({ paymentId: receiveDepositId(received.id) }).then(
      ({ payment }) => {
        const status = ammInfo(payment)?.status
        return status !== ConversionStatus.Completed && status !== ConversionStatus.Refunded
      },
      () => false,
    )
  const before = await ownOpen()
  if (!here()) {
    return null
  }
  const { refunded, skipped, failed } = await sdk.refundPendingConversions()
  if (!here()) {
    return null
  }
  if (refunded > 0) {
    named()
  }
  const own = before && (await ownOpen())
  // A receive another install converts counts here too once its deposit's info has synced, and that deposit
  // then reads open by the same id, so it is taken off the same way. Before the sync neither sees it.
  return Math.max(0, skipped + failed - (own ? 1 : 0))
}

// The provider refunds a cross-chain send as a plain transfer, and the SDK writes the refund's hash on the
// send alone (apply_terminal_status in cross_chain/orchestra/mod.rs, 0.32.0), so neither the transfer nor
// the pass above ever names it. A bare transfer is therefore held while a cross-chain send of this wallet is
// open, for at most 11 min: an install that did not start the send reads it on the idle monitor, every
// 10 min (IDLE_MONITOR_INTERVAL in the same file), and the minute over that is a margin. Past that the
// transfer is announced, since a payment from someone left unsaid costs more than a late refund called
// received. A send the provider leaves Expired or Unfulfilled stays Pending, so it holds every bare payment
// for 11 min, for as long as it is in the 24 h read.
export const CROSS_CHAIN_REFUND_NAMED_WITHIN_MS = 11 * 60 * 1000
const CROSS_CHAIN_PAGE = 100
const CROSS_CHAIN_PAGES = 5
const CROSS_CHAIN_LOOKBACK_SEC = 24 * 60 * 60

// The provider may write a hash with `0x` and in either case.
function refundKey(hash: string): string {
  return hash.toLowerCase().replace(/^0x/, '')
}

// The hashes a refund can name this transfer by. A Spark transfer's id is its hash, and a token
// payment's id is `<hash>:<vout>` (utils/token.rs, 0.32.0).
function refundKeysOf(p: Payment): Set<string> {
  const details = p.details
  const hashes: Array<string | undefined> =
    details?.tag === 'Token' ? [details.inner.txHash, p.id.split(':')[0]] : [p.id]
  // A record read before its hash was written carries none, and an absent hash names nothing.
  return new Set(hashes.filter((hash): hash is string => Boolean(hash)).map(refundKey))
}

// The refund hash an Orchestra send the provider refunded carries: the hash, null when the provider
// reported none, undefined for any other payment. Boltz is left out, since nothing it reports names
// the transfer that comes back.
function refundHashOf(p: Payment): string | null | undefined {
  if (p.paymentType !== PaymentType.Send) {
    return undefined
  }
  const details = p.details
  const info = details && 'conversionInfo' in details.inner ? details.inner.conversionInfo : undefined
  if (info?.tag !== ConversionInfo_Tags.Orchestra || info.inner.status !== ConversionStatus.Refunded) {
    return undefined
  }
  return info.inner.refundTxHash || null
}

// A receive the provider could have sent back: a Spark or token transfer that no conversion names.
function mayBeCrossChainRefund(p: Payment): boolean {
  const details = p.details
  return (
    p.paymentType === PaymentType.Receive &&
    (details?.tag === 'Spark' || details?.tag === 'Token') &&
    details.inner.conversionInfo === undefined
  )
}

type NamedRefund = { sendId: string; chain: string }

// Every refund the given sends name, by its key. The SDK writes the hash on the send alone
// (apply_terminal_status in cross_chain/orchestra/mod.rs, 0.32.0), so the sends are the only way back.
function refundsNamedBy(payments: readonly Payment[]): Map<string, NamedRefund> {
  const named = new Map<string, NamedRefund>()
  for (const p of payments) {
    const hash = refundHashOf(p)
    const details = p.details
    const info = details && 'conversionInfo' in details.inner ? details.inner.conversionInfo : undefined
    if (hash && info?.tag === ConversionInfo_Tags.Orchestra) {
      named.set(refundKey(hash), { sendId: p.id, chain: info.inner.chain })
    }
  }
  return named
}

// The send a receive is the refund of, matched by hash alone: never by amount, time, asset or sender.
function namedRefundOf(p: Payment, named: ReadonlyMap<string, NamedRefund>): NamedRefund | undefined {
  if (!mayBeCrossChainRefund(p)) {
    return undefined
  }
  for (const key of refundKeysOf(p)) {
    const send = named.get(key)
    if (send) {
      return send
    }
  }
  return undefined
}

// What a connection knows of its cross-chain refunds. A refunded send with a hash is final, and a payment
// never leaves the list, so both maps only grow: an index read before an event that added a send is
// short, never wrong. Memory only, per connection, so another wallet's never answers.
type RefundIndex = {
  named: Map<string, NamedRefund>
  // A send's refund once a read saw it in the wallet.
  found: Map<string, string>
  built: boolean
  // Whether the last build covers every send. The first Synced after the connect clears it, since the
  // list read before it can lack sends the network holds, and so does a send's own event.
  current: boolean
  builtAfterSync: boolean
  building: Promise<boolean> | null
  // A reader stopped waiting for the build in flight, so the lists read again once it lands.
  late: boolean
}

const refundIndexes = new WeakMap<Connection, RefundIndex>()
const REFUND_INDEX_PAGE = 100
// How long a list waits for the index before it draws its rows as they read without it. The list is local,
// so this is a margin; a build that lands later tells the open lists to read again.
const REFUND_INDEX_WAIT_MS = 1_500

function refundIndexOf(connection: Connection): RefundIndex {
  let index = refundIndexes.get(connection)
  if (!index) {
    index = {
      named: new Map(),
      found: new Map(),
      built: false,
      current: false,
      builtAfterSync: false,
      building: null,
      late: false,
    }
    refundIndexes.set(connection, index)
  }
  return index
}

// Every send, a page at a time, to the end: a cap would leave an old send's refund reading as received.
// Resolves false on a read that failed or a connection no longer live, which leaves the index as it was.
async function buildRefundIndex(connection: Connection, index: RefundIndex): Promise<boolean> {
  const afterSync = connection.heard > 0
  const sends: Payment[] = []
  for (let offset = 0; ; offset += REFUND_INDEX_PAGE) {
    if (live !== connection) {
      return false
    }
    const { payments } = await connection.sdk.listPayments({
      typeFilter: [PaymentType.Send],
      statusFilter: undefined,
      assetFilter: undefined,
      paymentDetailsFilter: undefined,
      fromTimestamp: undefined,
      toTimestamp: undefined,
      offset,
      limit: REFUND_INDEX_PAGE,
      sortAscending: undefined,
    })
    sends.push(...payments)
    if (payments.length < REFUND_INDEX_PAGE) {
      break
    }
  }
  if (live !== connection) {
    return false
  }
  refundsNamedBy(sends).forEach((send, key) => index.named.set(key, send))
  index.built = true
  index.current = true
  index.builtAfterSync = afterSync
  return true
}

// The index as it stands, rebuilt first when it is not current. A build slower than the wait answers with
// the last one, or null before any, and tells the open lists once it lands. A build that failed does the
// same, and the next read tries again.
async function readRefundIndex(connection: Connection): Promise<RefundIndex | null> {
  const index = refundIndexOf(connection)
  if (index.current) {
    return index
  }
  if (!index.building) {
    const building = buildRefundIndex(connection, index).catch(() => false)
    index.building = building
    index.late = false
    building.then(done => {
      index.building = null
      if (done && index.late) {
        paymentsNamed(connection)
      }
    })
  }
  const done = await answerWithin(index.building.then(ok => ok || null), REFUND_INDEX_WAIT_MS)
  if (done === null) {
    index.late = true
  }
  return index.built ? index : null
}

// What can change the index: a send's own event, which carries its info as the SDK just wrote it, and the
// first Synced, after which the list holds what the network had.
function heardForRefunds(connection: Connection, event: SdkEvent): void {
  const index = refundIndexes.get(connection)
  if (!index) {
    return
  }
  if (event.tag === SdkEvent_Tags.Synced) {
    if (index.built && !index.builtAfterSync) {
      index.current = false
    }
    return
  }
  if (
    event.tag === SdkEvent_Tags.PaymentMetadataUpdated ||
    event.tag === SdkEvent_Tags.PaymentSucceeded ||
    event.tag === SdkEvent_Tags.PaymentFailed ||
    event.tag === SdkEvent_Tags.PaymentPending
  ) {
    refundsNamedBy([event.inner.payment]).forEach((send, key) => index.named.set(key, send))
  }
}

// The refund of a send, looked for among the wallet's receives of the send's asset since a day before
// it (the two stamps come from two clocks, as in crossChainSendsAbout). The id, null when the list answered
// without it. Rejects when a read fails or the connection is no longer live.
async function findRefundOf(connection: Connection, send: Payment, hash: string): Promise<string | null> {
  const key = refundKey(hash)
  const details = send.details
  const assetFilter =
    details?.tag === 'Token'
      ? new AssetFilter.Token({ tokenIdentifier: details.inner.metadata.identifier })
      : new AssetFilter.Bitcoin()
  const fromTimestamp = BigInt(Math.max(0, Number(send.timestamp) - CROSS_CHAIN_LOOKBACK_SEC))
  for (let offset = 0; ; offset += REFUND_INDEX_PAGE) {
    if (live !== connection) {
      throw new Error('the connection changed')
    }
    const { payments } = await connection.sdk.listPayments({
      typeFilter: [PaymentType.Receive],
      statusFilter: undefined,
      assetFilter,
      paymentDetailsFilter: undefined,
      fromTimestamp,
      toTimestamp: undefined,
      offset,
      limit: REFUND_INDEX_PAGE,
      sortAscending: undefined,
    })
    const refund = payments.find(p => mayBeCrossChainRefund(p) && refundKeysOf(p).has(key))
    if (refund) {
      return refund.id
    }
    if (payments.length < REFUND_INDEX_PAGE) {
      return null
    }
  }
}

// An empty answer read before the connection's first sync, which says nothing yet of the refund.
const UNSYNCED_EMPTY = Symbol('unsynced empty')

// The rows with each refund named and each refunded send's refund looked for. `found` answers for a send
// its refund: an id, null when a read on a synced connection answered without it, UNSYNCED_EMPTY when the
// answer came before the first sync, or undefined when it failed, was not made or came stale, which leaves
// the send as it read.
function withRefundLinks(
  items: HistoryItem[],
  payments: readonly Payment[],
  walletId: string | null,
  named: ReadonlyMap<string, NamedRefund> | null,
  found: (sendId: string) => string | null | typeof UNSYNCED_EMPTY | undefined,
): HistoryItem[] {
  const byId = new Map(payments.map(p => [p.id, p]))
  return items.map(item => {
    const p = byId.get(item.id)
    const send = item.crossChainSend
    if (!p) {
      return item
    }
    if (send?.refund?.txHash !== undefined) {
      const id = found(p.id)
      if (id === undefined) {
        return item
      }
      const settled =
        id === UNSYNCED_EMPTY
          ? { waiting: true as const }
          : id === null
            ? { absent: true as const }
            : { found: { paymentId: id, walletId } }
      return { ...item, crossChainSend: { ...send, refund: { txHash: send.refund.txHash, ...settled } } }
    }
    const origin = named ? namedRefundOf(p, named) : undefined
    return origin ? { ...item, refundOf: { send: { paymentId: origin.sendId, walletId }, chain: origin.chain } } : item
  })
}

// The list's rows with the cross-chain refunds named, on the connection they were read on. Reads only for
// a page that has a transfer that could be a refund or a refunded send. Any read that fails, and any
// answer once the connection changed, leaves the rows as they read.
async function withCrossChainRefunds(
  connection: Connection,
  walletId: string | null,
  payments: readonly Payment[],
  items: HistoryItem[],
): Promise<HistoryItem[]> {
  const candidates = payments.some(mayBeCrossChainRefund)
  const refunded = payments.filter(p => refundHashOf(p))
  if (!candidates && refunded.length === 0) {
    return items
  }
  const index = await readRefundIndex(connection).catch(() => null)
  // A refund on this page is one found, so its send needs no read of its own.
  if (index) {
    for (const p of payments) {
      const origin = namedRefundOf(p, index.named)
      if (origin) {
        index.found.set(origin.sendId, p.id)
      }
    }
  }
  // An empty list is current only on a synced connection (traps.md 20), so only then does an empty answer
  // say the refund is not in the wallet. Taken before the reads, as the list's own state is. A stale one
  // claims nothing, and the send keeps the provider's word alone.
  const sync = syncOf(connection)
  const looked = new Map<string, string | null | typeof UNSYNCED_EMPTY>()
  await Promise.all(
    refunded.map(async send => {
      const hash = refundHashOf(send)
      const known = index?.found.get(send.id)
      const id = known ?? (hash ? await findRefundOf(connection, send, hash).catch(() => undefined) : undefined)
      if (id) {
        looked.set(send.id, id)
        refundIndexOf(connection).found.set(send.id, id)
      } else if (id === null && sync !== 'stale') {
        looked.set(send.id, sync === 'synced' ? null : UNSYNCED_EMPTY)
      }
    }),
  )
  if (live !== connection) {
    return items
  }
  return withRefundLinks(items, payments, walletId, index?.named ?? null, id => looked.get(id))
}

type CrossChainSends = { names: boolean; open: boolean }

// Whether a cross-chain send since 24 h before the transfer names it as its refund, and otherwise whether
// one could still be giving it back, as Pending, RefundNeeded, or Refunded with no hash. The install that sent
// it never polls a Refunded order again (poll_in_flight_sends, 0.32.0), so only another install's sync can
// bring that hash, and here the hold only delays the notice.
// The list is read to its end, since an open send on a later page holds as much as one on the first. Null
// is a read that failed or ran past the page cap, which says nothing, and once the subscription ended or
// the connection changed no page is asked.
async function crossChainSendsAbout(
  sdk: BreezSdkInterface,
  received: Payment,
  here: () => boolean,
): Promise<CrossChainSends | null> {
  const keys = refundKeysOf(received)
  const fromTimestamp = BigInt(Math.max(0, Number(received.timestamp) - CROSS_CHAIN_LOOKBACK_SEC))
  // No upper bound, since the two stamps come from two clocks. A token send carries the sending phone's own
  // (client_created_timestamp in utils/token.rs, 0.32.0) and its refund the provider's, so on a phone whose
  // clock runs ahead the send reads as later than its own refund. The price is that a cross-chain send
  // started after the transfer holds it too, while open, for at most the 11 min above.
  let open = false
  for (let page = 0; page < CROSS_CHAIN_PAGES; page++) {
    if (!here()) {
      return null
    }
    const { payments } = await sdk.listPayments({
      typeFilter: [PaymentType.Send],
      statusFilter: undefined,
      assetFilter: undefined,
      paymentDetailsFilter: undefined,
      fromTimestamp,
      toTimestamp: undefined,
      offset: page * CROSS_CHAIN_PAGE,
      limit: CROSS_CHAIN_PAGE,
      sortAscending: undefined,
    })
    for (const p of payments) {
      const details = p.details
      const info = details && 'conversionInfo' in details.inner ? details.inner.conversionInfo : undefined
      if (info?.tag !== ConversionInfo_Tags.Orchestra) {
        continue
      }
      const refund = info.inner.refundTxHash ? refundKey(info.inner.refundTxHash) : undefined
      if (refund !== undefined && keys.has(refund)) {
        return { names: true, open }
      }
      const status = info.inner.status
      open ||=
        status === ConversionStatus.Pending ||
        status === ConversionStatus.RefundNeeded ||
        (status === ConversionStatus.Refunded && refund === undefined)
    }
    if (payments.length < CROSS_CHAIN_PAGE) {
      return { names: false, open }
    }
  }
  return null
}

// Enough to hold a burst of payments, and bounded since a subscription lives as long as its connection.
const ANNOUNCED_MEMORY = 64

// Whether this event is the first this subscription saw of the payment.
function firstSighting(seen: Set<string>, id: string): boolean {
  if (seen.has(id)) {
    return false
  }
  seen.add(id)
  if (seen.size > ANNOUNCED_MEMORY) {
    seen.delete(seen.values().next().value as string)
  }
  return true
}

// A bare receive reaches the screen only after it is read again, on the connection it arrived on, and not
// while a conversion could be giving it back. A move of the active wallet leaves that connection up until
// Home reconnects, so each round asks the registry too. A registry that cannot be read says nothing about
// the round, as a count that failed, and is asked again while the transfer could still be held; one never
// read announces nothing, since History holds the record either way. The two holds keep their own
// windows: an AMM count, or a send list that did not answer, holds for REFUND_NAMED_WITHIN_MS, and an open
// cross-chain send for CROSS_CHAIN_REFUND_NAMED_WITHIN_MS, both counted from the first round.
function announceAfterRecheck(
  connection: Connection,
  walletId: string | null,
  payment: Payment,
  stopped: () => boolean,
  later: (run: () => void, ms: number) => void,
  onUpdate: (update: ReceiveUpdate, walletId: string | null) => void,
): void {
  const { sdk } = connection
  const here = () => !stopped() && live === connection
  // Null is a registry that could not be read.
  const onThisWallet = (): Promise<boolean | null> =>
    getActiveWalletId().then(
      id => (id ?? PRIMARY_ID) === walletId && here(),
      () => null,
    )
  const start = performance.now()
  const ammLeft = () => start + REFUND_NAMED_WITHIN_MS - performance.now()
  const crossLeft = () => start + CROSS_CHAIN_REFUND_NAMED_WITHIN_MS - performance.now()
  let crossOpen = false
  const unread = () => {
    const left = Math.max(ammLeft(), crossOpen ? crossLeft() : 0)
    if (here() && left > 0) {
      later(run, Math.min(REFUND_READ_EVERY_MS, left))
    }
  }
  const check = async (): Promise<void> => {
    if (!here()) {
      return
    }
    const mine = await onThisWallet()
    if (mine !== true) {
      if (mine === null) {
        unread()
      }
      return
    }
    // Before the transfer is read. The SDK names a refund and only then drops its conversion
    // (settle_refunded in orchestra.rs, 0.32.0), so one still bare after a count of none is a payment. A
    // count that failed or did not come says nothing, and is asked again while there is time. Past its
    // window the count holds nothing, so it is not asked.
    const ammOpen =
      ammLeft() > 0
        ? await answerWithin(
            conversionsStillOpen(sdk, payment, here, () => paymentsNamed(connection)).catch(() => null),
            ammLeft(),
          )
        : 0
    if (!here()) {
      return
    }
    // The list is local, so it answers offline too; a read past the AMM window still gets a moment. A read
    // given up on asks no further page, since nothing waits for its answer.
    let waiting = true
    const sends = await answerWithin(
      crossChainSendsAbout(sdk, payment, () => waiting && here()).catch(() => null),
      Math.max(ammLeft(), CONVERSION_LEGS_READ_MS),
    )
    waiting = false
    if (!here() || sends?.names === true) {
      return
    }
    crossOpen = sends?.open === true
    // A read that fails takes what the event said: a real receive with no notice is the worse of the two,
    // and History holds the record.
    const current = await sdk.getPayment({ paymentId: payment.id }).then(res => res.payment, () => payment)
    if (!here()) {
      return
    }
    // It arrived bare, so the SDK named it since, with no event the lists hear.
    if (returnsOwnMoney(current)) {
      paymentsNamed(connection)
      return
    }
    const ammHolds = ammLeft() > 0 && (ammOpen !== 0 || sends === null)
    const crossHolds = crossLeft() > 0 && crossOpen
    if (ammHolds || crossHolds) {
      const held = Math.max(ammHolds ? ammLeft() : 0, crossHolds ? crossLeft() : 0)
      later(run, Math.min(REFUND_READ_EVERY_MS, held))
      return
    }
    const last = await onThisWallet()
    if (last === true) {
      onUpdate(receivedUpdate(current), walletId)
    } else if (last === null) {
      unread()
    }
  }
  const run = () => {
    check().catch(() => undefined)
  }
  run()
}

// Every update carries the id of the wallet whose connection this subscription was made on, which is
// the wallet the receive belongs to even if the active wallet moves before the update is read.
export async function sparkSubscribeToReceives(
  onUpdate: (update: ReceiveUpdate, walletId?: string | null) => void,
): Promise<() => void> {
  const connection = requireConnection()
  const walletId = connectedWalletId
  const seen = new Set<string>()
  const waits = new Set<ReturnType<typeof setTimeout>>()
  let stopped = false
  const later = (run: () => void, ms: number) => {
    const wait = setTimeout(() => {
      waits.delete(wait)
      run()
    }, ms)
    waits.add(wait)
  }
  const off = await sparkAddEventListener(event => {
    const update = receiveUpdateFromEvent(event)
    if (update === null) {
      return
    }
    if (event.tag !== SdkEvent_Tags.PaymentSucceeded) {
      onUpdate(update, walletId)
      return
    }
    const payment = event.inner.payment
    if (!firstSighting(seen, payment.id)) {
      return
    }
    if (!mayBeConversionDelivery(payment)) {
      onUpdate(update, walletId)
      return
    }
    later(() => announceAfterRecheck(connection, walletId, payment, () => stopped, later, onUpdate), CONVERSION_INFO_WAIT_MS)
  })
  return () => {
    stopped = true
    waits.forEach(clearTimeout)
    waits.clear()
    off()
  }
}

// Moonpay handles KYC and fiat collection and delivers BTC straight to the wallet, so no fiat or BTC
// passes through Voltz and no spread is taken (condition #3). Unset delivery is bitcoin with no amount.
// MoonpayDelivery.CrossChain buys USDC on Solana instead, which adds a provider to the leg.
// The SDK makes a new on-chain address for Moonpay and archives the active one (buy.rs at 0.29.0 and
// 0.32.0), so a purchase is a receive and waits out an exit as every other receive does. Both addresses
// join the list of those handed out, the active one before it is archived, since a wallet can have shown
// it before the list existed. Neither is worth a purchase, so a failure there goes unsaid.
export async function sparkBuyBitcoinUrl(amountSat?: number): Promise<string> {
  const { walletId } = requireConnection()
  const era = handedOutEra(walletId)
  const active = await answerWithin(
    onchainAddress(await receiverFreeOfExit(), false).catch(() => null),
    DEPOSITS_WAIT_MS,
  )
  if (active !== null) {
    await keptInTime(noteAddress(walletId, active.destination, era))
  }
  const res = await (await stillReceiving(walletId)).buyBitcoin(
    new BuyBitcoinRequest.Moonpay({
      delivery: amountSat === undefined ? undefined : new MoonpayDelivery.Bitcoin({ amountSat: BigInt(amountSat) }),
      redirectUrl: undefined,
    }),
  )
  // The SDK writes the address in the URL's query (common/src/buy/moonpay.rs at 0.29.0 and 0.32.0).
  const paid = /[?&]walletAddress=([a-z0-9]+)(?:[&#]|$)/i.exec(res.url)?.[1]
  if (paid !== undefined) {
    await keptInTime(noteAddress(walletId, paid, era))
  }
  return res.url
}

// Satsfaction's purchase page, opened with a link the wallet signs: the connected wallet's own Spark
// address, through the gate every receive meets, and the statement of satsfactionWidget.ts signed by
// its identity key, compact, which is what Satsfaction checks the address against. One connection
// answers the address and the signature, so a switch landing meanwhile signs nothing for another
// wallet. The statement is checked against the template before the SDK is asked, and the key the SDK
// answers must be the one the address carries.
export async function sparkSatsfactionLink(
  asset: WidgetAsset | undefined,
  lang: WidgetLang | undefined,
  nowMs: number = Date.now(),
): Promise<string> {
  const partnerId = getSatsfactionPartnerId()
  if (partnerId === null) {
    throw new Error('satsfaction is not configured')
  }
  const sdk = await receiverFreeOfExit()
  const to = (await sdk.receivePayment({ paymentMethod: new ReceivePaymentMethod.SparkAddress() })).paymentRequest
  const statement = { partnerId, asset, to, ts: Math.floor(nowMs / 1000) }
  const message = widgetStatement(statement)
  // The one gate of the signature: whatever widgetStatement becomes, nothing else is signed here.
  if (!isWidgetStatement(message)) {
    throw new Error('not the widget statement')
  }
  const key = sparkAddressKey(to)
  const signed = await sdk.signMessage({ message, compact: true })
  if (typeof signed.pubkey !== 'string' || signed.pubkey.toLowerCase() !== key) {
    throw new Error('signed by a key the address does not carry')
  }
  return widgetLink(statement, signed.signature.toLowerCase(), lang)
}

// Non-custodial, as the server holds only a username -> node map and the device mints each invoice.
export type SparkLnAddress = {
  username: string
  /** The full user@domain address. The SDK owns the domain and only the username is chosen. */
  address: string
  /** The bech32 LNURL for the QR, so a scanner that cannot resolve LUD-16 still pays. */
  lnurl: string
}

function toLnAddress(info: LightningAddressInfo): SparkLnAddress {
  return { username: info.username, address: info.lightningAddress, lnurl: info.lnurl.bech32 }
}

// Read for a screen to show or to compare, so a held wallet's address is not read at all.
export async function sparkGetLnAddress(): Promise<SparkLnAddress | null> {
  const connection = requireConnection()
  await addressFreeOfExit(connection.walletId)
  const info = await connection.sdk.getLightningAddress()
  return info ? toLnAddress(info) : null
}

// Every register and claim names the description, since from 0.28 the SDK sends none without it and
// signs an empty field, which the deployed gateway and LNURL server refuse with 401. A connection
// with no domain has no LNURL server, and the SDK refuses before any request.
function addressDescription(connection: Connection, username: string): string {
  return defaultAddressDescription(username, connection.addressDomain ?? '')
}

// Whether an address answers on the domain the wallet is configured for. No configured domain means
// the SDK default is in use and whatever it handed back is right.
export function addressServesDomain(address: string, domain: string | undefined): boolean {
  return !domain || address.toLowerCase().endsWith(`@${domain.toLowerCase()}`)
}

export function usernameOf(address: string): string {
  return address.split('@')[0] ?? ''
}

// Every change of this device's address waits its turn: the customer's register, the transfer
// claim, the delete and each automatic register. A wallet holds one address and registering is
// replacing, so two of them interleaved could leave a generated name over the one just chosen.
let addressTurn: Promise<unknown> = Promise.resolve()

// How long an automatic work may keep starting calls once its turn began. Each LNURL server call
// ends only at the SDK's own 60 s timeout (platform-utils REQUEST_TIMEOUT at 0.32.0), and the mint
// loop makes up to 15 of them, so a server that stops answering would otherwise hold the customer's
// own register behind it for minutes. Past it the work ends with nothing, as when the memory moved;
// a call already in flight is never abandoned, so the next work starts only after it settles and
// two registers never interleave. The customer's register is a single call and is never cut.
export const ADDRESS_TURN_LIMIT_MS = 30_000

// When the work that holds the turn stops starting calls.
type TurnClock = { endsAt: number }

function inAddressTurn<T>(work: (clock: TurnClock) => Promise<T>): Promise<T> {
  addressWorks += 1
  const run = addressTurn.then(() => work({ endsAt: Date.now() + ADDRESS_TURN_LIMIT_MS }))
  addressTurn = run.catch(() => undefined)
  // Settled before the caller resumes, since it is the first reaction on `run`.
  const settled = (): void => {
    addressWorks -= 1
  }
  run.then(settled, settled)
  return run
}

// Read before each SDK call of an automatic work. A cut ends the whole ensure, so a cut claim never
// falls through to a mint that would start the same wait over.
function overdue(scope: EnsureScope, clock: TurnClock): boolean {
  if (Date.now() < clock.endsAt) {
    return false
  }
  scope.cut = true
  return true
}

// The same turn, for a deletion request: its mark is written inside it, so an automatic register
// queued behind the request finds the mark and stops, and one queued ahead of it finishes first.
export function sparkInAddressTurn<T>(work: () => Promise<T>): Promise<T> {
  return inAddressTurn(work)
}

// A wallet that asked for its data to be deleted, or gave its address up, gets no address made for
// it until it asks for one again (deletionMark.ts). Looked up by the wallet's id and by its key, as
// every other stop looks it up, so a seed marked here under another id is held the same way.
async function heldOn(connection: Connection, walletId: string): Promise<boolean> {
  const pubkey = connection.identity ?? (await identityOf(connection).catch(() => null))
  return deletionHolds({ walletId, pubkey })
}

async function heldByDeletion(scope: EnsureScope): Promise<boolean> {
  return heldOn(scope.connection, scope.walletId)
}

// The gateway refuses a key whose data was deleted with `deleted`. Passed up rather than read as a
// name that failed, so the screen can read the wallet's status instead of showing no address and no
// reason (deletion.ts, ensureLnAddressOrAdopt), and noted, so the status is read even when no screen
// asked (deletionMark.ts, noteGatewayDeleted).
function rethrowDeleted(err: unknown, connection: Connection): void {
  if (gatewayRefusal(err) === 'deleted') {
    noteGatewayDeleted({ pubkey: connection.identity })
    throw err
  }
}

// The same notice for a call the customer made, whose refusal the screen reads as it comes.
function noteIfDeleted(err: unknown, connection: Connection): void {
  if (gatewayRefusal(err) === 'deleted') {
    noteGatewayDeleted({ pubkey: connection.identity })
  }
}

// What one ensure is bound to, taken when it starts. The memory it reads and writes is the
// connected wallet's, and a switch of either the connection or the active wallet while it runs ends
// it before anything else is registered or written.
type EnsureScope = {
  connection: Connection
  walletId: string
  activeAtStart: string | null
  domain: string | undefined
  // The address memory as the ensure found it.
  held: string | null
  // Set when a work of this ensure reached ADDRESS_TURN_LIMIT_MS, which ends the ensure with nothing.
  cut: boolean
}

async function switchedFrom(scope: EnsureScope): Promise<boolean> {
  return live !== scope.connection || (await getActiveWalletId()) !== scope.activeAtStart
}

// Read inside the turn, before an automatic register. A delete forgets the name before it gives the
// address up, so a register queued behind that delete finds the memory changed and stops rather
// than undo it.
async function memoryMoved(scope: EnsureScope): Promise<boolean> {
  return (await lastLnAddress(scope.walletId)) !== scope.held
}

// Claims one name as an automatic step, or answers null if it is unavailable or refused. Shared by
// the claim back, the first name and the move to a new domain, so all three take the same path.
//
// The address is read again inside the turn: a name the customer chose while this waited is the one
// kept, and is what this answers, so this path never replaces it. With `remember`, the answer is
// noted inside the same turn, so a register or a delete queued behind it is never noted over.
function claimInTurn(
  scope: EnsureScope,
  username: string,
  remember: boolean,
): Promise<SparkLnAddress | null> {
  return inAddressTurn(async clock => {
    const claimed = await claim(scope, username, clock)
    if (claimed && remember) {
      await rememberFor(scope, claimed)
    }
    return claimed
  })
}

// claimInTurn's work, which runs only inside the turn.
async function claim(scope: EnsureScope, username: string, clock: TurnClock): Promise<SparkLnAddress | null> {
  const client = scope.connection.sdk
  const now = await client.getLightningAddress()
  if (now && addressServesDomain(now.lightningAddress, scope.domain)) {
    return toLnAddress(now)
  }
  if (!username || (await memoryMoved(scope)) || (await heldByDeletion(scope))) {
    return null
  }
  if (overdue(scope, clock)) {
    return null
  }
  if (!(await client.checkLightningAddressAvailable({ username }))) {
    return null
  }
  if ((await switchedFrom(scope)) || overdue(scope, clock)) {
    return null
  }
  try {
    return toLnAddress(
      await client.registerLightningAddress({
        username,
        description: addressDescription(scope.connection, username),
      }),
    )
  } catch (err) {
    rethrowDeleted(err, scope.connection)
    return null
  }
}

// Notes the address against the wallet the ensure started on, unless the wallet changed meanwhile.
async function rememberFor(scope: EnsureScope, address: SparkLnAddress): Promise<void> {
  if (!(await switchedFrom(scope)) && !(await heldByDeletion(scope))) {
    await rememberLnAddress(address.address, scope.walletId)
  }
}

// The generated-name loop, for a wallet with no name to go back to. `avoid` is a name this path
// must not register, which only matters for the one a refund took back.
function mintInTurn(scope: EnsureScope, avoid?: string): Promise<SparkLnAddress | null> {
  const client = scope.connection.sdk
  return inAddressTurn(async clock => {
    const now = await client.getLightningAddress()
    if (now && addressServesDomain(now.lightningAddress, scope.domain)) {
      return toLnAddress(now)
    }
    if ((await memoryMoved(scope)) || (await heldByDeletion(scope))) {
      return null
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      const username = randomUsername()
      if (username === avoid) {
        continue
      }
      if (overdue(scope, clock)) {
        return null
      }
      if (!(await client.checkLightningAddressAvailable({ username }))) {
        // Five refusals in a row is not collision: the generator has ~92k combinations. It means the
        // domain is turning this wallet away, and the wallet ends up with no address and no reason.
        // The name stays out of the log, which a release build keeps.
        console.warn('lightning address unavailable')
        continue
      }
      if ((await switchedFrom(scope)) || overdue(scope, clock)) {
        return null
      }
      try {
        // A register that answers past the limit landed, so it is noted and handed back like any other.
        const minted = toLnAddress(
          await client.registerLightningAddress({
            username,
            description: addressDescription(scope.connection, username),
          }),
        )
        await rememberFor(scope, minted)
        return minted
      } catch (err) {
        rethrowDeleted(err, scope.connection)
        if (overdue(scope, clock)) {
          return null
        }
        // The name can be taken between check and register, so take an address if one exists by now.
        const taken = await client.getLightningAddress()
        if (taken) {
          return toLnAddress(taken)
        }
        // A wallet with no address cannot be paid at all, and swallowing the reason leaves the screen
        // blank with nothing to go on. Only its kind is logged: the name and the gateway's own text
        // stay out of a log a release build keeps.
        console.warn(`lightning address refused: ${errorKind(err)}`)
      }
    }
    return null
  })
}

// Asks the gateway what became of the remembered name, or answers null for no answer. Signed on
// the connection the ensure started on, as that wallet's identity; a switch makes the signature
// refuse, which is no answer too.
//
// Each ask spends one of the gateway's ten costly requests a minute, a window kept per caller IP and
// shared with quotes and store orders, so a wallet in this state that opens address screens in a
// row can leave a purchase refused with 429 until the minute turns. A 429 here is no answer.
async function askNameState(scope: EnsureScope, held: string): Promise<NameState | null> {
  const host = held.split('@')[1]?.toLowerCase()
  // Only a name remembered on the domain in use is asked about. A name on another domain says
  // nothing about which first name this domain keeps for the wallet.
  if (!scope.domain || !host || !addressServesDomain(held, scope.domain)) {
    return null
  }
  try {
    const pubkey = scope.connection.identity ?? (await identityOf(scope.connection))
    return await readNameState(
      { pubkey, sign: message => sparkSignMessage(message, pubkey) },
      host,
      usernameOf(held),
    )
  } catch {
    return null
  }
}

// An empty read for a wallet that remembers a name. Without an answer from the gateway the name is
// claimed back, which succeeds once the domain serves again and answers null meanwhile. A name the
// gateway says a refund took back, with nothing live for the wallet, is the one case that moves on,
// to the wallet's first name (free and its own) or, with none, a generated one.
async function restoreHeld(scope: EnsureScope, held: string): Promise<SparkLnAddress | null> {
  const name = usernameOf(held)
  const step = nextStep(await askNameState(scope, held), name)
  switch (step.kind) {
    case 'claimHeld':
      return claimInTurn(scope, name, false)
    case 'registerGiven':
      return claimInTurn(scope, step.username, true)
    case 'mint':
      return mintInTurn(scope, name)
    case 'stop':
      if (step.warn) {
        console.warn('lightning address not restored:', step.warn)
      }
      return null
  }
}

// Asks the gateway about the wallet's key alone on the domain in use, or answers null for no answer.
// Signed and bounded as askNameState, and asked once per ensure.
async function askKeyState(scope: EnsureScope): Promise<NameState | null> {
  if (!scope.domain) {
    return null
  }
  try {
    const pubkey = scope.connection.identity ?? (await identityOf(scope.connection))
    return await readKeyState(
      { pubkey, sign: message => sparkSignMessage(message, pubkey) },
      scope.domain.toLowerCase(),
    )
  } catch {
    return null
  }
}

// An empty read for a wallet that remembers no name: a restore, on Android always, or a wallet whose
// memory a transfer or a removal of its address cleared. The payment guard makes only a wallet's first
// name free once it has one, so minting first would be refused for every generated name and leave the
// wallet with no address on every open. The gateway is asked first; without an answer the wallet
// mints as before.
async function startWithoutMemory(scope: EnsureScope): Promise<SparkLnAddress | null> {
  const step = keyStep(await askKeyState(scope))
  switch (step.kind) {
    case 'mint':
      return mintInTurn(scope)
    case 'registerGiven':
      return claimInTurn(scope, step.username, true)
    case 'noteLive':
      // The address exists and is not touched. It is remembered, so an empty read later, with the
      // gateway not answering, claims it back rather than minting over it.
      await inAddressTurn(() => noteUnlessMoved(scope, `${step.username}@${scope.domain!.toLowerCase()}`))
      return null
    case 'stop':
      console.warn('lightning address not started:', step.warn)
      return null
  }
}

// Notes an address the ensure did not register, unless the memory, the wallet or its deletion state
// moved while it waited: a name the customer chose meanwhile is the one kept.
async function noteUnlessMoved(scope: EnsureScope, address: string): Promise<void> {
  if (await memoryMoved(scope)) {
    return
  }
  if (!(await switchedFrom(scope)) && !(await heldByDeletion(scope))) {
    await rememberLnAddress(address, scope.walletId)
  }
}

async function ensureLnAddress(scope: EnsureScope): Promise<SparkLnAddress | null> {
  const client = scope.connection.sdk
  const existing = await client.getLightningAddress()
  if (existing && addressServesDomain(existing.lightningAddress, scope.domain)) {
    const address = toLnAddress(existing)
    // Noted in the turn, as claim and mint note theirs: a delete holding it forgets the name before it
    // writes its mark, and a note landing between the two would put the deleted name back.
    await inAddressTurn(() => rememberFor(scope, address))
    return address
  }
  // An address left over from another domain is dead: a payer resolving it asks a host that has no
  // record of the name. The cached copy still reads fine on screen, which is what makes it worse
  // than having none, so the same name is claimed on the domain in use before falling back.
  if (existing) {
    const kept = await claimInTurn(scope, usernameOf(existing.lightningAddress), true)
    if (kept || scope.cut) {
      return kept
    }
  }
  // A wallet that has had an address does not get a new one made for it. The read above comes back
  // empty while the domain is off the edge, and minting then replaces the name the customer chose
  // with a generated one, permanently: a wallet holds one address, so registering is replacing.
  // Opening the receive screen while the domain is frozen would be enough to lose a chosen name that
  // way, with nothing anywhere recording that it happened.
  if (!existing && scope.held) {
    return restoreHeld(scope, scope.held)
  }
  if (!existing) {
    return startWithoutMemory(scope)
  }
  return mintInTurn(scope)
}

// One ensure per connection at a time. Every screen that shows an address asks on mount, and two of
// them racing would each decide to register. Keyed by the connection rather than the wallet id: an
// ensure bound to a connection that was replaced ends with nothing, and a screen asking on the
// wallet's new connection would otherwise be handed that ending.
const ensuring = new Map<Connection, Promise<SparkLnAddress | null>>()

// The SDK does not assign an address on connect, so without this call the receive screen has none to
// show. Idempotent, since a later call returns the existing address.
export async function sparkEnsureLnAddress(): Promise<SparkLnAddress | null> {
  const connection = requireConnection()
  const walletId = connectedWalletId
  if (walletId === null) {
    throw new Error('spark not connected')
  }
  const running = ensuring.get(connection)
  if (running) {
    return running
  }
  const domain = lnurlDomainInUse
  const run = (async () => {
    // The address is not even read, since the screen shows the deletion's state instead, and an address the
    // SDK still reads during a pending deletion is not one to hand to a payer.
    if (await heldOn(connection, walletId)) {
      return null
    }
    // Every register this ensure can make runs inside it (ensureLnAddress), so the one check covers them.
    await addressFreeOfExit(walletId)
    const activeAtStart = await getActiveWalletId()
    const held = await lastLnAddress(walletId)
    return ensureLnAddress({ connection, walletId, activeAtStart, domain, held, cut: false })
  })().finally(() => {
    ensuring.delete(connection)
  })
  ensuring.set(connection, run)
  return run
}

export async function sparkCheckLnAddress(username: string): Promise<boolean> {
  return requireSdk().checkLightningAddressAvailable({ username })
}

// The address is minted from the device's own key, so custody stays on the device (condition #1).
//
// A register for one wallet, a name paid for as that wallet or taken free on its sheet, names it
// (`paidBy`) and goes only on that wallet's connection, by the take's rule (sparkTakeLnAddress). Read
// right before the register, a live connection that is another wallet's registers nothing and answers
// null, and a paid proof stays with the wallet that paid. So does any register whose connection a
// reconnect replaced while it waited for its turn, paid or not, since the instance it would run on is
// the one dropped.
export async function sparkRegisterLnAddress(
  username: string,
  description?: string,
  paidBy?: string,
): Promise<SparkLnAddress | null> {
  const connection = requireConnection()
  const client = connection.sdk
  const walletId = connectedWalletId ?? undefined
  return inAddressTurn(async () => {
    if (walletId && (await heldOn(connection, walletId))) {
      throw deletedError()
    }
    await addressFreeOfExit(connection.walletId)
    if (live !== connection || (paidBy !== undefined && walletId !== paidBy)) {
      return null
    }
    let info: LightningAddressInfo
    try {
      info = await client.registerLightningAddress({
        username,
        description: description ?? addressDescription(connection, username),
      })
    } catch (err) {
      noteIfDeleted(err, connection)
      throw err
    }
    const address = toLnAddress(info)
    // Remembered here too, and this is the path that matters most: it is the one the customer
    // chooses. Without it the memory keeps whatever was seen last, and an empty read months later
    // would claim back a name they had already replaced.
    await rememberLnAddress(address.address, walletId)
    return address
  })
}

// Puts a paid name on the wallet only while it answers on no address at all (recover.ts, takeName).
// The address is read and the name registered in one turn of the address queue, so two takers of one
// name, the sheet and the sweep, register it once, and a register that lands between a read and a
// register made in two turns is never replaced. `unread` is an address that could not be read, which
// is not an address that is absent; a register the server refuses rejects.
//
// A taker that paid as one wallet names it (`walletId`), and the name goes only on that wallet's
// connection. A switch while the take waits for its turn, or while it reads, leaves the live connection
// on another wallet, whose key would register the name; `elsewhere` then says nothing was read or
// registered, and the proof stays with the wallet that paid.
export type LnAddressTake =
  | { held: SparkLnAddress }
  | { unread: true }
  | { registered: SparkLnAddress }
  | { elsewhere: true }

export function sparkTakeLnAddress(username: string, walletId?: string): Promise<LnAddressTake> {
  return inAddressTurn(async (): Promise<LnAddressTake> => {
    if (walletId !== undefined && connectedWalletId !== walletId) {
      return { elsewhere: true }
    }
    let connection: Connection
    let info: LightningAddressInfo | undefined | null
    try {
      connection = requireConnection()
    } catch {
      return { unread: true }
    }
    // Before the read, so a held wallet asks the SDK nothing; the sweep then waits (recover.ts, takeName).
    await addressFreeOfExit(connection.walletId)
    try {
      info = await connection.sdk.getLightningAddress()
    } catch {
      return { unread: true }
    }
    if (info) {
      return { held: toLnAddress(info) }
    }
    const owner = walletId ?? connectedWalletId ?? undefined
    if (owner && (await heldOn(connection, owner))) {
      throw deletedError()
    }
    // Read again right before the register, since the reads above let a reconnect land.
    if (walletId !== undefined && live !== connection) {
      return { elsewhere: true }
    }
    let registered: LightningAddressInfo
    try {
      registered = await connection.sdk.registerLightningAddress({
        username,
        description: addressDescription(connection, username),
      })
    } catch (err) {
      noteIfDeleted(err, connection)
      throw err
    }
    const address = toLnAddress(registered)
    // Remembered as the customer's own register is, so an empty read later claims this name back.
    await rememberLnAddress(address.address, owner)
    return { registered: address }
  })
}

// Gives the address up. The server keeps the name reserved for this wallet rather than freeing it:
// another wallet claiming it right after gets 409 "name is reserved".
// So this is for a wallet that wants to stop being reachable, never a way to move a name.
//
// Marked as removed before it is given up, with the same mark a deletion request writes, so the next
// screen open does not mint a generated name in its place. Only "create the address again" takes
// the mark away (deletion.ts, returnFromDeletion).
export async function sparkDeleteLnAddress(): Promise<void> {
  const connection = requireConnection()
  const client = connection.sdk
  const walletId = connectedWalletId ?? (await getActiveWalletId()) ?? ''
  await inAddressTurn(async () => {
    const pubkey = connection.identity ?? (await identityOf(connection))
    // Read before anything changes. A wallet whose deletion state is not known (marks that do not
    // read, or a rebuild still waiting on the gateway's answer for it) keeps its address and its
    // memory: a 'removed' written over that state would end the read-back that settles it, and an
    // address given up with no mark would be minted again once the marks read. The read-back the
    // home screen runs answers it, and the removal can then go ahead.
    const found = await findDeletionMark({ walletId, pubkey })
    if (found?.unknown) {
      throw new Error('deletion state not known yet')
    }
    // Recorded before anything is forgotten or given up, so every refusal of the write comes first.
    // Looked up again in the write's own turn, since a status read, the wallet's removal or a return
    // from the deletion (only while the wallet is held, when Remove is not offered) can write between
    // the read above and it; a request cannot, as it runs in this same turn (deletion.ts,
    // liveDeletionDeps). A request's mark gains the removal rather than being replaced, so a request
    // the gateway never recorded leaves the wallet removed rather than free to mint a name.
    const removed: DeletionMark = { pubkey, state: 'removed', askedAt: Math.floor(Date.now() / 1000) }
    const wrote = await markAddressRemoved(walletId, removed)
    try {
      await client.deleteLightningAddress()
    } catch (err) {
      // The address is still there, so the wallet is left as it was, its name remembered, rather than
      // held without one. Only what the removal wrote is taken back; a mark written meanwhile stays.
      if (wrote) {
        await unmarkAddressRemoved(walletId, removed).catch(() => undefined)
      }
      throw err
    }
    // Forgotten once the address is gone. The mark above holds every automatic register, so the name
    // is not claimed back in its place, and a removal that never went through keeps it.
    await forgetLnAddress(walletId)
  })
}

// A name a refund took back stays in the SDK's address cache after the gateway froze it: the SDK reads
// the server for its address only at connect, or when the cache is empty, so Receive keeps showing a
// dead name until the next cold start or wallet switch. The purchase sweep calls this with the annulled
// credits the gateway lists for this wallet, and the cached name is asked about when one of them is on
// its domain. Only when the gateway says the name was taken back from this wallet and is not live is the
// SDK dropped and connected again, once per wallet and name for the life of the process, so the
// connect's own recovery empties the cache and the next ensure goes to the wallet's first name.
//
// Answers whether it reconnected. Rejects with SparkReconnectBusy when a send, a prepare or an address
// change in flight skipped the reconnect, which is then still owed and left for the next sweep, and
// otherwise only when the reconnect itself fails.
const refreshedAfterRefund = new Set<string>()
// What the gateway answered about each wallet and name this process asked about: whether it was taken
// back, and the annulled credits on its domain when it was asked. No answer is not kept, so the next
// sweep asks again.
const answeredAfterRefund = new Map<string, { takenBack: boolean; credits: readonly string[] }>()

// A credit the gateway lists as annulled, by its id and the domain it was bought on.
export type AnnulledCredit = { id: string; domain: string }

export async function sparkRefreshTakenBackAddress(
  walletId: string,
  annulled: readonly AnnulledCredit[],
): Promise<boolean> {
  const connection = live
  if (!connection || connectedWalletId !== walletId) {
    return false
  }
  const cached = await connection.sdk.getLightningAddress().catch(() => undefined)
  const host = cached?.lightningAddress.split('@')[1]?.toLowerCase()
  const credits = annulled.filter(credit => credit.domain.toLowerCase() === host).map(credit => credit.id)
  if (!cached || !host || credits.length === 0) {
    return false
  }
  const name = usernameOf(cached.lightningAddress)
  const key = `${walletId}\n${name}@${host}`
  if (refreshedAfterRefund.has(key)) {
    return false
  }
  if (!(await takenBackFrom(connection, walletId, cached.lightningAddress, key, credits))) {
    return false
  }
  // Decided in the address turn, so a register in flight on this connection finishes first and the
  // address is read again after it, since a register or a switch can land while the gateway answers.
  // Done after the turn, which is never held across a Keychain read, PBKDF2 and a native connect: an
  // address change asked for meanwhile skips the reconnect (busy), and one queued before the drop and
  // run after it finds its connection replaced and registers nothing.
  const decided = await inAddressTurn(async () => {
    if (live !== connection || refreshedAfterRefund.has(key)) {
      return false
    }
    const now = await connection.sdk.getLightningAddress().catch(() => undefined)
    return now?.lightningAddress.toLowerCase() === cached.lightningAddress.toLowerCase()
  })
  if (!decided) {
    return false
  }
  // Noted once the drop is decided, so a reconnect that fails is not tried again on the next sweep,
  // and one skipped for a send or an address change in flight (SparkReconnectBusy) is.
  return reconnectWallet(connection, walletId, () => refreshedAfterRefund.add(key))
}

// Whether the gateway says `address` was taken back from the wallet and is not live. An annulled credit
// stays listed, so every due sweep passes it again, and each question costs the gateway up to three
// holder calls: a name is asked about once per process, and the wallet's remembered address not at all
// once an answer said it was not taken back, which the address memory keeps across restarts
// (noteNotTakenBack). An answer that it was not, kept in the process or in the memory, covers only the
// annulled `credits` on its domain it was asked with: a later refund of the same name annuls another
// credit, which asks once more.
async function takenBackFrom(
  connection: Connection,
  walletId: string,
  address: string,
  key: string,
  credits: readonly string[],
): Promise<boolean> {
  const known = answeredAfterRefund.get(key)
  if (known !== undefined && (known.takenBack || credits.every(id => known.credits.includes(id)))) {
    return known.takenBack
  }
  const remembered = await lastLnAddress(walletId)
  if (
    remembered?.toLowerCase() === address.toLowerCase() &&
    (await notTakenBack(walletId, credits)) !== null
  ) {
    answeredAfterRefund.set(key, { takenBack: false, credits })
    return false
  }
  const name = usernameOf(address)
  const state = await (async () => {
    const pubkey = connection.identity ?? (await identityOf(connection))
    return readNameState(
      { pubkey, sign: message => sparkSignMessage(message, pubkey) },
      address.split('@')[1]?.toLowerCase() ?? '',
      name,
    )
  })().catch(() => null)
  if (state === null) {
    return false
  }
  const takenBack = state.takenBack !== null && state.live !== name
  answeredAfterRefund.set(key, { takenBack, credits })
  if (!takenBack) {
    await noteNotTakenBack(address, walletId, credits)
  }
  return takenBack
}

// Drops the live connection and connects the same wallet again, only while it is still the active
// wallet, `connection` is still the live one and nothing is in flight on it; `onDrop` runs once the drop
// is decided. It yields to every other connect request: a switch pending when it asks runs first and
// replaces `connection`, so this one is skipped, and a request for another wallet that comes after it
// cuts it, which skips it too. Such a skip owes nothing, since the wallet's next connect reads its
// address afresh. One for something in flight (busy) leaves the stale cache live, and rejects with
// SparkReconnectBusy instead.
async function reconnectWallet(
  connection: Connection,
  walletId: string,
  onDrop: () => void,
): Promise<boolean> {
  if ((await activeWalletId()) !== walletId) {
    return false
  }
  try {
    return await inConnectTurn(
      ACTIVE,
      walletId,
      async turn => {
        turn.walletId = await untilCut(turn, activeWalletId())
        if (turn.walletId !== walletId || live !== connection) {
          return false
        }
        if (busy()) {
          throw new SparkReconnectBusy()
        }
        onDrop()
        await untilCut(turn, dropLive())
        stopIfCut(turn)
        await connectInTurn(turn, () => loadSeedFor(turn.walletId))
        return true
      },
      true,
    )
  } catch (err) {
    if (err instanceof SparkConnectSuperseded) {
      return false
    }
    throw err
  }
}

// Moving a name between two wallets of the same person. Both halves are needed because the server
// wants a signature from each side, and it is the only path that works: releasing the name and
// claiming it from the other wallet fails, since a released name stays reserved for the wallet that
// released it.
export async function sparkAuthorizeLnAddressTransfer(
  transfereePubkey: string,
): Promise<TransferAuthorization> {
  return requireSdk().authorizeLightningAddressTransfer({ transfereePubkey })
}

// `fromWalletId` is the wallet the name moves from. Once the claim lands, in the same turn, the name
// is remembered for the wallet that now holds it and forgotten for the one that gave it, which holds
// no address then, and whose memory of the name would have it claim back, on every open, a name that
// pays the other wallet. A claim that fails changes neither memory.
export async function sparkClaimLnAddressTransfer(
  authorization: TransferAuthorization,
  fromWalletId?: string,
): Promise<SparkLnAddress> {
  const connection = requireConnection()
  const client = connection.sdk
  // The description is written anew for the new owner, which names the address rather than carrying
  // over whatever the previous wallet had set.
  const walletId = connectedWalletId
  return inAddressTurn(async () => {
    if (walletId && (await heldOn(connection, walletId))) {
      throw deletedError()
    }
    await addressFreeOfExit(connection.walletId)
    // Read right before the claim, as the register reads it: a connection a reconnect replaced while
    // this waited for its turn is the instance dropped, so the claim fails rather than run on it.
    if (live !== connection) {
      throw new Error('spark connection replaced before the claim')
    }
    let address: SparkLnAddress
    try {
      address = toLnAddress(
        await client.claimLightningAddressTransfer({
          authorization,
          description: addressDescription(connection, authorization.username),
        }),
      )
    } catch (err) {
      noteIfDeleted(err, connection)
      throw err
    }
    await rememberLnAddress(address.address, walletId ?? undefined)
    if (fromWalletId !== undefined && fromWalletId !== walletId) {
      await forgetLnAddress(fromWalletId)
    }
    return address
  })
}
