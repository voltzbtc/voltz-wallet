import React from 'react'
import { I18nManager, Platform, StyleSheet, Text } from 'react-native'
import * as SafeArea from 'react-native-safe-area-context'
import ReactTestRenderer from 'react-test-renderer'
import { DefaultTheme, NavigationContainer, createNavigationContainerRef } from '@react-navigation/native'
import i18n from '../src/i18n'
import { HomeTabs, type HomeTabsParamList } from '../src/navigation/HomeTabs'
import { PriceStrip } from '../src/components/PriceStrip'
import { textSizes } from '../src/textSize'
import { TabIcon } from '../src/components/TabIcon'
import { Touch } from '../src/components/Touch'
import { layout, palettes, space, touch as touchSize } from '../src/theme'
import { clearance, COLUMN_CONTENT, edgesOf, expectHeld, PHONES, setSideInsets, WIDE } from './support/clearance'
import { restoreWindow, setWindow } from './support/window'
import type { PriceLine } from '../src/wallet/priceLine'

// The suite reads the dark palette, which every install opens in.
const colors = palettes.dark

// The tab bar and the wordmark sit outside every screen, so they are the parts that keep the
// previous accent unless the mode change reaches them directly.
let mockDollarMode = false
// An accent and a fill no mode draws, so a case can tell the hook's answer from a colour picked beside it.
let mockAccent: string | null = null
const mockFill = '#654321'
jest.mock('../src/wallet/dollarMode', () => ({
  useDollarMode: () => mockDollarMode,
  useAccent: () => {
    const theme = require('../src/theme')
    if (mockAccent) {
      return { accent: mockAccent, fill: mockFill, gradient: theme.gradients.primary }
    }
    return mockDollarMode
      ? { accent: theme.palettes.dark.dollar, fill: theme.palettes.dark.dollar, gradient: theme.gradients.dollar }
      : { accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }
  },
}))
// The tabs host real screens, which pull the SDK and the whole asset pipeline. None of that is what
// this suite is about.
jest.mock('../src/screens/HomeScreen', () => ({ HomeScreen: () => null }))
jest.mock('../src/screens/HistoryScreen', () => ({ HistoryScreen: () => null }))
jest.mock('../src/screens/BuyScreen', () => ({ BuyScreen: () => null }))
// Home's price band is drawn here on its own, against the bar, in each state its read can be in.
let mockPriceLine: PriceLine = { status: 'first' }
jest.mock('../src/hooks/useBtcPrice', () => ({ useBtcPrice: () => mockPriceLine }))

const navRef = createNavigationContainerRef<HomeTabsParamList>()

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <NavigationContainer ref={navRef}>
        <HomeTabs />
      </NavigationContainer>,
    )
  })
  return tree
}

// The wordmark is an svg mocked to a plain view, so the tint arrives as a prop rather than as paint.
function wordmarkColor(tree: ReactTestRenderer.ReactTestRenderer): string | undefined {
  const marks = tree.root.findAll(
    node => typeof node.props?.color === 'string' && node.props?.width === 84,
  )
  return marks[0]?.props.color
}

// The tabs differ by platform, and HomeTabs reads the platform as it renders.
const originalOs = Platform.OS
function onPlatform(os: typeof Platform.OS): void {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true })
}

beforeEach(() => {
  mockDollarMode = false
  mockAccent = null
})

afterEach(() => {
  onPlatform(originalOs)
})

afterAll(async () => {
  await i18n.changeLanguage('en-US')
})

test('the wordmark carries the bitcoin accent by default', async () => {
  expect(wordmarkColor(await render())).toBe(colors.primary)
})

test('the wordmark turns green with the dollar wallet', async () => {
  mockDollarMode = true
  expect(wordmarkColor(await render())).toBe(colors.dollar)
})

// The active tab label is the other piece that can lag behind the mode, so it is asserted through
// the colour actually painted on it rather than through the option that feeds it.
function activeTabColors(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root
    .findAll(node => typeof node.props?.style === 'object' && node.props?.style !== null)
    .flatMap(node => {
      const style = node.props.style
      const flat = Array.isArray(style) ? style : [style]
      return flat
        .filter((entry): entry is { color?: string } => typeof entry === 'object' && entry !== null)
        .map(entry => entry.color)
        .filter((c): c is string => typeof c === 'string')
    })
}

test('the active tab is tinted with the bitcoin accent by default', async () => {
  const painted = activeTabColors(await render())
  expect(painted).toContain(colors.primary)
  expect(painted).not.toContain(colors.dollar)
})

