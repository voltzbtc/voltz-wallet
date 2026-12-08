import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { ThemeScope } from '../../src/hooks/useTheme'
import type { ThemeName } from '../../src/theme'

// What a hook answers inside a tree drawn in one theme, for a suite that reads a module's styles or
// the palette outside a render of its own.
export function readInTheme<T>(hook: () => T, name: ThemeName = 'dark'): T {
  let value: T | undefined
  function Probe(): null {
    value = hook()
    return null
  }
  ReactTestRenderer.act(() => {
    ReactTestRenderer.create(
      <ThemeScope name={name}>
        <Probe />
      </ThemeScope>,
    )
  })
  return value as T
}
