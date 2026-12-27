import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useReduceMotion } from '../hooks/useReduceMotion'
import { useRevealFocused } from '../hooks/useRevealFocused'
import { HeldWidth, sheetSides, useWindowLayout } from '../hooks/useWindowLayout'
import { useCloseOnLock } from './UnderLock'
import { MODAL_ORIENTATIONS } from './modalOrientations'
import { radius, space } from '../theme'
import { makeStyles } from '../hooks/useTheme'

type Props = {
  visible: boolean
  onClose: () => void
  // Required rather than optional, and the type is the enforcement. Backdrops announce different
  // things on purpose, since cancelling a conversion is not closing a detail. A single fixed label
  // would flatten them, and an optional prop would be forgotten silently, because nobody opens a
  // screen reader to check.
  closeLabel: string
  children: React.ReactNode
  // Every sheet stops at 90% of the window, so the backdrop always shows above it and stays the way
  // out on iOS, where there is no back gesture. A caller passes its own cap only to stop lower. The
  // default gives way while the keyboard is up, as the note on the keyboard below says.
  maxHeight?: `${number}%`
  // For a sheet that works its own height out on a short window (AmountSheet): how tall it may stand, in
  // points, in place of the 90%. It gives way to the keyboard as the default does.
  riseTo?: number
  // For the same sheet, the space under what it holds where every point counts. The handle closes with
  // it, from 44pt to 24pt, so what starts right under it keeps its touches.
  snug?: number
  // A sheet with a text field. See the note on the keyboard below.
  keyboard?: boolean
  // For a sheet that brings its own list or scroll, or whose bodies take turns, each in a SheetBody.
  // Everything else scrolls without asking. See the note on the body below.
  ownScroll?: boolean
  // Forwarded because of `autoFocus`. Inside a Modal it fires before the native window is presented,
  // so the keyboard either never rises or rises and drops. A sheet that opens on a field takes this and the
  // field's ref from useFocusOnShow. A primitive that dropped it would close the only exit for one.
  onShow?: () => void
  // Once the sheet has left the screen. iOS refuses to present anything, a system picker included,
  // while a Modal is still dismissing, so what a sheet's choice opens waits for this. Android's Modal
  // has no such event and an activity starts over a closing dialog, so there it fires on hiding.
  onDismiss?: () => void
  style?: StyleProp<ViewStyle>
}

