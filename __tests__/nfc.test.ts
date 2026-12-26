import NfcManager, { Ndef, NfcError, NfcEvents, NfcTech } from 'react-native-nfc-manager'
import {
  cancelNfcRead,
  isNfcSheetTimeout,
  listenForCards,
  nfcState,
  openNfcSettings,
  readNfcDestination,
  type CardListening,
} from '../src/wallet/nfc'

const PROMPT = 'Hold your phone near the tag'

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(Ndef.isType).mockReturnValue(false)
})

test('nfcState tells hardware that is missing, switched off and on apart', async () => {
  jest.mocked(NfcManager.isSupported).mockResolvedValueOnce(false)
  expect(await nfcState()).toBe('unsupported')

  jest.mocked(NfcManager.isSupported).mockResolvedValueOnce(true)
  jest.mocked(NfcManager.isEnabled).mockResolvedValueOnce(false)
  expect(await nfcState()).toBe('off')

  jest.mocked(NfcManager.isSupported).mockResolvedValueOnce(true)
  jest.mocked(NfcManager.isEnabled).mockResolvedValueOnce(true)
  expect(await nfcState()).toBe('on')
})

test('nfcState counts a binding error as no NFC', async () => {
  jest.mocked(NfcManager.isSupported).mockRejectedValueOnce(new Error('no core nfc'))
  expect(await nfcState()).toBe('unsupported')

  jest.mocked(NfcManager.isSupported).mockResolvedValueOnce(true)
  jest.mocked(NfcManager.isEnabled).mockRejectedValueOnce(new Error('adapter gone'))
  expect(await nfcState()).toBe('unsupported')
})

test('openNfcSettings opens the system setting and says whether it could', async () => {
  jest.mocked(NfcManager.goToNfcSetting).mockResolvedValueOnce(true)
  expect(await openNfcSettings()).toBe(true)
  expect(NfcManager.goToNfcSetting).toHaveBeenCalledTimes(1)

  jest.mocked(NfcManager.goToNfcSetting).mockResolvedValueOnce(false)
  expect(await openNfcSettings()).toBe(false)

  jest.mocked(NfcManager.goToNfcSetting).mockRejectedValueOnce(new Error('no activity'))
  expect(await openNfcSettings()).toBe(false)
})

test('openNfcSettings answers false where the manager has no setting to open, as on iOS', async () => {
  const goTo = NfcManager.goToNfcSetting
  delete (NfcManager as { goToNfcSetting?: unknown }).goToNfcSetting
  try {
    expect(await openNfcSettings()).toBe(false)
  } finally {
    NfcManager.goToNfcSetting = goTo
  }
})

test('readNfcDestination decodes the first URI record and releases the reader', async () => {
  jest.mocked(NfcManager.getTag).mockResolvedValueOnce({
    ndefMessage: [{ tnf: 0x01, type: [0x55], payload: [0x00, 1, 2, 3] }],
  } as never)
  jest.mocked(Ndef.isType).mockImplementation((_r, _tnf, rtd) => rtd === Ndef.RTD_URI)
  jest.mocked(Ndef.uri.decodePayload).mockReturnValueOnce('lightning:lnbc1tag')

  const dest = await readNfcDestination(PROMPT)

  expect(dest).toEqual({ kind: 'address', value: 'lightning:lnbc1tag' })
  expect(NfcManager.cancelTechnologyRequest).toHaveBeenCalled()
})

test('readNfcDestination tells a tag with no text/URI record as no address', async () => {
  jest.mocked(NfcManager.getTag).mockResolvedValueOnce({
    ndefMessage: [{ tnf: 0x02, type: [], payload: [0x00] }],
  } as never)

  expect(await readNfcDestination(PROMPT)).toEqual({ kind: 'noAddress' })
  expect(NfcManager.cancelTechnologyRequest).toHaveBeenCalled()
})

test('readNfcDestination still releases the reader when the scan throws', async () => {
  jest.mocked(NfcManager.getTag).mockRejectedValueOnce(new Error('tag lost'))

  await expect(readNfcDestination(PROMPT)).rejects.toThrow('tag lost')
  expect(NfcManager.cancelTechnologyRequest).toHaveBeenCalled()
})

test('the line on the system reading sheet is the one passed in', async () => {
  // Without it the library shows its own English default, whatever language the app is in.
  await readNfcDestination('Aproxime o celular da etiqueta')

  expect(NfcManager.requestTechnology).toHaveBeenCalledWith(NfcTech.Ndef, {
    alertMessage: 'Aproxime o celular da etiqueta',
  })
})

