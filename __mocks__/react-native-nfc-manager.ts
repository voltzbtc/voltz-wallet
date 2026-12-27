// Native module, absent in Jest. Defaults to "no NFC" so screens hide the chip; NFC tests override
// per case.
export const NfcTech = { Ndef: 'Ndef' as const }

export const NfcEvents = { DiscoverTag: 'NfcManagerDiscoverTag' as const }

// The library's own values, which are Android's.
export const NfcAdapter = {
  FLAG_READER_NFC_A: 0x1,
  FLAG_READER_NFC_B: 0x2,
  FLAG_READER_NFC_F: 0x4,
  FLAG_READER_NFC_V: 0x8,
}

export const Ndef = {
  TNF_WELL_KNOWN: 0x01,
  RTD_TEXT: 'T',
  RTD_URI: 'U',
  isType: jest.fn(() => false),
  uri: { decodePayload: jest.fn(() => '') },
  text: { decodePayload: jest.fn(() => '') },
}

export type NdefRecord = { tnf: number; type: number[]; payload: number[] }

// What the library rejects with when the iOS reading sheet is cancelled. Its own class, with no
// message, as the real one is.
class UserCancel extends Error {}
// The same sheet closing on its own time.
class Timeout extends Error {}
export const NfcError = { UserCancel, Timeout }

const NfcManager = {
  start: jest.fn(async () => {}),
  isSupported: jest.fn(async () => false),
  isEnabled: jest.fn(async () => false),
  requestTechnology: jest.fn(async () => 'Ndef'),
  getTag: jest.fn(async () => null),
  cancelTechnologyRequest: jest.fn(async () => {}),
  goToNfcSetting: jest.fn(async () => true),
  registerTagEvent: jest.fn(async () => {}),
  unregisterTagEvent: jest.fn(async () => {}),
  setEventListener: jest.fn(),
}

export default NfcManager
