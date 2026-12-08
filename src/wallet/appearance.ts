import { Appearance } from 'react-native'
import { loadAppearance, saveAppearance } from './settings'
import { DEFAULT_APPEARANCE, type AppearancePref } from './appearanceChoice'

export { APPEARANCES, DEFAULT_APPEARANCE, isAppearancePref, resolveTheme } from './appearanceChoice'
export type { AppearancePref } from './appearanceChoice'

// The one writer of the appearance: the settings file keeps the choice for the next launch, and React
// Native's Appearance carries it to what the platform draws (alerts, pickers, the keyboard, the
// native cover on Android through the night mode, on iOS through the window's interface style).

type Listener = (pref: AppearancePref) => void
const listeners = new Set<Listener>()

export function onAppearanceChanged(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// The choice the boot opens with. A file that cannot be read gives the default and is not written
// over, as every preference in settings.ts.
export async function loadAppearancePref(): Promise<AppearancePref> {
  return (await loadAppearance()) ?? DEFAULT_APPEARANCE
}

// Shown at once and kept after, as the language is. A write the file refuses leaves the last saved
// choice for the next launch; nothing that guards funds reads it.
export async function chooseAppearance(pref: AppearancePref): Promise<void> {
  for (const listener of [...listeners]) {
    listener(pref)
  }
  await saveAppearance(pref).catch((err: unknown) =>
    console.warn(`appearance not saved: ${(err as Error)?.message ?? String(err)}`),
  )
}

// Tells the platform. "system" hands the choice back to the phone ('unspecified').
export function applyAppearance(pref: AppearancePref): void {
  try {
    Appearance.setColorScheme(pref === 'system' ? 'unspecified' : pref)
  } catch (err) {
    // A platform that cannot take the scheme keeps its own; the app's own drawing still follows the
    // choice, so this only costs the native pieces their match.
    console.warn(`appearance not applied: ${(err as Error)?.message ?? String(err)}`)
  }
}
