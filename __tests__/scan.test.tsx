import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import Svg from 'react-native-svg'
import { I18nManager, Linking, Modal, Text, TextInput, View } from 'react-native'
import i18n from '../src/i18n'
import Clipboard from '@react-native-clipboard/clipboard'
import { ScanScreen } from '../src/screens/ScanScreen'
import { sparkClassify } from '../src/wallet/spark'
import { FOCUS_AFTER_MS } from '../src/hooks/useFocusOnShow'
import { palettes, radius, space, touch } from '../src/theme'
import { Field } from '../src/components/Field'
import { Touch } from '../src/components/Touch'
import { clearance, COLUMN_CONTENT, expectHeld, PHONES, WIDE } from './support/clearance'
import { restoreWindow, setWindow } from './support/window'

// The suite reads the dark palette, which every install opens in.
const colors = palettes.dark

jest.mock('../src/wallet/spark', () => ({ sparkClassify: jest.fn() }))
// A phone with a home indicator, so the bar's clearance over it is visible to the test.
const mockInsets = { top: 59, right: 0, bottom: 34, left: 0 }
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('../__mocks__/react-native-safe-area-context'),
  useSafeAreaInsets: () => mockInsets,
}))

const mockReplace = jest.fn()
const mockNavigate = jest.fn()
const mockPopTo = jest.fn()
jest.mock('@react-navigation/native', () => ({
  useRoute: () => ({ params: undefined }),
  useNavigation: () => ({ replace: mockReplace, navigate: mockNavigate, popTo: mockPopTo }),
  useFocusEffect: () => {},
  useIsFocused: () => true,
}))

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<ScanScreen />)
  })
  return tree
}

function texts(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType(Text).flatMap(node => {
    const children = node.props.children
    return (Array.isArray(children) ? children : [children]).filter(
      (child): child is string => typeof child === 'string',
    )
  })
}

function button(tree: ReactTestRenderer.ReactTestRenderer, label: string) {
  const found = tree.root
    .findAll(node => typeof node.props.onPress === 'function')
    .find(node => node.findAllByType(Text).some(text => text.props.children === label))
  if (!found) {
    throw new Error(`button not found: ${label}`)
  }
  return found
}

async function press(tree: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  await ReactTestRenderer.act(async () => {
    button(tree, label).props.onPress()
  })
  await ReactTestRenderer.act(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 0))
  })
}

async function typeAndSubmit(
  tree: ReactTestRenderer.ReactTestRenderer,
  value: string,
): Promise<void> {
  await press(tree, 'Type')
  await ReactTestRenderer.act(async () => {
    tree.root.findByType(TextInput).props.onChangeText(value)
  })
  await press(tree, 'Continue')
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(Clipboard.getString).mockResolvedValue('')
})

// A binary built before the reader, where TurboModuleRegistry.get answers null.
test('a build with no image reader offers no gallery', async () => {
  const tree = await render()
  expect(texts(tree)).toContain(i18n.t('scan.paste'))
  expect(texts(tree)).not.toContain(i18n.t('scan.gallery'))
})

test('a typed payable code routes to Send', async () => {
  jest.mocked(sparkClassify).mockResolvedValue('bolt11')
  const tree = await render()

  await typeAndSubmit(tree, 'lnbc1invoice')

  expect(sparkClassify).toHaveBeenCalledWith('lnbc1invoice')
  expect(mockPopTo).toHaveBeenCalledWith('Send', { destination: 'lnbc1invoice', picked: expect.any(Number) })
  expect(mockReplace).not.toHaveBeenCalled()
})

test('a bitcoin address routes to Send (SendSpark re-classifies + prepares it)', async () => {
  jest.mocked(sparkClassify).mockResolvedValue('bitcoinAddress')
  const tree = await render()

  await typeAndSubmit(tree, 'bc1qaddress')

  expect(mockPopTo).toHaveBeenCalledWith('Send', { destination: 'bc1qaddress', picked: expect.any(Number) })
})

test('a silent payment address routes to Send like a bitcoin address', async () => {
  jest.mocked(sparkClassify).mockResolvedValue('silentPaymentAddress')
  const tree = await render()

  await typeAndSubmit(tree, 'sp1qaddress')

  expect(mockPopTo).toHaveBeenCalledWith('Send', { destination: 'sp1qaddress', picked: expect.any(Number) })
})

