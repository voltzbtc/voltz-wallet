import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, InteractionManager } from 'react-native'
import { openModalCount, useUnderLock } from '../components/UnderLock'
import { homeInFront } from '../navigation/homeInFront'
import { relockPending } from '../wallet/deeplink'
import { sparkSpendInFlight } from '../wallet/spark'
import { considerReview, noteAnnouncedReceive } from '../wallet/storeReview'

type NavRef = { isReady(): boolean; getRootState(): unknown }

// How long after the close the decision waits, once the interactions have ended. The card is never the
// direct result of a tap (Apple and Google both say so), and the close is the person's tap, so the ask
// comes a moment later, and only if the screen is still quiet then.
export const REVIEW_SETTLE_MS = 1_500

// The received overlay's two moments for the store's review card (storeReview.ts): `announced` when it
// shows a completed receive, `closed` once it is gone. The decision runs after the close, once the
// overlay's own Modal has unmounted, a leave from Receive has put Home in front and the interactions
// the tap started have ended, and it reads the moment again then.
export function useStoreReview(navRef: NavRef): {
  announced: (walletId: string | null) => void
  closed: () => void
} {
  const locked = useUnderLock()
  const lockedNow = useRef(locked)
  lockedNow.current = locked
  const [closes, setCloses] = useState(0)

  // The wallet is the one the receive's own subscription was made on, not whichever is connected now.
  const announced = useCallback((walletId: string | null) => noteAnnouncedReceive(walletId), [])
  const closed = useCallback(() => setCloses(n => n + 1), [])

  useEffect(() => {
    if (closes === 0) {
      return
    }
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const interactions = InteractionManager.runAfterInteractions(() => {
      timer = setTimeout(() => {
        if (cancelled) {
          return
        }
        considerReview(() => ({
          homeInFront: navRef.isReady() && homeInFront(navRef.getRootState() as Parameters<typeof homeInFront>[0]),
          locked: lockedNow.current,
          appActive: AppState.currentState === 'active',
          modalsOpen: openModalCount(),
          spendInFlight: sparkSpendInFlight(),
          relockPending: relockPending(),
        })).catch(() => undefined)
      }, REVIEW_SETTLE_MS)
    })
    return () => {
      cancelled = true
      interactions.cancel()
      clearTimeout(timer)
    }
  }, [closes, navRef])

  return { announced, closed }
}
