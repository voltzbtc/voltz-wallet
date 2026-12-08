import React, { createContext, useContext, useEffect, useState } from 'react'
import { StyleSheet, useColorScheme } from 'react-native'
import { themes, type Palette, type Theme, type ThemeName } from '../theme'
import {
  applyAppearance,
  DEFAULT_APPEARANCE,
  loadAppearancePref,
  onAppearanceChanged,
  resolveTheme,
  type AppearancePref,
} from '../wallet/appearance'

// The theme in front, for every component that draws a colour. A tree with no provider above it, a
// test rendering one component for instance, reads the dark theme, which is what every install opens
// in.
const ThemeContext = createContext<Theme>(themes.dark)

// The choice itself, for the screen that changes it and the row that names it.
const AppearanceContext = createContext<AppearancePref>(DEFAULT_APPEARANCE)

export function useAppearancePref(): AppearancePref {
  return useContext(AppearanceContext)
}

export function useTheme(): Theme {
  return useContext(ThemeContext)
}

export function useColors(): Palette {
  return useContext(ThemeContext).colors
}

// A module's styles, built once per theme from the palette in front rather than once at import, so a
// change of theme repaints every screen without a restart. The parameter is named `colors` at the call
// sites, so a style reads as it did when it was a module constant.
//
//   const useStyles = makeStyles(colors => ({ title: { color: colors.text } }))
//   function Screen() { const styles = useStyles() ... }
export function makeStyles<T extends StyleSheet.NamedStyles<T> | StyleSheet.NamedStyles<any>>(
  build: (colors: Palette, theme: Theme) => T & StyleSheet.NamedStyles<any>,
): () => T {
  const made: Partial<Record<ThemeName, T>> = {}
  return function useStyles(): T {
    const theme = useTheme()
    let styles = made[theme.name]
    if (!styles) {
      styles = StyleSheet.create(build(theme.colors, theme))
      made[theme.name] = styles
    }
    return styles
  }
}

// A subtree drawn in one theme whatever the person chose: the camera, which is dark in every camera
// app, and the cards the app renders to an image that leaves it, which must not depend on a setting of
// the phone that made them.
export function ThemeScope({
  name,
  children,
}: {
  name: ThemeName
  children: React.ReactNode
}): React.JSX.Element {
  return <ThemeContext.Provider value={themes[name]}>{children}</ThemeContext.Provider>
}

// The app's root. It reads the stored choice once, and draws dark until the read answers, which is
// what the launch screen and the splash above it draw anyway. A later change arrives through
// chooseAppearance, and wins over a first read that answers after it. "Same as system" follows the
// phone while the app is open, through React Native's own colour scheme, which the native side keeps
// up to date.
export function AppThemeProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [pref, setPref] = useState<AppearancePref | null>(null)
  const system = useColorScheme()

  useEffect(() => {
    let alive = true
    const off = onAppearanceChanged(setPref)
    loadAppearancePref().then(stored => {
      if (alive) {
        setPref(current => current ?? stored)
      }
    })
    return () => {
      alive = false
      off()
    }
  }, [])

  // Native views the app does not draw (alerts, pickers, the keyboard, the system bars) follow the
  // same choice. Nothing is asked of them before the read, so a light choice never flashes dark there.
  useEffect(() => {
    if (pref !== null) {
      applyAppearance(pref)
    }
  }, [pref])

  const name = pref === null ? 'dark' : resolveTheme(pref, system)
  return (
    <AppearanceContext.Provider value={pref ?? DEFAULT_APPEARANCE}>
      <ThemeContext.Provider value={themes[name]}>{children}</ThemeContext.Provider>
    </AppearanceContext.Provider>
  )
}
