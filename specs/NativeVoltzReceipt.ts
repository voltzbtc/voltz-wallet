import type { TurboModule } from 'react-native'
import { TurboModuleRegistry } from 'react-native'

// The codegen spec of the receipt's native side, whose one reader is src/wallet/receiptOut.ts. It says
// whether the system holds the person in the app, which closes the phone's print and share screens at
// the counter of charge mode (docs/merchant-mode.md). It starts neither pinning nor Guided Access.

export interface Spec extends TurboModule {
  // Read when asked, never cached, since the person can pin the app or start Guided Access at any time.
  // Android answers ActivityManager.getLockTaskModeState() as 'none', 'pinned' or 'locked', and iOS
  // UIAccessibility.isGuidedAccessEnabled as 'none' or 'guided'.
  lockState(): Promise<string>
}

// `get`, not `getEnforcing`: a binary built before the module reads as a lock state nobody knows, which
// keeps those screens closed, instead of failing at import.
export default TurboModuleRegistry.get<Spec>('NativeVoltzReceipt')
