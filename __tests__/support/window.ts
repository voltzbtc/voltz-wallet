import ReactTestRenderer from 'react-test-renderer'
import { Dimensions } from 'react-native'

const start = Dimensions.get('window')

// The suite's own window is 750 by 1334 at twice the text size, a tablet by the layout's rules, so a
// case about a phone or a tablet names its window.
export function setWindow(width: number, height: number, fontScale = 1): void {
  const window = { ...start, width, height, fontScale }
  ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
}

export function restoreWindow(): void {
  ReactTestRenderer.act(() => Dimensions.set({ window: start, screen: start }))
}
