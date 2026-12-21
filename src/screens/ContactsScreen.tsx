import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Clipboard from '@react-native-clipboard/clipboard'
import { FlatList, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTranslation } from 'react-i18next'
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { Skeleton } from '../components/Skeleton'
import {
  onSparkConnected,
  sparkInspectDestination,
  sparkListContacts,
  sparkAddContact,
  sparkSubscribeToPayments,
  sparkSyncState,
  sparkUpdateContact,
  sparkDeleteContact,
  sparkNotesWalletId,
  sparkReadSparkAddress,
  sparkListHistory,
  type BalanceSync,
  type SparkContact,
} from '../wallet/spark'
import { contactKey } from '../wallet/history'
import {
  contactRecordsEra,
  forgetContactRecord,
  readContactRecords,
  setContactSort,
  setContactSparkAddress,
  setFavourites,
  sparkAddressIn,
  staleEntryIn,
  type ContactRecords,
} from '../wallet/contactRecords'
import {
  LETTER_BAR_FROM,
  byName,
  byRecent,
  contactIndex,
  lastPaidByAddress,
  nearestSection,
  searchContacts,
  type ContactSort,
} from '../wallet/contactBook'
import {
  contactAddressOf,
  couldBeWholeAddress,
  isLightningAddress,
  verifyLightningAddress,
  type AddressCheck,
} from '../wallet/lnaddress'
import { useSyncRefresh } from '../hooks/useSyncRefresh'
import { AddRow } from '../components/AddRow'
import { Card } from '../components/Card'
import { ConfirmBody, type ConfirmRequest } from '../components/ConfirmSheet'
import { GradientButton } from '../components/GradientButton'
import { TabIcon } from '../components/TabIcon'
import { ContactAvatar } from '../components/ContactAvatar'
import { ContactBookRow } from '../components/ContactBookRow'
import { LetterBar } from '../components/LetterBar'
import { MenuRow } from '../components/MenuRow'
import { SearchField } from '../components/SearchField'
import { SortControl } from '../components/SortControl'
import { useAccent } from '../wallet/dollarMode'
import type { RootStackParamList } from '../navigation/RootNavigator'
import { dividerBottom, font, radius, space } from '../theme'
import { Screen } from '../components/Screen'
import { Txt } from '../components/Txt'
import { Touch } from '../components/Touch'
import { Sheet, SheetBody } from '../components/Sheet'
import { EmptyState } from '../components/EmptyState'
import { Field } from '../components/Field'
import { ErrorBox } from '../components/ErrorBox'
import { makeStyles, useColors } from '../hooks/useTheme'

type Nav = NativeStackNavigationProp<RootStackParamList, 'Contacts'>

// A read that failed is its own state, never an empty list, so "No contacts yet" is only ever drawn
// from a read that answered with nothing, on a connection that has heard from the network. Contacts
// arrive by sync, so before that an empty list says nothing about the wallet.
type ListState =
  | { status: 'loading' }
  | { status: 'ready'; contacts: SparkContact[]; sync: BalanceSync }
  | { status: 'failed' }

// The device's own records of the contacts, read beside the list. Only `ready` lets the Spark field show
// or be written: a read that failed or named no wallet is not an empty record, so the field stays away
// rather than show a contact as having no Spark address, and a save never writes over what it could not
// read.
type RecordsState =
  | { status: 'loading' }
  | { status: 'ready'; walletId: string; era: number; records: ContactRecords }
  | { status: 'failed' }

// The newest time each address was paid, read only for the recent order. A read that failed is not a
// list of people never paid, so the order is not drawn from it.
type RecentState = { status: 'idle' | 'loading' | 'failed' } | { status: 'ready'; paid: Map<string, number> }

// A row of the list: a letter heading inside the card, or a contact.
type BookRow = { kind: 'letter'; key: string; letter: string } | { kind: 'contact'; key: string; contact: SparkContact }

// The read of the Spark field's text, kept with the text it answered, so an answer for older text is
// never taken for the text on screen.
type SparkCheck = { text: string; read: 'pending' | 'ok' | 'wrong' | 'unread'; address?: string }

