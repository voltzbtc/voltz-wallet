import React from 'react'
import { Appearance } from 'react-native'
import ReactTestRenderer from 'react-test-renderer'
import RNFS from 'react-native-fs'
import {
  applyAppearance,
  chooseAppearance,
  loadAppearancePref,
  resolveTheme,
  type AppearancePref,
} from '../src/wallet/appearance'
import { AppThemeProvider, useAppearancePref, useTheme } from '../src/hooks/useTheme'
import * as settings from '../src/wallet/settings'

const FILE = `${RNFS.DocumentDirectoryPath}/settings.json`

describe('the theme a choice gives', () => {
  it.each([
    ['dark', 'light', 'dark'],
    ['dark', null, 'dark'],
    ['light', 'dark', 'light'],
    ['light', null, 'light'],
    ['system', 'light', 'light'],
    ['system', 'dark', 'dark'],
    // A phone that says nothing keeps the dark theme every install opens in.
    ['system', null, 'dark'],
    ['system', 'unspecified', 'dark'],
  ] as const)('%s with the phone in %s gives %s', (pref, system, theme) => {
    expect(resolveTheme(pref, system)).toBe(theme)
  })
})

describe('the stored choice', () => {
  beforeEach(async () => {
    if (await RNFS.exists(FILE)) {
      await RNFS.unlink(FILE)
    }
  })

  it('is dark when nothing was chosen', async () => {
    expect(await loadAppearancePref()).toBe('dark')
  })

  it('reads back what was chosen', async () => {
    await chooseAppearance('light')
    expect(await loadAppearancePref()).toBe('light')
    await chooseAppearance('system')
    expect(await loadAppearancePref()).toBe('system')
  })

  it('takes a value it does not know for no choice at all', async () => {
    await RNFS.writeFile(FILE, JSON.stringify({ appearance: 'sepia' }), 'utf8')
    expect(await loadAppearancePref()).toBe('dark')
  })

  it('keeps the other settings beside it', async () => {
    await RNFS.writeFile(FILE, JSON.stringify({ displayLanguage: 'pt-BR' }), 'utf8')
    await chooseAppearance('light')
    expect(JSON.parse(await RNFS.readFile(FILE, 'utf8'))).toEqual({ displayLanguage: 'pt-BR', appearance: 'light' })
  })
})

describe('what the platform is told', () => {
  afterEach(() => jest.restoreAllMocks())

  it.each([
    ['dark', 'dark'],
    ['light', 'light'],
    // "system" hands the choice back to the phone.
    ['system', 'unspecified'],
  ] as const)('%s is passed on as %s', (pref, scheme) => {
    const set = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined)
    applyAppearance(pref)
    expect(set).toHaveBeenCalledWith(scheme)
  })

  it('warns and carries on when the platform refuses', () => {
    jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => {
      throw new Error('no scheme here')
    })
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(() => applyAppearance('light')).not.toThrow()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no scheme here'))
  })
})

describe('the provider at the root', () => {
  let seen: { theme: string; pref: AppearancePref }[] = []
  function Probe(): null {
    const theme = useTheme()
    const pref = useAppearancePref()
    seen.push({ theme: theme.name, pref })
    return null
  }

  beforeEach(async () => {
    seen = []
    if (await RNFS.exists(FILE)) {
      await RNFS.unlink(FILE)
    }
    jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  const mount = async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(
        <AppThemeProvider>
          <Probe />
        </AppThemeProvider>,
      )
    })
    return tree
  }

  it('opens on the stored choice, and tells the platform only once it is read', async () => {
    await RNFS.writeFile(FILE, JSON.stringify({ appearance: 'light' }), 'utf8')
    const set = Appearance.setColorScheme as jest.Mock
    await mount()
    expect(seen[0]!.theme).toBe('dark')
    expect(seen.at(-1)).toEqual({ theme: 'light', pref: 'light' })
    expect(set.mock.calls).toEqual([['light']])
  })

  it('repaints at a choice, and keeps it for the next launch', async () => {
    const tree = await mount()
    expect(seen.at(-1)).toEqual({ theme: 'dark', pref: 'dark' })
    await ReactTestRenderer.act(async () => {
      await chooseAppearance('light')
    })
    expect(seen.at(-1)).toEqual({ theme: 'light', pref: 'light' })
    expect(await loadAppearancePref()).toBe('light')
    ReactTestRenderer.act(() => tree.unmount())
  })

  it('shows a choice the file refuses, and warns, so the next launch opens on the last kept', async () => {
    await mount()
    const write = jest.spyOn(RNFS, 'writeFile').mockRejectedValue(new Error('disk full'))
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await ReactTestRenderer.act(async () => {
      await chooseAppearance('light')
    })
    expect(write).toHaveBeenCalled()
    expect(seen.at(-1)).toEqual({ theme: 'light', pref: 'light' })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('appearance not saved'))
    write.mockRestore()
    expect(await loadAppearancePref()).toBe('dark')
  })

  // The boot's read is held open until the provider has subscribed and the person has picked, and it
  // then answers the other theme, which must not take the pick back.
  it('lets a choice made before the read answers stand over the read', async () => {
    let answer!: (pref: AppearancePref | null) => void
    const held = jest
      .spyOn(settings, 'loadAppearance')
      .mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(
        <AppThemeProvider>
          <Probe />
        </AppThemeProvider>,
      )
    })
    expect(held).toHaveBeenCalledTimes(1)
    await ReactTestRenderer.act(async () => {
      await chooseAppearance('light')
    })
    expect(seen.at(-1)).toEqual({ theme: 'light', pref: 'light' })
    await ReactTestRenderer.act(async () => {
      answer('dark')
    })
    expect(seen.at(-1)).toEqual({ theme: 'light', pref: 'light' })
    held.mockRestore()
    ReactTestRenderer.act(() => tree.unmount())
  })
})