// The bottom sheet, with one background, one bottom padding and one gap for every sheet in the app.
//
// The bottom padding is `space.xl + insets.bottom` rather than a constant, because only the inset
// knows the device: it comes to 58 on a device with a gesture indicator and 24 on an Android with
// three navigation buttons, where the inset is zero. While the keyboard is up it is `space.xl` alone.
//
// The body and the panel share one gap and the grabber carries no margin, so the space under the
// grabber is the same gap as the space between children. A child that brings its own `marginBottom`
// adds to the gap rather than replacing it.
//
// Dragging the grabber down closes the sheet, as the grabber promises. The handle takes the panel's
// top padding and reaches into the gap below the grabber, which makes a 44pt strip across the whole
// width without moving anything, and the panel follows the finger unless the person asked to reduce
// motion; the release decides either way. Core PanResponder rather than gesture-handler, which would
// need a root view of its own inside the Modal's window and does not run under this project's jest.
//
// Children scroll by default, in a SheetBody, because a large text size can take any of them past the
// cap, and what follows the cut, the button included, would be out of reach. A body that fits lays out as a
// plain View would and does not move under the finger. `ownScroll` leaves the body out, for the sheets
// that keep something still while the rest moves (AmountSheet's keypad), hold a FlatList, which React
// Native warns about inside a scroll view (AssetPickerSheet), or swap one body for another. Two bodies
// that take turns are two SheetBodies, each with its own key, so the second starts at its top.
//
// With the keyboard up, the avoider leaves the panel only the room above the keyboard, and 90% of
// that takes a line from the field or a button that would otherwise fit. So while it is up the default
// cap is that room below the status bar. It stays a bound rather than none, so a scroll inside still
// shrinks and what follows it stays above the keyboard. A cap the caller passes holds either way.
//
// Back with the keyboard up hides the keyboard and keeps the sheet. Android hands that press to the
// Modal's `onRequestClose` as well as to the keyboard, and closing there drops whatever was typed.
// The keyboard either still reports itself visible when the press arrives, or has just hidden, so a
// press within KEYBOARD_BACK_MS of the keyboard hiding is taken as the one that hid it. The window runs
// on the steady clock of this process, since a change of the phone's time inside it would otherwise
// keep the sheet from closing or close it with the press that only hid the keyboard.
//
// A window with width to spare stops the panel at the column, centred over the bottom edge, and gives what
// it holds the step's width. In a narrower window with a side inset the panel's fill runs under the inset
// and its content clears it. The grabber centres with the content.
//
// The scrim fills the window behind the panel, so what shows past its round corners, beside a panel
// narrower than the window and under one being dragged is dimmed too. It closes the sheet wherever
// neither the panel nor its fill under the keyboard takes the touch. What a screen reader or a keyboard
// finds is the strip above the panel alone: iOS activates an element by touching its middle, which for the
// whole window can fall on the panel. Android takes whichever of `accessible` and `focusable` arrives last,
// so both say no.
//
// `style` wins over everything here except padding. `styles.sheet` writes `paddingHorizontal`, the
// handle carries the top padding and the array writes `paddingBottom`, and Yoga resolves those over a
// caller's `padding` shorthand by specificity rather than by array order.
const KEYBOARD_BACK_MS = 500
const steadyNow = (): number => performance.now()
// How far down, or how fast, a release of the grabber has to be to close the sheet.
const CLOSE_DRAG = 80
const CLOSE_SPEED = 1
// The grabber bar's drawn size, exported so a test finds the bar by it rather than by copied figures.
export const GRABBER = { width: 36, height: 4 } as const
// Share of the window a sheet stops at.
const CAP_SHARE = 0.9
// The handle's height, over which nothing a sheet holds stands.
export const SHEET_HANDLE = {
  open: space.xl + GRABBER.height + space.lg,
  snug: space.md + GRABBER.height + space.sm,
} as const

// What a sheet at its cap leaves its children, the gaps between them included, with the keyboard down.
export function sheetRoom(windowHeight: number, bottomInset: number, snug?: number): number {
  return windowHeight * CAP_SHARE - sheetFrame(bottomInset, snug)
}

// What a sheet takes around its children: the handle and the space under them.
export function sheetFrame(bottomInset: number, snug?: number): number {
  return (snug === undefined ? SHEET_HANDLE.open + space.xl : SHEET_HANDLE.snug + snug) + bottomInset
}

