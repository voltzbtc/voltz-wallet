import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { I18nManager, Image, StyleSheet, View } from 'react-native'
import i18n from '../src/i18n'
import { AdjustWalletPhotoScreen } from '../src/screens/AdjustWalletPhotoScreen'
import { GradientButton } from '../src/components/GradientButton'
import { discardPickedImage } from '../src/wallet/walletImage'
import { layout, space } from '../src/theme'
import { restoreWindow, setWindow } from './support/window'
import { clearance, setSideInsets, WIDE } from './support/clearance'

// The adjust step hands Edit wallet a crop on Use and nothing else. Any other way out drops the
// picker's copy, so the wallet's photo, crop and colour stay as they were, which Edit wallet holds by
// changing nothing until a photo comes back.

const mockGoBack = jest.fn()
const mockPopTo = jest.fn()
let mockParams: { uri: string; width: number; height: number; returnTo?: 'EditWallet' | 'ContactEdit' } = {
  uri: 'file:///cache/picked.jpg',
  width: 1000,
  height: 1000,
}

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: mockGoBack, popTo: mockPopTo }),
  useRoute: () => ({ params: mockParams }),
}))
jest.mock('../src/wallet/walletImage', () => ({ discardPickedImage: jest.fn(async () => undefined) }))

// The window is 320 wide, so the circle is 320 less the gutters, centred on a stage 320 wide.
const DIAMETER = 320 - space.xl * 2
// Where the stage sits on the page, and so the circle's centre there.
const STAGE_TOP = 100
const CENTRE = { x: 160, y: STAGE_TOP + (DIAMETER + space.xl * 2) / 2 }

let tree: ReactTestRenderer.ReactTestRenderer

async function render(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<AdjustWalletPhotoScreen />)
  })
}

const stage = () => tree.root.find(n => n.props.testID === 'adjust-stage' && typeof n.props.onResponderGrant === 'function')

function event(touches: { x: number; y: number }[]) {
  const pages = touches.map(t => ({ pageX: t.x, pageY: t.y }))
  return {
    nativeEvent: {
      touches: pages,
      pageX: pages[0].pageX,
      pageY: pages[0].pageY,
      locationX: pages[0].pageX,
      locationY: pages[0].pageY - STAGE_TOP,
    },
  }
}

async function gesture(...frames: { x: number; y: number }[][]): Promise<void> {
  await ReactTestRenderer.act(async () => {
    stage().props.onResponderGrant(event(frames[0]))
    for (const frame of frames.slice(1)) {
      stage().props.onResponderMove(event(frame))
    }
    stage().props.onResponderRelease(event(frames[frames.length - 1]))
  })
}

async function press(label: string): Promise<void> {
  const button = tree.root.findAllByType(GradientButton).find(b => b.props.label === label)!
  await ReactTestRenderer.act(async () => button.props.onPress())
}

function used() {
  expect(mockPopTo).toHaveBeenCalledTimes(1)
  const [name, params, options] = mockPopTo.mock.calls[0]
  expect(name).toBe('EditWallet')
  expect(options).toEqual({ merge: true })
  return params.photo
}

const near = (crop: Record<string, number>, expected: Record<string, number>) => {
  for (const key of Object.keys(expected)) {
    expect(crop[key]).toBeCloseTo(expected[key], 6)
  }
}

beforeEach(() => {
  setWindow(320, 640)
  jest.clearAllMocks()
  mockParams = { uri: 'file:///cache/picked.jpg', width: 1000, height: 1000 }
})

const setRTL = (rtl: boolean): void => {
  Object.defineProperty(I18nManager, 'isRTL', { configurable: true, value: rtl })
}

afterEach(() => {
  setRTL(false)
  setSideInsets(0, 0)
  restoreWindow()
})

const host = () => tree.root.find(n => n.props.testID === 'adjust-stage' && typeof n.type === 'string')
const flat = (node: ReactTestRenderer.ReactTestInstance) => StyleSheet.flatten(node.props.style) ?? {}

