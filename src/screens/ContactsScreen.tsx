import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FlatList, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTranslation } from 'react-i18next'
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { Skeleton } from '../components/Skeleton'
import {
  onSparkConnected,
  sparkListContacts,
  sparkSubscribeToPayments,
  sparkSyncState,
  sparkDeleteContact,
  sparkNotesWalletId,
  sparkListHistory,
  type BalanceSync,
  type SparkContact,
} from '../wallet/spark'
import {
  contactPhotoIn,
  contactRecordsEra,
  forgetContactRecord,
  readContactRecords,
  setContactSort,
  setFavourites,
  sparkAddressIn,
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
import { Sheet, SheetBody } from '../components/Sheet'
import { EmptyState } from '../components/EmptyState'
import { ErrorBox } from '../components/ErrorBox'
import { makeStyles } from '../hooks/useTheme'
import { useColumnSides } from '../hooks/useWindowLayout'

type Nav = NativeStackNavigationProp<RootStackParamList, 'Contacts'>

// A read that failed is its own state, never an empty list, so "No contacts yet" is only ever drawn
// from a read that answered with nothing, on a connection that has heard from the network. Contacts
// arrive by sync, so before that an empty list says nothing about the wallet.
type ListState =
  | { status: 'loading' }
  | { status: 'ready'; contacts: SparkContact[]; sync: BalanceSync }
  | { status: 'failed' }

// The device's own records of the contacts, read beside the list. Only `ready` draws a favourite or a
// kept sort, or writes one: a read that failed or named no wallet is not an empty record, so nothing is
// written over what could not be read.
type RecordsState =
  | { status: 'loading' }
  | { status: 'ready'; walletId: string; era: number; records: ContactRecords }
  | { status: 'failed' }

// The newest time each address was paid, read only for the recent order. A read that failed is not a
// list of people never paid, so the order is not drawn from it.
type RecentState = { status: 'idle' | 'loading' | 'failed' } | { status: 'ready'; paid: Map<string, number> }

// A row of the list: a letter heading inside the card, or a contact.
type BookRow = { kind: 'letter'; key: string; letter: string } | { kind: 'contact'; key: string; contact: SparkContact }

// Doubles as a picker for Send, where `pick` fills the destination instead of opening the editor.
export function ContactsScreen(): React.JSX.Element {
  const styles = useStyles()
  const { t, i18n } = useTranslation()
  const { accent } = useAccent()
  const navigation = useNavigation<Nav>()
  const picking = useRoute<RouteProp<RootStackParamList, 'Contacts'>>().params?.pick === true

  const insets = useSafeAreaInsets()
  const sides = useColumnSides(styles.list)
  const [list, setList] = useState<ListState>({ status: 'loading' })
  const [records, setRecords] = useState<RecordsState>({ status: 'loading' })
  const [recent, setRecent] = useState<RecentState>({ status: 'idle' })
  const [query, setQuery] = useState('')
  // A sort picked on this screen, for the wallet it was picked in, until the records read it back.
  const [picked, setPicked] = useState<{ walletId: string | null; sort: ContactSort } | null>(null)
  // The contact whose hold sheet is open.
  const [holding, setHolding] = useState<SparkContact | null>(null)
  // The contact the hold sheet last drew, kept while the sheet slides out so its panel does not empty.
  const lastHeld = useRef<SparkContact | null>(null)
  lastHeld.current = holding ?? lastHeld.current
  const heldShown = lastHeld.current
  // The contact whose Edit was picked in the hold sheet, opened once the sheet is gone.
  const editAfterHold = useRef<SparkContact | null>(null)
  const listRef = useRef<FlatList<BookRow>>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState<ConfirmRequest | null>(null)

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

  // The editor is its own screen, and this list reads itself again when it is back in front.
  function openEditor(c?: SparkContact) {
    navigation.navigate('ContactEdit', c ? { contact: { id: c.id, name: c.name, address: c.address } } : undefined)
  }

  function tapContact(c: SparkContact) {
    if (picking) {
      // Send is underneath, so going back to it keeps what is under it as the place a send ends up.
      navigation.popTo('Send', { destination: c.address, contactName: c.name, contactId: c.id, picked: Date.now() })
      return
    }
    openEditor(c)
  }

  const favourites = records.status === 'ready' ? records.records.favourites : []
  const isFavourite = (c: SparkContact) => favourites.includes(c.id)
  // Bound to the address the contact has now (I9), so one moved since draws its monogram.
  const photoOf = (c: SparkContact) =>
    records.status === 'ready' ? contactPhotoIn(records.walletId, records.records, c.id, c.address) : null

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

  // The editor opens once the sheet has left the screen, since iOS shows nothing new while a Modal is
  // still dismissing.
  function editHeld(c: SparkContact) {
    editAfterHold.current = c
    setHolding(null)
  }

  function sheetGone() {
    const c = editAfterHold.current
    editAfterHold.current = null
    if (c) {
      openEditor(c)
    }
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
  const addRow = <AddRow label={t('contacts.add')} onPress={() => openEditor()} style={styles.add} />
  // Asked first, naming the contact, since a removal cannot be undone. From the hold it is the last item.
  function confirmRemove(c: SparkContact) {
    if (busy) {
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
          sides,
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
              photo={photoOf(item.contact)}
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
        visible={holding !== null}
        onClose={asking ? () => setAsking(null) : closeHold}
        onDismiss={sheetGone}
        closeLabel={asking ? asking.cancel : t('contacts.close')}
        ownScroll>
        {asking ? (
          <ConfirmBody request={asking} onClose={() => setAsking(null)} />
        ) : heldShown ? (
          <SheetBody>
            <View style={styles.holdHead}>
              <ContactAvatar name={heldShown.name} photo={photoOf(heldShown)} />
              <View style={styles.rowText}>
                <View style={styles.holdName}>
                  <Txt role="bodyStrong">{heldShown.name}</Txt>
                  {isFavourite(heldShown) && <TabIcon name="star-filled" color={accent} size={14} />}
                </View>
                <Txt role="caption" tone="muted" lines={1}>
                  {heldShown.address}
                </Txt>
              </View>
            </View>
            <View>
              {records.status === 'ready' && (
                <MenuRow
                  icon={isFavourite(heldShown) ? 'star-filled' : 'star'}
                  label={isFavourite(heldShown) ? t('contacts.unfavourite') : t('contacts.favourite')}
                  onPress={() => toggleFavourite(heldShown)}
                  disabled={busy}
                  right={null}
                />
              )}
              <MenuRow icon="edit" label={t('contacts.edit')} onPress={() => editHeld(heldShown)} disabled={busy} right={null} />
              <MenuRow
                icon="trash"
                label={t('contacts.removeConfirm')}
                onPress={() => confirmRemove(heldShown)}
                disabled={busy}
                danger
                divider={false}
                right={null}
              />
            </View>
            <ErrorBox message={error} />
          </SheetBody>
        ) : null}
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
  error: {
    marginBottom: space.md,
  },
}))
