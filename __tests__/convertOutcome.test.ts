import { convertThrow } from '../src/wallet/convertOutcome'
import { SpendHeldByExit } from '../src/wallet/errors'

// The binding's shape: the message names the class alone, and the words ride in inner[0].
const sdkError = (tag: string, words = 'said something') =>
  Object.assign(new Error(`SdkError.${tag}`), { tag, inner: [words] })

// Every variant of SdkError at 0.32.0, so one that is not on the list is here as unknown.
const VARIANTS: Record<string, 'refused' | 'unknown'> = {
  SparkError: 'unknown',
  InsufficientFunds: 'refused',
  InvalidUuid: 'unknown',
  InvalidInput: 'refused',
  ConversionAmountOutOfRange: 'refused',
  CrossChainAmountOutOfRange: 'unknown',
  CrossChainRouteUnavailable: 'unknown',
  CrossChainDisabled: 'unknown',
  NetworkError: 'refused',
  StorageError: 'unknown',
  ChainServiceError: 'unknown',
  MaxDepositClaimFeeExceeded: 'unknown',
  MissingUtxo: 'unknown',
  DepositTooSmall: 'unknown',
  DepositClaimInProgress: 'unknown',
  RefundReplacementFeeTooLow: 'unknown',
  LnurlError: 'unknown',
  Signer: 'unknown',
  OptimizationAlreadyRunning: 'unknown',
  OptimizationCancelled: 'unknown',
  InsufficientCpfpFunds: 'unknown',
  TokenAllowance: 'unknown',
  Generic: 'unknown',
}

describe('convertThrow', () => {
  test.each(Object.entries(VARIANTS))('%s is %s', (tag, verdict) => {
    expect(convertThrow(sdkError(tag))).toBe(verdict)
  })

  test('the amount out of range is told by its tag, since its inner carries no sentence', () => {
    const cause = Object.assign(new Error('SdkError.ConversionAmountOutOfRange'), {
      tag: 'ConversionAmountOutOfRange',
      inner: { reason: 'under the minimum', tooSmall: true, boundAmount: 1_000n, docsUrl: '' },
    })
    expect(convertThrow(cause)).toBe('refused')
  })

  // The words the SDK composes in `convert` and around it. Only the first comes before the deposit for
  // certain, and the last two come before it too but are not told apart from what follows it.
  test.each([
    ['The price moved: the quote delivers at least 9990000, below the 10000000 required', 'refused'],
    ['Deposit failed: the operators did not answer', 'unknown'],
    ['Conversion pending: quote q1 has not settled', 'unknown'],
    ['Conversion pending: transfer t1 was sent by another instance of this wallet', 'unknown'],
    ['Conversion refunded: quote q1', 'unknown'],
    ['Conversion failed: The price moved past the slippage allowed', 'unknown'],
    ['Timeout waiting for conversion to complete: no transfer', 'unknown'],
    ['Orchestra quoted an input of 5, not 6', 'unknown'],
    ['', 'unknown'],
  ])('a Generic saying "%s" is %s', (words, verdict) => {
    expect(convertThrow(sdkError('Generic', words))).toBe(verdict)
  })

  test('the price moved counts only as a Generic, which is how the SDK says it', () => {
    expect(convertThrow(sdkError('SparkError', 'The price moved: below'))).toBe('unknown')
  })

  test.each([
    ['an exit holding the wallet', new SpendHeldByExit('exit')],
    ['an exit plan that was not read', new SpendHeldByExit('unread')],
    ['a handle that was not prepared', new Error('spark conversion not prepared')],
    ['no connection to sign on', new Error('spark not connected')],
  ])('%s is refused', (_what, cause) => {
    expect(convertThrow(cause)).toBe('refused')
  })

  test.each([
    ['an error of no known shape', new Error('boom')],
    ['a timeout of the bridge', new Error('request timed out')],
    ['words that only hold a refusal', new Error('spark not connected yet')],
    ['a string', 'spark not connected'],
    ['nothing', undefined],
    ['null', null],
    ['an object with a tag that is not a string', { tag: 3 }],
  ])('%s is unknown', (_what, cause) => {
    expect(convertThrow(cause)).toBe('unknown')
  })
})
