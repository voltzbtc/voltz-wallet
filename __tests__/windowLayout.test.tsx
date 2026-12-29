import fs from 'fs'
import path from 'path'
import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { I18nManager } from 'react-native'
import {
  boxWidth,
  drawerWidth,
  drawerWindow,
  footerFollows,
  HeldWidth,
  panes,
  readingSides,
  sheetSides,
  sidePadding,
  sideReach,
  useWindowLayout,
  windowLayout,
  type WindowLayout,
} from '../src/hooks/useWindowLayout'
import { useSideBySide } from '../src/hooks/useSideBySide'
import { textSizes } from '../src/textSize'
import { layout, space } from '../src/theme'
import { restoreWindow, setWindow } from './support/window'

const mockInsets = { top: 0, bottom: 0, left: 0, right: 0 }
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => mockInsets }))

const none = { left: 0, right: 0 }
const page = (width: number, insets = none, rtl = false, height = 800): WindowLayout =>
  windowLayout({ width, height }, insets, rtl)

const setRTL = (rtl: boolean): void => {
  Object.defineProperty(I18nManager, 'isRTL', { configurable: true, value: rtl })
}

afterEach(() => {
  setRTL(false)
  Object.assign(mockInsets, none)
  restoreWindow()
})

describe('the usable width and where the caps act', () => {
  it('is the window less each side inset', () => {
    expect(page(800, { left: 10, right: 70 }).usable).toBe(720)
  })

  it.each([
    [320, none, false],
    [599, none, false],
    [600, none, true],
    [1366, none, true],
    // Under 600 a side inset is reason enough, on either side.
    [466, { left: 0, right: 62 }, true],
    [466, { left: 62, right: 0 }, true],
  ])('a window of %i with %j caps: %s', (width, insets, capped) => {
    expect(page(width, insets).capped).toBe(capped)
  })

  // React Native lays `start` out on the right in a right to left layout.
  it('puts a physical inset on the style side that lands on it, in both directions', () => {
    expect(readingSides({ left: 7, right: 62 }, false)).toEqual({ start: 7, end: 62 })
    expect(readingSides({ left: 7, right: 62 }, true)).toEqual({ start: 62, end: 7 })
  })
})

describe('the side padding', () => {
  it('is no key at all in a window where nothing acts', () => {
    for (const measure of ['column', 'step', 'usable'] as const) {
      expect(sidePadding(page(599), measure, { paddingHorizontal: space.xl })).toBeUndefined()
    }
  })

  it('leaves the column 600 with its gutters inside', () => {
    const sides = sidePadding(page(1024), 'column', { paddingHorizontal: space.xl })!
    expect(sides).toEqual({ paddingStart: 236, paddingEnd: 236 })
    expect(1024 - sides.paddingStart - sides.paddingEnd).toBe(layout.column - 2 * space.xl)
  })

  it('leaves the step 500 with its gutters outside', () => {
    const sides = sidePadding(page(1024), 'step', { paddingHorizontal: space.xl })!
    expect(1024 - sides.paddingStart - sides.paddingEnd).toBe(layout.step)
  })

  it('centres in the usable width, not in the window', () => {
    const sides = sidePadding(page(900, { left: 20, right: 80 }), 'column')!
    expect(sides).toEqual({ paddingStart: 20 + 100, paddingEnd: 80 + 100 })
    expect(sidePadding(page(900, { left: 20, right: 80 }, true), 'column')).toEqual({
      paddingStart: 80 + 100,
      paddingEnd: 20 + 100,
    })
  })

  it('clears each inset by its own value in a window narrower than the column', () => {
    expect(sidePadding(page(466, { left: 0, right: 62 }), 'step', { paddingHorizontal: space.xl })).toEqual({
      paddingStart: space.xl,
      paddingEnd: 62 + space.xl,
    })
  })

  it('stops at the insets alone when asked for the usable width', () => {
    expect(sidePadding(page(1024, { left: 0, right: 62 }), 'usable', { paddingHorizontal: space.lg })).toEqual({
      paddingStart: space.lg,
      paddingEnd: 62 + space.lg,
    })
  })

  // The two keys it writes win over every other spelling, so a padding it failed to read would be lost.
  it.each([
    [{ padding: 10 }, 10, 10],
    [{ padding: 10, paddingHorizontal: 12 }, 12, 12],
    [{ paddingHorizontal: 12, paddingStart: 5, paddingEnd: 6 }, 5, 6],
    [{ paddingStart: 0, paddingHorizontal: 12 }, 0, 12],
    [{}, 0, 0],
    [{ paddingHorizontal: '10%' as const }, 0, 0],
  ])('adds to the padding of %j', (style, start, end) => {
    expect(sidePadding(page(600), 'column', [{ gap: 1 }, style])).toEqual({ paddingStart: start, paddingEnd: end })
  })
})

