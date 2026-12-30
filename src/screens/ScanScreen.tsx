import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Linking, StatusBar, StyleSheet, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { parseWalletKey } from '../wallet/domainAccess'
import { useTranslation } from 'react-i18next'
import {
  useFocusEffect,
  useIsFocused,
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import Clipboard from '@react-native-clipboard/clipboard'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  Camera,
  useCameraDevice,
  useCameraPermission,
  useCodeScanner,
  type CameraRuntimeError,
} from 'react-native-vision-camera'
import { sparkClassify } from '../wallet/spark'
import { MODULE_DOWNLOADING, qrImageAvailable, readQrFromGallery, type GalleryQr } from '../wallet/qrImage'
import { isTokenIdentifier } from '../wallet/tokenPrefs'
import { refuseSpender } from '../wallet/allowance'
import { readReceiptText } from '../wallet/receiptCheck'
import { TabIcon } from '../components/TabIcon'
import { GradientButton } from '../components/GradientButton'
import type { RootStackParamList } from '../navigation/RootNavigator'
import { useAccent } from '../wallet/dollarMode'
import { isLightningAddress } from '../wallet/lnaddress'
import { asOwnActivity } from '../wallet/relock'
import { font, radius, space, themes, touch } from '../theme'
import { Txt } from '../components/Txt'
import { Field } from '../components/Field'
import { Touch } from '../components/Touch'
import { Sheet } from '../components/Sheet'
import { ErrorBox } from '../components/ErrorBox'
import { useUnderLock } from '../components/UnderLock'
import { useFocusOnShow } from '../hooks/useFocusOnShow'
import { ThemeScope, makeStyles, useColors } from '../hooks/useTheme'
import { sidePadding, useWindowLayout } from '../hooks/useWindowLayout'

// A failure from the gallery, in the words each one needs.
type GalleryIssue = Exclude<GalleryQr['kind'], 'read' | 'cancelled'>
const GALLERY_LINE = {
  none: 'scan.galleryNone',
  several: 'scan.gallerySeveral',
  failed: 'scan.galleryFailed',
  downloading: 'scan.moduleDownloading',
} as const satisfies Record<GalleryIssue, string>

// Why the last code was not taken, the first two in the words Send uses for the same text.
const REFUSED_LINE = {
  unrecognized: 'errors.invalidInput',
  wrongNetwork: 'send.unsupported',
  notSpark: 'scan.notSpark',
  damaged: 'receiptCheck.damaged',
  newer: 'receiptCheck.newer',
  several: 'receiptCheck.several',
  otherKind: 'receiptCheck.otherKind',
  notReceipt: 'receiptCheck.notReceipt',
} as const

// The code a frame is read as. With a receipt in it all of its codes go as one text, so two receipts are refused
// together and one is found whatever stands beside it. Where only a receipt is asked for, so is one that cannot be
// checked, or the reason given would go by the order of the codes. Any other frame goes by its first code.
function codeOf(values: string[], takes: 'payments' | 'receipts' | 'both'): string | undefined {
  const all = values.join('\n')
  const kind = takes !== 'payments' && values.length > 1 ? readReceiptText(all).kind : 'none'
  const whole = takes === 'receipts' ? kind !== 'none' : kind === 'receipt' || kind === 'several'
  return whole ? all : values[0]
}

// ML Kit fails every frame while its module downloads, and VisionCamera 4.7.3 hands that to onError as
// an unknown error carrying the message as its own (CodeScannerPipeline.kt, invokeOnError).
function isModuleDownloading(error: CameraRuntimeError): boolean {
  return [error.message, error.cause?.message].some(
    text => typeof text === 'string' && text.includes(MODULE_DOWNLOADING),
  )
}

// Paste and manual entry sit outside the camera area, so a denied permission still reaches Send.
// The camera is dark in every camera app, and a light page around a viewfinder reads as a flash, so
// the screen draws in the dark theme whatever the choice. RootNavigator gives its header the same.
export function ScanScreen(): React.JSX.Element {
  const focused = useIsFocused()
  return (
    <ThemeScope name="dark">
      {focused && <StatusBar barStyle={themes.dark.statusBar} />}
      <ScanView />
    </ThemeScope>
  )
}

