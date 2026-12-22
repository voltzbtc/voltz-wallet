import { onSessionChanged } from './session'
import { isPushRef, walletOfRef, type RefWallet } from './pushRef'

// Where a tapped notification is allowed to land. The payload names a `type` and never a screen, a
// path or params, and this table is the only thing that turns one into the other, so whoever can
// deliver a message to this device still cannot choose where the app goes. A payment opens the wallet
// that received it, at its Home.
export type PushDestination = 'LnAddress' | 'Main'

// Null prototype, so a `type` naming an inherited member (`toString`, `constructor`) misses the
// table instead of resolving to a function, and a polluted `Object.prototype` names no destination.
const DESTINATIONS: Readonly<Record<string, PushDestination | undefined>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, PushDestination | undefined>, {
    domain: 'LnAddress',
    payment: 'Main',
  } as const),
)

// Anything the table does not name is null, and no wire input throws, because a throw inside the
// notification handler is a crash on open.
export function pushDestination(data: unknown): PushDestination | null {
  if (typeof data !== 'object' || data === null) {
    return null
  }
  const type = (data as { type?: unknown }).type
  if (typeof type !== 'string') {
    return null
  }
  return DESTINATIONS[type] ?? null
}

// The wallet reference a message to a phone that notifies every wallet carries (pushRef.ts). Undefined
// when the message has none, which is a phone that notifies one wallet, and null for one that is there
// but no wallet can have, which is dropped like a reference the session does not know, never taken for
// a message with none.
function refOf(data: unknown): string | null | undefined {
  if (typeof data !== 'object' || data === null) {
    return undefined
  }
  const ref = (data as { ref?: unknown }).ref
  if (ref === undefined) {
    return undefined
  }
  return isPushRef(ref) ? ref : null
}

// A reference is read from the Keychain and the wallet list, and a message in front that waits longer
// than this is dropped rather than shown late, over a screen that may have moved on. A tap has no such
// clock (followPushTap).
const RESOLVE_MS = 2000

// Bumped on every change of session, so a resolution that started in one session lands in none other.
let sessionGen = 0

// Bumped by every tap, so only the latest one acts once its read ends.
let tapGen = 0

