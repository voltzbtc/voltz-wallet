import type ReactTestRenderer from 'react-test-renderer'
import { SWAP_GUARD_MS } from '../../src/hooks/useSwapGuard'

// Runs a press as one made after the guard on a button that just took another's place has passed
// (useSwapGuard), with that clock moved for the press alone and no timer fired. Swapped by hand and put
// back, never through jest.spyOn, since the React Native preset's `performance.now` is already a jest.fn.
export async function pastSwapGuard(press: () => unknown): Promise<void> {
  const now = performance.now
  performance.now = () => (now.call(performance) ?? 0) + SWAP_GUARD_MS
  try {
    await press()
  } finally {
    performance.now = now
  }
}

// Whether a touch that starts now reaches `button`. React Native asks each view from the root down whether
// it takes the touch for itself, and the first to say so keeps it until the finger lifts.
export function touchReaches(button: ReactTestRenderer.ReactTestInstance): boolean {
  for (let node = button.parent; node !== null; node = node.parent) {
    if (node.props.onStartShouldSetResponderCapture?.() === true) {
      return false
    }
  }
  return true
}
