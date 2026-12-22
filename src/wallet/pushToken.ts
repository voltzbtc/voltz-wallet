import { PermissionsAndroid, Platform } from 'react-native'
import RNFS from 'react-native-fs'
import {
  AuthorizationStatus,
  getAPNSToken,
  getMessaging,
  getToken,
  hasPermission,
  setAutoInitEnabled,
} from '@react-native-firebase/messaging'
import NativeVoltzNotifications from '../../specs/NativeVoltzNotifications'
import {
  expiryTemplates,
  dropLegacyPushRecord,
  paymentTemplates,
  readyTemplates,
  receivedTemplates,
  registerPushDevice,
  type DeviceRegistration,
  type PushEvery,
  type PushPaymentText,
  type PushWebhook,
} from './push'
import { hasDecoyPin } from './pin'
import { identitySigner, walletSigner } from './identitySigner'
import { deletionHolds } from './deletionMark'
import { syncPaymentWebhook } from './paymentWebhook'
import { sendDeviceForgets } from './deviceForget'
import { keepSparkWatch, sendSparkWatchForgets, settleSparkNotice, sparkWatchTemplates } from './sparkWatch'
import {
  loadDeviceForgets,
  noteGatewayWebhookId,
  retireForgottenSecret,
  retireWebhookState,
  webhookStateFor,
} from './webhookSecret'
import { loadRegistry } from './walletRegistry'
import { getBreezLnurlDomain } from '../config'
import { asOwnActivity } from './relock'
import { epochForRegistration, keepV6Mark, v6MarkStands } from './pushEpoch'
import { inRegistrationTurn, inRegistrationTurnWithin, withinStep } from './pushTurn'
import i18n from '../i18n'

// The lock screen wording, rendered here and sent to the gateway. Translating it there would mean a
// second copy of 24 locales, and that copy is the one that goes stale. `{amount}` and `{domain}`
// stay literal: only the gateway knows the value and the host, and i18next leaves single braces
// alone. Resolving `{domain}` here would store one owner's host and send it to every device.
//
// The domain reminders are rendered at registration and not at send time because the gateway keeps
// them for a year and fires them while the app is closed, with no way to ask what language this
// owner reads.
//
// While a decoy PIN exists, or when that cannot be read, the payment notices carry no amount, for
// every wallet (push.ts). The gateway keeps the wording until the next registration, so a decoy that
// comes, moves or goes registers again (App, onDecoyChanged).
const render = (key: string, lng: string): string => i18n.t(key, { lng })

// A notice that cannot be worded sends nothing. Leaving its wording out would make the registration a v1
// to v4, which puts the phone back in the mode that notifies one wallet and lets the gateway word a
// payment with its own defaults, amount included. Logged, since nothing on screen says it.
function unworded(what: string): Error {
  console.warn(`device registration not sent: ${what} could not be worded`)
  return new Error(`${what} could not be worded`)
}

function notificationText(plain: boolean): PushPaymentText {
  const locale = i18n.language
  const expiry = expiryTemplates(locale, render)
  const ready = readyTemplates(locale, render)
  const payments = paymentTemplates(locale, render, plain)
  if (!expiry || !ready || !payments) {
    throw unworded('the notices')
  }
  return { locale, ...receivedTemplates(locale, render, plain), ...expiry, ...ready, ...payments }
}

// The Spark wording a v6 carries, which the gateway words every wallet's arrival with on this phone.
function sparkWording(): { sparkTitles: string; sparkBodies: string } {
  const spark = sparkWatchTemplates(i18n.language, render, false)
  if (!spark) {
    throw unworded('the Spark notices')
  }
  return { sparkTitles: spark.titles, sparkBodies: spark.bodies }
}

