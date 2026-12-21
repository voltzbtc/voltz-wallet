import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Firebase draws a push with the app closed, so no JS runs and the manifest alone picks the small
// icon and its accent. Jest cannot draw the vector, so it reads the files: the manifest entries
// must resolve, and the icon's shape is checked point by point, which is what stock Android sees.
const MAIN = join(__dirname, '..', 'android/app/src/main')
const RES = join(MAIN, 'res')
const read = (path: string): string => readFileSync(path, 'utf8')
// Removed until nothing changes, since one pass can join the halves of a comment into a new one.
const withoutComments = (xml: string): string => {
  let previous: string
  let current = xml
  do {
    previous = current
    current = current.replace(/<!--[\s\S]*?-->/g, '')
  } while (current !== previous)
  return current
}
const ORANGE = '#FF7A00'

const metaData = (name: string): string => {
  const manifest = withoutComments(read(join(MAIN, 'AndroidManifest.xml')))
  const entries = [...manifest.matchAll(/<meta-data\b[^>]*?\/>/g)].map(match => match[0])
  const found = entries.filter(entry => entry.includes(`android:name="${name}"`))
  if (found.length !== 1) {
    throw new Error(`${found.length} meta-data entries named ${name}`)
  }
  return found[0]
}
const attribute = (tag: string, name: string): string | undefined =>
  new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1]

// A colour resource's value, searched across every values file as aapt would.
const colorValue = (name: string): string | undefined => {
  const dir = join(RES, 'values')
  const files = ['notification.xml', 'ic_launcher_background.xml', 'colors.xml'].filter(file =>
    existsSync(join(dir, file)),
  )
  for (const file of files) {
    const value = new RegExp(`<color name="${name}">([^<]+)</color>`).exec(read(join(dir, file)))?.[1]
    if (value !== undefined) {
      return value.trim().toUpperCase()
    }
  }
  return undefined
}

const ICON = join(RES, 'drawable/ic_notification.xml')
const vector = (): string => withoutComments(read(ICON))
const paths = (): string[] => [...vector().matchAll(/<path\b[\s\S]*?\/>/g)].map(match => match[0])

type Point = [number, number]
// Absolute M, L, H, V, C and Z, the commands Figma exports. Anything else throws, so a redrawn icon
// in another dialect fails here instead of being half read.
const flatten = (data: string): Point[][] => {
  const tokens = data.match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? []
  const rings: Point[][] = []
  let ring: Point[] = []
  let at: Point = [0, 0]
  let i = 0
  const num = (): number => Number(tokens[i++])
  let command = ''
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i])) {
      command = tokens[i++]
    }
    switch (command) {
      case 'M':
        if (ring.length) {
          rings.push(ring)
        }
        at = [num(), num()]
        ring = [at]
        command = 'L'
        break
      case 'L':
        at = [num(), num()]
        ring.push(at)
        break
      case 'H':
        at = [num(), at[1]]
        ring.push(at)
        break
      case 'V':
        at = [at[0], num()]
        ring.push(at)
        break
      case 'C': {
        const [x0, y0] = at
        const x1 = num(), y1 = num(), x2 = num(), y2 = num(), x3 = num(), y3 = num()
        for (let step = 1; step <= 16; step++) {
          const t = step / 16
          const u = 1 - t
          ring.push([
            u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
            u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
          ])
        }
        at = [x3, y3]
        break
      }
      case 'Z':
      case 'z':
        if (ring.length) {
          rings.push(ring)
          at = ring[0]
        }
        ring = []
        command = ''
        break
      default:
        throw new Error(`path command ${command || tokens[i]} is not read here`)
    }
  }
  if (ring.length) {
    rings.push(ring)
  }
  return rings
}

// Non-zero winding, Android's default fill type.
const filled = (rings: Point[][], [x, y]: Point): boolean => {
  let winding = 0
  for (const ring of rings) {
    for (let k = 0; k < ring.length; k++) {
      const [ax, ay] = ring[k]
      const [bx, by] = ring[(k + 1) % ring.length]
      const side = (bx - ax) * (y - ay) - (x - ax) * (by - ay)
      if (ay <= y && by > y && side > 0) {
        winding++
      } else if (ay > y && by <= y && side < 0) {
        winding--
      }
    }
  }
  return winding !== 0
}

describe('the notification small icon', () => {
  test('is one orange path on a 24 dp, 24 unit canvas', () => {
    const root = /<vector\b[^>]*>/.exec(vector())?.[0] ?? ''
    expect(attribute(root, 'android:width')).toBe('24dp')
    expect(attribute(root, 'android:height')).toBe('24dp')
    expect(attribute(root, 'android:viewportWidth')).toBe('24')
    expect(attribute(root, 'android:viewportHeight')).toBe('24')
    expect(paths()).toHaveLength(1)
    expect(vector()).not.toMatch(/<(group|clip-path)\b/)
    const fill = attribute(paths()[0], 'android:fillColor') ?? ''
    const color = /^@color\/(\w+)$/.exec(fill)?.[1]
    expect(color ? colorValue(color) : fill.toUpperCase()).toBe(ORANGE)
    expect(attribute(paths()[0], 'android:fillType') ?? 'nonZero').toBe('nonZero')
  })

  test('draws the symbol 22 units tall and centred', () => {
    const points = flatten(attribute(paths()[0], 'android:pathData') ?? '').flat()
    const xs = points.map(([x]) => x)
    const ys = points.map(([, y]) => y)
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    expect(bottom - top).toBeGreaterThan(21.5)
    expect(bottom - top).toBeLessThanOrEqual(22.1)
    expect(Math.abs((top + bottom) / 2 - 12)).toBeLessThan(0.25)
    expect(Math.abs((left + right) / 2 - 12)).toBeLessThan(0.25)
  })

  // The bolt is what stock Android leaves of the logo once it paints the alpha. Points on the
  // two halves are the control: they must read as filled, or the check proves nothing.
  test('leaves the bolt transparent and fills the halves beside it', () => {
    const rings = flatten(attribute(paths()[0], 'android:pathData') ?? '')
    for (const point of [[6, 12], [18, 12], [8, 7], [16, 16]] as Point[]) {
      expect([point, filled(rings, point)]).toEqual([point, true])
    }
    for (const point of [[13, 7], [12, 12], [11, 16]] as Point[]) {
      expect([point, filled(rings, point)]).toEqual([point, false])
    }
  })
})

describe('the manifest', () => {
  test('gives Firebase the notification icon, and the resource exists', () => {
    const entry = metaData('com.google.firebase.messaging.default_notification_icon')
    expect(attribute(entry, 'android:resource')).toBe('@drawable/ic_notification')
    expect(existsSync(ICON)).toBe(true)
  })

  // react-native-firebase declares this entry as @color/white; without tools:replace the merge
  // fails, and the shade would not take the orange.
  test('gives Firebase the orange accent over the library default', () => {
    const entry = metaData('com.google.firebase.messaging.default_notification_color')
    const resource = attribute(entry, 'android:resource') ?? ''
    expect(attribute(entry, 'tools:replace')).toBe('android:resource')
    const name = /^@color\/(\w+)$/.exec(resource)?.[1]
    expect(name).toBeDefined()
    expect(colorValue(name ?? '')).toBe(ORANGE)
  })
})