test('the active tab turns green with the dollar wallet', async () => {
  mockDollarMode = true
  const painted = activeTabColors(await render())
  expect(painted).toContain(colors.dollar)
})

// What Android's back does inside the tabs: the navigator either takes the press or lets it leave.
// Through History on the way, so back returning to the tab before it, History, would show. On
// Android, the platform that has Buy and a back button.
test('back from Buy returns to Home, even past History, and back on Home is not taken by the tabs', async () => {
  onPlatform('android')
  await render()
  expect(navRef.getCurrentRoute()?.name).toBe('Home')
  expect(navRef.canGoBack()).toBe(false)

  await ReactTestRenderer.act(async () => {
    navRef.navigate('History')
  })
  await ReactTestRenderer.act(async () => {
    navRef.navigate('Buy')
  })
  await ReactTestRenderer.act(async () => {
    navRef.goBack()
  })
  expect(navRef.getCurrentRoute()?.name).toBe('Home')
})

// In German, so the label is the locale's word and not an English one left in the markup.
test('the menu button, the only way into settings, is named for screen readers in the app language', async () => {
  await i18n.changeLanguage('de')
  const tree = await render()
  const menu = tree.root.findAll(
    node => node.props.accessibilityLabel === i18n.t('nav.menu') && typeof node.props.onPress === 'function',
  )
  expect(i18n.t('nav.menu')).not.toBe('Menu')
  expect(menu.length).toBeGreaterThan(0)
  // Inside act, so the tree is gone before the language changes back below.
  ReactTestRenderer.act(() => tree.unmount())
  await i18n.changeLanguage('en-US')
})

test('the menu and the bell stand on the page gutter and answer a finger as every target does', async () => {
  const tree = await render()
  for (const label of [i18n.t('nav.menu'), i18n.t('notifications.title')]) {
    const target = tree.root.findAllByType(Touch).find(node => node.props.label === label)
    expect(StyleSheet.flatten(target?.props.style).paddingHorizontal).toBe(space.xl)
    expect(target?.props.feedback).toBe('link')
  }
})

// A physical inset lands on one end of the header, and right to left the ends trade places.
test.each([
  [false, 0, 62],
  [true, 62, 0],
])('the menu and the bell clear an inset on the right on its own side (right to left %s)', async (rtl, start, end) => {
  const insets = jest.spyOn(SafeArea, 'useSafeAreaInsets').mockReturnValue({ top: 0, bottom: 0, left: 0, right: 62 })
  Object.defineProperty(I18nManager, 'isRTL', { configurable: true, value: rtl })
  try {
    const tree = await render()
    const sidesOf = (label: string, key: 'marginStart' | 'marginEnd'): number[] => {
      const found: number[] = []
      for (
        let node = tree.root.findAllByType(Touch).find(touch => touch.props.label === label)!.parent;
        node !== null;
        node = node.parent
      ) {
        const value = StyleSheet.flatten(node.props.style)?.[key]
        if (value !== undefined) {
          found.push(value)
        }
      }
      return found
    }
    expect(new Set(sidesOf(i18n.t('nav.menu'), 'marginStart'))).toEqual(new Set([start]))
    expect(new Set(sidesOf(i18n.t('notifications.title'), 'marginEnd'))).toEqual(new Set([end]))
    ReactTestRenderer.act(() => tree.unmount())
  } finally {
    Object.defineProperty(I18nManager, 'isRTL', { configurable: true, value: false })
    insets.mockRestore()
  }
})

// The wordmark is the brand colour itself, the accent's fill, and the active tab's label and icon are
// its ink, which the light theme darkens for text.
test('the wordmark takes the accent fill and the active tab its ink', async () => {
  mockAccent = '#123456'
  const tree = await render()
  expect(wordmarkColor(tree)).toBe(mockFill)
  expect(activeTabColors(tree)).toContain('#123456')
  expect(activeTabColors(tree)).not.toContain(mockFill)
})

test('no line runs along the tab bar or between the tabs', async () => {
  const tree = await render()
  const styles = tree.root
    .findAll(node => typeof node.type === 'string')
    .map(node => Object.assign({}, ...[node.props.style].flat(Infinity).filter(x => x && typeof x === 'object')))
  // The library colours the hairline through borderColor, so either key can carry a visible line.
  const drawn = styles.filter(
    style =>
      style.borderTopWidth > 0 &&
      ![undefined, 'transparent'].includes(style.borderTopColor ?? style.borderColor),
  )
  expect(drawn).toEqual([])
  expect(styles.filter(style => style.backgroundColor === colors.divider)).toEqual([])
})

