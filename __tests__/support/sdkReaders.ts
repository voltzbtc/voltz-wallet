export type Reader = { providerId: string; inputRegex: string; parserUrl: string }

// The outside readers the SDK carries, as it writes them (DEFAULT_EXTERNAL_INPUT_PARSERS, core/src/models/mod.rs
// at 0.32.0).
export const SDK_READERS: readonly Reader[] = [
  {
    providerId: 'picknpay',
    inputRegex: '(.*)(za.co.electrum.picknpay)(.*)',
    parserUrl: 'https://cryptoqr.net/.well-known/lnurlp/<input>',
  },
  {
    providerId: 'bootleggers',
    inputRegex: '(.*)(wigroup\\.co|yoyogroup\\.co)(.*)',
    parserUrl: 'https://cryptoqr.net/.well-known/lnurlw/<input>',
  },
]

export type ReaderConfig = {
  externalInputParsers?: readonly Reader[]
  useDefaultExternalInputParsers?: boolean
}

// percent_encode.rs keeps letters, digits, - _ . and ~, which leaves fewer characters bare than
// encodeURIComponent does.
const urlSafe = (text: string) =>
  encodeURIComponent(text).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)

/**
 * The URL a text the SDK does not read itself is sent to under this config, or undefined when it goes nowhere:
 * the SDK's own readers while they are on, then the app's (get_all_external_input_parsers), and of two that match,
 * the one asked first (parse_external_input).
 */
export function readerUrlFor(config: ReaderConfig, text: string): string | undefined {
  const readers = [
    ...(config.useDefaultExternalInputParsers === false ? [] : SDK_READERS),
    ...(config.externalInputParsers ?? []),
  ]
  const reader = readers.find(item => new RegExp(item.inputRegex).test(text))
  return reader?.parserUrl.replace('<input>', urlSafe(text))
}
