// What a photo says of the system's navigation bar. It reads pixels only, so a row can be measured again
// from the photo and the rectangle kept in rows.json.
import { PNG } from 'pngjs'

const HEX = v => v.toString(16).padStart(2, '0')
const hex = ([r, g, b]) => `#${HEX(r)}${HEX(g)}${HEX(b)}`

// WCAG 2 relative luminance and contrast ratio.
const channel = v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
export const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
export const contrast = (a, b) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

// The ratio WCAG 1.4.11 asks of a control's glyph.
export const READABLE = 3
// A glyph is hundreds of pixels. The button's colour is the one this many pixels reach or pass, so a stray line at
// the edge of the bar is not read as a button.
const GLYPH = 40
// Below this a pixel is the bar's own ground.
const GROUND = 1.1
const POINTS_X = [0.03, 0.35, 0.65, 0.97]
const POINTS_Y = [0.2, 0.5, 0.8]

// `bar` is in the pixels of `screen`. A photo taken by the emulator itself can have another size.
export function measure(buffer, bar, screen) {
  const { width, height, data } = PNG.sync.read(buffer)
  const at = (x, y) => {
    const i = (Math.min(height - 1, Math.max(0, Math.round(y))) * width + Math.min(width - 1, Math.max(0, Math.round(x)))) * 4
    return [data[i], data[i + 1], data[i + 2]]
  }
  const [sx, sy] = [width / screen.width, height / screen.height]
  const box = { left: bar.left * sx, right: bar.right * sx, top: bar.top * sy, bottom: bar.bottom * sy }
  // Two pixels in from each edge, where the page and the bar meet.
  const seen = new Map()
  for (let y = Math.ceil(box.top) + 2; y < Math.floor(box.bottom) - 2; y++) {
    for (let x = Math.ceil(box.left) + 2; x < Math.floor(box.right) - 2; x++) {
      const i = (y * width + x) * 4
      const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]
      seen.set(key, (seen.get(key) ?? 0) + 1)
    }
  }
  const colours = [...seen].map(([key, count]) => ({ rgb: [key >> 16, (key >> 8) & 255, key & 255], count }))
  if (!colours.length) {
    throw new Error(`the bar ${JSON.stringify(bar)} holds no pixel of a ${width}x${height} photo`)
  }
  const total = colours.reduce((sum, c) => sum + c.count, 0)
  const ground = colours.reduce((a, b) => (b.count > a.count ? b : a))
  const byLight = [...colours].sort((a, b) => luminance(a.rgb) - luminance(b.rgb))
  const marks = colours
    .map(c => ({ ...c, ratio: contrast(c.rgb, ground.rgb) }))
    .filter(c => c.ratio >= GROUND)
    .sort((a, b) => b.ratio - a.ratio)
  let reached = 0
  const button = marks.find(c => (reached += c.count) >= GLYPH)
  const point = (px, py) => hex(at(box.left + (box.right - box.left) * px, box.top + (box.bottom - box.top) * py))
  const points = POINTS_Y.flatMap(py => POINTS_X.map(px => point(px, py)))
  return {
    photo: { width, height },
    barColour: hex(ground.rgb),
    barShare: Math.round((ground.count / total) * 1000) / 1000,
    points,
    darkest: hex(byLight[0].rgb),
    lightest: hex(byLight.at(-1).rgb),
    buttonColour: button ? hex(button.rgb) : null,
    buttonPixels: marks.reduce((sum, c) => sum + c.count, 0),
    contrast: button ? Math.round(button.ratio * 100) / 100 : 1,
    verdict: button && button.ratio >= READABLE ? 'readable' : 'unreadable',
    // The page's own ground, half way down its left edge, and just above the bar.
    ground: hex(at(6 * sx, height / 2)),
    aboveBar: hex(at(6 * sx, box.top - 6 * sy)),
  }
}

export const lightOf = colour => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16))
  return (r + g + b) / 3
}

// A picture that is one colour all over is a secure window or a dead display.
export function flat(buffer) {
  const { data } = PNG.sync.read(buffer)
  for (let i = 4; i < data.length; i += 4 * 7) {
    if (Math.abs(data[i] - data[0]) + Math.abs(data[i + 1] - data[1]) + Math.abs(data[i + 2] - data[2]) > 6) {
      return false
    }
  }
  return true
}