export function Sheet({
  visible,
  onClose,
  closeLabel,
  children,
  maxHeight,
  riseTo,
  snug,
  keyboard = false,
  ownScroll = false,
  onShow,
  onDismiss,
  style,
}: Props): React.JSX.Element {
  const styles = useStyles()
  const insets = useSafeAreaInsets()
  const page = useWindowLayout()
  const sides = sheetSides(page)
  const keyboardHidAt = useRef<number | null>(null)
  // The keyboard's top edge while it is up in a sheet with a field, and null while it is down.
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null)
  const reduced = useReduceMotion()
  // When the PIN is asked again the sheet closes, as a dismissal would. iOS takes the 'none' below in the
  // update that hides it, so it leaves at once; Android plays the exit its Dialog's theme fixed when it
  // was made, and the native cover stays up until that exit ends (PrivacyCover.kt). One its owner keeps
  // open comes back when the lock lifts.
  const underLock = useCloseOnLock(visible, onClose)
  const drag = useRef(new Animated.Value(0)).current
  // Counts the releases that asked to close, so the render that follows one can tell whether the
  // caller closed the sheet or kept it.
  const [closeAsks, setCloseAsks] = useState(0)
  // The responder is made once, so it reads the latest props through these.
  const latest = useRef({ onClose, reduced })
  latest.current = { onClose, reduced }

  const handle = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, g) => g.dy > 0,
        onPanResponderMove: (_, g) => {
          if (!latest.current.reduced) {
            drag.setValue(Math.max(0, g.dy))
          }
        },
        // A release short of the threshold puts the panel straight back. A spring there would be a
        // motion decision of its own, which the design ratchet holds to the shared scale.
        onPanResponderRelease: (_, g) => {
          if (g.dy > CLOSE_DRAG || (g.dy > 0 && g.vy > CLOSE_SPEED)) {
            setCloseAsks(n => n + 1)
            latest.current.onClose()
          } else {
            drag.setValue(0)
          }
        },
        onPanResponderTerminate: () => drag.setValue(0),
      }),
    [drag],
  )

  // A sheet closed by dragging opens again in place, not where the finger left it. A caller may also
  // refuse to close, as Convert's review does while a conversion runs, and a sheet still shown after
  // the release goes back in place too. One that did close keeps its offset and slides out from it.
  useEffect(() => {
    if (visible) {
      drag.setValue(0)
    }
  }, [visible, closeAsks, drag])

  useEffect(() => {
    if (!visible) {
      return
    }
    const sub = Keyboard.addListener('keyboardDidHide', () => {
      keyboardHidAt.current = steadyNow()
    })
    return () => sub.remove()
  }, [visible])

  const dismissed = useRef(onDismiss)
  dismissed.current = onDismiss
  const wasVisible = useRef(visible)
  useEffect(() => {
    if (wasVisible.current && !visible && Platform.OS !== 'ios') {
      dismissed.current?.()
    }
    wasVisible.current = visible
  }, [visible])

  // The events KeyboardAvoidingView listens to on each platform, so the cap changes with the room.
  useEffect(() => {
    if (!visible || !keyboard) {
      setKeyboardTop(null)
      return
    }
    const ios = Platform.OS === 'ios'
    const up = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', event =>
      setKeyboardTop(event?.endCoordinates?.screenY ?? 0),
    )
    const down = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardTop(null))
    return () => {
      up.remove()
      down.remove()
    }
  }, [visible, keyboard])

  // The room the avoider leaves ends at the keyboard's top, the figure it pads by in a window that
  // starts at the top of the screen, and the status bar takes the top inset of that room. A top of
  // zero, as iOS reports with cross-fade transitions, leaves the avoider unpadded and the whole room.
  const keyboardUp = keyboardTop !== null
  const cap =
    maxHeight ??
    (keyboardTop === null
      ? riseTo ?? `${CAP_SHARE * 100}%`
      : keyboardTop > insets.top
      ? keyboardTop - insets.top
      : '100%')
  // The keyboard covers the home indicator, so its inset would only be empty room above the keyboard.
  const bottomInset = keyboardUp ? 0 : insets.bottom

  function requestClose() {
    if (Keyboard.isVisible()) {
      Keyboard.dismiss()
      return
    }
    if (keyboardHidAt.current !== null && steadyNow() - keyboardHidAt.current < KEYBOARD_BACK_MS) {
      return
    }
    onClose()
  }

  const panel = (
    <Animated.View
      style={[
        styles.sheet,
        {
          paddingBottom: (snug ?? space.xl) + bottomInset,
          maxHeight: cap,
          transform: [{ translateY: drag }],
          ...(sides && { paddingStart: sides.padding.start, paddingEnd: sides.padding.end }),
          ...(sides?.margin && { marginStart: sides.margin.start, marginEnd: sides.margin.end }),
        },
        style,
      ]}>
      {/* The avoider lifts the panel to the keyboard's top edge, and since iOS 26 that edge has round
          corners. The panel's colour goes on under the keyboard, so no scrim shows past them. First, since
          Yoga measures the 100% without the padding: the fill starts inside the panel, where what it holds
          can reach in a short window. It takes the touch, or a tap on it would close the sheet. */}
      {keyboard && <View style={[styles.underKeyboard, { height: page.height }]} />}
      <View
        style={[styles.handle, snug !== undefined && styles.handleSnug, sides && { marginHorizontal: -sides.gutter }]}
        {...handle.panHandlers}>
        <View style={styles.grabber} />
      </View>
      {ownScroll ? children : <SheetBody>{children}</SheetBody>}
    </Animated.View>
  )

  const backdrop = (
    <>
      <Pressable
        style={styles.scrim}
        onPress={onClose}
        accessible={false}
        focusable={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        accessibilityRole="button"
      />
      <Pressable style={styles.fill} onPress={onClose} accessibilityRole="button" accessibilityLabel={closeLabel} />
    </>
  )

  return (
    // A slide is movement, so with reduced motion the sheet fades in and out instead.
    <Modal
      visible={visible && !underLock}
      transparent
      supportedOrientations={MODAL_ORIENTATIONS}
      animationType={underLock ? 'none' : reduced ? 'fade' : 'slide'}
      onRequestClose={requestClose}
      onShow={onShow}
      onDismiss={Platform.OS === 'ios' ? onDismiss : undefined}>
      {/* A sheet opened from a narrower container, such as the menu, is not held by it. */}
      <HeldWidth.Provider value={Infinity}>
        {keyboard ? (
          // Inside the Modal, because the Modal is its own native window and a provider outside it does
          // not reach in. No offset, because that window starts at the top of the screen. Padding on
          // Android too: on Android 15 and later React Native draws every Modal window edge to edge
          // (ReactModalHostView.kt), and the system does not resize an edge-to-edge window for the
          // keyboard. See the note in Screen.tsx.
          //
          // It fills the window with the backdrop inside, because an auto-height avoider gives the panel's
          // maxHeight nothing to resolve against, and iOS then leaves a searchable list's last row unpainted.
          <KeyboardAvoidingView style={styles.fill} behavior="padding">
            {backdrop}
            {panel}
          </KeyboardAvoidingView>
        ) : (
          <>
            {backdrop}
            {panel}
          </>
        )}
      </HeldWidth.Provider>
    </Modal>
  )
}