test('an address for another network navigates nowhere and shows a hint', async () => {
  jest.mocked(sparkClassify).mockResolvedValue('wrongNetwork')
  const tree = await render()

  await typeAndSubmit(tree, 'tsp1qaddress')

  expect(mockPopTo).not.toHaveBeenCalled()
  expect(mockReplace).not.toHaveBeenCalled()
})

test('a withdraw voucher routes to Redeem, not Send', async () => {
  jest.mocked(sparkClassify).mockResolvedValue('lnurlWithdraw')
  const tree = await render()

  await typeAndSubmit(tree, 'lnurl1wd')

  expect(mockReplace).toHaveBeenCalledWith('Redeem', { destination: 'lnurl1wd' })
  expect(mockPopTo).not.toHaveBeenCalled()
})

// A site's sign-in neither pays nor receives, so it goes to its own screen.
test("a site's sign-in code routes to Login, not Send", async () => {
  jest.mocked(sparkClassify).mockResolvedValue('lnurlAuth')
  const tree = await render()

  await typeAndSubmit(tree, 'lnurl1auth')

  expect(mockReplace).toHaveBeenCalledWith('Login', { destination: 'lnurl1auth' })
  expect(mockPopTo).not.toHaveBeenCalled()
})

test('an unrecognised code navigates nowhere and shows a hint', async () => {
  jest.mocked(sparkClassify).mockResolvedValue('other')
  const tree = await render()

  await typeAndSubmit(tree, 'random')

  expect(mockReplace).not.toHaveBeenCalled()
  expect(mockPopTo).not.toHaveBeenCalled()
  expect(texts(tree).join(' ')).toContain(i18n.t('errors.invalidInput'))
})

// Read whole and for another network, so it is said as Send says it, not as unrecognised.
test('an address for another network reads as Send reads it', async () => {
  jest.mocked(sparkClassify).mockResolvedValue('wrongNetwork')
  const tree = await render()

  await typeAndSubmit(tree, 'tsp1qaddress')

  expect(mockPopTo).not.toHaveBeenCalled()
  expect(texts(tree).join(' ')).toContain(i18n.t('send.unsupported'))
  expect(texts(tree).join(' ')).not.toContain(i18n.t('errors.invalidInput'))
})

// Whether the network or the address is at fault is for Send to tell, with its server to ask.
test.each([
  ['an address that failed to parse', 'other', 'ana@usevoltz.app'],
  ['an LNURL whose server stayed silent', 'unread', 'lnurl1dp68gurn8ghj7'],
] as const)('%s goes on to Send, never called unrecognised here', async (_case, kind, code) => {
  jest.mocked(sparkClassify).mockResolvedValue(kind)
  const tree = await render()

  await typeAndSubmit(tree, code)

  expect(mockPopTo).toHaveBeenCalledWith('Send', expect.objectContaining({ destination: code }))
  expect(texts(tree).join(' ')).not.toContain(i18n.t('errors.invalidInput'))
})

test('the paste button classifies the clipboard and routes', async () => {
  jest.mocked(Clipboard.getString).mockResolvedValue('lnbc1pasted')
  jest.mocked(sparkClassify).mockResolvedValue('bolt11')
  const tree = await render()

  await press(tree, 'Paste')

  expect(sparkClassify).toHaveBeenCalledWith('lnbc1pasted')
  expect(mockPopTo).toHaveBeenCalledWith('Send', { destination: 'lnbc1pasted', picked: expect.any(Number) })
})

describe('the manual-entry sheet', () => {
  const open = async (): Promise<ReactTestRenderer.ReactTestRenderer> => {
    const tree = await render()
    await ReactTestRenderer.act(async () => button(tree, i18n.t('scan.enter')).props.onPress())
    return tree
  }

  it('asks the field for focus once the sheet is on screen, not before', async () => {
    // On iOS a Modal's autoFocus fires before the sheet is presented and the keyboard comes up
    // against nothing, which is why Sheet forwards onShow. Without the handler the person has to
    // tap the field before they can type into it.
    const tree = await open()
    const withShow = tree.root.findAll(n => typeof n.props.onShow === 'function')
    expect(withShow.length).toBeGreaterThan(0)
    const { focus } = tree.root.findByType(TextInput).instance as { focus: jest.Mock }
    focus.mockClear()
    jest.useFakeTimers()
    try {
      await ReactTestRenderer.act(async () => tree.root.findByType(Modal).props.onShow())
      expect(focus).not.toHaveBeenCalled()
      await ReactTestRenderer.act(async () => jest.advanceTimersByTime(FOCUS_AFTER_MS))
      expect(focus).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
    }
  })

  it('will not confirm an empty entry', async () => {
    // The button submits whatever is typed straight into the parser, so an empty confirm is a
    // classify call on nothing.
    const tree = await open()
    expect(button(tree, i18n.t('scan.manualConfirm')).props.disabled).toBe(true)
  })

  it('confirms once something is typed', async () => {
    const tree = await open()
    const input = tree.root.findAllByType(TextInput).at(-1)!
    await ReactTestRenderer.act(async () => input.props.onChangeText('lnbc1abc'))
    expect(button(tree, i18n.t('scan.manualConfirm')).props.disabled).toBe(false)
  })
})