// The epoch a v6 signs, with the install's v6 mark written before it (pushEpoch.ts). Null when the epoch
// cannot be read or written, or the mark cannot be written: the registration is then a v5 with the
// wording the decoy read chose, which keeps the phone in the mode that notifies one wallet, and so also
// leaves out every wallet a new epoch was meant to leave out.
async function keptEpoch(): Promise<string | null> {
  try {
    const epoch = await epochForRegistration()
    await keepV6Mark()
    return epoch
  } catch (error) {
    console.warn(`registering as v5, the epoch could not be kept: ${(error as Error)?.name ?? 'Error'}`)
    return null
  }
}

// POST_NOTIFICATIONS is a runtime permission from Android 13 on. Below it there is no dialog, and
// installing the app grants notifications until the person turns them off in the system settings.
const RUNTIME_PERMISSION_SDK = 33

// Whether the system shows this app's notifications at all. RNFB's hasPermission reads
// NotificationManagerCompat.areNotificationsEnabled on Android, which covers every SDK level and the
// system settings switch, where POST_NOTIFICATIONS exists only from 13 on.
async function androidNotificationsEnabled(): Promise<boolean> {
  return (await hasPermission(getMessaging())) === AuthorizationStatus.AUTHORIZED
}

// Whether the system notification dialog was shown on this device. Android needs it, because
// PermissionsAndroid.check answers false both before the first ask and after a refusal, and only
// the first may be followed by an explanation and the dialog. A plain file, since it is no secret,
// written as the dialog shows rather than when it is answered, so closing the app on it still counts.
const ASKED = `${RNFS.DocumentDirectoryPath}/notification-asked.json`

async function markSystemAsked(): Promise<void> {
  await RNFS.writeFile(ASKED, JSON.stringify({ asked: true }), 'utf8').catch(() => undefined)
}

async function systemAsked(): Promise<boolean> {
  return RNFS.exists(ASKED)
}

// iOS asks through the app's own bridge and never through Firebase's requestPermission, which
// registers with APNs after any answer, a refusal included (RNFBMessagingModule.mm), and on a fresh
// install the APNs token alone makes FIRMessaging fetch an FCM token whatever auto-init says
// (setAPNSToken in FIRMessagingTokenManager.m). The bridge asks for alerts and sounds only, since
// nothing sets a badge and a wallet has nothing to say in a car. hasPermission only reads the settings.
// Provisional counts as granted, since those notifications are still delivered, quietly.
async function requestIosPermission(prompt: boolean): Promise<boolean> {
  if (!prompt) {
    const status = await hasPermission(getMessaging())
    return status === AuthorizationStatus.AUTHORIZED || status === AuthorizationStatus.PROVISIONAL
  }
  if (!NativeVoltzNotifications) {
    return false
  }
  await markSystemAsked()
  const status = await NativeVoltzNotifications.requestAuthorization()
  return status === 'authorized' || status === 'provisional'
}

// On Android the Firebase SDK's own requestPermission is a documented no-op that resolves as
// authorized without ever prompting, so asking through it would report success while no notification
// is ever shown. The platform API is the one that actually asks.
//
// `prompt` false answers from what was already granted, without showing anything. That is what lets
// a wallet that connects register silently, while the dialog stays on the screen where a person asks
// to be paid.
export async function requestNotificationPermission(prompt = true): Promise<boolean> {
  if (Platform.OS === 'ios') {
    return requestIosPermission(prompt)
  }
  if (Platform.OS !== 'android') {
    return false
  }
  if (!prompt || Number(Platform.Version) < RUNTIME_PERMISSION_SDK) {
    return androidNotificationsEnabled()
  }
  await markSystemAsked()
  const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
  // The system's dialog is an activity over the app, so a trip that begins under it raises no cover
  // and is timed against ten minutes instead of two.
  return (await asOwnActivity(() => PermissionsAndroid.request(permission))) === PermissionsAndroid.RESULTS.GRANTED
}

