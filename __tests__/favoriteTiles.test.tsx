import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AccessibilityInfo, I18nManager, StyleSheet } from 'react-native'
import i18n from '../src/i18n'
import { Touch } from '../src/components/Touch'
import type { FavouriteTile } from '../src/wallet/favourites'

// jest.setup stubs the row for every other suite. Here reanimated is replaced by a stand-in that
// evaluates each animated style on every render, and gesture-handler by one that keeps the handlers
// each gesture was built with, so a hold, a tap and a drag can be run by hand.
const mockGestures: { kind: string; kept: Record<string, (...args: unknown[]) => void> }[] = []
jest.mock('react-native-reanimated', () => {
  const react = require('react')
  const rn = require('react-native')
  return {
    __esModule: true,
    default: { View: rn.View, Text: rn.Text, createAnimatedComponent: (c: unknown) => c },
    ReduceMotion: { Never: 'never' },
    runOnJS: (fn: unknown) => fn,
    useAnimatedStyle: (updater: () => unknown) => updater(),
    useSharedValue: (value: unknown) => react.useRef({ value }).current,
    withSpring: (to: unknown) => to,
    withTiming: (to: unknown) => to,
  }
})
jest.mock('react-native-gesture-handler', () => {
  const builder = (kind: string) => {
    const kept: Record<string, unknown> = {}
    const self: unknown = new Proxy(
      {},
      {
        get: (_, key: string) => (fn: unknown) => {
          kept[key] = fn
          return self
        },
      },
    )
    mockGestures.push({ kind, kept: kept as Record<string, (...args: unknown[]) => void> })
    return self
  }
  return {
    Gesture: {
      Pan: () => builder('pan'),
      LongPress: () => builder('long'),
      Tap: () => builder('tap'),
      Exclusive: () => builder('exclusive'),
    },
    GestureDetector: ({ children }: { children: React.ReactNode }) => children,
  }
})

const { FavoriteTiles, TILE_WIDTH } = jest.requireActual('../src/components/FavoriteTiles')
const STEP = TILE_WIDTH + 12

const tile = (id: string, name: string): FavouriteTile => ({ id, name, address: `${id}@example.com`, label: name })
const THREE = [tile('a', 'Ana'), tile('b', 'Bia'), tile('c', 'Caio')]

type Handlers = { onOrganise: jest.Mock; onPick: jest.Mock; onReorder: jest.Mock; onRemove: jest.Mock }
const handlers = (): Handlers => ({ onOrganise: jest.fn(), onPick: jest.fn(), onReorder: jest.fn(), onRemove: jest.fn() })

let current: ReactTestRenderer.ReactTestRenderer | null = null
beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false)
})
afterEach(() => {
  if (current) {
    ReactTestRenderer.act(() => current!.unmount())
    current = null
  }
  jest.restoreAllMocks()
  mockGestures.length = 0
})
afterAll(async () => {
  await i18n.changeLanguage('pt-BR')
})

async function mount(h: Handlers, organising = false) {
  mockGestures.length = 0
  await ReactTestRenderer.act(async () => {
    current = ReactTestRenderer.create(<FavoriteTiles tiles={THREE} organising={organising} {...h} />)
  })
  return current!
}

// The gestures built on the last render, one set per tile in tile order.
const last = (kind: string) => mockGestures.filter(g => g.kind === kind).slice(-THREE.length)

const tilesOf = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root.findAll(
    node =>
      typeof node.type === 'string' &&
      node.props.accessible === true &&
      typeof node.props.onAccessibilityAction === 'function',
  )

type Shifted = { transform?: { translateX?: number }[] }
const shiftOf = (tree: ReactTestRenderer.ReactTestRenderer, index: number): number => {
  const slots = tree.root.findAll(
    node =>
      typeof node.type === 'string' &&
      (StyleSheet.flatten(node.props.style) as Shifted | undefined)?.transform?.[0]?.translateX !== undefined,
  )
  return (StyleSheet.flatten(slots[index]!.props.style) as Shifted).transform![0]!.translateX!
}

test('a tap picks the tile and a hold enters organise mode, at rest', async () => {
  const h = handlers()
  await mount(h)

  ReactTestRenderer.act(() => last('tap')[1]!.kept.onStart!())
  expect(h.onPick).toHaveBeenCalledWith(THREE[1])

  ReactTestRenderer.act(() => last('long')[0]!.kept.onStart!())
  expect(h.onOrganise).toHaveBeenCalledTimes(1)
})

test('the hold waits 350 ms, as on Home', async () => {
  await mount(handlers())
  expect(last('long')[0]!.kept.minDuration).toBe(350)
})

