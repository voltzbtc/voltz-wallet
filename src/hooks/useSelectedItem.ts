import { useCallback, useRef, useState } from 'react'
import type { HistoryItem } from '../wallet/payment'

type Choice = [
  chosen: HistoryItem | null,
  choose: (item: HistoryItem | null) => void,
  follow: (read: Promise<HistoryItem | null>) => void,
]

// The one holder of the payment an open detail shows, whether a row or a link inside the detail chose
// it. It reads as a live row of `items`, so one settling under the detail changes in it. A row that
// leaves `items`, past a page or out of a window, leaves its last copy rather than closing the detail
// under the reader, and so does a link to a payment `items` never held.
//
// `follow` takes the read behind a link, and its payment becomes the choice only if nothing wrote the
// choice since the link was pressed: another row, another link, or a close, a switch or anything else
// that cleared it. A read that fails or finds nothing leaves the choice as it is.
export function useSelectedItem(items: readonly HistoryItem[] | null): Choice {
  const [id, setId] = useState<string | null>(null)
  const last = useRef<HistoryItem | null>(null)
  // Moves with the write itself and not with the render after it, since an answer can come in between.
  const writes = useRef(0)

  const choose = useCallback((item: HistoryItem | null) => {
    writes.current += 1
    last.current = item
    setId(item?.id ?? null)
  }, [])

  const follow = useCallback(
    (read: Promise<HistoryItem | null>) => {
      const mine = ++writes.current
      read.then(
        found => {
          if (found && mine === writes.current) {
            choose(found)
          }
        },
        () => undefined,
      )
    },
    [choose],
  )

  if (id === null) {
    return [null, choose, follow]
  }
  last.current = items?.find(item => item.id === id) ?? last.current
  return [last.current, choose, follow]
}
