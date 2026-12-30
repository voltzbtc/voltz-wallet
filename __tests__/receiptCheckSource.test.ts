import { readFileSync } from 'fs'
import { join } from 'path'

// Nothing on the way from a receipt to its answer pays, opens a link, writes to the disk or reads the wallets of
// another session (I6 and I5). A receipt is text a stranger wrote, so the files that read it name none of these.

const FILES = [
  'src/screens/ReceiptCheckScreen.tsx',
  'src/hooks/useReceiptCheck.ts',
  'src/wallet/receiptCheck.ts',
  'src/wallet/receiptLink.ts',
]
const REFUSED: Record<string, RegExp> = {
  'opens a link': /\bLinking\b|\bopenURL\b|browserTab|WebView/,
  'calls a host': /\bfetch\b|XMLHttpRequest|WebSocket/,
  'sends or prepares a payment': /\b\w*(?:send|prepare|pay)(?:[A-Z]\w*)?\s*\(|spark(?:Send|Prepare|Pay|Pull|Batch|Lnurl|Refund|Claim)\w*|SendSpark|'Send'/,
  'reads the wallets of another session': /\bloadAllWallets\b/,
  'writes to the disk or the clipboard': /durableFile|react-native-fs|writeFile|AsyncStorage|setString|Clipboard|Keychain/,
}
const code = (file: string): string =>
  readFileSync(join(__dirname, '..', file), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')

test.each(FILES.flatMap(file => Object.keys(REFUSED).map(what => [file, what] as const)))('%s never %s', (file, what) => {
  expect(code(file).length).toBeGreaterThan(500)
  expect(code(file).match(REFUSED[what])).toBeNull()
})

test.each([
  ['opens a link', 'Linking.openURL(url)'],
  ['calls a host', 'await fetch(url)'],
  ['sends or prepares a payment', 'await sparkSendPayment(quote)'],
  ['sends or prepares a payment', 'prepareSend(invoice)'],
  ['sends or prepares a payment', 'sdk.sendPayment({})'],
  ['sends or prepares a payment', "navigation.navigate('Send', { destination })"],
  ['reads the wallets of another session', "import { loadAllWallets } from '../wallet/walletRegistry'"],
  ['writes to the disk or the clipboard', "RNFS.writeFile(path, text, 'utf8')"],
])('the check that nothing %s sees %s', (what, line) => {
  expect(REFUSED[what].test(line)).toBe(true)
})

// The screen and its hook reach the SDK layer through these alone. All of them read, but for the sync.
test('the calls to the SDK layer are the closed list', () => {
  const named = ['src/screens/ReceiptCheckScreen.tsx', 'src/hooks/useReceiptCheck.ts'].flatMap(
    file => /import \{([^}]*)\} from '\.\.\/wallet\/spark'/.exec(code(file))?.[1].split(',') ?? [],
  )
  expect(named.map(name => name.trim()).filter(Boolean).sort()).toEqual([
    'ReceiptWalletNotActive',
    'connectActiveSpark',
    'onSparkConnected',
    'sparkAskPaymentHash',
    'sparkFindByPaymentHash',
    'sparkGetLinkedPayment',
    'sparkReadPaymentOfHash',
    'sparkReadReceiptInvoice',
    'sparkRefreshWallet',
    'sparkWatchReceipt',
    'type ReceiptRead',
  ])
})
