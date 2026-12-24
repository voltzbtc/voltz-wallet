import { NativeModules } from 'react-native'

// Isolates the native NFC binding so screens never import react-native-nfc-manager directly.
//
// That package builds a NativeEventEmitter at module-init time, which throws when the native module
// is not linked, and try/catch around require() cannot catch it because Metro reports init-time
// throws straight to LogBox. Nothing here may reference the package statically, type imports
// included, since the bundler can emit those as an eager require.

// Only what this file reads. The record is passed opaquely to Ndef.isType, which inspects tnf/type.
type NdefRecordLike = { payload?: number[]; tnf?: number; type?: number[] }
type TagLike = { ndefMessage?: NdefRecordLike[] } | null

type NfcApi = {
  manager: {
    start(): Promise<void>
    isSupported(): Promise<boolean>
    isEnabled(): Promise<boolean>
    requestTechnology(tech: unknown, options: { alertMessage: string }): Promise<unknown>
    getTag(): Promise<TagLike>
    cancelTechnologyRequest(): Promise<void>
    registerTagEvent(options: {
      isReaderModeEnabled: boolean
      readerModeFlags: number
    }): Promise<void>
    unregisterTagEvent(): Promise<void>
    // One listener per event name, replaced by the next one set and dropped by null.
    setEventListener(name: string, listener: ((tag: TagLike) => void) | null): void
    // Android only; the iOS manager has no such method, since iOS has no NFC switch.
    goToNfcSetting?(): Promise<boolean>
  }
  Ndef: {
    TNF_WELL_KNOWN: number
    RTD_URI: string
    RTD_TEXT: string
    isType(record: NdefRecordLike, tnf: number, rtd: string): boolean
    uri: { decodePayload(data: Uint8Array): string }
    text: { decodePayload(data: Uint8Array): string }
  }
  tech: { Ndef: unknown }
  events: { DiscoverTag: string }
  readerFlags: {
    FLAG_READER_NFC_A: number
    FLAG_READER_NFC_B: number
    FLAG_READER_NFC_F: number
    FLAG_READER_NFC_V: number
  }
  // What a Cancel on the iOS reading sheet rejects with. Read off the loaded module for the same
  // reason as the rest, and absent when the package does not export it.
  UserCancel?: new (...args: never[]) => Error
  // What the iOS sheet closing itself after its own time rejects with.
  Timeout?: new (...args: never[]) => Error
}

// undefined = not tried yet; null = tried and unavailable.
let cached: NfcApi | null | undefined
let startup: Promise<void> | null = null

function loadNfc(): NfcApi | null {
  if (cached !== undefined) {
    return cached
  }
  // Gate on the native module first, because requiring the wrapper without it throws
  // uncatchably (see file header).
  if (NativeModules.NfcManager == null) {
    cached = null
    return cached
  }
  try {
    const mod = require('react-native-nfc-manager')
    const manager = mod.default ?? mod
    cached = {
      manager,
      Ndef: mod.Ndef,
      tech: mod.NfcTech,
      events: mod.NfcEvents,
      readerFlags: mod.NfcAdapter,
      UserCancel: mod.NfcError?.UserCancel,
      Timeout: mod.NfcError?.Timeout,
    }
  } catch {
    cached = null
  }
  return cached
}

function ensureStarted(nfc: NfcApi): Promise<void> {
  if (!startup) {
    startup = nfc.manager.start()
  }
  return startup
}

// What Send can offer by tapping. 'off' is hardware the person switched off, which only happens on
// Android: the library answers enabled on iOS. A failed check counts as no NFC, which hides the chip.
export type NfcState = 'unsupported' | 'off' | 'on'

export async function nfcState(): Promise<NfcState> {
  const nfc = loadNfc()
  if (!nfc) {
    return 'unsupported'
  }
  try {
    await ensureStarted(nfc)
    if (!(await nfc.manager.isSupported())) {
      return 'unsupported'
    }
    return (await nfc.manager.isEnabled()) ? 'on' : 'off'
  } catch {
    return 'unsupported'
  }
}

// Opens the system NFC setting. False when it could not be opened, and always on iOS, which has none.
export async function openNfcSettings(): Promise<boolean> {
  const nfc = loadNfc()
  if (!nfc?.manager.goToNfcSetting) {
    return false
  }
  try {
    return await nfc.manager.goToNfcSetting()
  } catch {
    return false
  }
}