async function give(width: number, height: number): Promise<void> {
  await ReactTestRenderer.act(async () => {
    host().props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height } } })
  })
}

// The dimmed page and the circle left clear in it, as drawn.
function drawn() {
  const [, width, height, left, middle, radius, across] =
    /^M0 0H([\d.]+)V([\d.]+)H0Z M([\d.]+) ([\d.]+)a([\d.]+) [\d.]+ 0 1 0 ([\d.]+) 0a/
      .exec(tree.root.findAll(node => node.props.fillRule === 'evenodd')[0]!.props.d)!
      .map(Number)
  return { width, height, left, middle, radius, across }
}

describe('leaving', () => {
  test('Cancel discards the picker copy and hands nothing back', async () => {
    await render()
    await press(i18n.t('editWallet.cancel'))
    expect(discardPickedImage).toHaveBeenCalledWith('file:///cache/picked.jpg')
    expect(mockGoBack).toHaveBeenCalledTimes(1)
    expect(mockPopTo).not.toHaveBeenCalled()
    await ReactTestRenderer.act(async () => tree.unmount())
    expect(discardPickedImage).toHaveBeenCalledTimes(1)
  })

  test('going back by the header or a swipe discards the picker copy too', async () => {
    await render()
    await ReactTestRenderer.act(async () => tree.unmount())
    expect(discardPickedImage).toHaveBeenCalledWith('file:///cache/picked.jpg')
    expect(mockPopTo).not.toHaveBeenCalled()
  })

  test('Use hands the photo and its crop back and keeps the copy for the save', async () => {
    await render()
    await press(i18n.t('adjustPhoto.use'))
    expect(used()).toEqual({ uri: 'file:///cache/picked.jpg', crop: { x: 0, y: 0, w: 1, h: 1 } })
    await ReactTestRenderer.act(async () => tree.unmount())
    expect(discardPickedImage).not.toHaveBeenCalled()
  })

  test("Use goes back to the wallet's screen by default and to the contact's when that opened it", async () => {
    await render()
    await press(i18n.t('adjustPhoto.use'))
    expect(mockPopTo).toHaveBeenLastCalledWith('EditWallet', expect.anything(), { merge: true })

    mockParams = { ...mockParams, returnTo: 'ContactEdit' }
    await render()
    await press(i18n.t('adjustPhoto.use'))
    expect(mockPopTo).toHaveBeenLastCalledWith(
      'ContactEdit',
      { photo: { uri: 'file:///cache/picked.jpg', crop: { x: 0, y: 0, w: 1, h: 1 } } },
      { merge: true },
    )
  })
})