test('a Cancel on the reading sheet resolves as cancelled, and releases the reader', async () => {
  // The library rejects a cancel with an error that has no message, so it reads as a failure unless
  // it is told apart by its class.
  jest.mocked(NfcManager.requestTechnology).mockRejectedValueOnce(new NfcError.UserCancel())

  await expect(readNfcDestination(PROMPT)).resolves.toEqual({ kind: 'cancelled' })
  expect(NfcManager.getTag).not.toHaveBeenCalled()
  expect(NfcManager.cancelTechnologyRequest).toHaveBeenCalled()
})

test('a failure that is not a cancel still rejects', async () => {
  jest.mocked(NfcManager.requestTechnology).mockRejectedValueOnce(new Error('session invalidated'))

  await expect(readNfcDestination(PROMPT)).rejects.toThrow('session invalidated')
  expect(NfcManager.cancelTechnologyRequest).toHaveBeenCalled()
})

test('the sheet running out of time still rejects, and is told apart from every other failure', async () => {
  jest.mocked(NfcManager.requestTechnology).mockRejectedValueOnce(new NfcError.Timeout())

  const cause = await readNfcDestination(PROMPT).catch((err: unknown) => err)

  expect(isNfcSheetTimeout(cause)).toBe(true)
  expect(isNfcSheetTimeout(new NfcError.UserCancel())).toBe(false)
  expect(isNfcSheetTimeout(new Error('session invalidated'))).toBe(false)
  expect(isNfcSheetTimeout(undefined)).toBe(false)
})

// What the library does with a request that waits for a tag: it answers when a tag arrives or when
// the request is cancelled, and never by itself.
function waitingRequest(): { arrive: (tech: string | null) => void; rejectAs: (cause: Error) => void } {
  let arrive!: (tech: string | null) => void
  let rejectAs!: (cause: Error) => void
  jest.mocked(NfcManager.requestTechnology).mockImplementationOnce(
    () =>
      new Promise((resolve, reject) => {
        arrive = resolve as (tech: string | null) => void
        rejectAs = reject
      }) as never,
  )
  return {
    arrive: tech => arrive(tech),
    rejectAs: cause => rejectAs(cause),
  }
}

// Long enough for a read to reach requestTechnology through its awaits.
const settle = () => new Promise(resolve => setImmediate(resolve))

function tagWithAddress(address: string): void {
  jest.mocked(NfcManager.getTag).mockResolvedValueOnce({
    ndefMessage: [{ tnf: 0x01, type: [0x55], payload: [0x00, 1] }],
  } as never)
  jest.mocked(Ndef.isType).mockImplementation((_r, _tnf, rtd) => rtd === Ndef.RTD_URI)
  jest.mocked(Ndef.uri.decodePayload).mockReturnValueOnce(address)
}

describe('one read at a time', () => {
  test('a second read while one waits starts no request and answers busy', async () => {
    const tag = waitingRequest()
    const first = readNfcDestination(PROMPT)
    await settle()

    await expect(readNfcDestination(PROMPT)).resolves.toEqual({ kind: 'busy' })
    await expect(readNfcDestination(PROMPT)).resolves.toEqual({ kind: 'busy' })
    expect(NfcManager.requestTechnology).toHaveBeenCalledTimes(1)

    tagWithAddress('lnbc1first')
    tag.arrive('Ndef')
    await expect(first).resolves.toEqual({ kind: 'address', value: 'lnbc1first' })
  })

  test('a read pressed before the start finished is still only one request', async () => {
    const first = readNfcDestination(PROMPT)
    const second = readNfcDestination(PROMPT)

    await expect(second).resolves.toEqual({ kind: 'busy' })
    await first
    expect(NfcManager.requestTechnology).toHaveBeenCalledTimes(1)
  })

  test('the reader opens again once a read ended, failed reads included', async () => {
    jest.mocked(NfcManager.requestTechnology).mockRejectedValueOnce(new Error('session invalidated'))
    await expect(readNfcDestination(PROMPT)).rejects.toThrow('session invalidated')

    await expect(readNfcDestination(PROMPT)).resolves.toEqual({ kind: 'noAddress' })
    expect(NfcManager.requestTechnology).toHaveBeenCalledTimes(2)
  })

  test('the next request waits for the release of the last one', async () => {
    // Android holds cancelTechnologyRequest for a second and then unregisters, so a request made
    // inside that second would lose its registration.
    let release!: () => void
    jest.mocked(NfcManager.cancelTechnologyRequest).mockImplementationOnce(
      () => new Promise<void>(resolve => (release = resolve)) as never,
    )
    await readNfcDestination(PROMPT)

    const next = readNfcDestination(PROMPT)
    await settle()
    expect(NfcManager.requestTechnology).toHaveBeenCalledTimes(1)

    release()
    await next
    expect(NfcManager.requestTechnology).toHaveBeenCalledTimes(2)
  })

  test('a read does not wait for the release to answer', async () => {
    let release!: () => void
    jest.mocked(NfcManager.cancelTechnologyRequest).mockImplementationOnce(
      () => new Promise<void>(resolve => (release = resolve)) as never,
    )
    tagWithAddress('lnbc1quick')

    await expect(readNfcDestination(PROMPT)).resolves.toEqual({ kind: 'address', value: 'lnbc1quick' })
    release()
    await settle()
  })
})

