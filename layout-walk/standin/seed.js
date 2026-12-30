// The state each launch starts from, written through the app's own modules before the app renders. The two
// wallets are entropies of the public BIP-39 vectors, and nothing here writes or prints the words.
import { Platform } from 'react-native'
import RNFS from 'react-native-fs'
import * as bip39 from 'bip39'
import { markBiometricOffered } from '../../src/wallet/biometrics'
import { setFavourites } from '../../src/wallet/contactRecords'
import { newCharge } from '../../src/wallet/merchant'
import { noteCharge, startChargeMode } from '../../src/wallet/merchantMode'
import { savePin } from '../../src/wallet/pin'
import { PRIMARY_ID, saveSeedFor } from '../../src/wallet/seed'
import { saveAppearance, saveDisplayCurrency, saveDisplayLanguage, saveReceiptPrefs } from '../../src/wallet/settings'
import { saveWalletMeta } from '../../src/wallet/walletMeta'
import { setDomainFor } from '../../src/wallet/lnurlDomainPref'
import { SETTING } from '../../src/wallet/streetSetting'
import { ensureRegistered, setActiveWallet } from '../../src/wallet/walletRegistry'
import { chargeOf, CONTACTS, INVOICE, OWN_DOMAIN } from './figures'
import { setGenericPassword } from './keychain'

const WALLETS = [
  { id: PRIMARY_ID, entropy: '00', fingerprint: '73c5da0a', name: 'Loja' },
  { id: 'w_walk2', entropy: '7f', fingerprint: 'b8688df1', name: '21 Club' },
]
const TEST_PIN = '123456'

async function startEmpty() {
  const left = await RNFS.readDir(RNFS.DocumentDirectoryPath).catch(() => [])
  for (const item of left) {
    await RNFS.unlink(item.path).catch(() => undefined)
  }
}

export async function seedState(screen) {
  await startEmpty()
  if (['welcome', 'metrics', 'type'].includes(screen.boot)) {
    return
  }
  for (const wallet of WALLETS) {
    await saveSeedFor(wallet.id, bip39.entropyToMnemonic(wallet.entropy.repeat(16)))
    await ensureRegistered(wallet.id, wallet.fingerprint)
    await saveWalletMeta(wallet.fingerprint, { name: wallet.name })
  }
  await setActiveWallet(PRIMARY_ID)
  if (screen.theme) {
    await saveAppearance(screen.theme)
  }
  if (screen.lang) {
    await saveDisplayLanguage(screen.lang)
  }
  if (screen.currency) {
    await saveDisplayCurrency(screen.currency)
  }
  // Chosen before the launch, as by a wallet that has used its domain for a while, so what a screen reads does not
  // hang on whether Home has already learned of it.
  if (screen.domain) {
    await setDomainFor(PRIMARY_ID, OWN_DOMAIN)
  }
  await savePin(TEST_PIN)
  await markBiometricOffered()
  await setFavourites(PRIMARY_ID, CONTACTS.slice(0, 5).map(c => c.id))
  await saveReceiptPrefs(PRIMARY_ID, {
    shopName: 'Corner Bakery', shopLine: 'Rua das Laranjeiras, 21, (21) 2121-2121', phoneScreens: true,
    // Only iOS lets a printer be picked ahead. Android opens its print screen each time.
    printer: Platform.OS === 'ios' ? { url: 'ipp://printer.example/ipp/print', name: 'Counter printer' } : null,
  })
  // The app turns it on behind a biometric prompt, which the walk cannot answer, so its entry is written here in the
  // shape streetSetting.ts reads.
  if (screen.street) {
    await setGenericPassword('street', JSON.stringify({ v: 1, l: { c: screen.currency, a: screen.street } }), { service: SETTING })
  }
  if (screen.boot === 'charge') {
    await startChargeMode(PRIMARY_ID)
    if (screen.charge === 'code' || screen.charge === 'paid') {
      const { typed, currency, rate, sats } = chargeOf(screen)
      await noteCharge(PRIMARY_ID, newCharge(INVOICE, sats, screen.unit === 'sats' ? null : { typed, currency, rate }, Date.now() - (screen.age ?? 21) * 1_000))
    }
  }
}
