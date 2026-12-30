import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { answerWithin } from '../wallet/answerWithin'
import { needsLookup, verdictOf, type ReceiptFacts, type ReceiptVerdict } from '../wallet/receiptCheck'
import {
  ReceiptWalletNotActive,
  connectActiveSpark,
  onSparkConnected,
  sparkAskPaymentHash,
  sparkFindByPaymentHash,
  sparkReadPaymentOfHash,
  sparkReadReceiptInvoice,
  sparkRefreshWallet,
  sparkWatchReceipt,
  type ReceiptRead,
} from '../wallet/spark'
import { onActiveWalletChanged } from '../wallet/wallet'
import { formatFingerprint } from '../wallet/walletIdentity'
import { loadWalletMeta } from '../wallet/walletMeta'
import { loadRegistry } from '../wallet/walletRegistry'

// How long a run reads before the screen says what it knows. What answers later is still taken.
export const RECEIPT_WAIT_MS = 15_000
// How long a read of the device may stay silent before it counts as one that failed. For the wallet's own list, so
// that the operators are still asked inside the run, and for the wallet's name, so that a screen reader is not kept
// waiting for it. Both take milliseconds, and an answer that comes later is still taken.
export const RECEIPT_LIST_WAIT_MS = 5_000

export type ReceiptCheck = {
  /** Null while the run reads. */
  verdict: ReceiptVerdict | null
  /** The wallet the verdict is about, null when no read answered for one. */
  walletId: string | null
  /** Null with one wallet in the session's list, which is all the decoy session has. */
  walletName: string | null
  /** The verdict stands, with its wallet's name. Not yet for a proof that does not match while the list is out. */
  settled: boolean
}

type Run = {
  facts: ReceiptFacts
  walletId: string | null
  wallet: { id: string; name: string } | null
  /** Whether the wallet's name was read, or was given up on. */
  named: boolean
  verdict: ReceiptVerdict | null
  /** Whether the reads are in or the limit passed, so that the screen speaks. */
  told: boolean
  /** Whether the run's own reads are still out. */
  reading: boolean
  /** The connection did not come up for it, so the next one starts it again. */
  unconnected: boolean
  /** A wallet that moved under a run started it or one it goes on from, and it does not start another for that. */
  moved: boolean
  lists: { asked: number; taken: number }
}

// The states a later payment can change. The others are final.
const OPEN: readonly ReceiptVerdict['state'][] = ['onItsWay', 'notCompleted', 'cannotTell']
const isOpen = (verdict: ReceiptVerdict | null): boolean => verdict !== null && OPEN.includes(verdict.state)

// Thrown where an answer lands for a run that is no longer the screen's.
class RunOver extends Error {}

const quiet = (): void => undefined

// The open wallet, named only where there is another it could be taken for. One with no name of its own goes by its
// fingerprint, as the drawer tells the unnamed apart.
async function activeWalletName(): Promise<Run['wallet']> {
  const { wallets, active } = await loadRegistry()
  const entry = wallets.find(w => w.id === active)
  if (wallets.length < 2 || !entry) {
    return null
  }
  const { name } = await loadWalletMeta(entry.fingerprint)
  return { id: entry.id, name: name?.trim() || formatFingerprint(entry.fingerprint) }
}

