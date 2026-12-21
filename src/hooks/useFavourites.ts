import { useCallback, useEffect, useRef, useState } from 'react'
import { useFocusEffect } from '@react-navigation/native'
import { onSparkConnected, sparkNotesWalletId } from '../wallet/spark'
import { onActiveWalletChanged } from '../wallet/wallet'
import { contactRecordsEra, readContactRecords, setFavourites, type ContactRecords } from '../wallet/contactRecords'
import { reorderedFavourites, withoutFavourite } from '../wallet/favourites'

// `none` covers a read in flight, one that failed, the decoy session and a switch in flight alike: each
// draws no favourites and writes nothing, since none of them says what this wallet keeps.
export type FavouritesRead =
  | { status: 'none' }
  // `records` as read, for the tiles' photos; `ids` follows the writes made here since.
  | { status: 'ready'; walletId: string; era: number; ids: readonly string[]; records: ContactRecords }

const NONE: FavouritesRead = { status: 'none' }

export type Favourites = {
  read: FavouritesRead
  // Both write the whole list for the wallet that was read, and land only for that wallet.
  reorder: (drawn: readonly string[]) => void
  remove: (id: string) => void
}

// The favourites this device keeps for the wallet in use, read on each focus, since Contatos changes
// them, and on each connection. A wallet switch clears them at once, as useContacts does with the list.
export function useFavourites(): Favourites {
  const [read, setRead] = useState<FavouritesRead>(NONE)
  const latest = useRef(0)
  const switching = useRef(false)

  const load = useCallback(async (): Promise<void> => {
    if (switching.current) {
      return
    }
    const mine = ++latest.current
    try {
      const walletId = await sparkNotesWalletId()
      if (walletId === null) {
        throw new Error('no wallet whose records may be read')
      }
      const era = contactRecordsEra(walletId)
      const records = await readContactRecords(walletId)
      if (mine === latest.current) {
        setRead({ status: 'ready', walletId, era, ids: records.favourites, records })
      }
    } catch {
      if (mine === latest.current) {
        setRead(NONE)
      }
    }
  }, [])

  useFocusEffect(
    useCallback(() => {
      load()
    }, [load]),
  )

  useEffect(
    () =>
      onSparkConnected(() => {
        switching.current = false
        load()
      }),
    [load],
  )

  useEffect(
    () =>
      onActiveWalletChanged(() => {
        latest.current += 1
        switching.current = true
        setRead(NONE)
      }),
    [],
  )

  // The list as last written, so a second change made before the first write lands starts from it.
  const current = useRef<FavouritesRead>(NONE)
  current.current = read

  const write = useCallback(
    (next: (ids: readonly string[]) => string[]) => {
      const held = current.current
      if (held.status !== 'ready') {
        return
      }
      const changed: FavouritesRead = { ...held, ids: next(held.ids) }
      current.current = changed
      setRead(changed)
      // A failed write reads the file again, which puts every tile back where the file still has it.
      setFavourites(held.walletId, changed.ids, held.era).catch(() => load())
    },
    [load],
  )

  const reorder = useCallback(
    (drawn: readonly string[]) => write(ids => reorderedFavourites(ids, drawn)),
    [write],
  )
  const remove = useCallback((id: string) => write(ids => withoutFavourite(ids, id)), [write])

  return { read, reorder, remove }
}
