// The one place the stand-in keeps which screen this launch draws. The driver names it in a launch
// argument on iOS (NSUserDefaults' argument domain, read through Settings) and in the intent's data on
// Android (walk://<screen>), so opening a screen is one launch and no tap.
import { Linking, Platform, Settings } from 'react-native'

const { screens } = require('../screens.json')

export const walk = { screen: null, nav: null }

const SCHEME = 'walk://'
let asked = null

async function askedName() {
  if (Platform.OS === 'ios') {
    return String(Settings.get('walkScreen') ?? '')
  }
  // A new text size builds the activity again over the same JS, which asks a second time.
  asked ??= (await Linking.getInitialURL()) ?? ''
  const url = asked
  // The app reads the same address at launch, and this one is not for it.
  Linking.getInitialURL = async () => null
  return url.startsWith(SCHEME) ? url.slice(SCHEME.length).replace(/\/+$/, '') : ''
}

export async function readScreen() {
  const name = await askedName()
  const screen = name === 'metrics' ? { name, boot: 'metrics' } : screens.find(s => s.name === name)
  if (!screen) {
    throw new Error(`no screen named "${name}"`)
  }
  walk.screen = screen
  // The two places the typed amount can stand, photographed side by side. The walk's copy of the screen reads it.
  globalThis.walkFigure = screen.figure
  return screen
}