// At 200% on Android the labels grew past the 49pt bar and sat on the gesture bar. The bar grows by
// the labels' extra leading there and keeps the inset under it; iOS draws the labels at their own
// size, so its bar is the same at every text size.
test('no tab carries the price: the strip is part of Home, never of the tab bar', async () => {
  onPlatform('android')
  const tree = await render()
  for (const tab of ['History', 'Buy', 'Home'] as const) {
    await ReactTestRenderer.act(async () => {
      navRef.navigate(tab)
    })
    expect(tree.root.findAllByType(PriceStrip)).toHaveLength(0)
  }
})

// The App Store build leaves Buy out, so on iOS the bar holds History and Home and the navigator has
// no Buy route for anything to open, while Android keeps all three. VoiceOver hears the position and
// the count from the label the library composes on iOS, so a Buy left in the count would be heard.
describe('the Buy tab, on Android only', () => {
  async function renderRecording(unhandled: string[]): Promise<ReactTestRenderer.ReactTestRenderer> {
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(
        <NavigationContainer
          ref={navRef}
          onUnhandledAction={action => unhandled.push(`${action.type} ${JSON.stringify(action.payload)}`)}>
          <HomeTabs />
        </NavigationContainer>,
      )
    })
    return tree
  }

  // Each tab is the one host node in the tab list that says whether it is selected.
  function tabs(tree: ReactTestRenderer.ReactTestRenderer): ReactTestRenderer.ReactTestInstance[] {
    const list = tree.root.find(node => typeof node.type === 'string' && node.props.role === 'tablist')
    return list.findAll(
      node => typeof node.type === 'string' && typeof node.props.accessibilityState?.selected === 'boolean',
    )
  }

  function labelOf(tab: ReactTestRenderer.ReactTestInstance): string[] {
    return tab
      .findAllByType(Text)
      .map(node => node.props.children)
      .filter((child): child is string => typeof child === 'string')
  }

  it('is absent on iOS: two tabs, no Buy route, no cart, and a navigate to Buy is handled by nothing', async () => {
    onPlatform('ios')
    const unhandled: string[] = []
    const tree = await renderRecording(unhandled)

    expect(navRef.getRootState()?.routeNames).toEqual(['History', 'Home'])
    const bar = tabs(tree)
    expect(bar.map(labelOf)).toEqual([[i18n.t('nav.history')], [i18n.t('nav.home')]])
    expect(bar.map(tab => tab.props.accessibilityLabel)).toEqual([
      `${i18n.t('nav.history')}, tab, 1 of 2`,
      `${i18n.t('nav.home')}, tab, 2 of 2`,
    ])
    expect(tree.root.findAllByType(TabIcon).filter(icon => icon.props.name === 'cart')).toHaveLength(0)

    await ReactTestRenderer.act(async () => {
      navRef.navigate('Buy')
    })
    expect(unhandled).toEqual(['NAVIGATE {"name":"Buy"}'])
    expect(navRef.getCurrentRoute()?.name).toBe('Home')
  })

  it('stays on Android, third in the bar with its cart, and opens', async () => {
    onPlatform('android')
    const unhandled: string[] = []
    const tree = await renderRecording(unhandled)

    expect(navRef.getRootState()?.routeNames).toEqual(['History', 'Home', 'Buy'])
    expect(tabs(tree).map(labelOf)).toEqual([
      [i18n.t('nav.history')],
      [i18n.t('nav.home')],
      [i18n.t('nav.buy')],
    ])
    // The library draws a tab's icon twice, focused and unfocused, so the cart is asked of Buy's tab.
    const buyIcons = tabs(tree)[2].findAllByType(TabIcon).map(icon => icon.props.name)
    expect(buyIcons.length).toBeGreaterThan(0)
    expect(new Set(buyIcons)).toEqual(new Set(['cart']))

    await ReactTestRenderer.act(async () => {
      navRef.navigate('Buy')
    })
    expect(unhandled).toEqual([])
    expect(navRef.getCurrentRoute()?.name).toBe('Buy')
  })

  // Two tabs take half the bar each, as three take a third, with nothing left where Buy stood.
  it.each(['ios', 'android'] as const)('shares the bar equally among its tabs on %s', async os => {
    onPlatform(os)
    const bar = tabs(await renderRecording([]))
    expect(bar).toHaveLength(os === 'ios' ? 2 : 3)
    expect(bar.map(tab => StyleSheet.flatten(tab.props.style).flex)).toEqual(bar.map(() => 1))
  })
})

