import type { BatchInDoubtRecord } from './batchInDoubt'

// Maps a caught error (often a raw Breez/UniFFI string) to a stable, user-safe code.
// Screens translate the code; the raw cause is never shown on screen.
export type WalletErrorCode =
  | 'insufficientFunds'
  | 'selfPayment'
  | 'expiredInvoice'
  | 'quoteExpired'
  | 'timeout'
  | 'invalidInput'
  | 'offline'
  | 'crossChainTooSmall'
  | 'crossChainTooLarge'
  | 'routeBusy'
  | 'routeUnavailable'
  | 'feeIncreased'
  | 'deleted'
  | 'updateApp'
  | 'exitHeld'
  | 'exitHeldUnread'
  | 'receiveHeld'
  | 'receiveHeldUnread'
  | 'lnurlRefused'
  | 'balanceSettling'
  | 'nameTimedOut'
  | 'streetCheck'
  | 'unknown'

// What spark.ts throws before it signs a spend while the signing wallet holds an emergency exit that is
// alive, or a plan it could not read. Nothing reached the SDK, so nothing moved.
export class SpendHeldByExit extends Error {
  readonly hold: 'exit' | 'unread'

  constructor(hold: 'exit' | 'unread') {
    super(`spend held by an emergency exit: ${hold}`)
    this.name = 'SpendHeldByExit'
    this.hold = hold
  }
}

// What spark.ts throws before a spend that street protection asks the biometric for, when no approval
// good for that send came with it. Nothing reached the SDK and nothing was noted, and the prepared send
// is kept, so the screen asks the biometric and confirms the same handle again. `reason` is the
// protection's (streetLimit.ts, AskReason).
export class StreetCheckNeeded extends Error {
  readonly reason: 'over' | 'unknown' | 'unreadable' | 'everything'

  constructor(reason: 'over' | 'unknown' | 'unreadable' | 'everything') {
    super(`street protection asks for the biometric: ${reason}`)
    this.name = 'StreetCheckNeeded'
    this.reason = reason
  }
}

// What spark.ts throws when a send was let through street protection and taken out of its handle, and
// the ledger note that must come before the SDK could not be written. Nothing reached the SDK, so
// nothing is in doubt, and the prepared send is back under its handle for the same confirm to go again.
export class SpendNotNoted extends Error {
  constructor(cause: unknown) {
    super(`street ledger note failed: ${cause instanceof Error ? cause.message : String(cause)}`)
    this.name = 'SpendNotNoted'
  }
}

// What spark.ts throws before it makes or claims a receive while the receiving wallet holds an
// emergency exit that is alive, or a plan it could not read. Nothing reached the SDK.
export class ReceiveHeldByExit extends Error {
  readonly hold: 'exit' | 'unread'

  constructor(hold: 'exit' | 'unread') {
    super(`receive held by an emergency exit: ${hold}`)
    this.name = 'ReceiveHeldByExit'
    this.hold = hold
  }
}

// What spark.ts throws when the wallet already names a reader that is not a Voltz key, before any write:
// the operators keep one reader per wallet, and naming the Voltz one, or removing a reader, would take
// that one's access away (docs/spark-notice.md).
export class ReaderTaken extends Error {
  constructor() {
    super('the wallet names another reader')
    this.name = 'ReaderTaken'
  }
}

// What spark.ts throws when the wallet's reader setting gave no answer in time, or failed, so nothing is
// known about it and nothing was written.
export class ReaderUnread extends Error {
  constructor() {
    super('the reader setting could not be read')
    this.name = 'ReaderUnread'
  }
}

// What spark.ts throws before it names or removes the Voltz reader while the wallet holds an emergency
// exit that is alive, or a plan it could not read, since the change is a request the wallet signs.
export class ReaderHeldByExit extends Error {
  readonly hold: 'exit' | 'unread'

  constructor(hold: 'exit' | 'unread') {
    super(`reader change held by an emergency exit: ${hold}`)
    this.name = 'ReaderHeldByExit'
    this.hold = hold
  }
}

// The server of a Lightning card tapped in charge mode answered its first request with its own refusal
// (LUD-03, status ERROR). No invoice had been named to it yet. `reason` is that server's text as it came,
// so it stays out of the message, which can reach a log.
export class CardRefused extends Error {
  readonly reason: string

  constructor(reason: string) {
    super('the card server refused')
    this.name = 'CardRefused'
    this.reason = reason
  }
}

// A card whose text or first answer is not an LNURL-withdraw request, so there is nothing to pay with.
export class CardNotPayable extends Error {
  constructor() {
    super('not a card that pays')
    this.name = 'CardNotPayable'
  }
}