test('only organise mode drags, and only it draws the minus', async () => {
  const atRest = await mount(handlers())
  expect(last('pan')[0]!.kept.enabled).toBe(false)
  expect(atRest.root.findAllByType(Touch)).toHaveLength(0)
  ReactTestRenderer.act(() => current!.unmount())

  const h = handlers()
  const organising = await mount(h, true)
  expect(last('pan')[0]!.kept.enabled).toBe(true)
  const minus = organising.root.findAllByType(Touch)
  expect(minus).toHaveLength(3)
  expect(minus[0]!.props.label).toBe(i18n.t('contacts.unfavourite'))

  ReactTestRenderer.act(() => minus[2]!.props.onPress())
  expect(h.onRemove).toHaveBeenCalledWith('c')
})

test('dragging the first tile past the second hands over the swapped order', async () => {
  const h = handlers()
  const tree = await mount(h, true)
  const pan = last('pan')[0]!.kept

  ReactTestRenderer.act(() => {
    pan.onStart!()
    pan.onUpdate!({ translationX: STEP * 0.6, translationY: 0 })
  })
  ReactTestRenderer.act(() => pan.onEnd!())

  expect(h.onReorder).toHaveBeenCalledWith(['b', 'a', 'c'])
  expect(shiftOf(tree, 2)).toBe(2 * STEP)
})

describe('right to left', () => {
  beforeEach(() => {
    jest.replaceProperty(I18nManager, 'isRTL', true)
  })

  test('tiles run leftwards from the start edge, and a drag to the left moves one later', async () => {
    const h = handlers()
    const tree = await mount(h, true)
    expect(shiftOf(tree, 1)).toBe(-STEP)

    const pan = last('pan')[0]!.kept
    ReactTestRenderer.act(() => {
      pan.onStart!()
      pan.onUpdate!({ translationX: -STEP * 0.6, translationY: 0 })
    })
    ReactTestRenderer.act(() => pan.onEnd!())

    expect(h.onReorder).toHaveBeenCalledWith(['b', 'a', 'c'])
  })
})

describe('screen reader', () => {
  const act = (tree: ReactTestRenderer.ReactTestRenderer, index: number, actionName: string) =>
    ReactTestRenderer.act(() => tilesOf(tree)[index]!.props.onAccessibilityAction({ nativeEvent: { actionName } }))
  const names = (tree: ReactTestRenderer.ReactTestRenderer, index: number) =>
    (tilesOf(tree)[index]!.props.accessibilityActions as { name: string }[]).map(a => a.name)

  test('each tile offers move earlier, move later and take out, never past either end', async () => {
    const tree = await mount(handlers())
    expect(names(tree, 0)).toEqual(['activate', 'moveLater', 'takeOut'])
    expect(names(tree, 1)).toEqual(['activate', 'moveEarlier', 'moveLater', 'takeOut'])
    expect(names(tree, 2)).toEqual(['activate', 'moveEarlier', 'takeOut'])
    expect(tilesOf(tree)[0]!.props.accessibilityLabel).toBe('Ana')
  })

  test('each action does what its gesture does, and a move is said aloud', async () => {
    const h = handlers()
    const tree = await mount(h)

    act(tree, 1, 'activate')
    expect(h.onPick).toHaveBeenCalledWith(THREE[1])
    act(tree, 1, 'moveEarlier')
    expect(h.onReorder).toHaveBeenLastCalledWith(['b', 'a', 'c'])
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenLastCalledWith(
      i18n.t('send.favouriteMoved', { position: 1, total: 3 }),
    )
    act(tree, 1, 'moveLater')
    expect(h.onReorder).toHaveBeenLastCalledWith(['a', 'c', 'b'])
    act(tree, 0, 'takeOut')
    expect(h.onRemove).toHaveBeenCalledWith('a')
    expect(h.onOrganise).not.toHaveBeenCalled()
  })
})

test("each tile draws its own contact's photo, and the monogram where it has none (M3)", async () => {
  const { ContactAvatar } = jest.requireActual('../src/components/ContactAvatar')
  const photo = { path: '/mock/Documents/contact-photos/w1/b-1.jpg', crop: null }
  await ReactTestRenderer.act(async () => {
    current = ReactTestRenderer.create(
      <FavoriteTiles tiles={[THREE[0], { ...THREE[1], photo }, THREE[2]]} organising={false} {...handlers()} />,
    )
  })

  expect(current!.root.findAllByType(ContactAvatar).map(avatar => avatar.props.photo ?? null)).toEqual([null, photo, null])
})
