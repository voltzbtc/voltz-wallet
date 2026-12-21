import { SAVE_APPEAR_GUARD_MS } from '../../src/components/SaveFooter'

// SaveFooter ignores Save for SAVE_APPEAR_GUARD_MS from when it appears, timed on performance.now. A
// person sees Save before pressing it, so this runs the press with that clock moved past the window for
// the press alone, as answerAfterReading does for a question. Swapped by hand and put back, never through
// jest.spyOn, since the React Native preset's `performance.now` is already a jest.fn.
export async function pastSaveGuard(press: () => Promise<void>): Promise<void> {
  const now = performance.now
  performance.now = () => (now.call(performance) ?? 0) + SAVE_APPEAR_GUARD_MS
  try {
    await press()
  } finally {
    performance.now = now
  }
}