const flat = (style: unknown): Record<string, unknown> =>
  Object.assign({}, ...[style].flat(Infinity).filter(s => s && typeof s === 'object'))

test('the bottom bar clears the home indicator, as every screen does', async () => {
  const tree = await render()
  const bar = tree.root.findAll(
    node =>
      node.type === View &&
      flat(node.props.style).paddingBottom !== undefined &&
      node.findAllByType(Text).some(text => text.props.children === 'Paste'),
  )
  expect(bar.map(node => flat(node.props.style).paddingBottom)).toEqual([space.xl + 34])
})

test('the typed entry is the app field, a fixed three lines like every destination field', async () => {
  const tree = await render()
  await press(tree, 'Type')
  expect(tree.root.findAllByType(Field)).toHaveLength(1)
  const style = flat(tree.root.findByType(TextInput).props.style)
  expect(style.height).toBe(touch.multiline)
  expect(style.borderWidth).toBeUndefined()
})

const flatStyle = (raw: unknown): Record<string, unknown> =>
  Object.assign({}, ...[raw].flat(Infinity).filter(x => x && typeof x === 'object'))

test('Paste and Enter answer a finger as buttons do, not as bare pressables', async () => {
  const tree = await render()
  for (const label of [i18n.t('scan.paste'), i18n.t('scan.enter')]) {
    const chip = tree.root
      .findAllByType(Touch)
      .find(node => node.findAllByType(Text).some(text => text.props.children === label))
    expect(chip?.props.feedback).toBe('surface')
  }
})

test('the camera shows clear only in the square, darkened around it and everywhere until measured', async () => {
  const tree = await render()
  const views = tree.root.findAllByType(View)
  const black = () => views.find(node => flatStyle(node.props.style).backgroundColor === colors.cameraMask)
  const host = tree.root.findAll(node => typeof node.props.onLayout === 'function')[0]!
  expect(black()).toBeDefined()

  await ReactTestRenderer.act(async () => {
    host.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 640 } } })
  })

  const mask = tree.root.findAll(node => node.props.fillRule === 'evenodd')[0]!
  // The whole area and a point past it, then a hole 240 square in the middle of the area.
  expect(mask.props.d).toMatch(/^M0 0H402V642H0Z/)
  expect(mask.props.d).toContain('M101 201')
  expect(mask.props.fill).toBe(colors.cameraMask)
})

// At density 2.625 a layout of 392.38 by 612.19 rounded to a native view a pixel short, and the camera
// showed in a line down the right edge and over the chips.
test.each([
  [392.38, 612.19],
  [411.43, 700.95],
  [360, 640],
])('the black overruns an area of %d by %d on every side', async (width, height) => {
  const tree = await render()
  const host = tree.root.findAll(node => typeof node.props.onLayout === 'function')[0]!
  await ReactTestRenderer.act(async () => {
    host.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height } } })
  })

  const svg = tree.root.findAll(node => node.type === Svg).find(node => node.props.width > 240)!
  const { top, left } = flatStyle(svg.props.style)
  expect(top).toBeLessThanOrEqual(-1)
  expect(left).toBeLessThanOrEqual(-1)
  expect(Number(left) + svg.props.width).toBeGreaterThanOrEqual(width + 1)
  expect(Number(top) + svg.props.height).toBeGreaterThanOrEqual(height + 1)
})

