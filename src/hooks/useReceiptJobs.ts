import { useCallback, useEffect, useRef, useState } from 'react'
import { canPrint, type PrintAnswer } from '../wallet/receiptOut'

// What a receipt's buttons say once a job ends. `sent` is the printer side saying it is done, never that
// paper came out, `unavailable` is the owner's own printer out of reach, and `notMade` is a receipt that
// could not be drawn, written or handed over.
export type ReceiptLine = 'sent' | 'notPrinted' | 'noAnswer' | 'unavailable' | 'notMade'

const PRINT_LINE: Record<PrintAnswer | 'unavailable', ReceiptLine | null> = {
  completed: 'sent',
  // The person ended these or left them behind, which takes no word from the app.
  saved: null,
  cancelled: null,
  unsent: null,
  failed: 'notPrinted',
  // A blocked job is not over and can still print, so the paper is looked at first.
  blocked: 'noAnswer',
  noAnswer: 'noAnswer',
  unavailable: 'unavailable',
}

export function printLine(answer: PrintAnswer | 'unavailable'): ReceiptLine | null {
  return PRINT_LINE[answer]
}

// One way out of a receipt. `live` says whether it is still the one asked for, and is read before anything
// opens over the app. A job that rejects ends as `notMade`.
export type ReceiptJob = (live: () => boolean) => Promise<ReceiptLine | null>

export type ReceiptJobs<Share extends string> = {
  // The share under way, a print aside.
  sharing: Share | null
  printing: boolean
  line: ReceiptLine | null
  share: (kind: Share, job: ReceiptJob) => Promise<void>
  print: (job: ReceiptJob) => Promise<void>
  // Leaves the jobs under way with nothing more to say and nothing more to open.
  drop: () => void
  // The same for a new receipt, whose print does not wait for the last one's.
  startOver: () => void
}

/**
 * The jobs of the one receipt on screen, and the line the last of them left. The latest action owns the
 * line, so an answer that comes after another action, or after the receipt is gone, is dropped.
 *
 * A print can take a while to answer, since the app hears of the printer long after the print screen
 * closed. A share does not wait for it, but another print does, or one press more would leave two copies.
 * Nothing here starts a job by itself, or again.
 */
export function useReceiptJobs<Share extends string>(): ReceiptJobs<Share> {
  const [sharing, setSharing] = useState<Share | null>(null)
  const [printing, setPrinting] = useState(false)
  const [line, setLine] = useState<ReceiptLine | null>(null)
  const alive = useRef(true)
  // Written with the state, so a second press in the same frame reads the first.
  const sharingNow = useRef(false)
  const printNow = useRef<object | null>(null)
  const seq = useRef(0)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const drop = useCallback(() => {
    seq.current += 1
    sharingNow.current = false
    setSharing(null)
    setLine(null)
  }, [])

  const startOver = useCallback(() => {
    drop()
    printNow.current = null
    setPrinting(false)
  }, [drop])

  const run = useCallback(
    async (job: ReceiptJob, ended: () => void): Promise<void> => {
      const mine = seq.current
      const live = (): boolean => alive.current && mine === seq.current
      let said: ReceiptLine | null
      try {
        said = await job(live)
      } catch (err) {
        // Only the kind of failure is logged, since the platform's message can carry the file's path.
        console.warn(`receipt not handed over: ${(err as Error | null)?.name ?? 'unknown'}`)
        said = 'notMade'
      }
      ended()
      if (live()) {
        drop()
        setLine(said)
      }
    },
    [drop],
  )

  const share = useCallback(
    async (kind: Share, job: ReceiptJob): Promise<void> => {
      if (sharingNow.current) {
        return
      }
      drop()
      sharingNow.current = true
      setSharing(kind)
      await run(job, () => undefined)
    },
    [drop, run],
  )

  const print = useCallback(
    async (job: ReceiptJob): Promise<void> => {
      if (sharingNow.current || printNow.current !== null) {
        return
      }
      drop()
      const mine = {}
      printNow.current = mine
      setPrinting(true)
      await run(job, () => {
        if (printNow.current === mine) {
          printNow.current = null
          setPrinting(false)
        }
      })
    },
    [drop, run],
  )

  return { sharing, printing, line, share, print, drop, startOver }
}

// Whether the phone has a print screen, without which no Print is drawn. Read each time a receipt can be
// printed, which `asked` says, so one read that failed does not keep Print away for as long as the screen
// lives. False until the first answer.
export function useCanPrint(asked: boolean): boolean {
  const [can, setCan] = useState(false)
  useEffect(() => {
    if (!asked) {
      return
    }
    let current = true
    canPrint().then(answer => {
      if (current) {
        setCan(answer)
      }
    })
    return () => {
      current = false
    }
  }, [asked])
  return can
}