// Whether ensurePushRegistered(true) would show the system dialog now, so a screen can explain it
// first and show it only on a tap. The system shows its dialog once; after that only the system
// settings change the answer, so an explanation then would lead nowhere. The checks run in the order
// ensurePushRegistered runs them, so a wallet held by a deletion is never asked.
export async function pushPromptDue(): Promise<boolean> {
  const platform = Platform.OS
  if (platform !== 'android' && platform !== 'ios') {
    return false
  }
  if (platform === 'android' && Number(Platform.Version) < RUNTIME_PERMISSION_SDK) {
    return false
  }
  if (!getBreezLnurlDomain()) {
    return false
  }
  const signer = await identitySigner()
  if (await deletionHolds({ pubkey: signer.pubkey })) {
    return false
  }
  if (platform === 'ios') {
    // A build without the bridge cannot show the dialog, so a card offering it would lead nowhere.
    if (!NativeVoltzNotifications) {
      return false
    }
    // Before the first request iOS answers NOT_DETERMINED, and any answer to the dialog moves it on.
    return (await hasPermission(getMessaging())) === AuthorizationStatus.NOT_DETERMINED
  }
  if (await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS)) {
    return false
  }
  return !(await systemAsked())
}

// How long an iOS start waits for APNs to hand over the device token, in reads of it. RNFB gives its
// own registration ten seconds.
const APNS_READS = 40
const APNS_READ_INTERVAL_MS = 250

// FIRMessaging declines getToken with MissingDeviceToken until it holds the APNs token, which it keeps
// in memory only and receives from RNFB's app delegate proxy after each registration. Reading it
// through getAPNSToken is refused as unregistered until an install's first registration completes,
// and answers null until this process's token arrives.
async function apnsTokenArrived(messaging: ReturnType<typeof getMessaging>): Promise<boolean> {
  for (let read = 1; ; read++) {
    try {
      if (await getAPNSToken(messaging)) {
        return true
      }
    } catch (error) {
      if ((error as { code?: unknown }).code !== 'messaging/unregistered') {
        throw error
      }
    }
    if (read >= APNS_READS) {
      return false
    }
    await new Promise(resolve => setTimeout(resolve, APNS_READ_INTERVAL_MS))
  }
}

// firebase.json starts Firebase Messaging switched off, with no installation id, no token and, on
// iOS, no APNs registration at launch. It is switched on here, and only once notifications are
// allowed, so an Android device whose owner refused or never answered, and an iPhone whose owner
// refused, never answered or was never asked, are never known to Firebase. The SDK persists the
// switch and keeps the token fresh on later launches.
//
// On iOS every start registers with APNs again, already registered or not, because the APNs token
// FIRMessaging needs lives only as long as the process; RNFB's registerDeviceForRemoteMessages returns
// early once UIKit says registered, which leaves a later launch with no token. Null when no APNs
// token arrived in time: nothing is sent, and the next start tries again.
async function startMessaging(platform: 'android' | 'ios'): Promise<string | null> {
  const messaging = getMessaging()
  await setAutoInitEnabled(messaging, true)
  if (platform === 'ios') {
    if (!NativeVoltzNotifications) {
      return null
    }
    await NativeVoltzNotifications.registerForRemoteNotifications()
    if (!(await apnsTokenArrived(messaging))) {
      return null
    }
  }
  return getToken(messaging)
}

