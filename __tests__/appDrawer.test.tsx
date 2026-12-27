import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { I18nManager } from 'react-native'
import * as SafeArea from 'react-native-safe-area-context'
import i18n from '../src/i18n'
import { AppDrawer } from '../src/navigation/AppDrawer'
import { layout } from '../src/theme'
import { restoreWindow, setWindow } from './support/window'

// The navigator's options are what this module owns, so the drawer itself is replaced by a stand-in
// that keeps them.
const mockOptions: { current?: Record<string, unknown> } = {}
jest.mock('@react-navigation/drawer', () => ({
  createDrawerNavigator: () => ({
    Navigator: ({ screenOptions }: { screenOptions: Record<string, unknown> }) => {
      mockOptions.current = screenOptions
      return null
    },
    Screen: () => null,
  }),
}))
jest.mock('../src/navigation/HomeTabs', () => ({ HomeTabs: () => null }))
jest.mock('../src/navigation/DrawerContent', () => ({ DrawerContent: () => null }))

afterAll(async () => {
  await i18n.changeLanguage('en-US')
})

// The library names the overlay "Close drawer" in English whatever the app's language.
test('the overlay that closes the drawer is named in the app language', async () => {
  await i18n.changeLanguage('de')
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<AppDrawer />)
  })
  expect(mockOptions.current?.overlayAccessibilityLabel).toBe(i18n.t('common.close'))
  expect(i18n.t('common.close')).not.toBe('Close')
  // Inside act, so the tree is gone before afterAll changes the language back.
  ReactTestRenderer.act(() => tree.unmount())
})

// A share of the window on a phone, and a menu's own width where the window has more to give. The fill
// covers the inset of the side the menu opens from, which right to left is the right one.
describe('the menu width', () => {
  const setRTL = (rtl: boolean): void => {
    Object.defineProperty(I18nManager, 'isRTL', { configurable: true, value: rtl })
  }

  afterEach(() => {
    setRTL(false)
    jest.restoreAllMocks()
    restoreWindow()
  })

  test.each([
    [390, { left: 0, right: 0 }, false, '85%'],
    [599, { left: 0, right: 0 }, false, '85%'],
    [1024, { left: 0, right: 0 }, false, layout.drawer],
    [466, { left: 0, right: 62 }, false, layout.drawer],
    [466, { left: 0, right: 62 }, true, layout.drawer + 62],
    [466, { left: 62, right: 0 }, false, layout.drawer + 62],
  ])('in a window of %i with %j, right to left %s, is %s', (width, insets, rtl, expected) => {
    setRTL(rtl)
    jest.spyOn(SafeArea, 'useSafeAreaInsets').mockReturnValue({ top: 0, bottom: 0, ...insets })
    setWindow(width, 800)
    let tree!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<AppDrawer />)
    })
    expect((mockOptions.current?.drawerStyle as { width: unknown }).width).toBe(expected)
    ReactTestRenderer.act(() => tree.unmount())
  })
})