function decodeRecord(nfc: NfcApi, record: NdefRecordLike): string | null {
  const payload = Uint8Array.from(record.payload ?? [])
  try {
    if (nfc.Ndef.isType(record, nfc.Ndef.TNF_WELL_KNOWN, nfc.Ndef.RTD_URI)) {
      return nfc.Ndef.uri.decodePayload(payload)
    }
    if (nfc.Ndef.isType(record, nfc.Ndef.TNF_WELL_KNOWN, nfc.Ndef.RTD_TEXT)) {
      return nfc.Ndef.text.decodePayload(payload)
    }
  } catch {
    return null
  }
  return null
}

// What a read came to. `noAddress` is a tag that was reached and carries nothing to pay, or one the
// reader could not connect to, which the library answers with no technology at all. `busy` is a read
// refused because another holds the reader, and that other read owns whatever is on screen.
export type NfcRead =
  | { kind: 'address'; value: string }
  | { kind: 'noAddress' }
  | { kind: 'cancelled' }
  | { kind: 'busy' }

const NO_ADDRESS: NfcRead = { kind: 'noAddress' }
const CANCELLED: NfcRead = { kind: 'cancelled' }
const BUSY: NfcRead = { kind: 'busy' }

type Session = { cancelled: boolean; aborted: Promise<void>; abort: () => void }

// The read that holds the reader. Android keeps one request and answers a second with an error, and
// it has no timeout or interface of its own, so the guard lives here, whatever a screen draws.
let reading: Session | null = null

type Listening = { stopped: boolean; registered: boolean }

// The session that listens for cards, if any. It and a read exclude each other, since the library has
// one registration and the first to end would take it from the other.
let listening: Listening | null = null

// Every change of the library's one registration, in the order it was asked for. Android holds a
// read's release for a second before it unregisters, and a registration made inside that second would
// be undone under its feet, so whoever registers next waits here first. A link that fails is dropped,
// or it would refuse every one after it.
let registration: Promise<void> = Promise.resolve()

function inTurn(link: () => Promise<void>): Promise<void> {
  registration = registration.then(link).catch(() => undefined)
  return registration
}

function openSession(): Session {
  let abort = () => {}
  const aborted = new Promise<void>(resolve => {
    abort = resolve
  })
  return { cancelled: false, aborted, abort }
}

function firstAddress(nfc: NfcApi, records: NdefRecordLike[]): string | null {
  for (const record of records) {
    const decoded = decodeRecord(nfc, record)
    if (decoded && decoded.trim().length > 0) {
      return decoded.trim()
    }
  }
  return null
}

// `alertMessage` is the line iOS prints on its reading sheet. Without it the library shows its own
// default, in English, whatever the app's language. Android draws nothing, so its screen brings its
// own sheet, and a Cancel there arrives through cancelNfcRead.
//
// A Cancel on the iOS sheet answers `cancelled`, because the person chose to stop and there is no
// failure to show. The rejection it arrives as carries no message, so it is told apart by its class
// and nothing else. A cancelled read answers `cancelled` whatever the tag says afterwards, and it
// does so at once: the request can stay out for good when a cancel reaches the native side first.
//
// The result does not wait for the release, or Android's second would keep the sheet up over a tag
// already read.
export async function readNfcDestination(alertMessage: string): Promise<NfcRead> {
  const nfc = loadNfc()
  if (!nfc) {
    return CANCELLED
  }
  if (reading || listening) {
    return BUSY
  }
  const session = openSession()
  reading = session
  let requested = false
  try {
    await Promise.race([Promise.all([ensureStarted(nfc), registration]), session.aborted])
    if (session.cancelled) {
      return CANCELLED
    }
    requested = true
    const request = nfc.manager.requestTechnology(nfc.tech.Ndef, { alertMessage })
    // A cancel can leave this behind, and its rejection then has nobody to go to.
    request.catch(() => undefined)
    const connected = await Promise.race([request, session.aborted])
    if (session.cancelled) {
      return CANCELLED
    }
    if (connected === null || connected === undefined) {
      return NO_ADDRESS
    }
    const tagRead = nfc.manager.getTag()
    tagRead.catch(() => undefined)
    const tag = await Promise.race([tagRead, session.aborted])
    if (session.cancelled || !tag) {
      return session.cancelled ? CANCELLED : NO_ADDRESS
    }
    const address = firstAddress(nfc, tag.ndefMessage ?? [])
    return address === null ? NO_ADDRESS : { kind: 'address', value: address }
  } catch (cause) {
    if (session.cancelled || (nfc.UserCancel && cause instanceof nfc.UserCancel)) {
      return CANCELLED
    }
    throw cause
  } finally {
    reading = null
    if (requested) {
      const released = nfc.manager.cancelTechnologyRequest().catch(() => {})
      inTurn(() => released)
    }
  }
}