// What a sheet says, in the scroll that takes over once it passes the cap. A row that reaches the
// panel's edges does it with a negative margin, which a scroll cuts at its own frame, so this one runs
// from edge to edge and carries the panel's side padding inside.
export function SheetBody({
  children,
  style,
}: {
  children: React.ReactNode
  style?: StyleProp<ViewStyle>
}): React.JSX.Element {
  const styles = useStyles()
  const padding = sheetSides(useWindowLayout())?.padding
  const reveal = useRevealFocused(true)
  return (
    <ScrollView
      ref={reveal.list}
      style={[styles.body, padding && { marginStart: -padding.start, marginEnd: -padding.end }, style]}
      contentContainerStyle={[
        styles.bodyContent,
        padding && { paddingStart: padding.start, paddingEnd: padding.end },
      ]}
      alwaysBounceVertical={false}
      keyboardShouldPersistTaps="handled"
      {...reveal.scrollProps}>
      {children}
    </ScrollView>
  )
}

const useStyles = makeStyles(colors => ({
  fill: { flex: 1 },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  sheet: {
    backgroundColor: colors.sheet,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderCurve: 'continuous',
    paddingHorizontal: space.xl,
    gap: space.lg,
  },
  underKeyboard: { position: 'absolute', top: '100%', left: 0, right: 0, backgroundColor: colors.sheet },
  // The panel's top padding above the grabber and the gap below it, so the strip is 44pt tall and
  // the first child still starts where it did. The negative bottom margin gives the gap back.
  handle: {
    alignItems: 'center',
    marginHorizontal: -space.xl,
    paddingTop: space.xl,
    paddingBottom: space.lg,
    marginBottom: -space.lg,
  },
  handleSnug: {
    paddingTop: space.md,
    paddingBottom: space.sm,
  },
  body: { marginHorizontal: -space.xl },
  bodyContent: { paddingHorizontal: space.xl, gap: space.lg },
  grabber: {
    alignSelf: 'center',
    width: GRABBER.width,
    height: GRABBER.height,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceRaised,
  },
}))