// A batch of the wallet was sent and its outcome is not known, so no other batch is prepared or paid
// from it until the person resolves that one (batchInDoubt.ts). Nothing reached the SDK.
export class BatchInDoubt extends Error {
  constructor() {
    super('a batch of this wallet is in doubt')
    this.name = 'BatchInDoubt'
  }
}

// What spark.ts throws when `sendBatch` failed in any way that does not prove nothing went out. A token
// transfer has no idempotency key, so the same list sent again may pay everyone twice; the record of
// the batch stays until its payments are found or the person starts over. `underlying` is the SDK's
// error, for logs by its kind only (errorKind), never for a screen. `record` is the record spark.ts
// wrote and kept, so a screen shows and clears that record, never one of its own making.
export class BatchOutcomeUnknown extends Error {
  readonly underlying: unknown
  readonly record: BatchInDoubtRecord

  constructor(underlying: unknown, record: BatchInDoubtRecord) {
    super('batch outcome unknown')
    this.name = 'BatchOutcomeUnknown'
    this.underlying = underlying
    this.record = record
  }
}

// A charge of the wallet may already be landing, so no other is prepared or sent where it could land a
// second time (pullInDoubt.ts). `pair` is a pull in doubt from the same payer in the same token, `torn` a
// record that cannot be read and so names no pair, `unread` a read the platform refused, which proves
// nothing either way, and `busy` a pull of the wallet under way. Nothing reached the SDK. `underlying` is
// the platform's error of an `unread`, for logs by its kind only.
export class ChargeInDoubt extends Error {
  readonly reason: 'pair' | 'torn' | 'unread' | 'busy'
  readonly underlying: unknown

  constructor(reason: 'pair' | 'torn' | 'unread' | 'busy', underlying?: unknown) {
    super(`a charge of this wallet is in doubt: ${reason}`)
    this.name = 'ChargeInDoubt'
    this.reason = reason
    this.underlying = underlying
  }
}

// A charge of an answer spark.ts did not prepare for that wallet, or one already sent. Nothing was written
// or sent. Typed so that only a record write that failed, which rejects with the platform's own error,
// reads as a record not saved.
export class ChargeNotPrepared extends Error {
  constructor() {
    super('spark charge not prepared')
    this.name = 'ChargeNotPrepared'
  }
}

// What spark.ts throws when the SDK's prepare resolved something other than the list. `lines` are the
// indices the difference names, empty for a count or a total. An `invoice` is a line a batch cannot
// pay. Nothing was sent.
export class BatchMismatch extends Error {
  readonly kind: 'count' | 'invoice' | 'destination' | 'amount' | 'token' | 'total'
  readonly lines: number[]

  constructor(kind: BatchMismatch['kind'], lines: number[]) {
    super(`batch prepare differs from the list: ${kind}`)
    this.name = 'BatchMismatch'
    this.kind = kind
    this.lines = lines
  }
}

// What spark.ts throws when the SDK's prepare refused lines by their text. Nothing was sent.
export class BatchLinesRefused extends Error {
  readonly lines: number[]

  constructor(lines: number[]) {
    super('batch lines refused by the prepare')
    this.name = 'BatchLinesRefused'
    this.lines = lines
  }
}

// What spark.ts throws before a batch's street pass when the balance it would be paid from is not a
// synced figure (`notSynced`) or is below the total (`over`). Nothing was noted or sent, and the
// prepared batch is kept.
export class BatchNotReady extends Error {
  readonly reason: 'notSynced' | 'over'

  constructor(reason: 'notSynced' | 'over') {
    super(`batch cannot be paid now: ${reason}`)
    this.name = 'BatchNotReady'
    this.reason = reason
  }
}

// What spark.ts throws when a name read has not answered within its limit, which says nothing about
// the name. Only the LNURL step reaches a screen with it, since Classify and the review catch it.
export class SparkNameReadTimeout extends Error {
  constructor() {
    super('name read timed out')
    this.name = 'SparkNameReadTimeout'
  }
}

// What spark.ts throws before any SDK call when the wallet a screen names is not the one the live
// connection signs for, as after a switch that did not reconnect. Nothing reached the SDK; the next
// focus that connects settles it.
export class WalletNotConnected extends Error {
  readonly walletId: string

  constructor(walletId: string) {
    super('wallet not connected')
    this.name = 'WalletNotConnected'
    this.walletId = walletId
  }
}

// What spark.ts throws before any SDK call when the wallet a screen names is not the session's active
// one. Nothing reached the SDK.
export class WalletNotActive extends Error {
  readonly walletId: string

