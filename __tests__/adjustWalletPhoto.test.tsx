import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Image, StyleSheet } from 'react-native'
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

afterEach(() => {
  setSideInsets(0, 0)
  restoreWindow()
})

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
  const giveWidth = async (width: number): Promise<void> => {
    await ReactTestRenderer.act(async () => {
      tree.root
        .find(n => n.props.testID === 'adjust-stage' && typeof n.type === 'string')
        .props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height: 400 } } })
    })
  }

  test.each(WIDE)('$name keeps it to the width of the form it opens from, and clear of both sides', async window => {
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