describe('the gestures', () => {
  test('untouched, a landscape photo gives its middle square', async () => {
    mockParams = { ...mockParams, width: 2000, height: 1000 }
    await render()
    await press(i18n.t('adjustPhoto.use'))
    near(used().crop, { x: 0.25, y: 0, w: 0.5, h: 1 })
  })

  test('a drag moves the photo, and past its edge it stops there', async () => {
    mockParams = { ...mockParams, width: 2000, height: 1000 }
    await render()
    // A quarter of a diameter to the right shows more of the photo's left.
    await gesture([CENTRE], [{ x: CENTRE.x + DIAMETER / 4, y: CENTRE.y }])
    await gesture([CENTRE], [{ x: CENTRE.x + DIAMETER * 5, y: CENTRE.y + DIAMETER * 5 }])
    await press(i18n.t('adjustPhoto.use'))
    near(used().crop, { x: 0, y: 0, w: 0.5, h: 1 })
  })

  test('a pinch zooms around the fingers and draws the photo at its zoomed size', async () => {
    await render()
    await gesture(
      [
        { x: CENTRE.x - 50, y: CENTRE.y },
        { x: CENTRE.x + 50, y: CENTRE.y },
      ],
      [
        { x: CENTRE.x - 100, y: CENTRE.y },
        { x: CENTRE.x + 100, y: CENTRE.y },
      ],
    )
    const photo = StyleSheet.flatten(tree.root.findByType(Image).props.style)
    expect(photo.width).toBeCloseTo(DIAMETER * 2, 6)
    await press(i18n.t('adjustPhoto.use'))
    near(used().crop, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 })
  })

  test('a pinch in below zoom 1 leaves the circle covered', async () => {
    await render()
    await gesture(
      [
        { x: CENTRE.x - 100, y: CENTRE.y },
        { x: CENTRE.x + 100, y: CENTRE.y },
      ],
      [
        { x: CENTRE.x - 10, y: CENTRE.y + 30 },
        { x: CENTRE.x + 10, y: CENTRE.y + 30 },
      ],
    )
    await press(i18n.t('adjustPhoto.use'))
    expect(used().crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })

  test('a finger lifting mid pinch carries on as a drag from where the photo is', async () => {
    await render()
    const left = { x: CENTRE.x - 50, y: CENTRE.y }
    const right = { x: CENTRE.x + 50, y: CENTRE.y }
    await gesture(
      [left, right],
      [
        { x: CENTRE.x - 100, y: CENTRE.y },
        { x: CENTRE.x + 100, y: CENTRE.y },
      ],
      [{ x: CENTRE.x + 100, y: CENTRE.y }],
      [{ x: CENTRE.x + 100, y: CENTRE.y }],
    )
    await press(i18n.t('adjustPhoto.use'))
    near(used().crop, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 })
  })
})

// The photo, its mask and the touch centre all come from one width, which is the one the stage is given.
describe('the stage in a wide window', () => {
  const drawnPath = () => tree.root.findAll(node => node.props.fillRule === 'evenodd')[0]!.props.d as string
  // As tall as the stage asks to be at that width, which these windows have the room for.
  const giveWidth = (width: number) => give(width, Math.min(width - 2 * space.xl, 360) + 2 * space.xl)

  test.each(WIDE.filter(window => window.height >= 600))('$name keeps it to the width of the form it opens from, and clear of both sides', async window => {
    setWindow(window.width, window.height)
    setSideInsets(window.left, window.right)
    await render()
    const usable = window.width - window.left - window.right
    const width = Math.min(usable, layout.step + 2 * space.xl)
    const spare = (usable - width) / 2
    expect(clearance(tree.root.find(n => n.props.testID === 'adjust-stage' && typeof n.type === 'string'))).toEqual({
      start: window.left + spare,
      end: window.right + spare,
    })
    expect(drawnPath()).toMatch(new RegExp(`^M0 0H${width}V`))
  })

  test('follows the width it is given over the one the window would give', async () => {
    setWindow(834, 1210)
    await render()
    await giveWidth(500)
    expect(drawnPath()).toMatch(/^M0 0H500V/)
    await giveWidth(300)
    // The circle gives way too, its gutters kept.
    expect(drawnPath()).toContain(`M${150 - (300 - 2 * space.xl) / 2} `)
  })

  test('a resize in the middle keeps the zoom and the place of the photo', async () => {
    setWindow(834, 1210)
    await render()
    await giveWidth(600)
    const middle = { x: 300, y: STAGE_TOP + 180 + space.xl }
    await gesture([{ x: middle.x - 40, y: middle.y }, { x: middle.x + 40, y: middle.y }], [{ x: middle.x - 80, y: middle.y }, { x: middle.x + 80, y: middle.y }])
    setWindow(390, 844)
    await giveWidth(390)
    await press(i18n.t('adjustPhoto.use'))
    near(used().crop, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 })
  })
})