// A phone lying down leaves the camera about 200 of height, less than the square and its line take.
describe('in a short camera area', () => {
  const drawn = async (height: number, line: number) => {
    const tree = await render()
    const [host, words] = tree.root.findAll(
      node => node.type === View && typeof node.props.onLayout === 'function',
    )
    await ReactTestRenderer.act(async () => {
      host!.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height } } })
      words!.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height: line } } })
    })
    const path = tree.root.findAll(node => node.props.fillRule === 'evenodd')[0]!.props.d as string
    const hole = /Z\s*M([\d.]+) ([\d.]+)h([\d.]+)A[^A]*v([\d.]+)/.exec(path)!
    const corners = tree.root.findAll(node => node.type === Svg)[1]!
    // The four stay apart, and stand from the top given rather than in the middle of what is under it.
    const drawing = corners.findAll(node => node.props.strokeWidth === 3)[0]!.props.d as string
    const [, , arm] = /M([\d.]+) ([\d.]+)V/.exec(drawing)!
    // Half its stroke inside the box on every side, in a square box, and the box whole.
    const reach = Math.max(...drawing.match(/[\d.]+/g)!.map(Number))
    expect(reach).toBe((corners.props.width as number) - 1.5)
    expect(corners.props.height).toBe(corners.props.width)
    expect(Number.isInteger(corners.props.width)).toBe(true)
    expect(hole[4]).toBe(hole[3])
    expect(Number(arm)).toBeLessThan((corners.props.width as number) / 2)
    expect(flat(corners.parent!.parent!.parent!.props.style).justifyContent).toBe('flex-start')
    const boxOf = (node: ReactTestRenderer.ReactTestInstance) => {
      const { top, marginTop } = flat(node.props.style)
      return (top as number) + ((marginTop as number | undefined) ?? 0)
    }
    return {
      // The path starts a point outside the area.
      top: Number(hole[2]) - 1,
      side: Number(hole[3]) + 2 * radius.xl,
      corners: { top: boxOf(corners.parent!.parent!.parent!), side: corners.props.width as number },
      words: boxOf(tree.root.findAll(node => node.type === View && typeof node.props.onLayout === 'function')[1]!),
    }
  }

  test.each([
    { height: 640, line: 24, top: 200, side: 240, words: 464 },
    { height: 640, line: 48, top: 200, side: 240, words: 464 },
    // The gap under the square closes first, then the square goes up, then it shrinks.
    { height: 350, line: 24, top: 55, side: 240, words: 55 + 240 + 19 },
    { height: 320, line: 24, top: 32, side: 240, words: 32 + 240 + 12 },
    { height: 300, line: 24, top: 12, side: 240, words: 264 },
    { height: 247, line: 24, top: 12, side: 187, words: 211 },
    { height: 196, line: 24, top: 12, side: 136, words: 160 },
    { height: 196, line: 48, top: 12, side: 112, words: 136 },
    // An area of a fraction, as most densities give.
    { height: 220.5, line: 48, top: 12.5, side: 136, words: 160.5 },
    // The square is still one to aim at when nothing fits.
    { height: 120, line: 48, top: 12, side: 88, words: 112 },
  ])('$height high with a line of $line', async ({ height, line, top, side, words }) => {
    const seen = await drawn(height, line)
    expect(seen).toEqual({ top, side, corners: { top, side }, words })
  })

  test('a line that grows and comes back takes the square with it, both ways', async () => {
    const tree = await render()
    const boxes = () => tree.root.findAll(node => node.type === View && typeof node.props.onLayout === 'function')
    const lay = (at: number, height: number) =>
      ReactTestRenderer.act(async () => {
        boxes()[at]!.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height } } })
      })
    const side = () => tree.root.findAll(node => node.type === Svg)[1]!.props.width
    await lay(0, 196)
    const seen: number[] = []
    for (const line of [24, 48, 24]) {
      await lay(1, line)
      seen.push(side())
    }
    expect(seen).toEqual([136, 112, 136])
  })

  test('the square and its line stay inside the camera down to the least square', async () => {
    for (let height = 88 + 24 + 36; height <= 700; height += 7) {
      const { top, side, words } = await drawn(height, 24)
      expect(top).toBeGreaterThanOrEqual(12)
      expect(words).toBeGreaterThanOrEqual(top + side + 12)
      expect(words + 24).toBeLessThanOrEqual(height - 12)
    }
  })
})

