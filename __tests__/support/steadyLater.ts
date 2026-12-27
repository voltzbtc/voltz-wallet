import { SWAP_GUARD_MS } from '../../src/components/ConfirmSheet'

// Runs a press as one made once the guard against a late tap has passed, with no timer moved. The clock is
// swapped by hand, since React Native's setup makes it a mock already and restoring one empties it.
export async function steadyLater(run: () => unknown): Promise<void> {
  const { now } = performance
  const at = performance.now() + SWAP_GUARD_MS
  performance.now = () => at
  try {
    await run()
  } finally {
    performance.now = now
  }
}