  constructor(walletId: string) {
    super('wallet not active in this session')
    this.name = 'WalletNotActive'
    this.walletId = walletId
  }
}

// What spark.ts throws when the instance opened for authorized charges did not prove it is account 2 of
// the wallet's own words: its identity was another key, or could not be read. The instance was closed
// and nothing was written on it.
export class AllowanceIdentityMismatch extends Error {
  constructor() {
    super('allowance account identity not proven')
    this.name = 'AllowanceIdentityMismatch'
  }
}

// What spark.ts throws when the account for authorized charges cannot be opened or prepared now: the
// feature is off (`off`), the main connection has not had its first sync (`mainNotSynced`), private
// mode could not be read or turned off on the proven account in this opening (`settings`), or an
// earlier instance of that account was still landing or closing past the wait (`busy`), which is not
// the main connection being busy. Nothing was stored; the next opening asks again.
export class AllowanceNotReady extends Error {
  readonly reason: 'off' | 'mainNotSynced' | 'settings' | 'busy'

  constructor(reason: 'off' | 'mainNotSynced' | 'settings' | 'busy') {
    super(`allowance account not ready: ${reason}`)
    this.name = 'AllowanceNotReady'
    this.reason = reason
  }
}

// What spark.ts throws, before the SDK is asked to create, for an authorization that cannot be made as
// asked: its spender is not a plain Spark address, is Voltz's or the wallet's own, or its total is past
// what the street protection counts exactly. `key` is the form's i18n key for the reason.
export class AllowanceRefused extends Error {
  readonly key: string

  constructor(key: string) {
    super(`allowance refused: ${key}`)
    this.name = 'AllowanceRefused'
    this.key = key
  }
}

// What spark.ts throws when the SDK was asked to send an Add (`add`, main account to account 2) or a
// Move (`move`, account 2 back to the main account) and did not answer with a payment. A token
// transfer has no idempotency key, so it may have gone out, and the same leg asked again may move the
// amount twice: the screen sends the person to the history, never to a retry. `underlying` is the SDK's
// error, for logs by its kind only (errorKind), never for a screen.
export class AllowanceTransferUnknown extends Error {
  readonly leg: 'add' | 'move'
  readonly underlying: unknown

  constructor(leg: 'add' | 'move', underlying: unknown) {
    super(`allowance ${leg} outcome unknown`)
    this.name = 'AllowanceTransferUnknown'
    this.leg = leg
    this.underlying = underlying
  }
}

// The key a screen says a code with. The two exit holds speak of payments and conversions, since this
// reaches Convert, the dollar switch and the purchases; Send draws its own lines for a hold and never
// says one through here.
export function walletErrorKey(code: WalletErrorCode): string {
  if (code === 'exitHeld') {
    return 'emergencyExit.spendHeld'
  }
  if (code === 'exitHeldUnread') {
    return 'emergencyExit.spendHeldUnread'
  }
  if (code === 'receiveHeld') {
    return 'emergencyExit.receiveHeld'
  }
  if (code === 'receiveHeldUnread') {
    return 'emergencyExit.receiveHeldUnread'
  }
  // Said as Send refuses a name read past its limit, at whichever step it ran out.
  if (code === 'nameTimedOut') {
    return 'send.nameTimedOut'
  }
  return `errors.${code}`
}

// The binding's cross-chain errors carry their reason in tag and inner, and the message is only the
// class name, so they are read by shape. Every other binding error also has a tag, which is why
// anything not named here falls through to the text rules.
function classifyCrossChain(cause: unknown): WalletErrorCode | undefined {
  if (typeof cause !== 'object' || cause === null) {
    return undefined
  }
  const { tag, inner } = cause as { tag?: unknown; inner?: Record<string, unknown> }
  if (tag === 'CrossChainAmountOutOfRange') {
    return inner?.tooSmall === true ? 'crossChainTooSmall' : 'crossChainTooLarge'
  }
  if (tag === 'CrossChainRouteUnavailable') {
    return inner?.temporary === true ? 'routeBusy' : 'routeUnavailable'
  }
  return undefined
}

// A claim refused because the deposit would credit under the dust limit after its fee. The reason is in
// the tag alone, and the SDK records it on the deposit before it throws, so the next read says it too.
export function isDepositTooSmall(cause: unknown): boolean {
  return typeof cause === 'object' && cause !== null && (cause as { tag?: unknown }).tag === 'DepositTooSmall'
}

