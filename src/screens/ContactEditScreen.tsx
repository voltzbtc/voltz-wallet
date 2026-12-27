import React, { useEffect, useRef, useState } from 'react'
import Clipboard from '@react-native-clipboard/clipboard'
import { Keyboard, Linking, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import {
  sparkAddContact,
  sparkDeleteContact,
  sparkInspectDestination,
  sparkNotesWalletId,
  sparkReadSparkAddress,
  sparkUpdateContact,
  type SparkContact,
} from '../wallet/spark'
import { contactKey } from '../wallet/history'
import {
  contactPhotoIn,
  contactRecordsEra,
  forgetContactRecord,
  readContactRecords,
  saveContactEntry,
  sparkAddressIn,
  staleEntryIn,
  type ContactPhoto,
  type ContactRecords,
} from '../wallet/contactRecords'
import { sameCrop, usablePhotoSize, type PhotoCrop } from '../wallet/photoCrop'
import { discardPickedImage, pickWalletImage, takeWalletPhoto, type WalletPhoto } from '../wallet/walletImage'
import {
  contactAddressOf,
  couldBeWholeAddress,
  isLightningAddress,
  verifyLightningAddress,
  type AddressCheck,
} from '../wallet/lnaddress'
import type { RootStackParamList } from '../navigation/RootNavigator'
import { ConfirmSheet, type ConfirmRequest } from '../components/ConfirmSheet'
import { ContactAvatar } from '../components/ContactAvatar'
import { MenuRow } from '../components/MenuRow'
import { Sheet } from '../components/Sheet'
import { Txt } from '../components/Txt'
import { ErrorBox } from '../components/ErrorBox'
import { Field } from '../components/Field'
import { GradientButton } from '../components/GradientButton'
import { SaveFooter } from '../components/SaveFooter'
import { Screen } from '../components/Screen'
import { Skeleton } from '../components/Skeleton'
import { TabIcon } from '../components/TabIcon'
import { Touch } from '../components/Touch'
import { font, radius, space, touch } from '../theme'
import { makeStyles, useColors } from '../hooks/useTheme'

type Params = RootStackParamList['ContactEdit']

/** The header's title: a contact handed in is edited, none is a new one. */
export function contactEditTitleKey(params: Params): 'contacts.editTitle' | 'contacts.newTitle' {
  return params?.contact ? 'contacts.editTitle' : 'contacts.newTitle'
}

// The device's own records of the contacts. Only `ready` lets the Spark field show or be written: a read
// that failed or named no wallet is not an empty record, so the field stays away rather than show the
// contact as having no Spark address, and a save never writes over what it could not read.
type RecordsState =
  | { status: 'loading' }
  | { status: 'ready'; walletId: string; era: number; records: ContactRecords }
  | { status: 'failed' }

// The read of the Spark field's text, kept with the text it answered, so an answer for older text is
// never taken for the text on screen.
type SparkCheck = { text: string; read: 'pending' | 'ok' | 'wrong' | 'unread'; address?: string }

// Why a contact's address is not saved. A BIP-353 name is refused in the words Send uses, and none
// says the name is not there, since its DNS proof may have met a network that is down.
// The photo on screen, by the kept file's path or the picker's copy back from the adjust step.
type ShownPhoto = { uri: string; crop: PhotoCrop | null }

// What a photo that did not arrive says, in the wallet photo's words.
type PhotoIssue = Extract<WalletPhoto['kind'], 'denied' | 'unavailable' | 'failed'>
const PHOTO_ISSUE = {
  denied: 'editWallet.cameraDenied',
  unavailable: 'scan.noCamera',
  failed: 'editWallet.photoFailed',
} as const satisfies Record<PhotoIssue, string>

const AVATAR = 96

const CHECK_KEY: Record<Exclude<AddressCheck, 'ok'>, string> = {
  wrong: 'contacts.addressNotFound',
  unreachable: 'contacts.addressUnreachable',
  offerOnly: 'send.nameOffersOnly',
  nameUnpayable: 'send.nameUnpayable',
  unverified: 'send.nameUnverified',
  timedOut: 'send.nameTimedOut',
}

// Adds a contact, or edits the one handed in. Save sits in a fixed footer, so Remove in the body never
// moves when it comes and goes. Leaving goes back to the list, which reads itself again on focus.
export function ContactEditScreen(): React.JSX.Element {
  const styles = useStyles()
  const colors = useColors()
  const { t } = useTranslation()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'ContactEdit'>>()
  const params = useRoute<RouteProp<RootStackParamList, 'ContactEdit'>>().params
  const handed = params?.contact ?? null
  const adjusted = params?.photo
  // The contact as this screen last saved it. A save whose Spark write failed already added the contact,
  // so the same tap then edits it rather than adding it again.
  const [editing, setEditing] = useState<SparkContact | 'new'>(handed ?? 'new')
  const [records, setRecords] = useState<RecordsState>({ status: 'loading' })
  const [name, setName] = useState(handed?.name ?? '')
  const [address, setAddress] = useState(handed?.address ?? '')
  const [addressFocused, setAddressFocused] = useState(false)
  const [sparkText, setSparkText] = useState('')
  const [sparkCheck, setSparkCheck] = useState<SparkCheck>({ text: '', read: 'ok' })
  const [sparkFocused, setSparkFocused] = useState(false)
  const sparkTurn = useRef(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState<ConfirmRequest | null>(null)
  const [photo, setPhoto] = useState<ShownPhoto | null>(null)
  const [choosingSource, setChoosingSource] = useState(false)
  // The row picked in the sheet, acted on once the sheet has left the screen.
  const source = useRef<'camera' | 'library' | 'remove' | null>(null)
  const [photoIssue, setPhotoIssue] = useState<PhotoIssue | null>(null)
  // A picker answers after however long the person spends in it, by which time the screen may be gone.
  const mounted = useRef(true)
  // The number of the last save started, which leaving the screen moves on, so a check that answers
  // after the screen has gone saves nothing and says nothing.
  const saveTurn = useRef(0)

  useEffect(
    () => () => {
      saveTurn.current += 1
      sparkTurn.current += 1
      mounted.current = false
    },
    [],
  )

  // Read once, for the wallet active as the screen opens. Its era goes with every write, so a write
  // that lands after the wallet changed or was removed is dropped by the records module.
  useEffect(() => {
    let alive = true
    sparkNotesWalletId()
      .then(async walletId => {
        if (walletId === null) {
          throw new Error('no wallet whose records may be read')
        }
        const era = contactRecordsEra(walletId)
        return { status: 'ready' as const, walletId, era, records: await readContactRecords(walletId) }
      })
      .then(
        read => {
          if (!alive) {
            return
          }
          setRecords(read)
          // The field is not drawn before this, so nothing typed is written over.
          const kept = handed ? (sparkAddressIn(read.records, handed.id, handed.address) ?? '') : ''
          putSpark(kept, kept)
          // Bound to the address the contact has now (I9), so one kept beside another draws nothing.
          const keptPhoto = handed ? contactPhotoIn(read.walletId, read.records, handed.id, handed.address) : null
          setPhoto(held => held ?? (keptPhoto && { uri: keptPhoto.path, crop: keptPhoto.crop }))
        },
        () => alive && setRecords({ status: 'failed' }),
      )
    return () => {
      alive = false
    }
    // Read once per screen, since the contact handed in does not change under it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A question or the photo's sheet opened with a field focused would sit under the keyboard.
  useEffect(() => {
    if (asking || choosingSource) {
      Keyboard.dismiss()
    }
  }, [asking, choosingSource])

  // A photo back from the adjust step, taken once. It replaces the photo on screen and its crop.
  useEffect(() => {
    if (!adjusted) {
      return
    }
    setPhoto(adjusted)
    setPhotoIssue(null)
    navigation.setParams({ photo: undefined })
  }, [adjusted, navigation])

  // The photo the device keeps for the contact, bound to the address it has now (I9).
  function storedPhoto(c: SparkContact | 'new'): ContactPhoto | null {
    return c !== 'new' && records.status === 'ready' ? contactPhotoIn(records.walletId, records.records, c.id, c.address) : null
  }

  function editPhoto() {
    setPhotoIssue(null)
    setChoosingSource(true)
  }

  function chooseSource(from: 'camera' | 'library' | 'remove') {
    source.current = from
    setChoosingSource(false)
  }

  // Nothing on screen changes until a photo comes back from the adjust step, so a cancelled pick, a
  // refused camera or a failed picker leaves the photo as it was.
  async function openSource() {
    const from = source.current
    source.current = null
    if (!from) {
      return
    }
    if (from === 'remove') {
      setPhoto(null)
      return
    }
    const picked = from === 'camera' ? await takeWalletPhoto() : await pickWalletImage()
    if (!mounted.current) {
      if (picked.kind === 'image') {
        await discardPickedImage(picked.uri)
      }
      return
    }
    if (picked.kind === 'cancelled') {
      return
    }
    if (picked.kind !== 'image') {
      setPhotoIssue(picked.kind)
      return
    }
    if (usablePhotoSize(picked.width, picked.height)) {
      navigation.navigate('AdjustWalletPhoto', {
        uri: picked.uri,
        width: picked.width!,
        height: picked.height!,
        returnTo: 'ContactEdit',
      })
      return
    }
    // Without a size there is nothing to lay the circle over, so the photo is drawn centred.
    setPhoto({ uri: picked.uri, crop: null })
  }

  // What the device keeps as the contact's Spark address, empty for none. Bound to the address the
  // contact has now (I9), so one kept beside another address reads as none.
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
          setSparkCheck(answer.status === 'ok' ? { text, read: 'ok', address: answer.address } : { text, read: answer.status })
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

  const trimmedName = name.trim()
  const trimmedAddr = address.trim()
  // What the contact keeps: a lightning address, or a BIP-353 name as typed, so a record that changes is
  // followed at the next send rather than an address it once resolved to.
  const savedAddr = contactAddressOf(address)
  const addressValid = isLightningAddress(savedAddr)
  const sparkShown = records.status === 'ready'
  const sparkCurrent = sparkCheck.text === sparkText ? sparkCheck : { text: sparkText, read: 'pending' as const }
  // What a save would keep, or null while the text is not an admitted address.
  const sparkSaved = sparkText.trim().length === 0 ? '' : sparkCurrent.read === 'ok' ? (sparkCurrent.address ?? null) : null
  const sparkChanged = sparkShown && sparkSaved !== storedSpark(editing)
  // The photo can be changed only where the records were read, as the Spark field.
  const kept = storedPhoto(editing)
  const photoChanged =
    sparkShown && ((photo?.uri ?? null) !== (kept?.path ?? null) || !sameCrop(photo?.crop ?? null, kept?.crop ?? null))
  // A contact that exists shows Save once the name or address differs from what it holds, compared as a
  // save would write them, and hides it again when put back. A new one shows it from the start (I6).
  const changed =
    editing === 'new' ||
    trimmedName !== editing.name.trim() ||
    savedAddr !== contactAddressOf(editing.address) ||
    sparkChanged ||
    photoChanged
  // Records still being read could hold an entry this save has to rebind or drop, so Save waits for them.
  const valid =
    trimmedName.length > 0 &&
    addressValid &&
    changed &&
    records.status !== 'loading' &&
    (!sparkShown || sparkSaved !== null)
  // Judged as the address is, once the field is left, and at once for a paste, which arrives whole.
  const sparkWrong = sparkCurrent.read === 'wrong' && !sparkFocused
  // An address under the keyboard is unfinished rather than wrong, so it is judged once the field is
  // left or once the text is as long as a whole address gets.
  const addressWrong = trimmedAddr.length > 0 && !addressValid && (!addressFocused || couldBeWholeAddress(trimmedAddr))

  async function save() {
    if (!valid || busy) {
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
      if (
        records.status === 'ready' &&
        sparkSaved !== null &&
        (sparkSaved !== storedSpark(editing) || rebind || photoChanged)
      ) {
        // Carried from the entry this screen showed, kept beside the address it opened with, so a photo
        // left alone follows an address changed here, and nothing kept beside another address does.
        const from = editing === 'new' ? savedAddr : editing.address
        const change = {
          sparkAddress: sparkSaved || null,
          ...(photoChanged ? { photo: photo && { uri: photo.uri, crop: photo.crop } } : {}),
        }
        try {
          await saveContactEntry(records.walletId, saved.id, { from, to: savedAddr }, change, records.era)
        } catch (err) {
          if (mine === saveTurn.current) {
            setEditing(saved)
          }
          throw err
        }
      }
      if (mine === saveTurn.current) {
        navigation.goBack()
      }
    } catch {
      // The screen stays with what was typed, so the same tap can try again.
      if (mine === saveTurn.current) {
        setError(t('contacts.saveFailed'))
      }
    } finally {
      if (mine === saveTurn.current) {
        setBusy(false)
      }
    }
  }

  // Asked first, naming the contact, since a removal cannot be undone.
  function confirmRemove() {
    if (editing === 'new' || busy) {
      return
    }
    const c = editing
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
      navigation.goBack()
    } catch {
      setError(t('contacts.removeFailed'))
      setBusy(false)
    }
  }

  return (
    // `keyboard` keeps the footer above the keyboard (trap 15) and lets the first tap with a field
    // focused reach Paste, Save and Remove, rather than only hide the keyboard.
    <Screen
      scroll
      keyboard
      measure="step"
      contentStyle={styles.body}
      footer={
        <SaveFooter
          shown={changed}
          disabled={!valid}
          label={t('contacts.save')}
          onPress={save}
          loading={busy}
          answer={error ? <ErrorBox message={error} /> : undefined}
        />
      }>
      <View style={styles.preview}>
        {records.status === 'loading' ? (
          <Skeleton width={AVATAR} height={AVATAR} borderRadius={radius.full} />
        ) : sparkShown ? (
          <>
            <Touch
              onPress={editPhoto}
              feedback="surface"
              label={t('editWallet.photo')}
              disabled={busy}>
              <ContactAvatar
                name={trimmedName || (handed?.name ?? '')}
                photo={photo && { path: photo.uri, crop: photo.crop }}
                size={AVATAR}
              />
              <View style={styles.cameraBadge}>
                <TabIcon name="camera" color={colors.text} size={16} />
              </View>
            </Touch>
            <Txt role="caption" tone="muted" style={styles.photoHint}>
              {t('contacts.photoHint')}
            </Txt>
          </>
        ) : (
          // Records that were not read cannot keep a photo, so there is nothing to tap.
          <ContactAvatar name={trimmedName || (handed?.name ?? '')} size={AVATAR} />
        )}
        {photoIssue && (
          <View style={styles.photoIssue}>
            <ErrorBox message={t(PHOTO_ISSUE[photoIssue])} />
            {photoIssue === 'denied' && (
              // Settings that will not open leave the line and the link up, which say enough.
              <Touch
                onPress={() => Linking.openSettings().catch(() => undefined)}
                feedback="link"
                style={styles.settingsLink}>
                <Txt role="bodyBold" tone="accent">
                  {t('scan.openSettings')}
                </Txt>
              </Touch>
            )}
          </View>
        )}
      </View>
      <Field
        // The only free-text field in the app with no ceiling. A 300-character name is a list row ten
        // lines tall, because the row lets its text wrap rather than push.
        maxLength={40}
        label={t('contacts.namePlaceholder')}
        value={name}
        onChangeText={setName}
        editable={!busy}
      />
      <Field
        label={t('contacts.addressLabel')}
        value={address}
        onChangeText={setAddress}
        onFocus={() => setAddressFocused(true)}
        onBlur={() => setAddressFocused(false)}
        editable={!busy}
        autoCapitalize="none"
        autoCorrect={false}
        // Save stays unusable until the address parses, so this line is what says why. The hint holds
        // the line an error takes over, so the body stays one height.
        hint={t('contacts.addressHint')}
        error={addressWrong ? t('contacts.invalidAddress') : undefined}
      />
      {records.status === 'loading' ? (
        // The field's label and box, so nothing moves when the records answer.
        <View style={styles.fieldSkeleton}>
          <Skeleton width={150} height={font.leading.sm} />
          <Skeleton height={touch.selector} borderRadius={radius.lg} />
        </View>
      ) : sparkShown ? (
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
      ) : null}
      {editing !== 'new' && (
        <GradientButton label={t('contacts.remove')} variant="danger" onPress={confirmRemove} disabled={busy} />
      )}
      <ConfirmSheet request={asking} onClose={() => setAsking(null)} />
      <Sheet
        visible={choosingSource}
        onClose={() => setChoosingSource(false)}
        onDismiss={openSource}
        closeLabel={t('editWallet.cancel')}>
        <View>
          <MenuRow icon="camera" label={t('editWallet.takePhoto')} onPress={() => chooseSource('camera')} right={null} />
          <MenuRow
            icon="image"
            label={t('editWallet.choosePhoto')}
            onPress={() => chooseSource('library')}
            right={null}
            divider={photo !== null}
          />
          {photo !== null && (
            <MenuRow
              icon="close"
              danger
              label={t('editWallet.removePhoto')}
              onPress={() => chooseSource('remove')}
              right={null}
              divider={false}
            />
          )}
        </View>
      </Sheet>
    </Screen>
  )
}

const useStyles = makeStyles(colors => ({
  // Fields 24 apart, and Remove one field's distance under the last, as DESIGN 4 draws them.
  body: { padding: space.xl, gap: space.xl },
  fieldSkeleton: { gap: space.sm },
  // Centred, so the touch takes the photo's own size and the badge sits on its edge.
  preview: { alignItems: 'center', gap: space.sm },
  // On the circle's edge rather than across it, as on the wallet's photo. A 16 icon in space.sm all
  // round draws the wallet's 32 badge.
  cameraBadge: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    padding: space.sm,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoHint: { textAlign: 'center' },
  photoIssue: { alignSelf: 'stretch', gap: space.sm },
  // Touch holds the 44pt floor, which the padding alone misses by the text's leading.
  settingsLink: { alignSelf: 'center', paddingVertical: space.md, paddingHorizontal: space.lg },
}))
