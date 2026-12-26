import type Svg from 'react-native-svg'
import { answerWithin } from '../wallet/answerWithin'

// toDataURL answers through a callback that a view torn down mid draw never calls.
export const RENDER_WAIT_MS = 5_000

// What `svg` draws as a PNG of `size`, base64. Rejects when nothing is drawn in time.
export async function drawnPng(svg: Svg | null, size: { width: number; height: number }): Promise<string> {
  const png = svg
    ? await answerWithin(new Promise<string>(resolve => svg.toDataURL(resolve, size)), RENDER_WAIT_MS)
    : null
  if (!png) {
    throw new Error('receipt not drawn')
  }
  return png
}
