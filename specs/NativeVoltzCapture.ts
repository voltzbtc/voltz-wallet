import type { CodegenTypes, TurboModule } from 'react-native'
import { TurboModuleRegistry } from 'react-native'

// The codegen spec of the iOS capture bridge. iOS cannot block a screenshot or a recording, it can only
// say that one happened, so the native side relays UIKit's capture and screenshot signals and
// src/wallet/screenCapture.ts is the one reader. Android has no implementation: FLAG_SECURE blocks both
// on every screen inside SecretScreen (privacy/SecureWindow.kt).

export interface Spec extends TurboModule {
  // True while any of two sources says captured, the screen's isCaptured or, from iOS 17, a window
  // scene's sceneCaptureState, read together on the main thread. Captured means recorded, mirrored or
  // sent over AirPlay.
  isCaptured(): Promise<boolean>
  // The same read, sent on UIScreen capturedDidChangeNotification and, from iOS 17, on every change of a
  // window scene's sceneCaptureState, an unchanged value included.
  readonly onCapturedChange: CodegenTypes.EventEmitter<boolean>
  // UIApplication userDidTakeScreenshotNotification, which arrives after the shot was taken.
  readonly onScreenshot: CodegenTypes.EventEmitter<void>
}

// `get`, not `getEnforcing`, so a binary without the module reads as one with nothing to watch instead
// of failing at import, and Android, which never implements it, reads null.
export default TurboModuleRegistry.get<Spec>('NativeVoltzCapture')