// Why a contact's address is not saved. A BIP-353 name is refused in the words Send uses, and none
// says the name is not there, since its DNS proof may have met a network that is down.
const CHECK_KEY: Record<Exclude<AddressCheck, 'ok'>, string> = {
  wrong: 'contacts.addressNotFound',
  unreachable: 'contacts.addressUnreachable',
  offerOnly: 'send.nameOffersOnly',
  nameUnpayable: 'send.nameUnpayable',
  unverified: 'send.nameUnverified',
  timedOut: 'send.nameTimedOut',
}

// Doubles as a picker for Send, where `pick` fills the destination instead of opening the editor.
export function ContactsScreen(): React.JSX.Element {
  const styles = useStyles()
  const colors = useColors()
  const { t, i18n } = useTranslation()
  const { accent } = useAccent()
  const navigation = useNavigation<Nav>()
  const picking = useRoute<RouteProp<RootStackParamList, 'Contacts'>>().params?.pick === true

  const insets = useSafeAreaInsets()
  const [list, setList] = useState<ListState>({ status: 'loading' })
  const [records, setRecords] = useState<RecordsState>({ status: 'loading' })
  const [recent, setRecent] = useState<RecentState>({ status: 'idle' })
  const [query, setQuery] = useState('')
  // A sort picked on this screen, for the wallet it was picked in, until the records read it back.
  const [picked, setPicked] = useState<{ walletId: string | null; sort: ContactSort } | null>(null)
  // The contact whose hold sheet is open.
  const [holding, setHolding] = useState<SparkContact | null>(null)
  const listRef = useRef<FlatList<BookRow>>(null)
  // Null closes the sheet, a contact edits it, and 'new' adds one.
  const [editing, setEditing] = useState<SparkContact | 'new' | null>(null)
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [addressFocused, setAddressFocused] = useState(false)
  const [sparkText, setSparkText] = useState('')
  const [sparkCheck, setSparkCheck] = useState<SparkCheck>({ text: '', read: 'ok' })
  const [sparkFocused, setSparkFocused] = useState(false)
  const sparkTurn = useRef(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState<ConfirmRequest | null>(null)
  // The number of the last save started, which closing the sheet moves on, so a check that answers
  // after the close says nothing to a sheet that has gone.
  const saveTurn = useRef(0)

  // The number of the last read started, the only one whose answer lands. Focus, a save, a removal
  // and Try again each start one, and an older read answering late would draw over a newer list.
  const latest = useRef(0)

  // The sort in use, read by `reload`, which is made once.
  const sortNow = useRef<ContactSort>('name')
  const recentTurn = useRef(0)

  // Reads what each address was last paid, for the recent order. Only the last read started lands.
  const readRecent = useCallback((background = false) => {
    const mine = ++recentTurn.current
    if (!background) {
      setRecent({ status: 'loading' })
    }
    sparkListHistory(RECENT_READ).then(
      items => mine === recentTurn.current && setRecent({ status: 'ready', paid: lastPaidByAddress(items) }),
      () => mine === recentTurn.current && setRecent(held => (background && held.status === 'ready' ? held : { status: 'failed' })),
    )
  }, [])

  // `background` is a read nobody asked for, which a failure must not take the list away for.
  const reload = useCallback((background = false) => {
    const mine = ++latest.current
    if (sortNow.current === 'recent') {
      readRecent(background)
    }
    // Taken before the read it qualifies, as a balance read does.
    const sync = sparkSyncState()
    sparkNotesWalletId()
      .then(async walletId => {
        if (walletId === null) {
          throw new Error('no wallet whose records may be read')
        }
        const era = contactRecordsEra(walletId)
        return { status: 'ready' as const, walletId, era, records: await readContactRecords(walletId) }
      })
      .then(
        read => mine === latest.current && setRecords(read),
        () => mine === latest.current && setRecords(held => (background && held.status === 'ready' ? held : { status: 'failed' })),
      )
    sparkListContacts().then(
      contacts => {
        if (mine === latest.current) {
          setList({ status: 'ready', contacts, sync })
        }
      },
      () => {
        // A list already on screen gives way too, since after a save or a removal it no longer
        // holds what was just changed.
        if (mine === latest.current) {
          setList(held => (background && held.status === 'ready' ? held : { status: 'failed' }))
        }
      },
    )
  }, [readRecent])

  useSyncRefresh(() => reload(true))

  const retry = (): void => {
    setList({ status: 'loading' })
    reload()
  }

  // The sort kept for this wallet on this device; nothing kept, or records not read, is the name order.
  const recordsWallet = records.status === 'ready' ? records.walletId : null
  const sort: ContactSort =
    picked !== null && picked.walletId === recordsWallet
      ? picked.sort
      : records.status === 'ready'
        ? (records.records.sort ?? 'name')
        : 'name'
  sortNow.current = sort

  // A recent order read back from the records, or kept from before, reads the payments it is drawn from.
  const recentIdle = sort === 'recent' && recent.status === 'idle'
  useEffect(() => {
    if (recentIdle) {
      readRecent()
    }
  }, [recentIdle, readRecent])

  function chooseSort(next: ContactSort) {
    if (next === sort) {
      return
    }
    setPicked({ walletId: recordsWallet, sort: next })
    if (next === 'recent') {
      readRecent()
    }
    // Records that were not read are never written over; the choice then lasts while the screen is open.
    if (records.status === 'ready') {
      setContactSort(records.walletId, next, records.era).catch(() => undefined)
    }
  }

  // Any SDK event reads the list again, since a contact saved on another device lands on a sync that
  // nothing else announces. Subscribing at focus can run before the SDK connects, and a new connection
  // drops the old listener, so it attaches on connect.
  useFocusEffect(
    useCallback(() => {
      reload()
      let alive = true
      let off: (() => void) | null = null
      let attaches = 0
      const offConnected = onSparkConnected(() => {
        const mine = ++attaches
        off?.()
        off = null
        sparkSubscribeToPayments(() => reload(true))
          .then(next => {
            if (alive && mine === attaches) {
              off = next
            } else {
              next()
            }
          })
          .catch(() => undefined)
      })
      return () => {
        alive = false
        offConnected()
        off?.()
      }
    }, [reload]),
  )

  function openAdd() {
    setError(null)
    setEditing('new')
    setName('')
    setAddress('')
    setAddressFocused(false)
    putSpark('', null)
  }

  function openEdit(c: SparkContact) {
    setError(null)
    setEditing(c)
    setName(c.name)
    setAddress(c.address)
    setAddressFocused(false)
    const kept = storedSpark(c)
    putSpark(kept, kept)
  }

  // What the device keeps as the contact's Spark address, empty for none.
  function storedSpark(c: SparkContact | 'new'): string {
    return c !== 'new' && records.status === 'ready' ? (sparkAddressIn(records.records, c.id, c.address) ?? '') : ''
  }

  // Sets the field and reads it. `known` is a value already admitted, which needs no read.
  function putSpark(text: string, known: string | null) {
    const mine = ++sparkTurn.current
    setSparkText(text)
    const trimmed = text.trim()
    if (trimmed.length === 0 || known !== null) {
      setSparkCheck({ text, read: 'ok', address: trimmed || undefined })
      return
    }
    setSparkCheck({ text, read: 'pending' })
    sparkReadSparkAddress(trimmed).then(
      answer => {
        if (mine === sparkTurn.current) {
          setSparkCheck(
            answer.status === 'ok' ? { text, read: 'ok', address: answer.address } : { text, read: answer.status },
          )
        }
      },
      () => mine === sparkTurn.current && setSparkCheck({ text, read: 'unread' }),
    )
  }

  // A paste reaches the field through here, since pasting into a controlled field fires no change.
  async function pasteSpark() {
    const text = (await Clipboard.getString()).trim()
    // An empty read is what iOS answers while asking about the paste, and is nothing to do.
    if (text.length > 0) {
      putSpark(text, null)
    }
  }

  function tapContact(c: SparkContact) {
    if (picking) {
      // Send is underneath, so going back to it keeps what is under it as the place a send ends up.
      navigation.popTo('Send', { destination: c.address, contactName: c.name, contactId: c.id, picked: Date.now() })
      return
    }
    openEdit(c)
  }

  const favourites = records.status === 'ready' ? records.records.favourites : []
  const isFavourite = (c: SparkContact) => favourites.includes(c.id)

  function openHold(c: SparkContact) {
    setError(null)
    setAsking(null)
    setHolding(c)
  }

  function closeHold() {
    setHolding(null)
    setAsking(null)
  }

  // Taking a contact out of the favourites keeps the contact; only the records' list changes.
  async function toggleFavourite(c: SparkContact) {
    if (records.status !== 'ready' || busy) {
      return
    }
    const next = isFavourite(c) ? favourites.filter(id => id !== c.id) : [...favourites, c.id]
    setBusy(true)
    setError(null)
    try {
      await setFavourites(records.walletId, next, records.era)
      setRecords(held =>
        held.status === 'ready' && held.walletId === records.walletId
          ? { ...held, records: { ...held.records, favourites: next } }
          : held,
      )
      setHolding(null)
    } catch {
      setError(t('contacts.saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  // The same sheet goes from the hold to the editor, rather than one sheet closing as another opens.
  function editHeld(c: SparkContact) {
    setHolding(null)
    openEdit(c)
  }

  const unique = list.status === 'ready' ? searchContacts(list.contacts, '') : []
  const searching = query.trim().length > 0
  const shown = searching ? searchContacts(unique, query) : unique
  const index = useMemo(() => contactIndex(i18n.language), [i18n.language])
  const sparkOf = (c: SparkContact): string[] => {
    const kept = records.status === 'ready' ? sparkAddressIn(records.records, c.id, c.address) : null
    return kept ? [c.address, kept] : [c.address]
  }
  // The letters show only in the name order, over a list long enough to need them, and never while
  // searching, so the order the letters promise is the order drawn.
  const barShown = sort === 'name' && !searching && index.letters !== null && unique.length >= LETTER_BAR_FROM
  const waitingRecent = sort === 'recent' && recent.status !== 'ready'
  const rows: BookRow[] = waitingRecent
    ? []
    : sort === 'recent' && recent.status === 'ready'
      ? byRecent(shown, recent.paid, i18n.language, sparkOf).map(c => ({ kind: 'contact', key: c.id, contact: c }))
      : byName(shown, i18n.language).flatMap(section => [
          ...(barShown ? [{ kind: 'letter' as const, key: `letter:${section.letter}`, letter: section.letter }] : []),
          ...section.contacts.map(c => ({ kind: 'contact' as const, key: c.id, contact: c })),
        ])

  // A letter with nobody under it goes to the nearest one that has somebody.
  function jumpTo(at: number) {
    if (!index.letters) {
      return
    }
    const present = new Set(rows.flatMap(row => (row.kind === 'letter' ? [row.letter] : [])))
    const letter = nearestSection(index.letters, present, at)
    const target = rows.findIndex(row => row.kind === 'letter' && row.letter === letter)
    if (target >= 0) {
      listRef.current?.scrollToIndex({ index: target, animated: false, viewPosition: 0 })
    }
  }

  // The line and the way out are one block in the middle of the screen, rather than a line and a row
  // that keeps the list's left edge.
  const noContacts = list.status === 'ready' && list.contacts.length === 0 && list.sync !== 'waiting'
  const addRow = <AddRow label={t('contacts.add')} onPress={openAdd} style={styles.add} />
  const trimmedName = name.trim()
  const trimmedAddr = address.trim()
  // What the contact keeps: a lightning address, or a BIP-353 name as typed, so a record that changes is
  // followed at the next send rather than an address it once resolved to.
  const savedAddr = contactAddressOf(address)
  const addressValid = isLightningAddress(savedAddr)
  // A contact that exists offers Save only once the name or address differs from what it holds, compared
  // as a save would write them; a new one has nothing to differ from.
  // The Spark field only exists over records that were read, so a save never writes over records it
  // could not read.
  const sparkShown = records.status === 'ready'
  const sparkCurrent = sparkCheck.text === sparkText ? sparkCheck : { text: sparkText, read: 'pending' as const }
  // What a save would keep, or null while the text is not an admitted address.
  const sparkSaved = sparkText.trim().length === 0 ? '' : sparkCurrent.read === 'ok' ? (sparkCurrent.address ?? null) : null
  const sparkChanged = sparkShown && editing !== null && sparkSaved !== storedSpark(editing)
  const changed =
    editing === 'new' ||
    (editing !== null &&
      (trimmedName !== editing.name.trim() || savedAddr !== contactAddressOf(editing.address) || sparkChanged))
  const valid = trimmedName.length > 0 && addressValid && changed && (!sparkShown || sparkSaved !== null)
  // Judged as the address is, once the field is left, and at once for a paste, which arrives whole.
  const sparkWrong = sparkCurrent.read === 'wrong' && !sparkFocused
  // An address under the keyboard is unfinished rather than wrong, so it is judged once the field is
  // left or once the text is as long as a whole address gets.
  const addressWrong =
    trimmedAddr.length > 0 &&
    !addressValid &&
    (!addressFocused || couldBeWholeAddress(trimmedAddr))

  function closeSheet() {
    saveTurn.current += 1
    setBusy(false)
    setEditing(null)
  }

  async function save() {
    if (!valid || busy || !editing) {
      return
    }
    const mine = ++saveTurn.current
    setBusy(true)
    setError(null)
    try {
      // A new name on the same address has nothing to check, and that address needs no network.
      if (editing === 'new' || contactKey(editing.address) !== contactKey(savedAddr)) {
        const check = await verifyLightningAddress(trimmedAddr, sparkInspectDestination)
        if (mine !== saveTurn.current) {
          return
        }
        if (check !== 'ok') {
          setError(t(CHECK_KEY[check]))
          return
        }
      }
      let saved: SparkContact
      if (editing === 'new') {
        saved = await sparkAddContact(trimmedName, savedAddr)
      } else {
        await sparkUpdateContact(editing.id, trimmedName, savedAddr)
        saved = { ...editing, name: trimmedName, address: savedAddr }
      }
      // The entry is bound to the Lightning address, so a new address writes it again, and one kept
      // beside an address the contact no longer has goes.
      const rebind =
        editing !== 'new' &&
        records.status === 'ready' &&
        (contactKey(savedAddr) !== contactKey(editing.address) || staleEntryIn(records.records, editing.id, editing.address))
      if (sparkShown && sparkSaved !== null && (sparkSaved !== storedSpark(editing) || rebind)) {
        try {
          await setContactSparkAddress(records.walletId, saved.id, savedAddr, sparkSaved || null, records.era)
        } catch (err) {
          // The contact itself is saved, so a second tap edits it rather than adding it again.
          if (mine === saveTurn.current) {
            setEditing(saved)
          }
          throw err
        }
      }
      if (mine === saveTurn.current) {
        setEditing(null)
      }
      reload()
    } catch {
      // The sheet stays open with what was typed, so the same tap can try again.
      if (mine === saveTurn.current) {
        setError(t('contacts.saveFailed'))
      }
    } finally {
      if (mine === saveTurn.current) {
        setBusy(false)
      }
    }
  }

  // Asked first, naming the contact, since a removal cannot be undone. From the editor the button sits
  // under Save; from the hold it is the last item.
  function confirmRemove(c: SparkContact | 'new' | null = editing) {
    if (c === 'new' || !c || busy) {
      return
    }
    setAsking({
      title: t('contacts.removeTitle', { name: c.name }),
      body: t('contacts.removeBody'),
      confirm: t('contacts.removeConfirm'),
      cancel: t('common.cancel'),
      danger: true,
      onConfirm: () => remove(c),
    })
  }

  async function remove(c: SparkContact) {
    if (busy) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      await sparkDeleteContact(c.id)
      if (records.status === 'ready') {
        // The contact is gone either way, and an entry left by a write that failed is keyed by an id the
        // SDK never hands out again, so it reaches no one.
        await forgetContactRecord(records.walletId, c.id, records.era).catch(() => undefined)
      }
      setEditing(null)
      setHolding(null)
      reload()
    } catch {
      setError(t('contacts.removeFailed'))
    } finally {
      setBusy(false)
    }
  }

  // Search and sort come with a list to search and sort, so a read that failed or found nobody shows
  // neither.
  const hasBook = unique.length > 0
  const skeleton = (
    <Card padding="none" style={styles.card}>
      {[0, 1, 2].map(i => (
        // The ready row and its lines, the name on the body line and the address on the
        // caption line, so the list does not jump when the contacts arrive.
        <View key={i} style={[styles.row, i < 2 && styles.rowDivided]}>
          <Skeleton width={AVATAR} height={AVATAR} borderRadius={radius.full} />
          <View style={styles.rowText}>
            <Skeleton width={130} height={font.leading.base} />
            <Skeleton width={190} height={font.leading.sm} />
          </View>
        </View>
      ))}
    </Card>
  )
  return (
    <Screen contentStyle={styles.listHost}>
      {hasBook && <SearchField value={query} onChangeText={setQuery} label={t('contacts.search')} />}
      {hasBook && <SortControl value={sort} onChange={chooseSort} />}
      <View style={styles.listArea}>
      <FlatList
        ref={listRef}
        data={rows}
        keyExtractor={row => row.key}
        onScrollToIndexFailed={info => {
          // A heading not yet laid out: go near it by the average row, then once more to it.
          listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false })
          setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, animated: false, viewPosition: 0 }), 50)
        }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.list,
          hasBook && styles.listUnderSearch,
          { paddingBottom: space.xl + insets.bottom },
          noContacts && styles.listEmpty,
        ]}
        ListFooterComponent={noContacts || searching ? null : addRow}
        ListEmptyComponent={
          hasBook && sort === 'recent' && recent.status === 'failed' ? (
            // Without the payments the order would put people never paid first, which is not so.
            <View>
              <ErrorBox message={t('history.loadFailed')} style={styles.error} />
              <GradientButton label={t('common.retry')} variant="secondary" onPress={() => readRecent()} />
            </View>
          ) : hasBook && waitingRecent ? (
            skeleton
          ) : hasBook ? (
            <EmptyState message={t('contacts.noMatch')} />
          ) : list.status === 'failed' ? (
            <View>
              <ErrorBox message={t('contacts.loadFailed')} style={styles.error} />
              <GradientButton label={t('common.retry')} variant="secondary" onPress={retry} />
            </View>
          ) : list.status === 'ready' && list.sync === 'synced' ? (
            // Only a read that answered with nothing reaches here, so the line is a fact about the wallet.
            <EmptyState message={t('contacts.empty')} action={addRow} />
          ) : list.status === 'ready' && list.sync === 'stale' ? (
            // The wait for a sync ran out, and contacts from another device may still be on their way.
            <EmptyState message={t('home.notUpdated')} action={addRow} />
          ) : (
            skeleton
          )
        }
        renderItem={({ item, index: at }) => {
          // The rows are list items, so the one card is drawn by the first and last row's corners, as
          // in History, with the letter headings inside it.
          const edges = [styles.cardRow, at === 0 && styles.cardFirst, at === rows.length - 1 && styles.cardLast]
          if (item.kind === 'letter') {
            return (
              <View style={[styles.letter, edges]} accessibilityRole="header">
                <Txt role="caption" tone="muted">
                  {item.letter}
                </Txt>
              </View>
            )
          }
          const next = rows[at + 1]
          return (
            <ContactBookRow
              name={item.contact.name}
              address={item.contact.address}
              favourite={isFavourite(item.contact)}
              onPress={() => tapContact(item.contact)}
              onLongPress={() => openHold(item.contact)}
              style={[edges, next !== undefined && next.kind === 'contact' && styles.rowDivided]}
            />
          )
        }}
      />
      {barShown && index.letters && <LetterBar letters={index.letters} onLetter={jumpTo} style={styles.bar} />}
      </View>

      <Sheet
        visible={editing !== null || holding !== null}
        onClose={asking ? () => setAsking(null) : holding ? closeHold : closeSheet}
        closeLabel={asking ? asking.cancel : t('contacts.close')}
        keyboard
        ownScroll>
        {asking ? (
          <ConfirmBody request={asking} onClose={() => setAsking(null)} />
        ) : holding ? (
          <SheetBody>
            <View style={styles.holdHead}>
              <ContactAvatar name={holding.name} />
              <View style={styles.rowText}>
                <View style={styles.holdName}>
                  <Txt role="bodyStrong">{holding.name}</Txt>
                  {isFavourite(holding) && <TabIcon name="star-filled" color={accent} size={14} />}
                </View>
                <Txt role="caption" tone="muted" lines={1}>
                  {holding.address}
                </Txt>
              </View>
            </View>
            <View>
              {records.status === 'ready' && (
                <MenuRow
                  icon={isFavourite(holding) ? 'star-filled' : 'star'}
                  label={isFavourite(holding) ? t('contacts.unfavourite') : t('contacts.favourite')}
                  onPress={() => toggleFavourite(holding)}
                  disabled={busy}
                  right={null}
                />
              )}
              <MenuRow icon="edit" label={t('contacts.edit')} onPress={() => editHeld(holding)} disabled={busy} right={null} />
              <MenuRow
                icon="trash"
                label={t('contacts.removeConfirm')}
                onPress={() => confirmRemove(holding)}
                disabled={busy}
                danger
                divider={false}
                right={null}
              />
            </View>
            <ErrorBox message={error} />
          </SheetBody>
        ) : (
          <SheetBody>
            <Txt role="subheading" wholeWords unspacedWraps>
              {editing === 'new' ? t('contacts.newTitle') : t('contacts.editTitle')}
            </Txt>
            <Field
              // The only free-text field in the app with no ceiling. A 300-character name is a list
              // row ten lines tall, because the row lets its text wrap rather than push.
              maxLength={40}
              value={name}
              onChangeText={setName}
              editable={!busy}
              placeholder={t('contacts.namePlaceholder')}
              accessibilityLabel={t('contacts.namePlaceholder')}
            />
            <Field
              value={address}
              onChangeText={setAddress}
              onFocus={() => setAddressFocused(true)}
              onBlur={() => setAddressFocused(false)}
              editable={!busy}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={t('contacts.addressPlaceholder')}
              accessibilityLabel={t('contacts.addressPlaceholder')}
              // Save stays hidden until the address parses, and the placeholder that names the format
              // is gone once typing starts, so this line is what says why. The hint holds the line
              // that an error takes over, so the sheet stays one height while Save comes and goes.
              hint={t('contacts.addressHint')}
              error={addressWrong ? t('contacts.invalidAddress') : undefined}
            />
            {sparkShown && (
              <Field
                label={t('contacts.sparkLabel')}
                value={sparkText}
                onChangeText={text => putSpark(text, null)}
                onFocus={() => setSparkFocused(true)}
                onBlur={() => setSparkFocused(false)}
                editable={!busy}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={t('contacts.sparkPlaceholder')}
                accessibilityLabel={t('contacts.sparkLabel')}
                hint={t('contacts.sparkHint')}
                error={sparkWrong ? t('contacts.sparkInvalid') : undefined}
                trailing={
                  sparkText.length > 0 ? (
                    <Touch onPress={() => putSpark('', null)} feedback="link" size={18} hitSlop={space.lg} label={t('send.clear')}>
                      <TabIcon name="close" color={colors.textSecondary} size={18} />
                    </Touch>
                  ) : (
                    <Touch onPress={pasteSpark} feedback="link" size={18} hitSlop={space.lg} label={t('send.paste')}>
                      <TabIcon name="paste" color={colors.textSecondary} size={18} />
                    </Touch>
                  )
                }
              />
            )}
            <ErrorBox message={error} />
            <GradientButton
              label={t('contacts.save')}
              onPress={save}
              disabled={!valid}
              loading={busy}
            />
            {editing !== 'new' && (
              <View style={styles.removeRow}>
                <GradientButton label={t('contacts.remove')} variant="danger" onPress={() => confirmRemove()} />
              </View>
            )}
          </SheetBody>
        )}
      </Sheet>
    </Screen>
  )
}