// On Android the code reader downloads on first use, and until it lands every frame fails with this,
// which VisionCamera passes to onError as an unknown error carrying ML Kit's message.
describe('while the code reader is still downloading', () => {
  const DOWNLOADING = 'Waiting for the barcode module to be downloaded. Please wait.'
  const downloading = {
    code: 'unknown/unknown',
    message: DOWNLOADING,
    cause: { message: DOWNLOADING, stacktrace: '' },
  }
  const camera = (tree: ReactTestRenderer.ReactTestRenderer) => tree.root.findByType('Camera' as never)
  const shown = (tree: ReactTestRenderer.ReactTestRenderer) =>
    texts(tree).includes(i18n.t('scan.moduleDownloading'))
  let consoleError: jest.SpyInstance
  beforeEach(() => {
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    consoleError.mockRestore()
  })

  test('says so over the preview, in place of the instruction', async () => {
    const tree = await render()
    expect(shown(tree)).toBe(false)
    await ReactTestRenderer.act(async () => camera(tree).props.onError(downloading))
    expect(shown(tree)).toBe(true)
    expect(texts(tree)).not.toContain(i18n.t('scan.instruction'))
    expect(consoleError).not.toHaveBeenCalled()
    // Paste and typing stay where they were.
    expect(button(tree, i18n.t('scan.paste'))).toBeDefined()
    expect(button(tree, i18n.t('scan.enter'))).toBeDefined()
  })

  test('a failure on every frame sets the line once, not on every frame', async () => {
    const commits = jest.fn()
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(
        <React.Profiler id="scan" onRender={commits}>
          <ScanScreen />
        </React.Profiler>,
      )
    })
    await ReactTestRenderer.act(async () => camera(tree).props.onError(downloading))
    const afterFirst = commits.mock.calls.length
    for (let frame = 0; frame < 5; frame++) {
      await ReactTestRenderer.act(async () => camera(tree).props.onError(downloading))
    }
    expect(commits.mock.calls.length).toBe(afterFirst)
    expect(shown(tree)).toBe(true)
  })

  test('a code read once the reader is in clears the line', async () => {
    jest.mocked(sparkClassify).mockResolvedValue('other')
    const tree = await render()
    await ReactTestRenderer.act(async () => camera(tree).props.onError(downloading))
    await ReactTestRenderer.act(async () => {
      camera(tree).props.codeScanner.onCodeScanned([{ value: 'not-a-destination' }])
    })
    await ReactTestRenderer.act(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    })
    expect(shown(tree)).toBe(false)
  })

  test('any other camera error leaves the line alone and is logged as before', async () => {
    const tree = await render()
    const other = { code: 'device/camera-already-in-use', message: 'The camera is in use.' }
    await ReactTestRenderer.act(async () => camera(tree).props.onError(other))
    expect(shown(tree)).toBe(false)
    expect(texts(tree)).toContain(i18n.t('scan.instruction'))
    expect(consoleError).toHaveBeenCalledWith(other)
  })
})

