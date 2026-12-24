import type { TurboModule } from 'react-native'
import { TurboModuleRegistry } from 'react-native'

// The codegen spec of the receipt's native side, whose one reader is src/wallet/receiptOut.ts. It says
// whether the system holds the person in the app, which closes the phone's print and share screens at
// the counter of charge mode (docs/merchant-mode.md), and turns a receipt already drawn as a PNG into a
// PDF or a print. It starts neither pinning nor Guided Access.

export interface Spec extends TurboModule {
  // Read when asked, never cached, since the person can pin the app or start Guided Access at any time.
  // Android answers ActivityManager.getLockTaskModeState() as 'none', 'pinned' or 'locked', and iOS
  // UIAccessibility.isGuidedAccessEnabled as 'none' or 'guided'.
  lockState(): Promise<string>
  // Writes the PNG at `png` as a PDF of one page to `pdf`, in a folder that already exists. The page is
  // `widthMm` wide and as tall as the image is at that width. Rejects, leaving no file at `pdf`, when the
  // image cannot be read or the file cannot be written.
  writePdf(png: string, pdf: string, widthMm: number): Promise<void>
  // Whether the phone can print at all, which says nothing of a printer being there.
  printAvailable(): Promise<boolean>
  // Opens the phone's print screen on the PNG at `png` as one page, `widthMm` wide, smaller only where the
  // paper is, and never larger. `name` is the document's, which the phone's print queue shows and a PDF
  // saved from that screen takes.
  //
  // Rejects when nothing was handed over, since the image cannot be read or that screen cannot open.
  // Otherwise answers what became of the job, once the app is back in front. 'completed' is a printer's
  // service saying it is done, which is no proof that paper came out. 'cancelled' and 'failed' are ends too,
  // and so is 'saved', a job that ended as a file. 'blocked' is a job that stands blocked, and 'noAnswer'
  // one with no end yet, both 30 seconds after a printer's service took it. Either can still print later,
  // from the phone's own queue. 'unsent' is a job that no printer was seen to take, since the print screen
  // is gone and left it behind, or since the app was away for ten minutes or lost its activity.
  print(png: string, name: string, widthMm: number): Promise<string>
}

// `get`, not `getEnforcing`: a binary built before the module reads as a lock state nobody knows, which
// keeps those screens closed, instead of failing at import.
export default TurboModuleRegistry.get<Spec>('NativeVoltzReceipt')