// Points this device at the gateway so a payment to the wallet's lightning address can reach it
// while the app is closed. Returns false when nothing was sent, which covers the ordinary cases:
// permission refused, an APNs token that did not arrive, or a platform without push. It also returns
// false, raising nothing, when the gateway refused the wallet's secret as forgotten; that secret is
// retired and the next connect registers a fresh one.
//
// Each wallet registers itself, on every connect, and the gateway notifies every wallet registered on
// this phone in the install's epoch (pushEpoch.ts) for as long as this registration is a v6. Beside a
// decoy PIN, or when that cannot be read, it is a v5 with plain wording, and the gateway then notifies
// only the wallet that registered last (docs/push-notifications.md, Every wallet).
//
// Everything that decides and signs runs in the registration turn (pushTurn.ts), one registration at a
// time, the decoy read included, so a decoy saved meanwhile is read by every registration that starts
// after it. The system's dialog is answered before the turn is taken, so a dialog left open holds no
// registration queued behind it.
//
// The registration also carries the wallet's payment webhook secret, and each run ends by queueing the
// pass that keeps the provider's webhook in line with the id the gateway answered (paymentWebhook.ts),
// and sends the forgets the gateway is still owed (deviceForget.ts). Neither is awaited, so neither a
// connect nor the screen that asked waits on the provider or the gateway. With notifications off, every
// wallet's webhook here is retired: the pass removes the connected one's from the provider, the others'
// wait for their own connect, and a forget of each secret is queued and sent.
export async function ensurePushRegistered(prompt = true): Promise<boolean> {
  const platform = Platform.OS
  if (platform !== 'android' && platform !== 'ios') {
    return false
  }
  const domain = getBreezLnurlDomain()
  if (!domain) {
    // Without a custom domain the address lives on the SDK default, whose payments never reach the
    // Voltz gateway, so there would be nothing for it to notify about.
    return false
  }
  const asked = prompt ? await askFirst() : null
  return (await inRegistrationTurn(() => registerInTurn(platform, domain, asked))) !== 'none'
}

// The dialog, for a wallet not held by a deletion, which is not asked for a permission it has no use
// for. Null when it was not shown.
async function askFirst(): Promise<boolean | null> {
  const signer = await walletSigner()
  if (await deletionHolds({ pubkey: signer.pubkey })) {
    return null
  }
  return requestNotificationPermission(true)
}

async function registerInTurn(
  platform: 'android' | 'ios',
  domain: string,
  asked: boolean | null,
): Promise<DeviceRegistration> {
  const gatewayUrl = `https://${domain}`
  // First, so a phone with notifications off, or whose open wallet is held by a deletion, loses it too.
  await dropLegacyPushRecord().catch(() => undefined)
  // The wallet connected now, which a switch during the dialog or the wait for the turn may have changed.
  const signer = await walletSigner()
  const target = { walletId: signer.walletId, pubkey: signer.pubkey, gatewayBase: gatewayUrl }
  let token: string | null = null
  try {
    if (await deletionHolds({ pubkey: signer.pubkey })) {
      // Its webhook goes as well, through the pass below, since a held wallet notifies no device.
      return 'none'
    }
    const allowed = asked ?? (await requestNotificationPermission(false))
    lastAllowed = allowed
    if (!allowed) {
      // With notifications off the provider stops posting this wallet's payments to the gateway, and
      // the gateway is asked to forget every registration made with each wallet's secret. Turned on
      // again, a new secret is drawn and registered, and a new webhook made.
      await retireEveryWallet(signer.walletId, signer.pubkey)
      return 'none'
    }
    token = await withinStep(startMessaging(platform), 'the push token')
    if (!token) {
      return 'none'
    }
    // A secret that cannot be read or drawn sends nothing: registering without it would tell the
    // gateway this wallet has no payment webhook, and the next connect tries again. A forget still
    // queued for an older secret of this wallet matches nothing this registration makes, whichever
    // reaches the gateway first, so the two need no order between them. One that names this very
    // secret, sent while this registration is in flight, wins either way: the gateway removes what
    // the registration wrote, or refuses it as forgotten and this secret is retired.
    const hook = await webhookStateFor(signer.walletId, signer.pubkey)
    const plain = await hasDecoyPin().catch(() => true)
    const text = notificationText(plain)
    const spark = plain ? null : sparkWording()
    const epoch = spark ? await keptEpoch() : null
    const every: PushEvery | undefined = spark && epoch ? { ...spark, epoch } : undefined
    const registered = await registerPushDevice({
      gatewayUrl,
      domain,
      platform,
      token,
      identity: async () => signer.pubkey,
      sign: signer.sign,
      text,
      ...(every ? { every } : {}),
      webhook: webhookOf(signer, hook.secret),
    })
    // The Spark notice rides on the device row just written, and its wording follows the same decoy
    // answer and language (sparkWatch.ts). A watch the gateway did not take propagates, so a decoy change
    // stays owed; a reader setting the operators did not answer is no failure of this registration.
    await keepSparkWatch({ gatewayUrl, domain, platform, token, signer, locale: i18n.language, render, plain })
    return registered
  } finally {
    // On every connect whatever came before, a refusal included: a 409 deleted marks the wallet and
    // the pass then takes its webhook away, and a removal the provider has not confirmed is tried again.
    syncPaymentWebhook({ ...target, ...(token ? { token } : {}) }).catch(() => undefined)
    sendDeviceForgets().catch(() => undefined)
    // A turn-off of the Spark notice this wallet still owes is finished whatever notifications say, a
    // deletion included, since the reader stays named at the operators until it is removed.
    settleSparkNotice(signer).catch(() => undefined)
    sendSparkWatchForgets().catch(() => undefined)
  }
}