// The gateway refuses a key whose data was deleted with `deleted` as the whole code, and the app's
// own stops (deletionMark.ts) throw the same code, so it is matched exactly rather than as a word
// that could sit inside an unrelated message.
function isDeleted(cause: unknown): boolean {
  if (typeof cause === 'object' && cause !== null && (cause as { code?: unknown }).code === 'deleted') {
    return true
  }
  const message = cause instanceof Error ? cause.message : String(cause ?? '')
  return message.trim() === 'deleted'
}

// A binding error's message is only `SdkError.<Variant>`, so String(cause) never holds what the SDK
// said. Its words ride in inner[0] for the variants that carry a sentence.
export function sdkWords(cause: unknown): string {
  return sdkSentence(cause).toLowerCase()
}

function sdkSentence(cause: unknown): string {
  const inner = typeof cause === 'object' && cause !== null ? (cause as { inner?: unknown }).inner : undefined
  return Array.isArray(inner) && typeof inner[0] === 'string' ? inner[0] : ''
}

// The SDK's refusal of a lapsed bolt11 at send, made before anything moves, a conversion included
// (payments/send/mod.rs, orchestrate_send). Only its exact sentence clears a send of doubt, since the
// code below also takes any text with the word in it.
export function isExpiredInvoiceRefusal(cause: unknown): boolean {
  return sdkWords(cause) === 'invoice has expired'
}

// Whether a binding error is the given SdkError variant. The tag is the variant's name.
function isVariant(cause: unknown, tag: string): boolean {
  return typeof cause === 'object' && cause !== null && (cause as { tag?: unknown }).tag === tag
}

// `parse` hands every failure of its own over as an InvalidInput, a server's refusal included
// (From<ParseError>, core/src/error.rs), so only the words tell them apart. The rest of a refusal's
// words are the server's.
const PARSE_REFUSED = /^(?:lnurl error: )?endpoint error: ?/i

// What a failed `parse` of a card's link says of the card. A server that refused, or a link the SDK
// turned away before it asked any server, is a fact about the card. Anything else, a body that does not
// read included, may be the connection's doing and comes back as it is.
export function cardReadFailure(cause: unknown): unknown {
  const sentence = sdkSentence(cause)
  if (PARSE_REFUSED.test(sentence)) {
    return new CardRefused(sentence.replace(PARSE_REFUSED, ''))
  }
  if (isVariant(cause, 'InvalidInput') && !sdkWords(cause).includes('error calling lnurl endpoint')) {
    return new CardNotPayable()
  }
  return cause
}

// The SDK's refusal of a sale under the conversion minimum, with that minimum in the base units of the
// token sold when it knows it (SdkError.ConversionAmountOutOfRange, token_conversion/orchestra.rs). A
// prepare throws it before anything moves. Null for any other cause, and for a sale above the maximum.
export function conversionTooSmall(cause: unknown): { min?: bigint } | null {
  if (!isVariant(cause, 'ConversionAmountOutOfRange')) {
    return null
  }
  const inner = (cause as { inner?: { tooSmall?: unknown; boundAmount?: unknown } }).inner
  if (inner?.tooSmall !== true) {
    return null
  }
  return typeof inner.boundAmount === 'bigint' ? { min: inner.boundAmount } : {}
}

// The operators turn away a Lightning send whose invoice already has a payment registered with them,
// paid or still in flight, with gRPC AlreadyExists. It reaches the binding as a SparkError carrying
// tonic's display of the status, "status: AlreadyExists, message: ..." (tonic 0.12 status.rs, through
// SparkWalletError's default arm in core/src/error.rs). The SDK has no variant for it, so the words are
// read. The payment it names may be this wallet's own: when the probe for a committed transfer fails,
// the SDK returns the original error (spark transfer.rs, recover_committed_transfer), a leaf retry then
// sends the same invoice again (spark-wallet with_leafs_spent_retry), and the SDK keeps the send's
// record through any error and finishes it on a later sync (lightning_sender.rs, resume_pending_sends).
// So it never clears a send of doubt, and its words never advise paying a new invoice.
export function isUsedInvoiceRefusal(cause: unknown): boolean {
  return isVariant(cause, 'SparkError') && /\bstatus: alreadyexists\b/.test(sdkWords(cause))
}

