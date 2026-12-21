import React, { useEffect } from 'react'
import { AccessibilityInfo, View, type AccessibilityActionEvent } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated'
import { ContactAvatar } from './ContactAvatar'
import { TabIcon } from './TabIcon'
import { Touch } from './Touch'
import { Txt } from './Txt'
import { font, radius, space } from '../theme'
import { useReduceMotion } from '../hooks/useReduceMotion'
import { useReorderDrag, type Positions } from '../hooks/useReorderDrag'
import { makeStyles, useColors } from '../hooks/useTheme'
import type { FavouriteTile } from '../wallet/favourites'

const PHOTO = 56
const MINUS = 22
// A tile is the photo with a little room each side for a longer first name, and one caption line under
// it: 72 by 84, as drawn.
export const TILE_WIDTH = PHOTO + 2 * space.sm
export const TILE_HEIGHT = PHOTO + space.sm + font.leading.sm
const STEP = TILE_WIDTH + space.md
// Quicker than the default, as in AssetList, with motion decided by useReduceMotion rather than read once.
const SPRING = { mass: 0.7, damping: 20, stiffness: 300, reduceMotion: ReduceMotion.Never }

type Props = {
  tiles: FavouriteTile[]
  organising: boolean
  onOrganise: () => void
  onPick: (tile: FavouriteTile) => void
  onReorder: (ids: string[]) => void
  onRemove: (id: string) => void
}

/** The width the tiles take, which the row scrolls over. */
export function favouriteTilesWidth(count: number): number {
  return count === 0 ? 0 : count * TILE_WIDTH + (count - 1) * space.md
}

// Send's favourites, a photo and a first name each. A tap picks; a hold enters organise mode, where the
// drag Home's assets and the wallets use reorders them and the minus takes one out of the favourites.
// One tree serves both modes, as in AssetList.
export function FavoriteTiles({ tiles, organising, onOrganise, onPick, onReorder, onRemove }: Props): React.JSX.Element {
  const reduced = useReduceMotion()
  const { t } = useTranslation()
  const positions = useSharedValue<Positions>(Object.fromEntries(tiles.map((tile, index) => [tile.id, index])))
  const activeId = useSharedValue<string | null>(null)

  useEffect(() => {
    positions.value = Object.fromEntries(tiles.map((tile, index) => [tile.id, index]))
  }, [tiles, positions])

  // A screen reader's move, one place at a time through the drag's own write, then said aloud.
  function move(index: number, by: -1 | 1) {
    const to = index + by
    if (to < 0 || to >= tiles.length) {
      return
    }
    const ids = tiles.map(tile => tile.id)
    ;[ids[index], ids[to]] = [ids[to]!, ids[index]!]
    onReorder(ids)
    AccessibilityInfo.announceForAccessibility(t('send.favouriteMoved', { position: to + 1, total: tiles.length }))
  }

  return (
    <View style={{ width: favouriteTilesWidth(tiles.length), height: TILE_HEIGHT }}>
      {tiles.map((tile, index) => (
        <Tile
          key={tile.id}
          tile={tile}
          index={index}
          count={tiles.length}
          organising={organising}
          positions={positions}
          activeId={activeId}
          reduced={reduced}
          onOrganise={onOrganise}
          onPick={onPick}
          onReorder={onReorder}
          onRemove={onRemove}
          onMove={by => move(index, by)}
        />
      ))}
    </View>
  )
}

type TileProps = {
  tile: FavouriteTile
  index: number
  count: number
  organising: boolean
  positions: SharedValue<Positions>
  activeId: SharedValue<string | null>
  reduced: boolean
  onOrganise: () => void
  onPick: (tile: FavouriteTile) => void
  onReorder: (ids: string[]) => void
  onRemove: (id: string) => void
  onMove: (by: -1 | 1) => void
}