describe('the width a block is worked out from', () => {
  it('is the measure in a wide window and the usable width in any other', () => {
    expect(boxWidth(page(375), 'column')).toBe(375)
    expect(boxWidth(page(1024), 'column')).toBe(layout.column)
    // No cap acts in a phone's window, however near the column, so a step is the window too.
    expect(boxWidth(page(599), 'step')).toBe(599)
    expect(boxWidth(page(1024), 'step')).toBe(layout.step + 2 * space.xl)
    expect(boxWidth(page(466, { left: 0, right: 84 }), 'step')).toBe(382)
    expect(boxWidth(page(1024, { left: 20, right: 0 }), 'usable')).toBe(1004)
  })
})

describe('how far a sideways row reaches', () => {
  it('goes back over the padding of its screen to the insets, and over nothing on a phone', () => {
    expect(sideReach(page(599), 'step')).toBeUndefined()
    for (const [width, insets] of [[600, none], [1280, none], [466, { left: 0, right: 84 }], [900, { left: 84, right: 10 }]] as const) {
      const reach = sideReach(page(width, insets), 'step')!
      const content = sidePadding(page(width, insets), 'step', { paddingHorizontal: space.xl })!
      expect([content.paddingStart - reach, content.paddingEnd - reach]).toEqual([insets.left, insets.right])
    }
  })
})

// Right to left, React Native writes `paddingLeft` over `paddingStart` and `left` over `start`, so a
// style with both would draw a physical inset on one side and lose it on the other.
describe('the source', () => {
  const files: string[] = [path.join(__dirname, '../App.tsx')]
  const read = (folder: string): void => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name)
      if (entry.isDirectory()) {
        read(full)
      } else if (/\.tsx?$/.test(entry.name)) {
        files.push(full)
      }
    }
  }
  read(path.join(__dirname, '../src'))
  const saying = (pattern: RegExp): string[] =>
    files.filter(file => pattern.test(fs.readFileSync(file, 'utf8'))).map(file => path.basename(file)).sort()

  it('is read whole', () => {
    expect(files.length).toBeGreaterThan(200)
  })

  // These two pad a glyph inside a row and never reach the helper.
  it('no style that could meet a side inset pads by left or right', () => {
    expect(saying(/\bpadding(Left|Right):/)).toEqual(['ImportScreen.tsx', 'PassphraseField.tsx'])
  })

  // Every other reader takes the height, the text size, or an inset at the top or the bottom.
  it('reads a side inset in one place, and a window width in one place but for two previews', () => {
    expect(saying(/\binsets(\(\))?\??\.(left|right)\b/)).toEqual(['useWindowLayout.ts'])
    // The preview of a card is at most 280 wide, less than any window with a side inset has left.
    expect(saying(/\bwindow\.width\b/)).toEqual(['AddressShareSheet.tsx', 'ReceiptShare.tsx', 'useWindowLayout.ts'])
    // The text provider reads it as a sign that the window changed, and sizes nothing from it. It stands
    // outside the provider the hook needs.
    expect(saying(/\{[^{}=]*\bwidth\b[^{}=]*\} = useWindowDimensions\(/)).toEqual(['Text.tsx', 'useWindowLayout.ts'])
    // Handed over whole, to the hook's own arithmetic by the recovery screen, which stands outside the
    // provider the hook needs, and to one that takes the height and the text size.
    expect(saying(/\(useWindowDimensions\(\)/)).toEqual(['AmountSheet.tsx', 'ErrorBoundary.tsx'])
    // Yoga works a percentage basis out once and keeps the points, so a view that outlives a fold is laid
    // out by the window it left. A width is worked out at every layout.
    expect(saying(/flexBasis:[^\n]*%/)).toEqual([])
    expect(saying(/\bDimensions\.get\b|\buseSafeAreaFrame\b/)).toEqual([])
  })
})

