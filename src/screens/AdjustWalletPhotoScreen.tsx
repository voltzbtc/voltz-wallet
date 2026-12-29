import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Image, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useTranslation } from 'react-i18next'
import type { RootStackParamList } from '../navigation/RootNavigator'
import { CENTRED, coverSize, cropRect, moveView, type CropView, type Point } from '../wallet/photoCrop'
import { discardPickedImage } from '../wallet/walletImage'
import { GradientButton } from '../components/GradientButton'
import { Screen } from '../components/Screen'
import { useTextSizes } from '../components/Text'
import { Txt } from '../components/Txt'
import { font, space } from '../theme'
import { useColors } from '../hooks/useTheme'
import { boxWidth, sidePadding, useWindowLayout } from '../hooks/useWindowLayout'

// The largest the circle grows on a wide window, so the photo stays one glance on a tablet.
const MAX_CIRCLE = 360

// The actions stand beside the photo in a window this wide and lower than this, where under it they and
// the words would leave the circle less than half the height.
const BESIDE = { from: 512, under: 600 }
const ACTIONS = 240
// Under this height the spaces around the circle close and the two actions share a row at any text size,
// their labels shrinking on one line, since stacked they would take most of what it has.
const SHORT = 480
// The height of the window the words over the actions need, which grows with their text size. With less of it
// they go and the labels keep one line, or the largest sizes would leave no circle at all. Measured over the
// 24 languages, for a circle of about 60 in a low window and 120 in a taller one.
const WORDS = { low: { base: 180, scaled: 170 }, tall: { base: 260, scaled: 220 } }

type Touchpoint = { pageX: number; pageY: number }

// Where a gesture began, which every move is measured from. A finger landing or lifting starts it
// again from where the photo is, so the photo never jumps when a pinch becomes a drag.
type Gesture = { start: CropView; from: Point; spread: number; fingers: number }