function ScanView(): React.JSX.Element {
  const styles = useStyles()
  const colors = useColors()
  const { t } = useTranslation()
  const { accent } = useAccent()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const params = useRoute<RouteProp<RootStackParamList, 'Scan'>>().params
  const tokenMode = params?.mode === 'token'
  const walletMode = params?.mode === 'wallet'
  const sparkMode = params?.mode === 'spark'
  const receiptMode = params?.mode === 'receipt'
  const { hasPermission, requestPermission } = useCameraPermission()
  const device = useCameraDevice('back')
  const isFocused = useIsFocused()
  const underLock = useUnderLock()
  const insets = useSafeAreaInsets()
  const page = useWindowLayout()
  // A QR stays in frame across many callbacks, so only the first read may act.
  const handled = useRef(false)
  const [checking, setChecking] = useState(false)
  const [invalid, setInvalid] = useState<keyof typeof REFUSED_LINE | null>(null)
  const [manualOpen, setManualOpen] = useState(false)
  const [manualText, setManualText] = useState('')
  const { field: manualField, onShow: onManualShown } = useFocusOnShow(manualOpen)
  const manualLabel = tokenMode
    ? t('addAsset.placeholder')
    : receiptMode
      ? t('receiptCheck.screenTitle')
      : t('send.destinationPlaceholder')
  // The download failure arrives on every frame, so the line is set once and not per frame.
  const [readerDownloading, setReaderDownloading] = useState(false)
  const readerDownloadingRef = useRef(false)
  const [picking, setPicking] = useState(false)
  // A ref as well, since two taps land before the state above renders.
  const pickingRef = useRef(false)
  const [galleryIssue, setGalleryIssue] = useState<GalleryIssue | null>(null)
  // The camera's area, which the cut-out in the mask around the square is drawn in.
  const [area, setArea] = useState<{ width: number; height: number } | null>(null)
  // The height of the words under the square, one line of them until they are measured.
  const [words, setWords] = useState<number>(font.leading.base)
  // Read when the gallery answers, which can be after the person has left this screen.
  const onScreen = useRef(true)
  onScreen.current = isFocused
  useEffect(
    () => () => {
      onScreen.current = false
    },
    [],
  )

  useFocusEffect(
    useCallback(() => {
      handled.current = false
    }, []),
  )

  // The permission dialog is an activity over the app on Android, so a trip that begins under it
  // raises no cover and is timed against ten minutes instead of two.
  useEffect(() => {
    if (!hasPermission) {
      asOwnActivity(requestPermission).catch(() => undefined)
    }
  }, [hasPermission, requestPermission])

  // A ref lets the camera callback see the latest logic without re-subscribing the scanner.
  const submit = useRef(async (_value: string) => {})
  submit.current = async (value: string) => {
    const raw = value.trim()
    if (raw.length === 0 || handled.current) {
      return
    }
    handled.current = true
    setInvalid(null)
    setGalleryIssue(null)
    if (walletMode) {
      // A shape check only. What authorises the grant is the owner's signature on the next screen,
      // and the short code shown there is what catches a substituted key.
      const key = parseWalletKey(raw)
      if (!key) {
        setInvalid('unrecognized')
        handled.current = false
        return
      }
      navigation.navigate('AuthorizeWallet', { domain: params?.domain ?? '', scanned: key })
      return
    }
    if (sparkMode) {
      // Only the shape of a Spark address goes back. A payment request or any other code stays on the
      // camera, so nothing but an address reaches the new authorization; the form refuses an own or a
      // Voltz address itself.
      const refusal = refuseSpender(raw, [])
      if (refusal === 'allowance.form.err.notSpark' || refusal === 'allowance.form.err.invoice') {
        setInvalid('notSpark')
        handled.current = false
        return
      }
      navigation.popTo('AllowanceNew', { scanned: raw, picked: Date.now() })
      return
    }
    if (tokenMode) {
      // A shape check only, since Add asset resolves the id through the SDK for real validation.
      if (!isTokenIdentifier(raw)) {
        setInvalid('unrecognized')
        handled.current = false
        return
      }
      navigation.navigate('AddAsset', { scanned: raw })
      return
    }
    // Before the classifier, which only knows what is paid, so no receipt and nothing in the receipt mode reaches
    // Send. Without the mode, a text that is no receipt of the app goes on as any code does.
    const receipt = readReceiptText(raw)
    if (receipt.kind === 'receipt') {
      navigation.replace('ReceiptCheck', { invoice: receipt.invoice, preimage: receipt.preimage })
      return
    }
    if (receiptMode || (receipt.kind !== 'none' && receipt.kind !== 'otherKind')) {
      setInvalid(receipt.kind === 'none' ? 'notReceipt' : receipt.kind)
      handled.current = false
      return
    }
    setChecking(true)
    // Yield to the event loop so the "checking" state paints before classification runs.
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    try {
      // sparkClassify never throws, returning 'other' for unparseable input. An address that fails to
      // parse may only be a network that is down, which Send can tell and this screen cannot.
      const kind = await sparkClassify(raw)
      if (kind === 'wrongNetwork' || (kind === 'other' && !isLightningAddress(raw))) {
        setInvalid(kind === 'wrongNetwork' ? 'wrongNetwork' : 'unrecognized')
        handled.current = false
      } else if (kind === 'lnurlWithdraw') {
        navigation.replace('Redeem', { destination: raw })
      } else if (kind === 'lnurlAuth') {
        navigation.replace('Login', { destination: raw })
      } else {
        // Back to a Send that opened the camera, or into this screen's place when none did, so a
        // finished send lands where it started and never on a second Send.
        navigation.popTo('Send', { destination: raw, picked: Date.now() })
      }
    } finally {
      setChecking(false)
    }
  }

  const codeScanner = useCodeScanner({
    codeTypes: ['qr'],
    onCodeScanned: codes => {
      const value = codeOf(
        codes.flatMap(code => code.value || []),
        receiptMode ? 'receipts' : params?.mode === undefined ? 'both' : 'payments',
      )
      if (value) {
        if (readerDownloadingRef.current) {
          readerDownloadingRef.current = false
          setReaderDownloading(false)
        }
        submit.current(value)
      }
    },
  })

  // Any other error is logged as VisionCamera logs it when no handler is given.
  function onCameraError(error: CameraRuntimeError) {
    if (!isModuleDownloading(error)) {
      console.error(error)
      return
    }
    if (!readerDownloadingRef.current) {
      readerDownloadingRef.current = true
      setReaderDownloading(true)
    }
  }

  async function pasteAndSubmit() {
    const text = (await Clipboard.getString()).trim()
    if (text.length > 0) {
      submit.current(text)
    }
  }

  // The text takes the path a scanned code takes, so an image never reaches a payment on its own say.
  async function pickFromGallery() {
    if (pickingRef.current) {
      return
    }
    pickingRef.current = true
    setPicking(true)
    setInvalid(null)
    setGalleryIssue(null)
    try {
      const result = await readQrFromGallery()
      if (!onScreen.current) {
        return
      }
      if (result.kind === 'read') {
        await submit.current(result.text)
      } else if (result.kind !== 'cancelled') {
        setGalleryIssue(result.kind)
      }
    } finally {
      pickingRef.current = false
      setPicking(false)
    }
  }

  function submitManual() {
    setManualOpen(false)
    const text = manualText
    setManualText('')
    submit.current(text)
  }

  function cameraArea(): React.JSX.Element {
    if (!hasPermission) {
      return (
        <View style={[styles.center, sidePadding(page, 'column', styles.center)]}>
          <Txt role="bodyStrong" style={styles.centered}>
            {t('scan.permission')}
          </Txt>
          {/* Settings that will not open leave the line and the link up, which say enough. */}
          <Touch
            onPress={() => Linking.openSettings().catch(() => undefined)}
            feedback="link"
            style={styles.settingsButton}>
            <Txt role="bodyBold" tone="accent">
              {t('scan.openSettings')}
            </Txt>
          </Touch>
        </View>
      )
    }
    if (device == null) {
      return (
        <View style={[styles.center, sidePadding(page, 'column', styles.center)]}>
          <Txt role="bodyStrong" style={styles.centered}>
            {t('scan.noCamera')}
          </Txt>
        </View>
      )
    }
    const finder = area === null ? null : finderIn(area.height, words)
    return (
      <>
        <Camera
          style={StyleSheet.absoluteFill}
          device={device}
          // Off under the picker, so nothing the camera sees can answer before the chosen image does,
          // and off under the lock, so the camera neither runs nor reads a code behind the PIN.
          isActive={isFocused && !manualOpen && !picking && !underLock}
          codeScanner={codeScanner}
          onError={onCameraError}
        />
        <View
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
          onLayout={({ nativeEvent }) => setArea(nativeEvent.layout)}>
          {/* The camera and the black over it fill the window. The square and the words under it stand in the
              middle of what the side insets leave, so nothing covers them. */}
          <CameraMask area={area} finder={finder} shift={page.centre - page.width / 2} />
          <View
            style={[
              styles.finder,
              sidePadding(page, 'usable'),
              finder !== null && [styles.placed, { top: finder.top }],
            ]}>
            <Viewfinder color={accent} side={finder?.side ?? FINDER} />
          </View>
          {/* On the mask, under the square, where the camera shows only darkened behind the words. */}
          <View
            onLayout={({ nativeEvent }) => setWords(nativeEvent.layout.height)}
            style={[
              styles.instruction,
              sidePadding(page, 'column', styles.instruction),
              finder !== null && [styles.placed, { top: finder.words }],
            ]}>
            <Txt role="bodyStrong" style={styles.centered}>
              {checking
                ? t('scan.checking')
                : readerDownloading
                  ? t('scan.moduleDownloading')
                  : t(sparkMode ? 'scan.hint' : receiptMode ? 'receiptCheck.point' : 'scan.instruction')}
            </Txt>
          </View>
        </View>
      </>
    )
  }

  return (
    <View style={styles.container}>
      <View style={styles.cameraArea}>{cameraArea()}</View>

      {/* The bar ends the screen, so it owns the bottom inset as Screen does, or on a phone with a
          home indicator the chips sit on top of it. */}
      <View style={[styles.bar, { paddingBottom: space.xl + insets.bottom }, sidePadding(page, 'column', styles.bar)]}>
        <ErrorBox message={invalid === null || checking ? null : t(REFUSED_LINE[invalid])} />
        <ErrorBox message={galleryIssue !== null ? t(GALLERY_LINE[galleryIssue]) : null} />
        <View style={styles.barRow}>
          <Touch onPress={pasteAndSubmit} feedback="surface" style={styles.chip}>
            <TabIcon name="paste" color={colors.text} size={18} />
            <Txt role="label">{t('scan.paste')}</Txt>
          </Touch>
          <Touch onPress={() => setManualOpen(true)} feedback="surface" style={styles.chip}>
            <TabIcon name="keyboard" color={colors.text} size={18} />
            <Txt role="label">{t('scan.enter')}</Txt>
          </Touch>
          {qrImageAvailable() && (
            <Touch onPress={pickFromGallery} disabled={picking} feedback="surface" style={styles.chip}>
              <TabIcon name="image" color={colors.text} size={18} />
              <Txt role="label">{t('scan.gallery')}</Txt>
            </Touch>
          )}
        </View>
      </View>

      <Sheet
        visible={manualOpen}
        onClose={() => setManualOpen(false)}
        closeLabel={t('common.close')}
        keyboard
        onShow={onManualShown}>
        <Txt role="subheading" wholeWords unspacedWraps>{t('scan.manualTitle')}</Txt>
        <Field
          ref={manualField}
          value={manualText}
          onChangeText={setManualText}
          autoCapitalize="none"
          autoCorrect={false}
          multiline
          submitBehavior="blurAndSubmit"
          placeholder={manualLabel}
          accessibilityLabel={manualLabel}
          style={styles.manualField}
        />
        <GradientButton
          label={t('scan.manualConfirm')}
          onPress={submitManual}
          disabled={manualText.trim().length === 0}
        />
      </Sheet>
    </View>
  )
}

