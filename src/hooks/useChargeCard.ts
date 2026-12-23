import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Platform } from 'react-native'
import { answerWithin } from '../wallet/answerWithin'
import {
  cardLink,
  cardStep,
  HANDED_OUT,
  isTapOf,
  letsIn,
  OPEN_ENDINGS,
  REFUSED_REST_MS,
  sendChargeToCard,
  type CardLink,
  type CodeNow,
  type Tap,
  type TapAnswer,
  type TapStep,
} from '../wallet/cardTap'
import {
  cancelNfcRead,
  isNfcSheetTimeout,
  listenForCards,
  nfcState,
  readNfcDestination,
  type CardListening,
} from '../wallet/nfc'
import { sparkReadCard } from '../wallet/spark'

// The charge screen reads these from here, so this file stays the one importer of cardTap.ts.
export type { CodeNow, LeaveAsked, Tap, TapStep } from '../wallet/cardTap'

/** The code in the render, which only decides what is drawn. */
export type CodeDrawn = { invoice: string; expired: boolean }

/** What the code drawn has to say about a card, for the screen to word. */
export type CardLine =
  /** The Android reader listens, so a card can be tapped with nothing pressed. */
  | { kind: 'listening' }
  | { kind: 'nfcOff' }
  | { kind: 'tap'; tap: Tap }

export type ChargeCard = {
  line: CardLine | null
  /** Whether a press reads a card here, which takes an iPhone with a reader. Android listens and needs none. */
  tapReads: boolean
  /** Whether to offer that press now. */
  canTap: boolean
  tapCard: () => void
  /**
   * What a press that takes the code off the screen calls first. 'ask' means a card's server has, or may
   * have, the code's invoice, so the press asks before it acts. 'free' ends whatever the card was doing.
   */
  tryLeave: () => 'free' | 'ask'
}

// How long the card's first answer is waited for. No request carries the invoice before it, so giving up
// costs nothing.
const CARD_READ_WAIT_MS = 10_000

// The endings a second read of the same card repeats. After no answer the line asks for another try, which
// is taken at once, and a refusal rests by its own record.
const REPEATS: ReadonlySet<TapStep> = new Set(['outOfRange', 'cannotPay'])

// A card writes a new query at every read, so what comes before it is what a card held still repeats.
const cardOf = (text: string | null): string | undefined => text?.split('?')[0]

// Neither of these two rejects, so however a question ends, the tap that asked it hears.
async function firstAnswer(input: string): Promise<TapAnswer> {
  try {
    const request = await answerWithin(sparkReadCard(input), CARD_READ_WAIT_MS)
    return request === null
      ? { kind: 'parseFailed', error: new Error('no answer in time') }
      : { kind: 'parsed', request }
  } catch (error) {
    return { kind: 'parseFailed', error }
  }
}

async function sheetRead(prompt: string): Promise<TapAnswer> {
  try {
    return { kind: 'read', read: await readNfcDestination(prompt) }
  } catch (cause) {
    return { kind: 'read', read: { kind: isNfcSheetTimeout(cause) ? 'timedOut' : 'failed' } }
  }
}

/**
 * A Lightning card at the charge screen. It holds the one current tap, brings every answer a tap waits for
 * back to one place, and keeps the reader on for as long as the screen is mounted. Which card is let in and
 * what an answer does are cardTap.ts's rules, and Paid is not decided here (merchant.ts, chargePaidBy).
 *
 * `codeNow` answers for the instant it is called and not for the last render, because a card and an answer
 * both arrive between renders. `drawn` is null while no code is drawn, and `prompt` is the line on the
 * iPhone's reading sheet.
 */