// The check of one receipt, from the first read until `stop`. One run at a time writes the screen, and an answer to
// any other is dropped, whatever it says: a run is of one wallet, and a wallet that changes starts another.
function startCheck(
  { invoice, preimage }: { invoice: string; preimage: string },
  show: (check: ReceiptCheck) => void,
): { retry: () => void; stop: () => void } {
  let run: Run | null = null
  let limit: ReturnType<typeof setTimeout> | undefined
  // `deaf` is one whose registration was refused, as it is with nothing connected.
  let ear: { off: (() => void) | null; shut: boolean; deaf: boolean } | null = null

  function draw(mine: Run): void {
    const { verdict, walletId, wallet, told } = mine
    const named = wallet && (walletId === null || wallet.id === walletId) ? wallet.name : null
    show({ verdict, walletId, walletName: named, settled: told && mine.named })
  }

  function hush(): void {
    if (ear) {
      ear.shut = true
      ear.off?.()
      ear = null
    }
  }

  // Reads the list once more when it starts to hear, for what landed between the run's read and that. It starts no
  // run: a run ends by starting to hear, so the two would call each other without end.
  function listen(): void {
    hush()
    const mine = { off: null as (() => void) | null, shut: false, deaf: false }
    ear = mine
    sparkWatchReceipt(() => {
      if (!mine.shut && !rereadList() && run && !run.reading) {
        begin('kept')
      }
    }).then(off => {
      if (mine.shut) {
        off()
        return
      }
      mine.off = off
      rereadList()
    }, () => {
      mine.deaf = true
    })
  }

  // The screen stays as it is while the read is out. False with no invoice read yet to look for.
  function rereadList(): boolean {
    if (!run || typeof run.facts.invoice === 'string') {
      return false
    }
    readList(run, run.facts.invoice.paymentHash).catch(quiet)
    return true
  }

  function tell(mine: Run): void {
    const before = mine.verdict?.state
    mine.told = true
    mine.verdict = verdictOf(mine.facts)
    draw(mine)
    if (!isOpen(mine.verdict)) {
      hush()
    } else if (!ear || ear.deaf) {
      listen()
    }
    if (mine.verdict.state === 'onItsWay' && before !== 'onItsWay') {
      sparkRefreshWallet().catch(quiet)
    }
  }

  function finish(mine: Run): void {
    clearTimeout(limit)
    mine.reading = false
    tell(mine)
  }

  // An answer in the middle of a run. Before the limit the screen waits for the rest, unless a completed payment
  // already answers. After it, what is still out can only be drawn as not known, which the screen says already.
  function weigh(mine: Run): void {
    const { state } = verdictOf(mine.facts)
    const answered = state === 'received' || state === 'otherAmount' || state === 'sent'
    if (answered || (mine.told && (state !== 'cannotTell' || !mine.reading))) {
      tell(mine)
    }
  }

  // The answer of a read for this run, or null for one that failed. A read that met another wallet or another
  // connection starts the run again, once, so that a wallet that never settles ends as a read that failed.
  async function answerTo<T>(mine: Run, reading: Promise<ReceiptRead<T>>): Promise<{ answer: T } | null> {
    let read: ReceiptRead<T> | null = null
    let moved = false
    try {
      read = await reading
      moved = mine.walletId !== null && read.walletId !== mine.walletId
    } catch (err) {
      moved = err instanceof ReceiptWalletNotActive
    }
    if (mine !== run) {
      throw new RunOver()
    }
    if (moved && !mine.moved) {
      begin('moved')
      throw new RunOver()
    }
    if (moved || !read) {
      return null
    }
    mine.walletId = read.walletId
    return { answer: read.answer }
  }

  async function readList(mine: Run, hash: string): Promise<void> {
    const turn = ++mine.lists.asked
    const list = await answerTo(mine, sparkFindByPaymentHash(hash))
    if (list && turn > mine.lists.taken) {
      mine.lists.taken = turn
      mine.facts.list = list.answer
      weigh(mine)
    }
  }

  // The hash is all that is asked with. The device's own record of a payment the operators name is read by its id,
  // since the list can lack it or have failed.
  async function askOperators(mine: Run, hash: string): Promise<void> {
    const lookup = await answerTo(mine, sparkAskPaymentHash(hash))
    if (!lookup) {
      return
    }
    mine.facts.lookup = lookup.answer
    weigh(mine)
    const shared = lookup.answer.filter(p => p.htlc === 'shared')
    await Promise.all(
      shared.map(async ({ id }) => {
        const found = (await answerTo(mine, sparkReadPaymentOfHash(id, hash)))?.answer
        if (found) {
          mine.facts.found = [...mine.facts.found.filter(p => p.id !== found.id), found]
          weigh(mine)
        }
      }),
    )
  }

  async function readAll(mine: Run): Promise<void> {
    try {
      await connectActiveSpark()
    } catch (err) {
      if (mine === run) {
        mine.unconnected = true
        mine.facts.connected = false
        // A connect that a newer one replaced is no failure, and the newer one starts the run again.
        if ((err as Error | null)?.name !== 'SparkConnectSuperseded') {
          finish(mine)
        }
      }
      return
    }
    if (mine !== run) {
      return
    }
    mine.facts.connected = true
    const paper = await answerTo(mine, sparkReadReceiptInvoice(invoice))
    if (paper) {
      mine.facts.invoice = paper.answer ?? 'unreadable'
    }
    const read = mine.facts.invoice
    if (typeof read === 'string' || !read.mainnet) {
      finish(mine)
      return
    }
    const verdict = verdictOf(mine.facts)
    if (verdict.state === 'mismatch') {
      // The paper alone says it, so the wallet's list only adds to it.
      mine.verdict = verdict
      draw(mine)
    }
    await answerWithin(readList(mine, read.paymentHash).then(() => true), RECEIPT_LIST_WAIT_MS)
    if (mine === run && needsLookup(mine.facts)) {
      await askOperators(mine, read.paymentHash)
    }
    if (mine === run) {
      finish(mine)
    }
  }

  // `fresh` clears the screen, and so does `moved`. `kept` goes on from what the run before learned of the same
  // wallet, with the screen as it is, so an answer that does not come this time never takes one away.
  function begin(how: 'fresh' | 'moved' | 'kept'): void {
    const before = run
    const kept = how === 'kept' ? before : null
    const mine: Run = {
      facts: kept
        ? { ...kept.facts }
        : { connected: false, preimage, invoice: 'unanswered', list: null, lookup: null, found: [] },
      walletId: kept?.walletId ?? null,
      wallet: kept?.wallet ?? null,
      named: kept?.named ?? false,
      verdict: kept?.verdict ?? null,
      told: kept?.told ?? false,
      reading: true,
      unconnected: false,
      moved: how === 'moved' || (kept?.moved ?? false),
      lists: { asked: 0, taken: 0 },
    }
    run = mine
    // A run that starts again before the screen spoke stays under the limit it had.
    if (how === 'fresh' || before?.told) {
      clearTimeout(limit)
      limit = setTimeout(() => run && tell(run), RECEIPT_WAIT_MS)
    }
    if (!kept) {
      hush()
      draw(mine)
    }
    const speak = (): void => {
      if (mine === run) {
        mine.named = true
        draw(mine)
      }
    }
    const naming = activeWalletName().then(wallet => {
      mine.wallet = wallet
      speak()
    })
    const giveUp = (): void => {
      if (!mine.named) {
        speak()
      }
    }
    answerWithin(naming, RECEIPT_LIST_WAIT_MS).then(giveUp, giveUp)
    readAll(mine).catch(quiet)
  }

  begin('fresh')

  const offs = [
    onActiveWalletChanged(() => begin('fresh')),
    onSparkConnected(() => {
      if (run?.unconnected) {
        begin('kept')
      } else if (ear) {
        // The one it hears on is gone with the connection it was put on.
        listen()
      }
    }),
  ]
  let away = false
  const app = AppState.addEventListener('change', state => {
    if (state === 'background') {
      away = true
    } else if (state === 'active' && away) {
      away = false
      if (run?.told && isOpen(run.verdict)) {
        begin('kept')
      }
    }
  })

  return {
    retry: () => begin('fresh'),
    stop: () => {
      run = null
      clearTimeout(limit)
      hush()
      offs.forEach(off => off())
      app.remove()
    },
  }
}

const READING: ReceiptCheck = { verdict: null, walletId: null, walletName: null, settled: false }

/**
 * Whether the payment of a receipt reached the open wallet, read when the screen opens and again when the wallet
 * changes, when a connection comes up late, on `retry`, and on the return from the background while the answer is
 * one that can still change. While it can, each sync and each receive reads the wallet's list again.
 */
export function useReceiptCheck(invoice: string, preimage: string): ReceiptCheck & { retry: () => void } {
  const [check, setCheck] = useState(READING)
  const running = useRef<ReturnType<typeof startCheck> | null>(null)
  useEffect(() => {
    const started = startCheck({ invoice, preimage }, setCheck)
    running.current = started
    return started.stop
  }, [invoice, preimage])
  const retry = useCallback(() => running.current?.retry(), [])
  return { ...check, retry }
}