// The photo just picked or taken, moved and zoomed inside the circle its avatar will be. Use hands the
// crop back to the screen that opened it, Edit wallet or a contact's; leaving any other way (Cancel, back,
// the swipe) drops the picker's copy and leaves the photo there as it was.
export function AdjustWalletPhotoScreen(): React.JSX.Element {
  const colors = useColors()
  const { t } = useTranslation()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const { uri, width, height, returnTo } = useRoute<RouteProp<RootStackParamList, 'AdjustWalletPhoto'>>().params
  const page = useWindowLayout()
  const insets = useSafeAreaInsets()
  const sizes = useTextSizes()
  const beside = page.usable >= BESIDE.from && page.height < BESIDE.under
  const short = page.height < SHORT
  const inRow = short && !beside
  const words = beside || short ? WORDS.low : WORDS.tall
  const hinted = page.height >= words.base + words.scaled * sizes.growth(font.size.sm)
  const oneLine = inRow || !hinted
  const above = beside || short ? space.md : space.xl

  // The box the stage is given, since its photo, its mask and the touches on it are all placed from the
  // middle. Until the first layout it is the one the stage asks for.
  const [given, setGiven] = useState<{ width: number; height: number } | null>(null)
  const askedWidth = beside ? page.usable - ACTIONS - space.xl * 2 : boxWidth(page, 'step')
  const stageWidth = given?.width ?? askedWidth
  // In one column the stage asks for the circle its width takes, and gives way to the words and actions.
  const askedHeight = Math.min(stageWidth - space.xl * 2, MAX_CIRCLE) + above * 2
  const stageHeight = given?.height ?? askedHeight
  const diameter = Math.max(0, Math.min(stageWidth - space.xl * 2, stageHeight - above * 2, MAX_CIRCLE))
  const [view, setView] = useState<CropView>(CENTRED)
  const current = useRef(view)
  const gesture = useRef<Gesture | null>(null)
  const stage = useRef<View>(null)
  // The circle's centre on the page, read as a gesture begins.
  const centre = useRef<Point>({ x: 0, y: 0 })
  const settled = useRef(false)

  // A gesture is measured in the circle it began in, so one held through a fold or a resize begins again in the
  // new one, from where the photo is. The circle can change alone, since the space around it follows the window.
  useLayoutEffect(() => {
    gesture.current = null
  }, [stageWidth, stageHeight, diameter])

  useEffect(
    () => () => {
      if (!settled.current) {
        discardPickedImage(uri)
      }
    },
    [uri],
  )

  function cancel() {
    settled.current = true
    discardPickedImage(uri)
    navigation.goBack()
  }

  function use() {
    settled.current = true
    const photo = { uri, crop: cropRect(current.current, width, height) }
    // Merged, so the contact the editor was opened on stays its params.
    if (returnTo === 'ContactEdit') {
      navigation.popTo('ContactEdit', { photo }, { merge: true })
    } else {
      navigation.popTo('EditWallet', { photo }, { merge: true })
    }
  }

  // In circle diameters from the circle's centre, the unit the crop math works in.
  function midpoint(touches: Touchpoint[]): Point {
    const x = touches.reduce((sum, touch) => sum + touch.pageX, 0) / touches.length
    const y = touches.reduce((sum, touch) => sum + touch.pageY, 0) / touches.length
    return { x: (x - centre.current.x) / diameter, y: (y - centre.current.y) / diameter }
  }

  function spread(touches: Touchpoint[]): number {
    if (touches.length < 2) {
      return 0
    }
    return Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY) / diameter
  }

  function begin(touches: Touchpoint[]) {
    gesture.current = { start: current.current, from: midpoint(touches), spread: spread(touches), fingers: touches.length }
  }

  function touchesOf(event: GestureResponderEvent): Touchpoint[] {
    const { touches, pageX, pageY } = event.nativeEvent
    return touches?.length ? touches : [{ pageX, pageY }]
  }

  function grant(event: GestureResponderEvent) {
    // The stage alone takes touches, its photo and mask let them through, so the location is on the
    // stage, whose centre is the circle's.
    const { pageX, pageY, locationX, locationY } = event.nativeEvent
    centre.current = { x: pageX - locationX + stageWidth / 2, y: pageY - locationY + stageHeight / 2 }
    begin(touchesOf(event))
  }

  function move(event: GestureResponderEvent) {
    const touches = touchesOf(event)
    const began = gesture.current
    if (!began) {
      // The circle changed under the finger, so where it stands is asked of the stage and not of the touch: on
      // Android a move's location is on whatever view the finger is over by now. `measure` answers at once and
      // counts from the root, as a touch's page does; `measureInWindow` adds where the root is in the window.
      stage.current?.measure((_x, _y, across, tall, left, top) => {
        centre.current = { x: left + across / 2, y: top + tall / 2 }
        begin(touches)
      })
      return
    }
    if (touches.length !== began.fingers) {
      begin(touches)
      return
    }
    const now = spread(touches)
    const factor = began.spread > 0 && now > 0 ? now / began.spread : 1
    const next = moveView(began.start, began.from, midpoint(touches), factor, width, height)
    current.current = next
    setView(next)
  }

  function end() {
    gesture.current = null
  }

  // Drawn at its zoomed size rather than scaled, so the platform decodes it at the size it shows and
  // a zoomed photo stays sharp.
  const cover = coverSize(width, height)
  const photoWidth = cover.width * view.zoom * diameter
  const photoHeight = cover.height * view.zoom * diameter
  const radius = diameter / 2
  const cx = stageWidth / 2
  const cy = stageHeight / 2
  // The page dimmed around the circle, so what falls outside the avatar still shows where it is.
  const mask = `M0 0H${stageWidth}V${stageHeight}H0Z M${cx - radius} ${cy}a${radius} ${radius} 0 1 0 ${diameter} 0a${radius} ${radius} 0 1 0 ${-diameter} 0Z`

  return (
    <Screen
      contentStyle={[
        beside && [styles.beside, { paddingBottom: insets.bottom }],
        sidePadding(page, beside ? 'usable' : 'step'),
      ]}>
      <View
        ref={stage}
        testID="adjust-stage"
        style={[styles.stage, beside ? { width: askedWidth } : [styles.above, { marginTop: above, height: askedHeight }]]}
        onLayout={(event: LayoutChangeEvent) => {
          const box = event.nativeEvent.layout
          setGiven({ width: box.width, height: box.height })
        }}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={grant}
        onResponderMove={move}
        onResponderRelease={end}
        onResponderTerminate={end}>
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Image
            source={{ uri }}
            style={[
              styles.photo,
              {
                width: photoWidth,
                height: photoHeight,
                left: (stageWidth - photoWidth) / 2,
                top: (stageHeight - photoHeight) / 2,
                transform: [{ translateX: view.x * diameter }, { translateY: view.y * diameter }],
              },
            ]}
          />
          {/* Whole, since react-native-svg drops the fraction of its own size and would leave an edge undimmed. */}
          <Svg width={Math.ceil(stageWidth)} height={Math.ceil(stageHeight)}>
            <Path d={mask} fill={colors.scrim} fillRule="evenodd" />
          </Svg>
        </View>
      </View>
      {/* Mounted for the side it draws, or Yoga would keep the basis of the other. */}
      <View key={beside ? 'beside' : inRow ? 'row' : 'column'} style={beside ? styles.panelBeside : styles.panel}>
        {hinted && (
          <Txt role="caption" tone="muted" style={[styles.hint, !beside && styles.hintUnder]}>
            {t('adjustPhoto.hint')}
          </Txt>
        )}
        <View style={[styles.actions, !beside && styles.actionsUnder, inRow && styles.actionsInRow]}>
          <View style={inRow && styles.half}>
            <GradientButton singleLine={oneLine} fills={inRow} label={t('adjustPhoto.use')} onPress={use} />
          </View>
          <View style={inRow && styles.half}>
            <GradientButton singleLine={oneLine} fills={inRow} label={t('editWallet.cancel')} variant="secondary" onPress={cancel} />
          </View>
        </View>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  beside: {
    flexDirection: 'row',
  },
  stage: {
    overflow: 'hidden',
  },
  above: {
    flexShrink: 1,
  },
  photo: {
    position: 'absolute',
  },
  panel: {
    flexGrow: 1,
  },
  panelBeside: {
    width: ACTIONS + space.xl * 2,
    justifyContent: 'center',
    gap: space.lg,
    paddingHorizontal: space.xl,
  },
  hint: {
    textAlign: 'center',
  },
  hintUnder: {
    marginTop: space.lg,
    paddingHorizontal: space.xl,
  },
  actions: {
    gap: space.md,
  },
  // At the bottom of the page, whose own padding stands under them, with the stage's gap above.
  actionsUnder: {
    marginTop: 'auto',
    paddingHorizontal: space.xl,
    paddingTop: space.lg,
  },
  actionsInRow: {
    flexDirection: 'row',
  },
  half: {
    flex: 1,
  },
})