export function useChargeCard(
  codeNow: () => CodeNow | null,
  drawn: CodeDrawn | null,
  prompt: string,
): ChargeCard {
  const [tap, setTap] = useState<Tap | null>(null)
  const [reader, setReader] = useState<'listening' | 'nfcOff' | null>(null)
  const [tapReads, setTapReads] = useState(false)
  const latest = useRef({ codeNow, prompt })
  latest.current = { codeNow, prompt }

  const mounted = useRef(true)
  const tapNow = useRef<Tap | null>(null)
  const tapCount = useRef(0)
  // The card Android read last, and the last tap that ended in one of REPEATS, with when it did.
  const lastCard = useRef<string | undefined>(undefined)
  const ended = useRef<{ tap: Tap | null; at: number }>({ tap: null, at: 0 })
  const session = useRef<CardListening | null>(null)
  // Moved by every read of the NFC state, so an older answer never undoes what a newer one did.
  const armSeq = useRef(0)

  // The tap's one writer. The ref is what the next card, answer or press is judged against, and the state
  // only draws. Nothing clears it when the code changes, since a tap of a code that left the screen is
  // nobody's and its answers are dropped.
  const write = useCallback((next: Tap | null) => {
    if (next !== null && REPEATS.has(next.step)) {
      ended.current = { tap: next, at: Date.now() }
    }
    tapNow.current = next
    setTap(next)
  }, [])

  // Every answer comes back here with the tap that asked for it, as that tap was when it asked. The write
  // and the send share one synchronous run, so no press finds the code free once its invoice is leaving.
  const apply = useCallback(
    (from: Tap, answer: TapAnswer): void => {
      if (!mounted.current) {
        return
      }
      // An iPhone reads again only by a press, so a refused card has nothing to rest from there.
      const restUntil = Date.now() + (Platform.OS === 'android' ? REFUSED_REST_MS : 0)
      const out = cardStep(tapNow.current, from, answer, latest.current.codeNow(), restUntil)
      if (out === 'drop') {
        return
      }
      write(out.tap)
      if (out.parse !== undefined) {
        firstAnswer(out.parse).then(next => apply(out.tap, next))
      }
      if (out.send !== undefined) {
        sendChargeToCard(out.send).then(said => apply(out.tap, { kind: 'answered', answer: said }))
      }
    },
    [write],
  )

  // The one place a tap is made, for the code up at this instant, or null when no card is let in.
  const makeTap = useCallback(
    (link: CardLink | null, step: TapStep): Tap | null => {
      const code = latest.current.codeNow()
      if (!mounted.current || code === null || !letsIn(tapNow.current, code, Date.now())) {
        return null
      }
      tapCount.current += 1
      const { seq, invoice, sats } = code
      const made: Tap = { id: tapCount.current, seq, invoice, sats, link, step }
      write(made)
      return made
    },
    [write],
  )

  const onTag = useCallback(
    (text: string | null): void => {
      // A card still held to the phone rests on the code it ended on. Another kind of card is read at once.
      const code = latest.current.codeNow()
      const { tap: last, at } = ended.current
      const held = last !== null && last === tapNow.current && code !== null && isTapOf(last, code)
      if (held && cardOf(text) === lastCard.current && Date.now() < at + REFUSED_REST_MS) {
        return
      }
      const link = text === null ? null : cardLink(text)
      const made = makeTap(link, link === null ? 'cannotPay' : 'reading')
      if (made !== null) {
        lastCard.current = cardOf(text)
      }
      if (made !== null && link !== null) {
        firstAnswer(link.input).then(answer => apply(made, answer))
      }
    },
    [makeTap, apply],
  )

  const tapCard = useCallback((): void => {
    const made = makeTap(null, 'scanning')
    if (made !== null) {
      sheetRead(latest.current.prompt).then(answer => apply(made, answer))
    }
  }, [makeTap, apply])

  const tryLeave = useCallback((): 'free' | 'ask' => {
    const code = latest.current.codeNow()
    const current = tapNow.current
    if (current === null || code === null || !isTapOf(current, code)) {
      return 'free'
    }
    if (HANDED_OUT.has(current.step)) {
      return 'ask'
    }
    if (current.step === 'scanning') {
      cancelNfcRead()
    }
    write(null)
    return 'free'
  }, [write])

  const listen = useCallback((): void => {
    const opened = listenForCards(onTag)
    session.current = opened
    setReader(null)
    opened.ready.then(ready => {
      if (session.current !== opened) {
        return
      }
      // A registration that failed holds nothing, and kept here it would stop the next return from
      // asking again.
      if (!ready) {
        session.current = null
      }
      setReader(ready ? 'listening' : null)
    })
  }, [onTag])

  const arm = useCallback((): void => {
    armSeq.current += 1
    const asked = armSeq.current
    nfcState().then(state => {
      if (!mounted.current || asked !== armSeq.current) {
        return
      }
      if (state === 'off') {
        session.current?.stop()
        session.current = null
        setReader('nfcOff')
      } else if (session.current === null) {
        // A check that failed answers 'unsupported' too, so that never ends a session that listens.
        if (state === 'on') {
          listen()
        } else {
          setReader(null)
        }
      }
    })
  }, [listen])

  useEffect(() => {
    mounted.current = true
    const subs =
      // Core NFC reads only inside a sheet a press opens, so an iPhone never listens.
      Platform.OS === 'android'
        ? [
            AppState.addEventListener('change', state => {
              if (state === 'active') {
                arm()
              }
            }),
            // The quick settings, where NFC is switched on over the app, move the focus and nothing else.
            // iOS's AppState refuses this event.
            AppState.addEventListener('focus', arm),
          ]
        : []
    if (Platform.OS === 'android') {
      arm()
    } else {
      // A device with no reader is offered no press, as Send hides its chip.
      nfcState().then(state => mounted.current && setTapReads(state === 'on'))
    }
    return () => {
      mounted.current = false
      subs.forEach(sub => sub.remove())
      session.current?.stop()
      session.current = null
      cancelNfcRead()
    }
  }, [arm])

  // Paid can come while the iPhone's sheet is up for the code it takes away. This only closes the sheet,
  // since the read's answer is dropped with or without it.
  const drawnInvoice = drawn?.invoice ?? null
  useEffect(() => {
    if (tapNow.current?.step === 'scanning' && tapNow.current.invoice !== drawnInvoice) {
      cancelNfcRead()
    }
  }, [drawnInvoice])

  const mine = tap !== null && tap.invoice === drawnInvoice ? tap : null
  const expired = drawn === null || drawn.expired
  // A card does nothing on an expired code, and a server that already has its invoice may still pay.
  const line: CardLine | null =
    mine !== null && (!expired || HANDED_OUT.has(mine.step))
      ? { kind: 'tap', tap: mine }
      : expired || reader === null
        ? null
        : { kind: reader }
  const canTap = tapReads && !expired && (mine === null || OPEN_ENDINGS.has(mine.step))

  return { line, tapReads, canTap, tapCard, tryLeave }
}