describe('without the camera permission', () => {
  beforeEach(() => {
    jest.spyOn(require('react-native-vision-camera'), 'useCameraPermission').mockReturnValue({
      hasPermission: false,
      requestPermission: async () => false,
    })
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('Open settings is a 44pt target', async () => {
    const tree = await render()
    // The style the drawn view takes, which is where a floor shows.
    const drawn = button(tree, i18n.t('scan.openSettings')).findAll(node => typeof node.type === 'string')[0]
    expect(flatStyle(drawn.props.style).minHeight).toBeGreaterThanOrEqual(touch.min)
  })

  // Android shows the permission dialog as an activity over the app, which the relock times against
  // its own limit only inside the bracket.
  test("asks for the camera inside the bracket of the app's own activities", async () => {
    const device: { ownDepth: number } = jest.requireMock('../specs/NativeVoltzPrivacy').device
    const depths: number[] = []
    jest.spyOn(require('react-native-vision-camera'), 'useCameraPermission').mockReturnValue({
      hasPermission: false,
      requestPermission: async () => {
        depths.push(device.ownDepth)
        return false
      },
    })
    await render()
    expect(depths).toEqual([1])
    expect(device.ownDepth).toBe(0)
  })

  test('settings that refuse to open leave no rejection behind, and the line stays', async () => {
    jest.spyOn(Linking, 'openSettings').mockRejectedValue(new Error('no settings activity'))
    const tree = await render()
    await ReactTestRenderer.act(async () => {
      await expect(button(tree, i18n.t('scan.openSettings')).props.onPress()).resolves.toBeUndefined()
    })
    expect(texts(tree)).toContain(i18n.t('scan.permission'))
  })
})

describe('in every window', () => {
  const open = async (width: number, height: number): Promise<ReactTestRenderer.ReactTestRenderer> => {
    setWindow(width, height)
    const tree = await render()
    const host = tree.root.findAll(node => typeof node.props.onLayout === 'function')[0]!
    await ReactTestRenderer.act(async () => {
      host.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height: height - 180 } } })
    })
    return tree
  }
  // The hole's top left corner, whose x is the square's own past its corner's radius, in a path that
  // starts a point outside the area.
  const holeX = (tree: ReactTestRenderer.ReactTestRenderer): number => {
    const path = tree.root.findAll(node => node.props.fillRule === 'evenodd')[0]!.props.d as string
    return Number(/Z\s*M([\d.]+) /.exec(path)![1]) - radius.xl - 1
  }
  // The four corners, drawn after the black. Lying down the area is short and the square smaller.
  const square = (tree: ReactTestRenderer.ReactTestRenderer) => tree.root.findAll(node => node.type === Svg)[1]!

  afterEach(() => {
    Object.assign(mockInsets, { left: 0, right: 0 })
    restoreWindow()
  })

  test.each(PHONES)('$name keeps the square in the middle and the bar at its sides', async ({ width, height }) => {
    const tree = await open(width, height)
    expect(square(tree).props.width).toBe(240)
    expect(holeX(tree)).toBe((width - 240) / 2)
    expect(clearance(square(tree))).toEqual({ start: 0, end: 0 })
    const bar = tree.root.findAll(node => node.type === View && flat(node.props.style).paddingBottom === space.xl + 34)[0]!
    expect(flat(bar.props.style)).toEqual({
      backgroundColor: colors.background,
      paddingHorizontal: space.xl,
      paddingTop: space.lg,
      gap: space.sm,
      paddingBottom: space.xl + 34,
    })
  })

  // The square, the hole under it and the words are one drawing, so they move together.
  test.each(WIDE)('$name stands the square, its hole and the words in what the insets leave', async window => {
    Object.assign(mockInsets, { left: window.left, right: window.right })
    const tree = await open(window.width, window.height)
    const middle = window.left + (window.width - window.left - window.right) / 2
    const { width: side } = square(tree).props
    expect(side).toBe(window.name === 'Duo on its side' ? 226 : 240)
    expect(holeX(tree) + side / 2).toBe(middle)
    expect(clearance(square(tree))).toEqual({ start: window.left, end: window.right })
    expect(holeX(tree)).toBeGreaterThanOrEqual(window.left)
    expect(holeX(tree) + side).toBeLessThanOrEqual(window.width - window.right)
    expectHeld(tree.root, window, COLUMN_CONTENT)
  })

  test('right to left the hole stays over the square, on the same side of the screen', async () => {
    Object.defineProperty(I18nManager, 'isRTL', { configurable: true, value: true })
    try {
      Object.assign(mockInsets, { left: 84 })
      const tree = await open(678, 466)
      expect(holeX(tree) + square(tree).props.width / 2).toBe(84 + (678 - 84) / 2)
      expect(clearance(square(tree))).toEqual({ start: 0, end: 84 })
    } finally {
      Object.defineProperty(I18nManager, 'isRTL', { configurable: true, value: false })
    }
  })

  test.each(WIDE)('$name holds the words that stand for the camera', async window => {
    Object.assign(mockInsets, { left: window.left, right: window.right })
    setWindow(window.width, window.height)
    const vision = require('react-native-vision-camera')
    const permission = jest.spyOn(vision, 'useCameraPermission').mockReturnValue({
      hasPermission: false,
      requestPermission: jest.fn(async () => false),
    })
    try {
      const tree = await render()
      expect(texts(tree)).toContain(i18n.t('scan.permission'))
      expectHeld(tree.root, window, COLUMN_CONTENT)
    } finally {
      permission.mockRestore()
    }
    const camera = jest.spyOn(vision, 'useCameraDevice').mockReturnValue(undefined)
    try {
      const tree = await render()
      expect(texts(tree)).toContain(i18n.t('scan.noCamera'))
      expectHeld(tree.root, window, COLUMN_CONTENT)
    } finally {
      camera.mockRestore()
    }
  })
})