const AVATAR = 40

// How many of the newest payments the recent order reads. A contact paid only before them reads as never
// paid and follows by name.
const RECENT_READ = 200

const useStyles = makeStyles(colors => ({
  // The list scrolls itself, so it owns the bottom of the screen.
  listHost: { flex: 1, paddingBottom: 0 },
  listArea: { flex: 1 },
  list: { padding: space.xl },
  // The search and sort sit above, and the sort line leaves its own gap.
  listUnderSearch: { paddingTop: space.sm },
  bar: { top: 0, bottom: 0 },
  letter: { paddingTop: space.md, paddingBottom: space.xs, paddingHorizontal: space.lg },
  holdHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  holdName: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  // The empty state centred in the screen, as the screen's own center layout puts one.
  listEmpty: { flexGrow: 1, justifyContent: 'center' },
  card: { overflow: 'hidden' },
  // Laid across by the style, since a Touch is a column and would stack avatar, name and chevron.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.lg,
  },
  rowDivided: dividerBottom(colors),
  cardRow: {
    backgroundColor: colors.surface,
  },
  cardFirst: {
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderCurve: 'continuous',
  },
  cardLast: {
    borderBottomLeftRadius: radius.lg,
    borderBottomRightRadius: radius.lg,
    borderCurve: 'continuous',
  },
  rowText: { flex: 1, gap: space.xs },
  add: { marginTop: space.xs },
  // Pushed away from the save button on purpose. The sheet spaces everything at space.lg, and a
  // destructive action one gap from the primary one is a distance nobody chose. This is the only
  // place in the sheet that adds to it, which is what makes it read as separation rather than as
  // rhythm.
  removeRow: { marginTop: space.md },
  error: {
    marginBottom: space.md,
  },
}))