// The payment webhook's part of a registration made with this wallet's secret.
function webhookOf(signer: { walletId: string; pubkey: string }, secret: string): PushWebhook {
  return {
    secret,
    save: (webhookId, kept) => noteGatewayWebhookId(signer.walletId, secret, webhookId, signer.pubkey, kept),
    forgotten: () => retireForgottenSecret(signer.walletId, secret, signer.pubkey),
  }
}

// Notifications are off for the device, not for one wallet, so every wallet listed here stops being
// notified. The connected one first, since its key is the one that can also take the provider's webhook
// down now; its failure propagates. A wallet whose state cannot be read keeps it, and the next run tries
// again. Answers false when the list could not be read or another wallet's retire failed, which a
// connect lets go and the decoy save cannot, since such a wallet may still count at the gateway with no
// forget owed.
async function retireEveryWallet(walletId: string, pubkey: string): Promise<boolean> {
  await retireWebhookState(walletId, pubkey)
  let wallets: { id: string }[]
  try {
    ;({ wallets } = await loadRegistry())
  } catch {
    return false
  }
  let whole = true
  for (const wallet of wallets.filter(w => w.id !== walletId)) {
    await retireWebhookState(wallet.id).catch(() => {
      whole = false
    })
  }
  return whole
}

// The last answer the system gave about notifications, read silently on every registration. Null
// before the first read of this process.
let lastAllowed: boolean | null = null

/**
 * Reads the system's answer again on a return to the foreground, where the person may have just turned
 * notifications off or on in the system settings, and runs a registration when it changed: off retires
 * and forgets, on registers again. An unchanged answer costs one read and no request.
 */
export async function recheckNotifications(): Promise<void> {
  const platform = Platform.OS
  if (platform !== 'android' && platform !== 'ios') {
    return
  }
  const allowed = await requestNotificationPermission(false)
  if (allowed === lastAllowed) {
    return
  }
  await ensurePushRegistered(false)
}

// --- The decoy save ---------------------------------------------------------------------------------

// A decoy PIN turned on or moved is written only once this phone's registration is proven to notify no
// wallet but the open one, in plain wording (docs/decoy-pin.md, Notifications). This says it could not be
// proven, and nothing was written.
export class DecoyNeedsConnection extends Error {
  constructor(readonly reason?: unknown) {
    super('the decoy change needs the gateway to answer first')
    this.name = 'DecoyNeedsConnection'
  }
}

// No push token came, and this install has signed a v6, so wallets of this phone may still count at the
// gateway. A phone that can never get a token never gets past this, so the screen names turning
// notifications off as the way through rather than a connection.
export class DecoyNeedsNotificationService extends Error {
  constructor() {
    super('no push token, and this install has signed a v6')
    this.name = 'DecoyNeedsNotificationService'
  }
}