describe('the tab bar at large text', () => {
  const { tabBarHeight } = jest.requireActual('../src/navigation/HomeTabs')

  it('grows on Android with the text size, above the bottom inset', () => {
    expect(tabBarHeight(24, textSizes(1, null), 'android')).toBe(49 + 24)
    expect(tabBarHeight(24, textSizes(2, null), 'android')).toBe(49 + 16 + 24)
    expect(tabBarHeight(24, textSizes(2, null), 'android')).toBeGreaterThan(tabBarHeight(24, textSizes(1.3, null), 'android'))
  })

  it('keeps its height on iOS, where the labels do not scale', () => {
    expect(tabBarHeight(34, textSizes(3.12, null), 'ios')).toBe(49 + 34)
  })

  it('never shrinks below the bar at the smaller text sizes', () => {
    expect(tabBarHeight(0, textSizes(0.85, null), 'android')).toBe(49)
  })
})

// A press that finds the status open means the drawer's view went back to closed while its status
// stayed open. A second open would not move the view, so the press closes first and opens a frame
// later; with the status closed, the press only opens.
describe('the menu button', () => {
  const drawer = jest.requireMock('@react-navigation/drawer')

  async function renderRecording(dispatched: string[]): Promise<ReactTestRenderer.ReactTestRenderer> {
    let tree!: ReactTestRenderer.ReactTestRenderer
    // No drawer encloses the tabs here, so both drawer actions reach the container unhandled, in
    // the order they were dispatched.
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(
        <NavigationContainer ref={navRef} onUnhandledAction={action => dispatched.push(action.type)}>
          <HomeTabs />
        </NavigationContainer>,
      )
    })
    return tree
  }

  function pressMenu(tree: ReactTestRenderer.ReactTestRenderer): void {
    const menu = tree.root.find(
      node => node.props.accessibilityLabel === i18n.t('nav.menu') && typeof node.props.onPress === 'function',
    )
    ReactTestRenderer.act(() => {
      menu.props.onPress()
    })
  }

  let frames: Array<(time: number) => void>

  beforeEach(() => {
    frames = []
    jest.spyOn(global, 'requestAnimationFrame').mockImplementation(callback => {
      frames.push(callback)
      return frames.length
    })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('closes the drawer and opens it again on the next frame when the status is open', async () => {
    jest.spyOn(drawer, 'useDrawerStatus').mockReturnValue('open')
    const dispatched: string[] = []
    const tree = await renderRecording(dispatched)

    pressMenu(tree)
    expect(dispatched).toEqual(['CLOSE_DRAWER'])
    expect(frames).toHaveLength(1)

    ReactTestRenderer.act(() => {
      frames[0](0)
    })
    expect(dispatched).toEqual(['CLOSE_DRAWER', 'OPEN_DRAWER'])
  })

  it('only opens the drawer when the status is closed', async () => {
    jest.spyOn(drawer, 'useDrawerStatus').mockReturnValue('closed')
    const dispatched: string[] = []
    const tree = await renderRecording(dispatched)

    pressMenu(tree)
    expect(dispatched).toEqual(['OPEN_DRAWER'])
    expect(frames).toHaveLength(0)
  })
})

// The bar's own box, the first fill under a tab's label, past the tab button's transparent one.
function barStyle(tree: ReactTestRenderer.ReactTestRenderer) {
  const label = tree.root
    .findAllByType(Text)
    .find(node => node.props.children === i18n.t('nav.history'))
  expect(label).toBeDefined()
  for (let node = label!.parent; node; node = node.parent) {
    const style = StyleSheet.flatten(node.props.style)
    if (style?.backgroundColor !== undefined && style.backgroundColor !== 'transparent') {
      return style
    }
  }
  return undefined
}

// The bar sits on the plain ground, where the glass fallback reads darker than every card on the
// screen, so it takes the cards' fill.
test("the tab bar takes the cards' fill", async () => {
  expect(barStyle(await render())?.backgroundColor).toBe(colors.surface)
})