const FINDER = 240
// The least square a person can still aim with.
const FINDER_LEAST = 88
// How far the mask runs past the area on every side. A layout's size is fractional at most
// densities and the native view rounds it, which left a line of camera along an edge, so the cover
// is wider than any rounding rather than rounded to the pixel. What it overruns is off screen or
// under the bar, which is drawn after it.
const MASK_BLEED = 1
const FINDER_WIDTH = 3
const FINDER_ARM = 48

type Finder = { side: number; top: number; words: number }

const between = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value))

// Where the square and the words under it stand in a camera area this high. With room the square is in
// the middle. As the room goes, the gap to the words closes, then the square goes up, and then it shrinks,
// each from where the last ended, so a longer line or a resize moves them by no more than it takes.
function finderIn(height: number, words: number): Finder {
  // Whole, since react-native-svg drops the fraction of its own width and height and would cut the corners.
  const side = between(Math.floor(height - words - 3 * space.md), FINDER_LEAST, FINDER)
  const middle = (height - side) / 2
  const gap = between(middle - words - space.md, space.md, space.xl)
  const top = Math.max(space.md, Math.min(middle, height - space.md - words - gap - side))
  return { side, top, words: top + side + gap }
}

// Darkened everywhere but the square, so the one thing to look at is where the code goes while the
// person still sees what the camera points at. The hole is the viewfinder's shape, and until the area
// is measured the whole of it is darkened the same way. `shift` moves the hole from the middle of the area
// to where the viewfinder stands, to the right in both reading directions, as a path's x is.
function CameraMask({
  area,
  finder,
  shift,
}: {
  area: { width: number; height: number } | null
  finder: Finder | null
  shift: number
}): React.JSX.Element {
  const styles = useStyles()
  const colors = useColors()
  if (area === null || finder === null) {
    return <View style={styles.mask} />
  }
  const width = area.width + 2 * MASK_BLEED
  const height = area.height + 2 * MASK_BLEED
  const { side } = finder
  const left = (width - side) / 2 + shift
  const top = finder.top + MASK_BLEED
  const r = radius.xl
  const inner = side - r * 2
  const corner = `A${r} ${r} 0 0 1`
  const hole =
    `M${left + r} ${top}h${inner}${corner} ${left + side} ${top + r}v${inner}` +
    `${corner} ${left + side - r} ${top + side}h${-inner}${corner} ${left} ${top + side - r}v${-inner}` +
    `${corner} ${left + r} ${top}Z`
  return (
    <Svg width={width} height={height} style={styles.maskCover}>
      <Path d={`M0 0H${width}V${height}H0Z${hole}`} fill={colors.cameraMask} fillRule="evenodd" />
    </Svg>
  )
}