// The session's wallet a reference names, or null when the session lists none with it. Rejects when a
// read fails or takes longer than RESOLVE_MS.
function resolveRef(ref: string): Promise<RefWallet | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the reference took too long to read')), RESOLVE_MS)
    walletOfRef(ref).then(
      found => {
        clearTimeout(timer)
        resolve(found)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/**
 * A message that arrived while the app was in front. The system draws nothing then, by design, so
 * this is the only thing between the message and being lost.
 *
 * The words come from the message and are never composed here: the device chose the language when it
 * registered, so the gateway already sends the wording this person reads, and translating again
 * would give two sources for one sentence.
 *
 * A message with no notification block is not shown. Those exist to carry data, and a banner with
 * an empty title is worse than silence.
 */
export type ForegroundNotice = {
  title: string
  body: string
  destination: PushDestination | null
  // The session's wallet the message is about when it is not the open one. The card names it, by its
  // fingerprint when it has no name, and a tap switches to it before opening the destination.
  wallet?: { id: string; name: string | null; fingerprint: string }
}

type Parsed = { notice: ForegroundNotice; type: string; ref: string | null | undefined }

function parseMessage(message: unknown): Parsed | null {
  if (typeof message !== 'object' || message === null) {
    return null
  }
  const notification = (message as { notification?: unknown }).notification
  if (typeof notification !== 'object' || notification === null) {
    return null
  }
  const title = (notification as { title?: unknown }).title
  const body = (notification as { body?: unknown }).body
  if (typeof title !== 'string' || title === '') {
    return null
  }
  const data = (message as { data?: unknown }).data
  // A message that names no kind is the payment notice of a phone that notifies one wallet, which the
  // gateway sends with a title and a body and no data at all. The wallet announces a payment itself
  // while it is open, from the SDK event, and does it better: the amount, the fiat line, and the overlay
  // that belongs to money landing. Showing this on top of that is the same news twice, once worse.
  //
  // The check is for presence, not a name, because anything that says what it is came from a
  // sender that knows this screen exists, and a kind this build does not recognise is still news
  // worth reading.
  if (typeof data !== 'object' || data === null || typeof (data as { type?: unknown }).type !== 'string') {
    return null
  }
  return {
    notice: { title, body: typeof body === 'string' ? body : '', destination: pushDestination(data) },
    type: (data as { type: string }).type,
    ref: refOf(data),
  }
}

// What a message would show in front before its reference is read, for the screen's own tests and for a
// message that carries none.
export function foregroundNotice(message: unknown): ForegroundNotice | null {
  return parseMessage(message)?.notice ?? null
}

type NoticeHandler = (notice: ForegroundNotice) => void
let noticeHandler: NoticeHandler | null = null

// The open wallet's payment is the one its SDK announces, and a payment with no reference can only be
// the open wallet's, since such a phone notifies that wallet alone.
const announcedBySdk = (parsed: Parsed, open: boolean): boolean => parsed.type === 'payment' && open

// A message with a reference shows only once the session names the wallet it is about, and the handler
// is read when the read ends, since the screen that listens may have gone meanwhile. A reference the
// session does not know, a read that fails or runs past RESOLVE_MS, and a session that changed while it
// ran all drop the message, so a wallet outside the session is never drawn, nor one guessed.
async function showResolved(parsed: Parsed, ref: string | null): Promise<void> {
  if (ref === null) {
    return
  }
  const gen = sessionGen
  let found: RefWallet | null
  try {
    found = await resolveRef(ref)
  } catch {
    return
  }
  if (!found || gen !== sessionGen || announcedBySdk(parsed, found.open)) {
    return
  }
  noticeHandler?.(
    found.open
      ? parsed.notice
      : { ...parsed.notice, wallet: { id: found.id, name: found.name, fingerprint: found.fingerprint } },
  )
}

// Dropped rather than stashed, unlike a tap. A tap is somebody asking to go somewhere, and it has to
// survive a wait that can be long, since the navigator does not mount while the app is locked or in
// onboarding. An arrival has no such request behind it, and the window where nobody is listening is
// the lock screen, seconds. Whoever opens the app in those seconds sees the state on the address
// screen itself, which is where holding one with a deadline would have sent them anyway.
//
// Each message resolves on its own, so one whose read is slow holds back no other.
export function routeForegroundMessage(message: unknown): void {
  const parsed = parseMessage(message)
  if (!parsed) {
    return
  }
  if (parsed.ref !== undefined) {
    showResolved(parsed, parsed.ref).catch(() => undefined)
    return
  }
  if (!announcedBySdk(parsed, true)) {
    noticeHandler?.(parsed.notice)
  }
}

// For news the app itself has, in its own words, which comes from no message and has nowhere else to
// surface once the screen that asked has gone. Dropped without a listener, as above.
export function showForegroundNotice(notice: ForegroundNotice): void {
  noticeHandler?.(notice)
}

export function setForegroundNoticeHandler(next: NoticeHandler | null): void {
  noticeHandler = next
}

// A tapped notification, as held until a session opens: where its type leads, and the reference of the
// wallet it is about, null for a phone that notifies one wallet.
export type PushTap = { destination: PushDestination | null; ref: string | null }

// A tap can be delivered while the app is locked or onboarding, before the navigator mounts, so a
// tap arriving with no handler is stashed and replayed once one registers. Same shape as the
// `lightning:` router in deeplink.ts. The reference rides in the same slot as the destination, so
// whatever drops one drops both.
type PushHandler = (tap: PushTap) => void
let handler: PushHandler | null = null
let pending: PushTap | null = null

// A held tap came for the session that was open when it arrived, and may be about a wallet the next
// session does not show, so an unlock into the other session drops it. A link held at the lock stays,
// since it names no wallet and belongs to whoever unlocks.
onSessionChanged(() => {
  sessionGen += 1
  pending = null
})

export function routePushNotification(data: unknown): void {
  const destination = pushDestination(data)
  const ref = refOf(data)
  // A reference no wallet can have routes nowhere, as one the session does not know.
  if (ref === null || (!destination && ref === undefined)) {
    return
  }
  const tap: PushTap = { destination, ref: ref ?? null }
  if (handler) {
    handler(tap)
  } else {
    pending = tap
  }
}

// A tap held while charge mode was on was not the owner's, so the exit drops it, as it drops a link.
export function dropPendingPush(): void {
  pending = null
}

// Pass null on unmount so a tap arriving meanwhile (e.g. after the app re-locks) is stashed rather
// than lost.
export function setPushHandler(next: PushHandler | null): void {
  handler = next
  if (next && pending !== null) {
    const tap = pending
    pending = null
    next(tap)
  }
}

// What following a tap needs from the navigator, kept outside it so the rules below hold for both roads
// a tap comes by, the system's and the in-app card's.
export type TapSteps = {
  // Whether the person has left the screen that was in front when the tap came.
  moved: () => boolean
  // Whether a send, a prepare or an address change runs on the connection, which a switch would drop.
  busy: () => boolean
  switchTo: (walletId: string) => Promise<void>
  open: (destination: PushDestination) => void
}

const IDLE_POLL_MS = 250

// Another wallet of the session is switched to only while the session is the one the tap was resolved
// in and the person is still on the screen the tap found, after every send in flight has ended, the
// same wait the unlock makes before it drops a connection. The switch reconnects (trap 17), and its
// failure opens nothing.
async function switchThenOpen(
  walletId: string,
  destination: PushDestination | null,
  steps: TapSteps,
  gen: number,
): Promise<void> {
  const stale = (): boolean => gen !== sessionGen || steps.moved()
  while (!stale() && steps.busy()) {
    await new Promise(resolve => setTimeout(resolve, IDLE_POLL_MS))
  }
  if (stale()) {
    return
  }
  try {
    await steps.switchTo(walletId)
  } catch (error) {
    console.warn(`notice tap switched no wallet: ${(error as Error)?.name ?? 'Error'}`)
    return
  }
  if (gen === sessionGen) {
    steps.open(destination ?? 'Main')
  }
}

// A tap from outside the app, resolved against the session a PIN opened. With no reference it goes
// where its type leads, as before. A reference the session does not know, or that cannot be read,
// opens the app as it is, with no switch and no destination; the open wallet's goes where its type
// leads; another session wallet's switches to it first.
export async function followPushTap(tap: PushTap, steps: TapSteps): Promise<void> {
  const mine = ++tapGen
  if (tap.ref === null) {
    if (tap.destination) {
      steps.open(tap.destination)
    }
    return
  }
  const gen = sessionGen
  // Read once now, so the screen the person must stay on is the one in front at the tap.
  steps.moved()
  const left = { ...steps, moved: () => mine !== tapGen || steps.moved() }
  let found: RefWallet | null
  try {
    // This read has no clock. Right after a cold unlock the JS thread can stall for seconds, and a timer
    // that comes due inside the stall runs first when it ends, dropping the tap. A later tap, another
    // session or a screen the person left is what makes the tap stale, and each is checked before acting.
    found = await walletOfRef(tap.ref)
  } catch {
    return
  }
  if (!found || gen !== sessionGen || left.moved()) {
    return
  }
  if (found.open) {
    if (tap.destination) {
      steps.open(tap.destination)
    }
    return
  }
  await switchThenOpen(found.id, tap.destination, left, gen)
}

// A tap on the in-app card, whose wallet was resolved when it was drawn. The person is looking at the
// card, so no screen they left stops it, and a session that changed since takes the card down with the
// navigator.
export async function followNoticeTap(notice: ForegroundNotice, steps: TapSteps): Promise<void> {
  tapGen += 1
  if (!notice.wallet) {
    if (notice.destination) {
      steps.open(notice.destination)
    }
    return
  }
  await switchThenOpen(notice.wallet.id, notice.destination, { ...steps, moved: () => false }, sessionGen)
}