describe('cancelling', () => {
  test('a cancel ends the waiting read as cancelled and releases the reader', async () => {
    waitingRequest()
    const read = readNfcDestination(PROMPT)
    await settle()

    cancelNfcRead()

    await expect(read).resolves.toEqual({ kind: 'cancelled' })
    expect(NfcManager.cancelTechnologyRequest).toHaveBeenCalledTimes(1)
  })

  test('the rejection the cancel brings shows nothing and frees the reader', async () => {
    const tag = waitingRequest()
    const read = readNfcDestination(PROMPT)
    await settle()

    cancelNfcRead()
    tag.rejectAs(new Error('cancelled'))

    await expect(read).resolves.toEqual({ kind: 'cancelled' })
    await expect(readNfcDestination(PROMPT)).resolves.toEqual({ kind: 'noAddress' })
  })

  test('a request the native side never answers does not hold the reader', async () => {
    // A cancel that lands while the library is still registering finds no request to answer.
    waitingRequest()
    const read = readNfcDestination(PROMPT)
    await settle()
    cancelNfcRead()
    await read

    jest.mocked(NfcManager.requestTechnology).mockClear()
    await expect(readNfcDestination(PROMPT)).resolves.toEqual({ kind: 'noAddress' })
    expect(NfcManager.requestTechnology).toHaveBeenCalledTimes(1)
  })

  test('a tag read after the cancel does nothing', async () => {
    const tag = waitingRequest()
    const read = readNfcDestination(PROMPT)
    await settle()

    cancelNfcRead()
    tag.arrive('Ndef')

    await expect(read).resolves.toEqual({ kind: 'cancelled' })
    expect(NfcManager.getTag).not.toHaveBeenCalled()
  })

  test('a cancel while the tag is being read drops what it held', async () => {
    let answer!: (tag: unknown) => void
    jest.mocked(NfcManager.getTag).mockImplementationOnce(
      () => new Promise(resolve => (answer = resolve)) as never,
    )
    const read = readNfcDestination(PROMPT)
    await settle()

    cancelNfcRead()
    answer({ ndefMessage: [{ tnf: 0x01, type: [0x55], payload: [0x00, 1] }] })

    await expect(read).resolves.toEqual({ kind: 'cancelled' })
  })

  test('a cancel while the last release runs starts no request at all', async () => {
    let release!: () => void
    jest.mocked(NfcManager.cancelTechnologyRequest).mockImplementationOnce(
      () => new Promise<void>(resolve => (release = resolve)) as never,
    )
    await readNfcDestination(PROMPT)
    jest.mocked(NfcManager.requestTechnology).mockClear()

    const read = readNfcDestination(PROMPT)
    await settle()
    cancelNfcRead()

    await expect(read).resolves.toEqual({ kind: 'cancelled' })
    release()
    await settle()
    expect(NfcManager.requestTechnology).not.toHaveBeenCalled()
  })

  test('a cancel with nothing reading does nothing', () => {
    expect(() => cancelNfcRead()).not.toThrow()
    expect(NfcManager.cancelTechnologyRequest).not.toHaveBeenCalled()
  })
})

test('a tag the library cannot connect to reads as no address, not as a failure', async () => {
  // Android answers a tag with none of the asked technology with a null technology and no rejection.
  jest.mocked(NfcManager.requestTechnology).mockResolvedValueOnce(null as never)

  await expect(readNfcDestination(PROMPT)).resolves.toEqual({ kind: 'noAddress' })
  expect(NfcManager.getTag).not.toHaveBeenCalled()
  expect(NfcManager.cancelTechnologyRequest).toHaveBeenCalled()
})

