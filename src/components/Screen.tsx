import React, { useEffect, useRef, useState } from 'react'
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  type RefreshControlProps,
  View,
  type StyleProp,
  type ViewStyle,
  useWindowDimensions,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { ScrollGesture } from '../hooks/usePullFeedback'
import type { Scroller } from '../hooks/useRevealAnswer'
import { useRevealFocused } from '../hooks/useRevealFocused'
import { footerFollows, sidePadding, useWindowLayout, type Measure } from '../hooks/useWindowLayout'
import { rhythm, space, textScale } from '../theme'
import { makeStyles } from '../hooks/useTheme'

type Layout = 'plain' | 'padded' | 'center'

// What every footer pads above its action, which is part of the gap when it stands under the content.
const FOOTER_TOP = space.xl

type Props = {
  children: React.ReactNode
  // Off by default, and that is the load-bearing decision here. HistoryScreen returns three different
  // roots from one component: a ScrollView while loading or empty, a centred message for an error, and a
  // FlatList with data. A Screen that scrolled by default would put a virtualised list inside a
  // scroll view, which React Native warns about and which breaks the virtualisation outright.
  //
  // `center` scrolls without it. It holds a message and its buttons, never a list, and at the largest
  // text sizes those pass the screen on both sides, with the last button out of reach. Asked for by
  // nobody, that scroll stands still while the content fits, and a button answers the first tap. A
  // component that draws one of several screens gives each centred one a `key`, or the scroll stays where
  // the last one was left and the next opens under its own title.
  scroll?: boolean
  // Rendered outside the scrolling area, so a call to action stays put while the body moves. Passed
  // as a child of a scrolling Screen instead, a button would scroll away with the content.
  footer?: React.ReactNode
  // Tied to the keyboard rather than to scrolling. With `keyboardShouldPersistTaps`, the first tap on
  // a button while the keyboard is up both dismisses the keyboard and fires the button, instead of
  // only dismissing. ImportScreen's suggestion bar depends on that, and turning it on for every
  // screen would change how each of them answers a tap, so it is opt-in.
  keyboard?: boolean
  // Only a scrolling Screen has anything to pull. A FlatList root takes the same element itself.
  refreshControl?: React.ReactElement<RefreshControlProps>
  layout?: Layout
  // What the content and the footer are held to in a window with width to spare. `step` is for a screen
  // that asks for one thing, a payment or a form, and `column` for everything else.
  measure?: Exclude<Measure, 'usable'>
  style?: StyleProp<ViewStyle>
  contentStyle?: StyleProp<ViewStyle>
  // Any finger landing on the body, scrolling included, for a screen that holds back a change of
  // layout while someone is on it.
  onTouchStart?: () => void
  // The drag and the glide of a scrolling Screen, which a view around it never hears.
  scrollGesture?: ScrollGesture
  // The scroll view of a scrolling Screen, for a hook that moves it. Never with `keyboard`, whose own
  // reveal holds the same ref and handlers.
  scroller?: Scroller
}

