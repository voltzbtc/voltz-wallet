import type { TurboModule } from 'react-native'
import { TurboModuleRegistry } from 'react-native'

// The codegen spec of the receipt's native side, whose one reader is src/wallet/receiptOut.ts. It says
// whether the system holds the person in the app, which closes the phone's print and share screens at
// the counter of charge mode (docs/merchant-mode.md), and turns a receipt already drawn as a PNG into a
// PDF. It starts neither pinning nor Guided Access.

export interface Spec extends TurboModule {
  // Read when asked, never cached, since the person can pin the app or start Guided Access at any time.
  // Android answers ActivityManager.getLockTaskModeState() as 'none', 'pinned' or 'locked', and iOS
  // UIAccessibility.isGuidedAccessEnabled as 'none' or 'guided'.
  lockState(): Promise<string>
  // Writes the PNG at `png` as a PDF of one page to `pdf`, in a folder that already exists. The page is
  // `widthMm` wide and as tall as the image is at that width. Rejects, leaving no file at `pdf`, when the
  // image cannot be read or the file cannot be written.
  writePdf(png: string, pdf: string, widthMm: number): Promise<void>
}

// `get`, not `getEnforcing`: a binary built before the module reads as a lock state nobody knows, which
// keeps those screens closed, instead of failing at import.
export default TurboModuleRegistry.get<Spec>('NativeVoltzReceipt')