// Whether a read failed only because the iOS sheet ran out of its own time with no card, which is an
// end nobody chose and no failure of a card. The rejection carries no message, so its class is all that
// tells it apart, and only this file knows the library's classes.
export function isNfcSheetTimeout(cause: unknown): boolean {
  const timeout = loadNfc()?.Timeout
  return timeout !== undefined && cause instanceof timeout
}

// Ends the read in flight, if any, and answers nothing: the read itself resolves as cancelled and lets
// go of the reader.
export function cancelNfcRead(): void {
  if (reading) {
    reading.cancelled = true
    reading.abort()
  }
}

export type CardListening = {
  // True once the reader listens for this session, false when it never will. Never rejects.
  ready: Promise<boolean>
  stop: () => void
}

// Keeps the Android reader on and hands `onTag` the first address of each tag, or null for a tag that
// carries none, such as a bank card. Android only, since the same call on iOS opens a reading session
// of a format the app has no entitlement for.
//
// Reader mode and not the foreground dispatch a read uses. The dispatch pauses the activity on every
// tag, which raises the privacy cover over the screen, and reader mode also keeps Android from opening
// another app for the same tag.
//
// The library turns the reader back on at every resume for as long as it is registered, so a session
// that nobody stops outlives its screen. `stop` works at any point, a registration still in flight
// included, and a refused session holds nothing to stop.
export function listenForCards(onTag: (text: string | null) => void): CardListening {
  const nfc = loadNfc()
  if (!nfc || reading || listening) {
    return { ready: Promise.resolve(false), stop: () => undefined }
  }
  const session: Listening = { stopped: false, registered: false }
  listening = session
  return {
    ready: inTurn(() => register(nfc, session, onTag)).then(
      () => session.registered && !session.stopped,
    ),
    stop: () => {
      if (session.stopped) {
        return
      }
      session.stopped = true
      if (listening === session) {
        listening = null
      }
      inTurn(() => unregister(nfc, session))
    },
  }
}

async function register(
  nfc: NfcApi,
  session: Listening,
  onTag: (text: string | null) => void,
): Promise<void> {
  try {
    await ensureStarted(nfc)
    if (session.stopped) {
      return
    }
    // Set before the registration, or a card already on the phone could be reported to nobody. A tag
    // reported between a stop and its unregister belongs to a session that is over.
    nfc.manager.setEventListener(nfc.events.DiscoverTag, tag => {
      if (!session.stopped) {
        onTag(firstAddress(nfc, tag?.ndefMessage ?? []))
      }
    })
    const { FLAG_READER_NFC_A, FLAG_READER_NFC_B, FLAG_READER_NFC_F, FLAG_READER_NFC_V } =
      nfc.readerFlags
    await nfc.manager.registerTagEvent({
      isReaderModeEnabled: true,
      readerModeFlags:
        // eslint-disable-next-line no-bitwise
        FLAG_READER_NFC_A | FLAG_READER_NFC_B | FLAG_READER_NFC_F | FLAG_READER_NFC_V,
    })
    session.registered = true
  } catch {
    if (listening === session) {
      listening = null
    }
    nfc.manager.setEventListener(nfc.events.DiscoverTag, null)
  }
}

async function unregister(nfc: NfcApi, session: Listening): Promise<void> {
  if (!session.registered) {
    return
  }
  // The listener goes first, so an unregister that fails still leaves a tag with nobody to reach.
  nfc.manager.setEventListener(nfc.events.DiscoverTag, null)
  await nfc.manager.unregisterTagEvent()
}