// The app's screen root is `{ flex: 1, backgroundColor: colors.background }` plus one of three
// content layouts.
//
// It also owns the bottom inset, `space.xl + insets.bottom`, because a screen that forgets it puts its
// last row under the home indicator.
//
// And the side insets and the width of the content. Both are padding on the content, so the background,
// the scroll area and its indicator fill the window at any size, and a window that changes size changes
// a style and mounts nothing. A `plain` screen that does not scroll is left alone: it hosts a list, and
// the list pads its own content by the same measure, or it would scroll in a strip.
//
// A screen whose root is not a plain background, such as SplashScreen's Animated.View, stays out on
// purpose. Giving this a background prop or an `as` prop to fit one would reopen the door it exists to
// close.
export function Screen({
  children,
  scroll = false,
  footer,
  keyboard = false,
  refreshControl,
  layout = 'plain',
  measure = 'column',
  style,
  contentStyle,
  onTouchStart,
  scrollGesture,
  scroller,
}: Props): React.JSX.Element {
  const styles = useStyles()
  const insets = useSafeAreaInsets()
  const page = useWindowLayout()
  const scrolls = scroll || layout === 'center'
  // Applied in all four combinations of scroll and layout, and zeroed only by a footer, so `plain`
  // without `scroll` gets the inset like every other combination.
  // With a footer the whole bottom of the screen belongs to the footer: its own top padding is the
  // gap after the content, and the inset under it is the clearance over the home indicator. The
  // content contributes nothing, or the two stack into a double gap and 34pt of empty list sits
  // behind the footer where no screenshot shows it.
  const bottom = { paddingBottom: footer ? 0 : space.xl + insets.bottom }
  const asked = [styles[layout], bottom, contentStyle]
  const sides = scrolls || layout !== 'plain' ? sidePadding(page, measure, asked) : undefined
  const content = sides ? [...asked, sides] : asked

  // `style` lands on the outermost element in every case, footer or not, so one prop never means two
  // things depending on another prop.
  const outer = footer ? undefined : style

  const reveal = useRevealFocused(scroll && keyboard)

  // The body then takes its content's height and gives way once that passes the window, which puts the
  // footer back at the bottom. Only a body that scrolls can give way. The basis Yoga keeps from this
  // style (Regroup.tsx) is harmless on the way back to `screen`, since a ScrollView shrinks by default.
  const follows = scrolls && footerFollows(page)

  const body = scrolls ? (
    <ScrollView
      ref={reveal.list}
      style={[footer && follows ? styles.follows : styles.screen, outer]}
      contentContainerStyle={content}
      refreshControl={refreshControl}
      onTouchStart={onTouchStart}
      {...scrollGesture}
      alwaysBounceVertical={scroll ? undefined : false}
      // Only when this screen says it has a keyboard. See the note on the prop.
      keyboardShouldPersistTaps={keyboard || !scroll ? 'handled' : 'never'}
      {...reveal.scrollProps}
      {...scroller}>
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.screen, content, outer]} onTouchStart={onTouchStart}>
      {children}
    </View>
  )

  const stacked = footer ? (
    // A centred message and its footer stay in the middle as one block.
    <View style={follows && layout === 'center' ? [styles.screen, styles.middle, style] : [styles.screen, style]}>
      {body}
      <View
        style={{
          paddingBottom: insets.bottom,
          ...(follows && { marginTop: rhythm.groupToAction - FOOTER_TOP }),
          ...sidePadding(page, measure),
        }}>
        {footer}
      </View>
    </View>
  ) : (
    body
  )

  if (!keyboard) {
    return stacked
  }
  return <KeyboardScreen>{stacked}</KeyboardScreen>
}

// The part of a footer that is a call to action GradientButton draws concealed: a disabled primary
// button is invisible and keeps its box, so nothing moves when it turns on. With the keyboard up
// that box is an empty band of 120 to 140pt right above the keyboard, over what is being typed, so
// while the keyboard is up a concealed action gives its box back. With the keyboard down it keeps
// it. A component rather than a Screen prop, because a footer can carry more than its action, such
// as ImportScreen's word suggestions, which have to stay while typing.
export function FooterAction({
  concealed,
  children,
}: {
  concealed: boolean
  children: React.ReactNode
}): React.JSX.Element | null {
  const keyboardUp = useKeyboardUp()
  return concealed && keyboardUp ? null : <>{children}</>
}

