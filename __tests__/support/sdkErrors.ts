import { SdkError } from '@breeztech/breez-sdk-spark-react-native'

// Every variant of SdkError at 0.32.0, by its tag (breez_sdk_spark.d.ts, SdkError_Tags).
export const SDK_ERROR_TAGS = [
  'SparkError',
  'InsufficientFunds',
  'InvalidUuid',
  'InvalidInput',
  'ConversionAmountOutOfRange',
  'CrossChainAmountOutOfRange',
  'CrossChainRouteUnavailable',
  'CrossChainDisabled',
  'NetworkError',
  'StorageError',
  'ChainServiceError',
  'MaxDepositClaimFeeExceeded',
  'MissingUtxo',
  'DepositTooSmall',
  'DepositClaimInProgress',
  'RefundReplacementFeeTooLow',
  'LnurlError',
  'Signer',
  'OptimizationAlreadyRunning',
  'OptimizationCancelled',
  'InsufficientCpfpFunds',
  'TokenAllowance',
  'Generic',
] as const

// As the binding throws a variant, with the class name alone as its message and what it carries in inner.
// Built on the mock's own error, since SdkError.instanceOf reads a mark only that one has.
export function sdkError(tag: string, inner: unknown): Error {
  return Object.assign(new SdkError.Generic(''), { message: `SdkError.${tag}`, tag, inner })
}