// The four corners of the square a code goes in, a shape drawn over the camera rather than an outline
// around anything. Its weight is chosen to stay visible against arbitrary footage.
function Viewfinder({ color, side }: { color: string; side: number }): React.JSX.Element {
  const near = FINDER_WIDTH / 2
  const far = side - near
  const r = radius.xl
  const arm = Math.min(FINDER_ARM, side / 3)
  const corners = [
    `M${near} ${arm}V${r}Q${near} ${near} ${r} ${near}H${arm}`,
    `M${side - arm} ${near}H${side - r}Q${far} ${near} ${far} ${r}V${arm}`,
    `M${far} ${side - arm}V${side - r}Q${far} ${far} ${side - r} ${far}H${side - arm}`,
    `M${arm} ${far}H${r}Q${near} ${far} ${near} ${side - r}V${side - arm}`,
  ]
  return (
    <Svg width={side} height={side}>
      <Path
        d={corners.join('')}
        stroke={color}
        strokeWidth={FINDER_WIDTH}
        strokeLinecap="round"
        fill="none"
      />
    </Svg>
  )
}

const useStyles = makeStyles(colors => ({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  cameraArea: {
    flex: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.xl,
    backgroundColor: colors.background,
  },
  centered: {
    textAlign: 'center',
  },
  // Touch holds the 44pt floor, which the padding alone missed by the text's leading.
  settingsButton: {
    marginTop: space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
  },
  mask: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: colors.cameraMask,
  },
  maskCover: {
    position: 'absolute',
    top: -MASK_BLEED,
    left: -MASK_BLEED,
  },
  finder: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  instruction: {
    position: 'absolute',
    top: '50%',
    left: 0,
    right: 0,
    marginTop: FINDER / 2 + space.xl,
    paddingHorizontal: space.xl,
  },
  // Over the two above once the area is measured and each has its own top.
  placed: {
    justifyContent: 'flex-start',
    marginTop: 0,
  },
  bar: {
    backgroundColor: colors.background,
    paddingHorizontal: space.xl,
    paddingTop: space.lg,
    gap: space.sm,
  },
  barRow: {
    flexDirection: 'row',
    gap: space.sm,
  },
  chip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    // The button radius rather than the card one.
    paddingVertical: space.md,
    minHeight: touch.min,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceVariant,
  },
  manualField: {
    marginBottom: space.lg,
  },
}))