// Everything a footer draws above its actions, in one of these: a summary, a caption, the answer to a
// tap. Screen stacks its footer under the body with no cap, so at the largest text size a loose line
// grows past the screen, takes the action with it and leaves the body no height. This one follows its
// content up to a share of the window and then scrolls inside itself, so the action under it stays in
// view and in the accessibility tree. Shorter than the cap, it lays out as a plain View would.
export function FooterAnswer({ children }: { children: React.ReactNode }): React.JSX.Element {
  const styles = useStyles()
  const { height } = useWindowDimensions()
  const cap = height * textScale.footerAnswerShare
  const list = useRef<ScrollView>(null)
  const flashedAt = useRef(0)
  // iOS shows a scroll indicator only while scrolling, so an answer cut at the cap would look whole.
  // It is flashed once for each height past the cap, since an answer that takes another's place is cut
  // too. Android keeps its bar drawn.
  const onContentSizeChange = (_width: number, contentHeight: number) => {
    const passes = contentHeight > cap
    if (passes && contentHeight !== flashedAt.current && Platform.OS === 'ios') {
      list.current?.flashScrollIndicators()
    }
    flashedAt.current = passes ? contentHeight : 0
  }
  return (
    <ScrollView
      ref={list}
      testID="footer-answer"
      style={[styles.footerAnswer, { maxHeight: cap }]}
      alwaysBounceVertical={false}
      persistentScrollbar
      keyboardShouldPersistTaps="handled"
      onContentSizeChange={onContentSizeChange}>
      {children}
    </ScrollView>
  )
}

// What a centred Screen holds across its whole width, a message and its buttons as one block. The
// centred layout otherwise sizes each child to its own content, a button to its label.
export function CenterStack({ children }: { children: React.ReactNode }): React.JSX.Element {
  const styles = useStyles()
  return <View style={styles.centerStack}>{children}</View>
}

// keyboardDidShow and keyboardDidHide, which both platforms send, rather than the will events that
// only iOS does.
function useKeyboardUp(): boolean {
  const [up, setUp] = useState(() => Keyboard.isVisible())
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => setUp(true))
    const hidden = Keyboard.addListener('keyboardDidHide', () => setUp(false))
    return () => {
      shown.remove()
      hidden.remove()
    }
  }, [])
  return up
}

// Padding on both platforms. On Android 15 and later an app targeting SDK 35 is drawn edge to edge,
// and React Native turns that on by itself (`updateEdgeToEdgeFeatureFlag` in WindowUtil.kt), whatever
// `edgeToEdgeEnabled` says. An edge-to-edge window is not resized for the keyboard, so
// `adjustResize` in the manifest no longer moves anything. Where the system does still resize, the
// avoider measures no overlap and adds nothing.
//
// The offset is where the avoider starts in the window. KeyboardAvoidingView compares its frame,
// which is relative to its parent, with the keyboard's top, which is in window coordinates, so under
// a native header it would leave the header's height of content behind the keyboard.
function KeyboardScreen({ children }: { children: React.ReactNode }): React.JSX.Element {
  const styles = useStyles()
  const frame = useRef<View>(null)
  const [top, setTop] = useState(0)
  return (
    <View
      ref={frame}
      style={styles.screen}
      onLayout={() => frame.current?.measureInWindow((_x, y) => setTop(y))}>
      <KeyboardAvoidingView style={styles.screen} behavior="padding" keyboardVerticalOffset={top}>
        {children}
      </KeyboardAvoidingView>
    </View>
  )
}

// Exported so a test can assert that a layout contributes nothing, which asserting key by key
// cannot: every key not named stays free to appear.
export const useStyles = makeStyles(colors => ({
  screen: { flex: 1, backgroundColor: colors.background },
  follows: { flexGrow: 0, flexShrink: 1, backgroundColor: colors.background },
  middle: { justifyContent: 'center' },
  // The three content layouts. They are exclusive, which is why this is one string prop rather than
  // three booleans that could be combined into nonsense.
  plain: {},
  // Horizontal and top only, because the bottom comes from the inset above, and a bottom margin
  // cannot be right without knowing the device.
  padded: { paddingHorizontal: space.xl, paddingTop: space.xl },
  // flexGrow rather than flex. As a content container, `flex: 1` pins the content to the viewport
  // height so it can never exceed it and the scroll never happens, which is precisely the case
  // `center` exists for: an empty state that still has to scroll at a large text size.
  center: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.xl,
  },
  centerStack: {
    alignSelf: 'stretch',
    gap: space.md,
  },
  // flexGrow 0 so the answer takes its content's height, never the footer's spare room. No gap of its
  // own: the answers inside keep the spacing their footer gave them.
  footerAnswer: { flexGrow: 0 },
}))