describe('the sheet', () => {
  it('has no sides of its own in a window where nothing acts', () => {
    expect(sheetSides(page(599))).toBeUndefined()
  })

  it('is 600 with 500 inside, centred in the usable width', () => {
    const { margin, padding } = sheetSides(page(900, { left: 20, right: 80 }))!
    expect(margin).toEqual({ start: 120, end: 180 })
    expect(900 - margin!.start - margin!.end).toBe(layout.column)
    expect(layout.column - padding.start - padding.end).toBe(layout.step)
  })

  it('reaches the window with its fill under 600 usable, and clears the insets with its content', () => {
    expect(sheetSides(page(466, { left: 0, right: 62 }))).toEqual({
      margin: undefined,
      padding: { start: space.xl, end: 62 + space.xl },
      gutter: space.xl,
    })
  })
})

describe('the menu', () => {
  it('keeps its share of a phone', () => {
    expect(drawerWidth(page(390))).toBe('85%')
    expect(drawerWindow(page(390))).toBe(390)
  })

  it('stops at 320, over the inset of the side it opens from', () => {
    expect(drawerWidth(page(1024))).toBe(layout.drawer)
    expect(drawerWidth(page(1024, { left: 50, right: 62 }))).toBe(layout.drawer + 50)
    expect(drawerWidth(page(1024, { left: 50, right: 62 }, true))).toBe(layout.drawer + 62)
  })

  it('takes its share of the usable width where that is less', () => {
    expect(drawerWidth(page(362, { left: 0, right: 62 }))).toBeCloseTo(255)
    expect(drawerWindow(page(362, { left: 0, right: 62 }))).toBe(300)
  })
})

it.each([
  [600, 900, true],
  [599, 900, false],
  [600, 899, false],
  [1366, 1024, true],
])('a footer in a window of %i by %i follows its content: %s', (width, height, follows) => {
  expect(footerFollows(page(width, none, false, height))).toBe(follows)
})