describe('the stage in a low window', () => {
  const buttons = () => tree.root.findAllByType(GradientButton)
  const row = () => {
    let at = buttons()[0]!.parent!
    while (at.findAllByType(GradientButton).length < 2) {
      at = at.parent!
    }
    return at
  }
  const arrangement = () =>
    flat(host()).width !== undefined ? 'beside' : flat(row()).flexDirection === 'row' ? 'row' : 'column'

  // The window, how the actions stand, and what is kept around the circle.
  test.each([
    { width: 360, height: 640, stands: 'column', around: 24 },
    { width: 411, height: 480, stands: 'column', around: 24 },
    { width: 411, height: 479, stands: 'row', around: 12 },
    { width: 320, height: 360, stands: 'row', around: 12 },
    { width: 511, height: 479, stands: 'row', around: 12 },
    { width: 512, height: 479, stands: 'beside', around: 12 },
    { width: 640, height: 599, stands: 'beside', around: 12 },
    { width: 640, height: 600, stands: 'column', around: 24 },
    { width: 891, height: 411, stands: 'beside', around: 12 },
  ])('$width x $height stands its actions in a $stands', async ({ width, height, stands, around }) => {
    setWindow(width, height)
    await render()
    expect(arrangement()).toBe(stands)
    await give(300, 200)
    const at = drawn()
    expect(at).toMatchObject({ width: 300, height: 200, across: 200 - 2 * around, middle: 100 })
    expect(at.radius).toBe(at.across! / 2)
    expect(at.left).toBe(150 - at.radius!)
    // The photo stands on the same centre, or the crop would not be what the circle shows.
    const photo = flat(tree.root.findByType(Image)) as { left: number; top: number; width: number; height: number }
    expect([photo.left + photo.width / 2, photo.top + photo.height / 2]).toEqual([150, 100])
    expect(buttons().map(button => button.props.singleLine)).toEqual(Array(2).fill(stands === 'row'))
    expect(flat(row()).flexDirection).toBe(stands === 'row' ? 'row' : undefined)
    // At the bottom of the page under the photo, and in the middle of the height beside it.
    expect(flat(row()).marginTop).toBe(stands === 'beside' ? undefined : 'auto')
  })

  test('in one column the stage gives way to the words and the actions, and never the other way', async () => {
    setWindow(360, 640)
    await render()
    expect(flat(host())).toMatchObject({ height: 360, flexShrink: 1, marginTop: space.xl })
    // What is asked for does not follow what is given, or the stage could only ever get smaller.
    await give(360, 296)
    expect(flat(host()).height).toBe(360)
    expect(drawn().across).toBe(248)
    await give(360, 360)
    expect(drawn().across).toBe(312)
  })

  test('beside its actions the stage takes the rest of the width between the insets', async () => {
    setWindow(891, 411)
    setSideInsets(40, 48)
    await render()
    expect(flat(host()).width).toBe(891 - 40 - 48 - (240 + 2 * space.xl))
    expect(clearance(host())).toEqual({ start: 40, end: 48 })
    // The page's own 24 under its content goes, and what is left clears the bottom inset alone.
    expect(flat(host().parent!.parent!).paddingBottom).toBe(0)
  })

  // Without the words' own room they go and each label keeps one line, or the largest text sizes would leave
  // the circle nothing and push Cancel out of the window.
  test.each([
    // The largest iPhone text on the phones it leaves short, and on one tall enough.
    ['column', 375, 667, 3.571, false],
    ['column', 402, 874, 3.571, false],
    ['column', 440, 1046, 3.571, true],
    ['column', 402, 874, 2, true],
    ['column', 411, 480, 1, true],
    ['column', 411, 545, 1.3, false],
    ['column', 411, 546, 1.3, true],
    // Beside the photo and in the row the window is low, and the words need less of it.
    ['beside', 640, 360, 1, true],
    ['beside', 640, 519, 2, false],
    ['beside', 640, 520, 2, true],
    ['row', 320, 360, 1, true],
    ['row', 320, 360, 2, false],
    ['row', 411, 434, 1.5, false],
    ['row', 411, 435, 1.5, true],
  ])('in a %s of %d x %d at text %d the words are drawn: %s', async (stands, width, height, scale, words) => {
    const hints = () => tree.root.findAll(n => (n.type as unknown) === 'Text' && n.props.children === i18n.t('adjustPhoto.hint'))
    setWindow(width, height, scale)
    await render()
    expect(arrangement()).toBe(stands)
    expect(hints()).toHaveLength(words ? 1 : 0)
    expect(buttons().map(button => button.props.singleLine)).toEqual(Array(2).fill(stands === 'row' || !words))
  })

  test('two actions in a row are as tall as each other whatever each label shrank to', async () => {
    setWindow(320, 360, 2)
    await render()
    for (const button of buttons()) {
      const { style } = button.find(n => n.props.accessibilityRole === 'button' && typeof n.type === 'string').props
      expect(StyleSheet.flatten(style)).toMatchObject({ flexGrow: 1 })
    }
  })

  test('the crop is the circle as drawn, in a stage lower than it is wide', async () => {
    setWindow(891, 411)
    await render()
    await give(555, 331)
    const middle = { x: 555 / 2, y: STAGE_TOP + 331 / 2 }
    const across = 331 - 2 * space.md
    // Twice as large around the middle, then a quarter of the circle to the start.
    await gesture([{ x: middle.x - 40, y: middle.y }, { x: middle.x + 40, y: middle.y }], [{ x: middle.x - 80, y: middle.y }, { x: middle.x + 80, y: middle.y }])
    await gesture([middle], [{ x: middle.x - across / 4, y: middle.y }])
    await press(i18n.t('adjustPhoto.use'))
    near(used().crop, { x: 0.375, y: 0.25, w: 0.5, h: 0.5 })
  })

  test('a turn keeps the stage mounted and the photo where it was put', async () => {
    setWindow(411, 891)
    await render()
    await give(411, 408)
    const middle = { x: 411 / 2, y: STAGE_TOP + 204 }
    await gesture([{ x: middle.x - 40, y: middle.y }, { x: middle.x + 40, y: middle.y }], [{ x: middle.x - 80, y: middle.y }, { x: middle.x + 80, y: middle.y }])
    const photo = tree.root.findByType(Image).instance
    expect(photo).toBeTruthy()
    await ReactTestRenderer.act(async () => {
      setWindow(891, 411)
      tree.update(<AdjustWalletPhotoScreen />)
    })
    expect(arrangement()).toBe('beside')
    expect(tree.root.findByType(Image).instance === photo).toBe(true)
    await give(603, 331)
    await press(i18n.t('adjustPhoto.use'))
    near(used().crop, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 })
  })

  // The platform lays a row out from the start and swaps the padding, so what the screen owes right to left is
  // the photo first and each inset, which is physical, on the side it is.
  test('right to left the photo stands first and each inset keeps its side', async () => {
    setRTL(true)
    setWindow(891, 411)
    setSideInsets(40, 48)
    await render()
    const body = host().parent!.parent!
    expect(flat(body)).toMatchObject({ flexDirection: 'row', paddingStart: 48, paddingEnd: 40 })
    // By name, since comparing two mounted views walks the whole tree of each.
    const order = tree.root.findAll(n => n === host() || n === row()).map(n => (n === host() ? 'photo' : 'actions'))
    expect(order).toEqual(['photo', 'actions'])
    expect(flat(host()).width).toBe(891 - 40 - 48 - (240 + 2 * space.xl))
  })

  test('the drawing over the photo is whole and covers a stage of a fraction', async () => {
    setWindow(891, 411)
    await render()
    await give(554.67, 330.29)
    const cover = tree.root.findAll(node => node.props.width === 555 && node.props.height === 331)
    expect(cover.length).toBeGreaterThan(0)
  })
})

