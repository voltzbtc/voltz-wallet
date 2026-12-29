import type { TurboModule } from 'react-native'
import { TurboModuleRegistry } from 'react-native'

// The codegen spec of the one question about type only Android answers: how large it draws each text size.
// From Android 14 a larger system text size grows small type more than large type, by a table of the
// system's own that changes between releases (FontScaleConverterFactory), so no multiplier gives it.
// src/textSize.ts is the one reader.

export interface Spec extends TurboModule {
  // The points a text of each whole size from 1 to 100 is drawn at under the system text size of this
  // moment, in order. The table bends at whole sizes only, so a size between two of them is on the line
  // between their answers.
  drawnSizes(): number[]
}

// `get`, not `getEnforcing`: iOS scales every size alike and has no such module, and a binary without it
// falls back to the multiplier.
export default TurboModuleRegistry.get<Spec>('NativeVoltzTextSize')
