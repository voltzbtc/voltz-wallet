import fs from 'fs'
import path from 'path'

// Which width each screen takes in a window with room to spare. A screen that asks for one thing, a
// payment or a form, gives its field and its action the focused step, and every other one takes the
// column. Read from the source, since a screen that forgets draws right on a phone.

const FOLDER = path.join(__dirname, '../src/screens')

// Every `<Screen` of these is on the step.
const STEP = [
  // Send, Receive, Convert and Redeem.
  'SendSpark',
  'ReceiveScreen',
  'ReceiveSpark',
  'ConvertSpark',
  'RedeemSpark',
  // Charge mode.
  'MerchantIntroScreen',
  'MerchantScreen',
  // The check of one receipt.
  'ReceiptCheckScreen',
  // Forms, a contact, a wallet, a domain, the street limit, a passphrase, an import. The photo of either takes
  // the step by its own padding, since it takes the whole window with its actions beside it
  // (adjustWalletPhoto.test.tsx).
  'ContactEditScreen',
  'AddWalletScreen',
  'EditWalletScreen',
  'UseMyDomainScreen',
  'AuthorizeWalletScreen',
  'DomainAccessRequestScreen',
  'StreetLimitScreen',
  'PassphraseScreen',
  'ImportScreen',
  // The first run.
  'BackupScreen',
  'VerifyBackupScreen',
  'PasskeyWordsScreen',
  'BiometricOfferScreen',
  'DiceScreen',
]

// Street protection asks for a limit while it is being set up and is a list of rows after, so one of its
// screens is on the step.
const MIXED: Record<string, number> = { StreetProtectionScreen: 1 }

// The screens of a body that does not scroll. Four host a list of their own, one draws nothing, and the
// other two fit their drawing to the window. History hosts one for its rows and one for their skeleton where
// the window has room for a pane beside them. Any other body can pass a short window or a large text size, and
// what passes it is then out of reach.
const STILL: Record<string, number> = {
  ContactsScreen: 1,
  CurrencyScreen: 1,
  HistoryScreen: 2,
  LanguageScreen: 1,
  SendSpark: 1,
  AdjustWalletPhotoScreen: 1,
  MerchantScreen: 1,
}

// Each `<Screen` with its props, up to the `>` that closes the tag and not one inside a prop.
function screensIn(source: string): string[] {
  return [...source.matchAll(/<Screen(?=[\s>])/g)].flatMap(({ index }) => {
    let depth = 0
    for (let at = index; at < source.length; at += 1) {
      depth += source[at] === '{' ? 1 : source[at] === '}' ? -1 : 0
      if (source[at] === '>' && depth === 0 && source[at - 1] !== '=') {
        return [source.slice(index, at + 1)]
      }
    }
    return []
  })
}

const files = fs.readdirSync(FOLDER).filter(file => file.endsWith('.tsx'))
const found = files.map(file => {
  const tags = screensIn(fs.readFileSync(path.join(FOLDER, file), 'utf8'))
  return {
    name: file.replace('.tsx', ''),
    screens: tags.length,
    step: tags.filter(tag => tag.includes('measure="step"')).length,
    still: tags.filter(tag => !/\sscroll[\s>]/.test(tag) && !tag.includes('layout="center"')).length,
  }
})

test('the read finds the screens it judges', () => {
  expect(found.filter(({ screens }) => screens > 0).length).toBeGreaterThan(50)
  expect(screensIn('<Screen scroll footer={a > b ? <View /> : null}>text</Screen>')).toEqual([
    '<Screen scroll footer={a > b ? <View /> : null}>',
  ])
})

test('a payment, a form and the first run take the step, whole', () => {
  const named = STEP.map(name => found.find(file => file.name === name))
  expect(named.map(file => file !== undefined && file.screens > 0)).toEqual(STEP.map(() => true))
  expect(named.filter(file => file!.step !== file!.screens)).toEqual([])
})

test('every other screen takes the column', () => {
  const others = found.filter(({ name, step }) => !STEP.includes(name) && step !== (MIXED[name] ?? 0))
  expect(others).toEqual([])
})

test('every other body scrolls', () => {
  expect(Object.fromEntries(found.filter(({ still }) => still > 0).map(({ name, still }) => [name, still]))).toEqual(STILL)
})
