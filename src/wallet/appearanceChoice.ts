import type { ThemeName } from '../theme'

// What the person picks under Appearance. Dark is what every install opens in until they pick, so no
// one finds the app changed by an update; "system" follows the phone, light or dark, while the app is
// open.
export type AppearancePref = 'dark' | 'light' | 'system'

export const APPEARANCES: readonly AppearancePref[] = ['dark', 'light', 'system']

export const DEFAULT_APPEARANCE: AppearancePref = 'dark'

export const isAppearancePref = (value: unknown): value is AppearancePref =>
  typeof value === 'string' && (APPEARANCES as readonly string[]).includes(value)

// The phone's scheme counts only for "system", and only a scheme that says light gives the light
// theme: an unknown one ('unspecified', null) keeps the dark one the app has always had.
export function resolveTheme(pref: AppearancePref, system: string | null | undefined): ThemeName {
  if (pref === 'system') {
    return system === 'light' ? 'light' : 'dark'
  }
  return pref
}