describe('a list and its detail side by side', () => {
  const at = (width: number, height: number, insets = none, fontScale = 1, rtl = false) =>
    panes(page(width, insets, rtl, height), textSizes(fontScale, null))
  const drawn = (pane: { width: number; content: { paddingStart: number; paddingEnd: number } }): number =>
    pane.width - pane.content.paddingStart - pane.content.paddingEnd
  const DUO = { left: 0, right: 84 }

  // [window, its insets, what the detail gets, what is spare on each side]
  it.each([
    ['a tablet lying down', 1280, 800, none, 500, 174],
    ['a smaller tablet', 1024, 768, none, 500, 46],
    ['a window on a desktop', 1024, 640, none, 500, 46],
    ['an open foldable lying down', 841, 673, none, 409, 0],
    ['an open foldable with the bars out of its height', 841, 589, none, 409, 0],
    ['an open foldable almost square', 852, 883, none, 420, 0],
    ['a phone that opens, with an inset on one side', 951, 669, DUO, 435, 0],
    ['the least window, with that inset', 840, 560, DUO, 324, 0],
  ])('%s, %i by %i, takes two', (_, width, height, insets, detail, spare) => {
    const both = at(width, height, insets)!
    expect(drawn(both.list)).toBe(layout.list)
    expect(drawn(both.detail)).toBe(detail)
    expect(both.list.content).toEqual({ paddingStart: insets.left + spare + space.xl, paddingEnd: space.xl / 2 })
    expect(both.detail.content).toEqual({ paddingStart: space.xl / 2, paddingEnd: insets.right + spare + space.xl })
    // The two scrolls meet in the middle of the gap and leave no strip of the window out.
    expect(both.list.width + both.detail.width).toBe(width)
  })

  it.each([
    ['a tablet upright', 800, 1280, none],
    ['an open foldable upright', 673, 841, none],
    ['a phone that opens, upright', 669, 951, none],
    ['the same phone closed', 466, 678, DUO],
    ['a phone', 402, 874, none],
    ['a phone lying down', 914, 411, none],
    ['a large phone lying down at the smallest display size', 1173, 527, none],
    ['half a tablet, side by side', 640, 800, none],
    ['half a tablet, one over the other', 1280, 400, none],
  ])('%s, %i by %i, takes one', (_, width, height, insets) => {
    expect(at(width, height, insets)).toBeNull()
  })

  it('turns at 840 wide, at 560 high and past a text size of 1.36, each on its own', () => {
    expect(at(840, 560, none, 1.36)).not.toBeNull()
    expect(at(839.9, 560, none, 1.36)).toBeNull()
    expect(at(840, 559.9, none, 1.36)).toBeNull()
    expect(at(840, 560, none, 1.361)).toBeNull()
    // Room to spare in the other two gives back none of the one that is short.
    expect(at(839.9, 2000)).toBeNull()
    expect(at(2000, 559.9)).toBeNull()
    expect(at(2000, 2000, none, 1.361)).toBeNull()
  })

  // Android's steps and iOS's largest standard size, then the first of its accessibility sizes.
  it.each([
    [0.85, true],
    [1.15, true],
    [1.3, true],
    [1.353, true],
    [1.5, false],
    [1.786, false],
    [2, false],
  ])('at a text size of %f: %s', (fontScale, both) => {
    expect(at(1280, 800, none, fontScale) !== null).toBe(both)
  })

  it('has one form whatever the insets, which only move the widths', () => {
    for (const [width, height] of [[840, 560], [839, 560], [840, 559], [923, 669], [1280, 800]] as const) {
      for (const fontScale of [1, 1.36, 1.361]) {
        const forms = [none, DUO, { left: 84, right: 0 }, { left: 44, right: 44 }].map(
          insets => at(width, height, insets, fontScale) !== null,
        )
        expect(new Set(forms).size).toBe(1)
      }
    }
    expect(drawn(at(951, 669)!.detail)).toBe(500)
    expect(drawn(at(951, 669, DUO)!.detail)).toBe(435)
  })

  it('puts the list first in reading order, with a physical inset on the pane it touches', () => {
    const ltr = at(951, 669, DUO)!
    const rtl = at(951, 669, DUO, 1, true)!
    expect([ltr.list.content.paddingStart, ltr.detail.content.paddingEnd]).toEqual([space.xl, space.xl + 84])
    expect([rtl.list.content.paddingStart, rtl.detail.content.paddingEnd]).toEqual([space.xl + 84, space.xl])
    expect(drawn(rtl.list)).toBe(layout.list)
    expect(rtl.list.width + rtl.detail.width).toBe(951)
  })
})

describe('read by a component', () => {
  let seen: WindowLayout | null = null
  let beside: boolean | null = null
  function Probe(): null {
    seen = useWindowLayout()
    beside = useSideBySide()
    return null
  }
  let mounted: ReactTestRenderer.ReactTestRenderer | null = null
  const render = (held?: number): void => {
    ReactTestRenderer.act(() => {
      mounted?.unmount()
      mounted = ReactTestRenderer.create(
        held === undefined ? <Probe /> : <HeldWidth.Provider value={held}><Probe /></HeldWidth.Provider>,
      )
    })
  }

  it('follows the window, the insets and the direction', () => {
    setRTL(true)
    Object.assign(mockInsets, { left: 10, right: 60 })
    setWindow(700, 900)
    render()
    expect(seen).toEqual({
      width: 700,
      height: 900,
      usable: 630,
      capped: true,
      inset: { start: 60, end: 10 },
      centre: 10 + 315,
    })
  })

  it('puts a pair side by side by the smaller of the window and the column', () => {
    render()
    for (const [width, fontScale, expected] of [
      [375, 1.235, true],
      [375, 1.353, false],
      // The column, however wide the window.
      [1366, 2, true],
      [1366, 2.143, false],
    ] as const) {
      setWindow(width, 900, fontScale)
      expect(beside).toBe(expected)
    }
  })

  it('counts a side inset out of the window', () => {
    setWindow(360, 800)
    Object.assign(mockInsets, { left: 0, right: 62 })
    render()
    expect(beside).toBe(false)
  })

  it('reads the menu by the window it stands for, not by the tablet around it', () => {
    setWindow(1024, 1366, 1.353)
    render(drawerWindow(page(1024)))
    expect(beside).toBe(false)
    render()
    expect(beside).toBe(true)
  })
})