describe('listening for cards', () => {
  const { registerTagEvent, unregisterTagEvent, setEventListener, requestTechnology } = NfcManager

  let opened: CardListening[] = []

  // Every session a test opens is ended after it, since the module holds one across the whole file.
  function listen(onTag: (text: string | null) => void = () => undefined): CardListening {
    const session = listenForCards(onTag)
    opened.push(session)
    return session
  }

  afterEach(async () => {
    opened.forEach(session => session.stop())
    opened = []
    await settle()
  })

  // The library keeps one listener per event and calls it with each tag, so the last one set is the one
  // a tag reaches.
  function tagArrives(tag: unknown): void {
    const last = jest.mocked(setEventListener).mock.calls.at(-1)
    expect(last?.[0]).toBe(NfcEvents.DiscoverTag)
    ;(last?.[1] as ((tag: unknown) => void) | null)?.(tag)
  }

  function heldRegistration(): { settle: () => void; fail: (cause: Error) => void } {
    let resolve!: () => void
    let reject!: (cause: Error) => void
    jest.mocked(registerTagEvent).mockImplementationOnce(
      () =>
        new Promise<void>((yes, no) => {
          resolve = yes
          reject = no
        }),
    )
    return { settle: () => resolve(), fail: cause => reject(cause) }
  }

  // The order in which the library's registration was changed, whoever changed it.
  function registrationOrder(): string[] {
    const calls = [
      ...jest.mocked(registerTagEvent).mock.invocationCallOrder.map(at => ({ at, what: 'register' })),
      ...jest.mocked(unregisterTagEvent).mock.invocationCallOrder.map(at => ({ at, what: 'unregister' })),
      ...jest.mocked(requestTechnology).mock.invocationCallOrder.map(at => ({ at, what: 'read' })),
    ]
    return calls.sort((a, b) => a.at - b.at).map(call => call.what)
  }

  const uriTag = { ndefMessage: [{ tnf: 0x01, type: [0x55], payload: [0x00, 1] }] }

  test('registers in reader mode for NFC-A, B, F and V, and ready answers true', async () => {
    const session = listen()

    await expect(session.ready).resolves.toBe(true)
    expect(registerTagEvent).toHaveBeenCalledTimes(1)
    expect(registerTagEvent).toHaveBeenCalledWith({
      isReaderModeEnabled: true,
      readerModeFlags: 0x1 + 0x2 + 0x4 + 0x8,
    })
  })

  test('ready stays unanswered while the registration is', async () => {
    const registering = heldRegistration()
    const session = listen()
    let answered = false
    session.ready.then(() => (answered = true))
    await settle()
    expect(answered).toBe(false)

    registering.settle()
    await expect(session.ready).resolves.toBe(true)
  })

  test('each tag hands over its first address, and a tag without one hands over null', async () => {
    const onTag = jest.fn()
    await listen(onTag).ready
    jest.mocked(Ndef.isType).mockImplementation((_r, _tnf, rtd) => rtd === Ndef.RTD_URI)
    jest.mocked(Ndef.uri.decodePayload).mockReturnValueOnce('lnurlw://card.example/ln?p=1&c=2')

    tagArrives(uriTag)
    // Android reports a card with no NDEF, such as a bank card, without the field at all.
    tagArrives({ id: '04A1', techTypes: ['android.nfc.tech.IsoDep'] })

    expect(onTag.mock.calls).toEqual([['lnurlw://card.example/ln?p=1&c=2'], [null]])
  })

  test('a tag reported before the registration answered is not lost', async () => {
    const registering = heldRegistration()
    const onTag = jest.fn()
    const session = listen(onTag)
    await settle()

    tagArrives({})
    expect(onTag).toHaveBeenCalledWith(null)

    registering.settle()
    await session.ready
  })

  test('a stop unregisters once, and a second stop calls nothing', async () => {
    const session = listen()
    await session.ready

    session.stop()
    session.stop()
    await settle()

    expect(registrationOrder()).toEqual(['register', 'unregister'])
    expect(setEventListener).toHaveBeenLastCalledWith(NfcEvents.DiscoverTag, null)
  })

  test('a stop while the registration is in flight unregisters after it', async () => {
    const registering = heldRegistration()
    const session = listen()
    await settle()
    expect(registerTagEvent).toHaveBeenCalledTimes(1)

    session.stop()
    await settle()
    expect(unregisterTagEvent).not.toHaveBeenCalled()

    registering.settle()
    await expect(session.ready).resolves.toBe(false)
    await settle()
    expect(registrationOrder()).toEqual(['register', 'unregister'])
  })

  test('a stop before the registration starts means no registration at all', async () => {
    const session = listen()
    session.stop()

    await expect(session.ready).resolves.toBe(false)
    await settle()
    expect(registrationOrder()).toEqual([])
    expect(setEventListener).not.toHaveBeenCalled()
  })

  test('a stop followed by a new session ends registered once, for the new one', async () => {
    const older = jest.fn()
    const newer = jest.fn()
    const first = listen(older)
    await first.ready

    first.stop()
    const second = listen(newer)

    await expect(second.ready).resolves.toBe(true)
    expect(registrationOrder()).toEqual(['register', 'unregister', 'register'])
    tagArrives({})
    expect(newer).toHaveBeenCalledTimes(1)
    expect(older).not.toHaveBeenCalled()
  })

  test('a late second stop of an old session leaves the new one registered', async () => {
    const first = listen()
    await first.ready
    first.stop()
    const second = listen()
    await second.ready

    first.stop()
    await settle()

    expect(registrationOrder()).toEqual(['register', 'unregister', 'register'])
    await expect(readNfcDestination(PROMPT)).resolves.toEqual({ kind: 'busy' })
  })

  test('a tag reported between the stop and its unregister reaches nobody', async () => {
    const onTag = jest.fn()
    const session = listen(onTag)
    await session.ready

    session.stop()
    tagArrives({})
    await settle()

    expect(onTag).not.toHaveBeenCalled()
  })

  test('a second session while one is held registers nothing and answers false', async () => {
    const held = listen()
    await held.ready
    const second = listen()

    await expect(second.ready).resolves.toBe(false)
    second.stop()
    await settle()
    expect(registrationOrder()).toEqual(['register'])
  })

  test('a registration that fails answers false, reaches nobody and frees the reader', async () => {
    jest.mocked(registerTagEvent).mockRejectedValueOnce(new Error('no activity'))
    const onTag = jest.fn()
    const failed = listen(onTag)

    await expect(failed.ready).resolves.toBe(false)
    tagArrives({})
    expect(onTag).not.toHaveBeenCalled()

    const again = listen()
    await expect(again.ready).resolves.toBe(true)
    // The failed session never registered, so ending it takes nothing from the one that did.
    failed.stop()
    await settle()
    expect(registrationOrder()).toEqual(['register', 'register'])
    await expect(readNfcDestination(PROMPT)).resolves.toEqual({ kind: 'busy' })
  })

  test('an unregister that fails still drops the listener and lets the next session in', async () => {
    jest.mocked(unregisterTagEvent).mockRejectedValueOnce(new Error('no activity'))
    const session = listen()
    await session.ready

    session.stop()
    await settle()
    expect(setEventListener).toHaveBeenLastCalledWith(NfcEvents.DiscoverTag, null)

    await expect(listen().ready).resolves.toBe(true)
  })

  test('a read while a session is held answers busy, from the call on', async () => {
    const session = listen()
    await expect(readNfcDestination(PROMPT)).resolves.toEqual({ kind: 'busy' })

    await session.ready
    await expect(readNfcDestination(PROMPT)).resolves.toEqual({ kind: 'busy' })
    expect(requestTechnology).not.toHaveBeenCalled()
  })

  test('a read right after a stop waits for the unregister', async () => {
    let release!: () => void
    jest
      .mocked(unregisterTagEvent)
      .mockImplementationOnce(() => new Promise<void>(resolve => (release = resolve)))
    const session = listen()
    await session.ready
    session.stop()

    const read = readNfcDestination(PROMPT)
    await settle()
    expect(registrationOrder()).toEqual(['register', 'unregister'])

    release()
    await expect(read).resolves.toEqual({ kind: 'noAddress' })
    expect(registrationOrder()).toEqual(['register', 'unregister', 'read'])
  })

  test('a session asked for during a read registers nothing, and the read goes on', async () => {
    const tag = waitingRequest()
    const read = readNfcDestination(PROMPT)
    await settle()

    const session = listen()
    await expect(session.ready).resolves.toBe(false)
    session.stop()
    await settle()
    expect(registrationOrder()).toEqual(['read'])

    tagWithAddress('lnbc1read')
    tag.arrive('Ndef')
    await expect(read).resolves.toEqual({ kind: 'address', value: 'lnbc1read' })
  })

  test('a session right after a read waits for the second Android holds its release', async () => {
    let release!: () => void
    jest
      .mocked(NfcManager.cancelTechnologyRequest)
      .mockImplementationOnce(() => new Promise<void>(resolve => (release = resolve)))
    await readNfcDestination(PROMPT)

    const session = listen()
    await settle()
    expect(registerTagEvent).not.toHaveBeenCalled()

    release()
    await expect(session.ready).resolves.toBe(true)
  })
})