// The library draws a hairline along the bar's top in the navigation theme's border colour, which
// the app's theme leaves transparent. The bar takes the hairline off itself, so a theme with a
// visible border, as the default one here, still draws no line on the seam with the price band.
test('the tab bar draws no top edge of its own, whatever border the navigation theme gives', async () => {
  const bar = barStyle(await render())
  expect(bar?.borderColor).toBe(DefaultTheme.colors.border)
  expect(bar?.borderTopWidth).toBe(0)
})

// Home's price band sits on the bar as one block: the bar's own fill, square, flush and full width,
// with its text on the page gutter, in every state the band draws. The library lifts the bar with an
// Android elevation, whose shadow would draw a line across the joint.
test("Home's price band takes the tab bar's fill and joins it with no corner, gap or shadow", async () => {
  const bar = barStyle(await render())
  expect(bar?.elevation ?? 0).toBe(0)
  const lines: PriceLine[] = [
    { status: 'first' },
    { status: 'none' },
    { status: 'price', rate: 600_000, currency: 'BRL', current: true, readAt: 0 },
    { status: 'price', rate: 600_000, currency: 'BRL', current: false, readAt: 0 },
  ]
  for (const line of lines) {
    mockPriceLine = line
    let band!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      band = ReactTestRenderer.create(<PriceStrip onOpen={jest.fn()} focused beat={0} stale={false} />)
    })
    const style = StyleSheet.flatten((band.toJSON() as ReactTestRenderer.ReactTestRendererJSON).props.style)
    expect([line.status, style.backgroundColor]).toEqual([line.status, bar?.backgroundColor])
    expect(Object.entries(style).filter(([key, value]) => /^margin|Radius$/.test(key) && value !== 0)).toEqual([])
    expect([style.width, style.maxWidth, style.alignSelf]).toEqual([undefined, undefined, undefined])
    expect(style.paddingHorizontal).toBe(space.xl)
    ReactTestRenderer.act(() => band.unmount())
  }
})

// The bar and the band over it fill the window, and what they hold stands in the content's column.
describe('the bar and the band in every window', () => {
  afterEach(() => {
    setSideInsets(0, 0)
    restoreWindow()
  })

  const band = async (): Promise<ReactTestRenderer.ReactTestRenderer> => {
    mockPriceLine = { status: 'price', rate: 600_000, currency: 'BRL', current: true, readAt: 0 }
    let drawn!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      drawn = ReactTestRenderer.create(<PriceStrip onOpen={jest.fn()} focused beat={0} stale={false} />)
    })
    return drawn
  }

  test.each(PHONES)('$name keeps the sides both had', async ({ width, height }) => {
    setWindow(width, height)
    const bar = barStyle(await render())
    expect([bar?.paddingHorizontal, bar?.paddingStart, bar?.paddingEnd]).toEqual([0, undefined, undefined])
    const strip = StyleSheet.flatten(((await band()).toJSON() as ReactTestRenderer.ReactTestRendererJSON).props.style)
    expect(strip).toEqual({
      backgroundColor: colors.surface,
      paddingHorizontal: space.xl,
      justifyContent: 'center',
      height: strip.height,
      minHeight: touchSize.min,
      minWidth: touchSize.min,
    })
  })

  test.each(WIDE)('$name holds the tabs and the price to the column, each side by its own inset', async window => {
    setWindow(window.width, window.height)
    setSideInsets(window.left, window.right)
    const { start, end } = edgesOf(window, layout.column, 0)
    expect(barStyle(await render())).toMatchObject({ paddingStart: start, paddingEnd: end })
    const strip = await band()
    expectHeld(strip.root, window, COLUMN_CONTENT)
    // The fill is the window's own, so nothing outside the band holds it in.
    expect(clearance(strip.root.findByType(PriceStrip))).toEqual({ start: 0, end: 0 })
  })

  test.each(WIDE)('$name keeps the column while the price is on its way', async window => {
    setWindow(window.width, window.height)
    setSideInsets(window.left, window.right)
    for (const status of ['first', 'none'] as const) {
      mockPriceLine = { status }
      let drawn!: ReactTestRenderer.ReactTestRenderer
      await ReactTestRenderer.act(async () => {
        drawn = ReactTestRenderer.create(<PriceStrip onOpen={jest.fn()} focused beat={0} stale={false} />)
      })
      const style = StyleSheet.flatten((drawn.toJSON() as ReactTestRenderer.ReactTestRendererJSON).props.style)
      const { start, end } = edgesOf(window, COLUMN_CONTENT)
      expect(style).toMatchObject({ paddingStart: start, paddingEnd: end })
    }
  })
})