function Tile({
  tile,
  index,
  count,
  organising,
  positions,
  activeId,
  reduced,
  onOrganise,
  onPick,
  onReorder,
  onRemove,
  onMove,
}: TileProps): React.JSX.Element {
  const styles = useStyles()
  const colors = useColors()
  const { t } = useTranslation()
  const id = tile.id
  // Tiles sit from the start edge and the drag runs along x, so in a right-to-left language the first is
  // on the right and each next one further left.
  const { pan, slotStyle } = useReorderDrag({
    id,
    count,
    step: STEP,
    axis: 'x',
    enabled: organising,
    positions,
    activeId,
    spring: SPRING,
    reduced,
    onReorder,
  })

  const longPress = Gesture.LongPress()
    .enabled(!organising)
    .minDuration(350)
    .onStart(() => runOnJS(onOrganise)())

  // `onStart`, for the reason AssetList gives: inside Exclusive a tap ends without success.
  const tap = Gesture.Tap()
    .enabled(!organising)
    .onStart(() => runOnJS(onPick)(tile))

  const gesture = organising ? pan : Gesture.Exclusive(longPress, tap)

  // The same key either way, since a key the style stops setting keeps its last value on the view.
  const liftStyle = useAnimatedStyle(() => ({
    transform: [{ scale: reduced ? 1 : withSpring(activeId.value === id ? 1.04 : 1, SPRING) }],
  }))

  // What a screen reader offers, since it reaches no gesture: pick, which a tap does, the moves a drag
  // makes, never past either end, and taking the contact out of the favourites, which the minus does.
  const actions = [
    ...(organising ? [] : [{ name: 'activate' }]),
    ...(index > 0 ? [{ name: 'moveEarlier', label: t('send.favouriteEarlier') }] : []),
    ...(index < count - 1 ? [{ name: 'moveLater', label: t('send.favouriteLater') }] : []),
    { name: 'takeOut', label: t('contacts.unfavourite') },
  ]
  function onAction(event: AccessibilityActionEvent) {
    switch (event.nativeEvent.actionName) {
      case 'activate':
        onPick(tile)
        break
      case 'moveEarlier':
        onMove(-1)
        break
      case 'moveLater':
        onMove(1)
        break
      case 'takeOut':
        onRemove(id)
        break
    }
  }

  return (
    <Animated.View style={[styles.slot, slotStyle]}>
      <GestureDetector gesture={gesture}>
        <Animated.View
          style={[styles.tile, liftStyle]}
          accessible
          accessibilityRole={organising ? undefined : 'button'}
          accessibilityLabel={tile.name}
          accessibilityActions={actions}
          onAccessibilityAction={onAction}>
          <ContactAvatar name={tile.name} photo={tile.photo} size={PHOTO} />
          <Txt role="caption" lines={1} style={styles.name}>
            {tile.label}
          </Txt>
        </Animated.View>
      </GestureDetector>
      {/* Mounted only while organising, so at rest a touch on the photo's corner is a tap on the tile. */}
      {organising && (
        <View style={styles.minusSlot}>
          <Touch
            onPress={() => onRemove(id)}
            feedback="link"
            size={MINUS}
            hitSlop={space.md}
            label={t('contacts.unfavourite')}
            style={styles.minus}>
            <TabIcon name="minus" color={colors.onDanger} size={16} strokeWidth={3} />
          </Touch>
        </View>
      )}
    </Animated.View>
  )
}

const useStyles = makeStyles(colors => ({
  slot: {
    position: 'absolute',
    top: 0,
    start: 0,
    width: TILE_WIDTH,
    height: TILE_HEIGHT,
  },
  tile: {
    flex: 1,
    alignItems: 'center',
    gap: space.sm,
  },
  name: {
    maxWidth: TILE_WIDTH,
    textAlign: 'center',
  },
  // Over the photo's top start corner, as Home's minus sits at the start of its row.
  minusSlot: {
    position: 'absolute',
    top: 0,
    start: space.xs,
  },
  // Touch's `size` gives the box.
  minus: {
    borderRadius: radius.full,
    borderCurve: 'continuous',
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
}))
