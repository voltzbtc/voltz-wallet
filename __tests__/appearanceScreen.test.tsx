import React from 'react'
import { Appearance, ScrollView, StyleSheet } from 'react-native'
import ReactTestRenderer from 'react-test-renderer'
import RNFS from 'react-native-fs'
import '../src/i18n'
import { AppearanceScreen } from '../src/screens/AppearanceScreen'
import { MenuRow } from '../src/components/MenuRow'
import { AppThemeProvider, useTheme } from '../src/hooks/useTheme'
import { loadAppearancePref } from '../src/wallet/appearance'
import { space } from '../src/theme'

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }),
}))

const FILE = `${RNFS.DocumentDirectoryPath}/settings.json`

let drawnIn: string[] = []
function ThemeProbe(): null {
  drawnIn.push(useTheme().name)
  return null
}

let tree: ReactTestRenderer.ReactTestRenderer | null = null

beforeEach(async () => {
  drawnIn = []
  if (await RNFS.exists(FILE)) {
    await RNFS.unlink(FILE)
  }
  jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined)
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <AppThemeProvider>
        <ThemeProbe />
        <AppearanceScreen />
      </AppThemeProvider>,
    )
  })
})

afterEach(() => {
  ReactTestRenderer.act(() => tree?.unmount())
  tree = null
  jest.restoreAllMocks()
})

const rows = () => tree!.root.findAllByType(MenuRow)
const chosen = () => rows().filter(row => row.props.selected).map(row => row.props.label)

async function tap(label: string): Promise<void> {
  const row = rows().find(r => r.props.label === label)
  expect(row).toBeDefined()
  await ReactTestRenderer.act(async () => {
    await row!.props.onPress()
  })
}

// In a low window at a large text size the rows scroll, and the last one has to clear the system's bar.
it('ends its scroll over the bottom inset', () => {
  const content = StyleSheet.flatten(tree!.root.findByType(ScrollView).props.contentContainerStyle)
  expect(content.paddingBottom).toBe(space.xl + 34)
})

it('offers dark, light and the phone, with dark chosen on a new install', () => {
  expect(rows().map(row => row.props.label)).toEqual(['Dark', 'Light', 'Same as system'])
  expect(chosen()).toEqual(['Dark'])
  expect(drawnIn.at(-1)).toBe('dark')
})

it('repaints the app at a tap, marks the choice and keeps it for the next launch', async () => {
  await tap('Light')
  expect(chosen()).toEqual(['Light'])
  expect(drawnIn.at(-1)).toBe('light')
  expect(Appearance.setColorScheme).toHaveBeenLastCalledWith('light')
  expect(await loadAppearancePref()).toBe('light')

  await tap('Dark')
  expect(chosen()).toEqual(['Dark'])
  expect(drawnIn.at(-1)).toBe('dark')
  expect(await loadAppearancePref()).toBe('dark')
})

it('hands the choice back to the phone for the system row', async () => {
  await tap('Same as system')
  expect(chosen()).toEqual(['Same as system'])
  expect(Appearance.setColorScheme).toHaveBeenLastCalledWith('unspecified')
  expect(await loadAppearancePref()).toBe('system')
})