export function classifyWalletError(cause: unknown): WalletErrorCode {
  if (cause instanceof SpendHeldByExit) {
    return cause.hold === 'exit' ? 'exitHeld' : 'exitHeldUnread'
  }
  if (cause instanceof ReceiveHeldByExit) {
    return cause.hold === 'exit' ? 'receiveHeld' : 'receiveHeldUnread'
  }
  if (cause instanceof StreetCheckNeeded) {
    return 'streetCheck'
  }
  // Ahead of the text rules, whose 'timeout' would take the class name for a connection that is down.
  if (cause instanceof SparkNameReadTimeout) {
    return 'nameTimedOut'
  }
  if (isDeleted(cause)) {
    return 'deleted'
  }
  const crossChain = classifyCrossChain(cause)
  if (crossChain) {
    return crossChain
  }
  // An LNURL server that answered with its own refusal (LUD-06, status ERROR) is an LnurlError whose
  // words open with "endpoint error:" (common/src/lnurl/error.rs). Read ahead of the text rules, since
  // the rest of those words are the server's, which must not pick a reason the app then states.
  if (isVariant(cause, 'LnurlError') && sdkWords(cause).startsWith('endpoint error:')) {
    return 'lnurlRefused'
  }
  // The SDK gives up reserving leaves in a SparkError saying "Failed to select leaves after all retries"
  // (spark-wallet wallet.rs, select_leaves_with_retry) only when the balance covers the amount, so the
  // leaves are held by another operation or not loaded yet. It happens before any transfer is built.
  if (isVariant(cause, 'SparkError') && sdkWords(cause).includes('failed to select leaves')) {
    return 'balanceSettling'
  }
  const text = String(cause ?? '').toLowerCase()
  // Only the SDK's exact sentences are read from its words. A keyword rule further down stays on the
  // variant's name, because inner[0] can be a server's body or an internal detail, and a NetworkError
  // whose body mentions something expired is still a network error.
  const said = `${text} ${sdkWords(cause)}`
  // The operators refuse an old client with "<field> is required. Please upgrade to the latest SDK
  // version", in the words of its handlers. First among the text rules, since the variant around it
  // can name InvalidInput, and only an update ends this one.
  if (said.includes('upgrade to the latest sdk')) {
    return 'updateApp'
  }
  // The SDK gives up when a fee rose since the quote, in a Generic: "Fee increased since prepare" on a
  // send and "Fee increased between queries" on an LNURL pay.
  if (said.includes('fee increased')) {
    return 'feeIncreased'
  }
  // The wallet refuses to pay itself in a SparkError saying "Self payment not allowed". The other
  // spellings are older bindings' and plain strings'.
  if (
    said.includes('self payment') ||
    text.includes('selftransfer') ||
    text.includes('self transfer') ||
    text.includes('self-transfer')
  ) {
    return 'selfPayment'
  }
  // Both cross-chain providers refuse in these words, in an InvalidInput, before their own send starts,
  // so no invoice is involved and the send has not left. The whole phrase, because a coop exit's lapsed
  // fee quote is a SparkError saying "quote has expired" about an on-chain send.
  if (said.includes('cross-chain quote has expired')) {
    return 'quoteExpired'
  }
  // An InvalidInput too, which the rule for 'invalid' below would otherwise name as a bad address.
  if (text.includes('expired') || said.includes('invoice has expired')) {
    return 'expiredInvoice'
  }
  // A payment-specific timeout, matched before the generic 'timeout' -> offline rule below, which
  // would otherwise swallow it.
  if (text.includes('paymenttimeout') || text.includes('payment timeout')) {
    return 'timeout'
  }
  if (text.includes('insufficient') || text.includes('not enough')) {
    return 'insufficientFunds'
  }
  if (
    text.includes('invalid') ||
    text.includes('parse') ||
    text.includes('decode') ||
    text.includes('unsupported') ||
    text.includes('unrecognized')
  ) {
    return 'invalidInput'
  }
  if (
    text.includes('network') ||
    text.includes('timeout') ||
    text.includes('connection') ||
    text.includes('offline') ||
    text.includes('unreachable')
  ) {
    return 'offline'
  }
  return 'unknown'
}

// What a log line may say about an error. A release build keeps its logs, and an error's message, an
// SDK error's `inner` or a server's answer can carry an address, an amount or a name, so only the
// kind is said: its name and its code or tag, never its message, and for a thrown value that is not
// an object, only its type.
export function errorKind(err: unknown): string {
  if (typeof err !== 'object' || err === null) {
    return typeof err
  }
  const { name, code, tag } = err as { name?: unknown; code?: unknown; tag?: unknown }
  const parts = [name, code, tag].filter(
    (part): part is string | number => typeof part === 'string' || typeof part === 'number',
  )
  // Bounded, since a name or a code is a label and anything longer is text that can carry anything.
  return parts.length > 0 ? parts.map(part => String(part).slice(0, 40)).join(' ') : 'object'
}