/**
 * Writes a decoy PIN turned on or moved (decoy.ts), inside the registration turn and only after this
 * phone's registration was proven to notify no hidden wallet: a v5 with plain wording that the gateway
 * answered as applied, with the open wallet's watch worded plain, or, with notifications off, every
 * wallet retired and every forget owed answered. With no push token it
 * writes only when the install never signed a v6 (pushEpoch.ts, the v6 mark). A phone with no push
 * platform, no gateway domain or an iOS build without the bridge registers nothing and writes as before.
 * No registration of this install runs between the answer and the write, so none signs a v6 it decided
 * on before the PIN existed. Waits STEP_WAIT_MS at most for the turn; a save that gave up writes nothing
 * when its turn comes. The write's own failure propagates as it is.
 */
export async function saveDecoyAfterRegistering(write: () => Promise<void>): Promise<void> {
  let turned = false
  try {
    await inRegistrationTurnWithin(async () => {
      turned = true
      await registerForDecoy()
      await write()
    }, 'the registration turn')
  } catch (error) {
    throw turned ? error : new DecoyNeedsConnection(error)
  }
}

// `moved` when the gateway answered that this phone's v5 applied, `none` when nothing had to be sent.
// Must run inside the registration turn. Throws DecoyNeedsNotificationService or DecoyNeedsConnection.
async function registerForDecoy(): Promise<'moved' | 'none'> {
  const platform = Platform.OS
  if (platform !== 'android' && platform !== 'ios') {
    return 'none'
  }
  const domain = getBreezLnurlDomain()
  if (!domain) {
    return 'none'
  }
  // Such a build never gets a token, so it never registered with the gateway.
  if (platform === 'ios' && !NativeVoltzNotifications) {
    return 'none'
  }
  try {
    return await registerForDecoyOn(platform, domain)
  } catch (error) {
    if (error instanceof DecoyNeedsNotificationService) {
      throw error
    }
    throw new DecoyNeedsConnection(error)
  }
}

async function registerForDecoyOn(platform: 'android' | 'ios', domain: string): Promise<'moved' | 'none'> {
  // No connected wallet throws here, before the token is read.
  const signer = await walletSigner()
  if (await deletionHolds({ pubkey: signer.pubkey })) {
    throw new Error('the open wallet is held by a deletion')
  }
  const allowed = await requestNotificationPermission(false)
  lastAllowed = allowed
  if (!allowed) {
    // The system shows nothing now, but the gateway keeps notifying until every forget lands, and turning
    // notifications back on would draw those notices before the first registration.
    if (!(await retireEveryWallet(signer.walletId, signer.pubkey))) {
      throw new Error('a wallet of the phone could not be retired')
    }
    await withinStep(sendDeviceForgets(), 'the device forgets')
    if ((await loadDeviceForgets()).length > 0) {
      throw new Error('a forget is still owed')
    }
    return 'none'
  }
  const token = await withinStep(startMessaging(platform), 'the push token').catch(() => null)
  if (!token) {
    // A missing token cannot be told from a phone offline or one that never gets a token. Only the
    // mark's absence proves no wallet of this phone counts at the gateway; a read the Keychain refuses
    // proves nothing.
    if (await v6MarkStands().catch(() => true)) {
      throw new DecoyNeedsNotificationService()
    }
    return 'none'
  }
  const gatewayUrl = `https://${domain}`
  const hook = await webhookStateFor(signer.walletId, signer.pubkey)
  const registered = await registerPushDevice({
    gatewayUrl,
    domain,
    platform,
    token,
    identity: async () => signer.pubkey,
    sign: signer.sign,
    // The PIN is not written yet, so the wording is made plain here rather than by the decoy read.
    text: notificationText(true),
    webhook: webhookOf(signer, hook.secret),
  })
  if (registered !== 'applied') {
    throw new Error(`the v5 was ${registered === 'lost' ? 'kept behind a later registration' : 'refused'}`)
  }
  // The v5 is device only, and a phone in the mode that notifies one wallet words that wallet's Spark
  // notices from its watch row, so the row is worded plain too before the PIN exists. A watch the
  // gateway did not take refuses the save.
  await keepSparkWatch({ gatewayUrl, domain, platform, token, signer, locale: i18n.language, render, plain: true })
  return 'moved'
}
