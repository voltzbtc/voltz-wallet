import { I18nManager } from 'react-native'
import { Gesture } from 'react-native-gesture-handler'
import {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
  type WithSpringConfig,
} from 'react-native-reanimated'
import { alpha, layer } from '../theme'

// Each item's slot, by id, shared by every item of one list.
export type Positions = Record<string, number>

type Args = {
  id: string
  count: number
  // From one slot to the next along the list.
  step: number
  // A column moves on y; a row moves on x, and runs leftwards in a right-to-left language.
  axis: 'x' | 'y'
  enabled: boolean
  positions: SharedValue<Positions>
  activeId: SharedValue<string | null>
  spring: WithSpringConfig
  // Under reduced motion the items a drag passes jump to their slots.
  reduced: boolean
  onReorder: (ids: string[]) => void
}

// The one drag that reorders a list in the app: Home's assets, the wallets and Send's favourites. The
// item under the finger takes the slot it is over and the item there takes its old one, and the whole
// order is handed over when the finger lifts. `offset` is where the lifted item is drawn, measured along
// the list from its start, and `slotStyle` places each item: the lifted one under the finger and over
// the rest, the others receding and springing to their slots while a drag is on.
export function useReorderDrag({ id, count, step, axis, enabled, positions, activeId, spring, reduced, onReorder }: Args) {
  const offset = useSharedValue(0)
  const startIndex = useSharedValue(0)
  const sign = axis === 'x' && I18nManager.isRTL ? -1 : 1

  const pan = Gesture.Pan()
    .enabled(enabled)
    .onStart(() => {
      activeId.value = id
      startIndex.value = positions.value[id]
      offset.value = startIndex.value * step
    })
    .onUpdate(event => {
      const moved = axis === 'x' ? sign * event.translationX : event.translationY
      offset.value = startIndex.value * step + moved
      const target = Math.min(Math.max(Math.round(offset.value / step), 0), count - 1)
      const current = positions.value[id]
      if (target !== current) {
        const next: Positions = {}
        for (const key in positions.value) {
          next[key] = positions.value[key] === target ? current : positions.value[key]
        }
        next[id] = target
        positions.value = next
      }
    })
    .onEnd(() => {
      offset.value = withSpring(positions.value[id] * step, spring)
      activeId.value = null
      const order: string[] = []
      for (let i = 0; i < count; i++) {
        for (const key in positions.value) {
          if (positions.value[key] === i) {
            order.push(key)
          }
        }
      }
      runOnJS(onReorder)(order)
    })

  const slotStyle = useAnimatedStyle(() => {
    const isActive = activeId.value === id
    const someone = activeId.value !== null
    const rest = sign * positions.value[id] * step
    // Static when nothing is lifted, so items do not jitter on mount.
    const at = isActive ? sign * offset.value : someone && !reduced ? withSpring(rest, spring) : rest
    return {
      ...(axis === 'y' ? { top: at } : { transform: [{ translateX: at }] }),
      zIndex: isActive ? layer.lifted : 0,
      opacity: someone && !isActive ? alpha.receded : 1,
    }
  })

  return { pan, offset, slotStyle }
}
