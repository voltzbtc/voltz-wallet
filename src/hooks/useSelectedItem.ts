import { useCallback, useRef, useState } from 'react'
import type { HistoryItem } from '../wallet/payment'

// Where the chosen payment stands in the list. `left` had its row and lost it, past a page or out of a
// window, and `elsewhere` came from a link and has had none.
export type Standing = 'listed' | 'left' | 'elsewhere'

type Choice = [
  chosen: HistoryItem | null,
  choose: (item: HistoryItem | null) => void,
  follow: (read: Promise<HistoryItem | null>) => void,
  standing: Standing | null,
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
  // Whether the choice has had a row, which what a link found has only once the list holds it.
  const hadRow = useRef(false)
  // Moves with the write itself and not with the render after it, since an answer can come in between.
  const writes = useRef(0)

  const write = useCallback((item: HistoryItem | null, fromRow: boolean) => {
    writes.current += 1
    last.current = item
    hadRow.current = fromRow
    setId(item?.id ?? null)
  }, [])

  const choose = useCallback((item: HistoryItem | null) => write(item, true), [write])

  const follow = useCallback(
    (read: Promise<HistoryItem | null>) => {
      const mine = ++writes.current
      read.then(
        found => {
          if (found && mine === writes.current) {
            write(found, false)
          }
        },
        () => undefined,
      )
    },
    [write],
  )

  if (id === null) {
    return [null, choose, follow, null]
  }
  const row = items?.find(item => item.id === id)
  last.current = row ?? last.current
  hadRow.current = hadRow.current || row !== undefined
  return [last.current, choose, follow, row ? 'listed' : hadRow.current ? 'left' : 'elsewhere']
}