// A fold, or the divider of a split window dragged with the other hand. Each changes one thing the circle is
// placed by and leaves the others, or all of them.
describe.each([
  {
    name: 'the box is lower and its circle smaller',
    from: { window: [411, 891], box: [411, 408] },
    to: { window: [411, 891], box: [411, 228], at: [0, STAGE_TOP], across: 180 },
  },
  {
    name: 'the box is lower and its circle as large',
    from: { window: [411, 891], box: [300, 400] },
    to: { window: [411, 891], box: [300, 340], at: [0, STAGE_TOP], across: 252 },
  },
  {
    name: 'the box is narrower and its circle as large',
    from: { window: [891, 411], box: [555, 331] },
    to: { window: [760, 411], box: [424, 331], at: [0, STAGE_TOP], across: 307 },
  },
  {
    name: 'the circle is larger in the same box',
    from: { window: [411, 480], box: [411, 250] },
    to: { window: [411, 479], box: [411, 250], at: [0, STAGE_TOP], across: 226 },
  },
  {
    name: 'the box is another one elsewhere on the page',
    from: { window: [411, 891], box: [411, 408] },
    to: { window: [1000, 700], box: [508, 300], at: [246, 64], across: 252 },
  },
] as const)('a gesture held while $name', ({ from, to }) => {
  const middle = { x: to.at[0] + to.box[0] / 2, y: to.at[1] + to.box[1] / 2 }

  async function hold(touches: { x: number; y: number }[]): Promise<void> {
    setWindow(from.window[0], from.window[1])
    await render()
    await give(from.box[0], from.box[1])
    await ReactTestRenderer.act(async () => stage().props.onResponderGrant(event(touches)))
    await ReactTestRenderer.act(async () => {
      setWindow(to.window[0], to.window[1])
      tree.update(<AdjustWalletPhotoScreen />)
    })
    await give(to.box[0], to.box[1])
    expect(drawn().across).toBe(to.across)
    tree.root.find(n => n.type === View && n.props.testID === 'adjust-stage').instance.measure = (
      done: (...place: number[]) => void,
    ) => done(0, 0, to.box[0], to.box[1], to.at[0], to.at[1])
  }

  // Each in a render of its own, as moves come. On Android a move's location is on whatever view the finger is
  // over, which the stage may no longer be.
  async function moveTo(touches: { x: number; y: number }[]): Promise<void> {
    const { nativeEvent } = event(touches)
    await ReactTestRenderer.act(async () =>
      stage().props.onResponderMove({ nativeEvent: { ...nativeEvent, locationX: 7, locationY: 11 } }),
    )
  }

  async function crop(): Promise<Record<string, number>> {
    await press(i18n.t('adjustPhoto.use'))
    const photo = used()
    mockPopTo.mockClear()
    return photo.crop
  }

  test('a drag moves nothing until the finger does, and then follows it in the new circle', async () => {
    mockParams = { ...mockParams, width: 2000, height: 1000 }
    const finger = { x: middle.x + 40, y: middle.y + 30 }
    await hold([finger])
    await moveTo([finger])
    near(await crop(), { x: 0.25, y: 0, w: 0.5, h: 1 })
    // An eighth of the circle to the start, twice.
    await moveTo([{ x: finger.x - to.across / 8, y: finger.y }])
    await moveTo([{ x: finger.x - to.across / 4, y: finger.y }])
    near(await crop(), { x: 0.375, y: 0, w: 0.5, h: 1 })
  })

  test('a pinch moves nothing until the fingers do, and then zooms around them', async () => {
    // Off the middle, or a centre read wrong would not show.
    const around = { x: middle.x + to.across / 4, y: middle.y - to.across / 8 }
    const apart = (half: number) => [{ x: around.x - half, y: around.y }, { x: around.x + half, y: around.y }]
    await hold(apart(20))
    await moveTo(apart(20))
    near(await crop(), { x: 0, y: 0, w: 1, h: 1 })
    await moveTo(apart(30))
    await moveTo(apart(40))
    near(await crop(), { x: 0.375, y: 0.1875, w: 0.5, h: 0.5 })
  })
})
