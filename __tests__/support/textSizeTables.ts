// The tables Android draws text by, as its own source has them (FontScaleConverterFactory, android-14.0.0_r1
// and android-16.0.0_r1): the points each of these sizes is drawn at, by system text size. Between two sizes
// the system draws a straight line, and below the first it goes to nothing.
const SIZES = [8, 10, 12, 14, 18, 20, 24, 30, 100]

const TABLES = {
  1.05: [8.4, 10.5, 12.6, 14.8, 18.6, 20.6, 24.4, 30, 100],
  1.1: [8.8, 11, 13.2, 15.6, 19.2, 21.2, 24.8, 30, 100],
  1.15: [9.2, 11.5, 13.8, 16.4, 19.8, 21.8, 25.2, 30, 100],
  1.2: [9.6, 12, 14.4, 17.2, 20.4, 22.4, 25.6, 30, 100],
  1.3: [10.4, 13, 15.6, 18.8, 21.6, 23.6, 26.4, 30, 100],
  1.5: [12, 15, 18, 22, 24, 26, 28, 30, 100],
  1.8: [14.4, 18, 21.6, 24.4, 27.6, 30.8, 32.8, 34.8, 100],
  2: [16, 20, 24, 26, 30, 34, 36, 38, 100],
} as const

export type TableScale = keyof typeof TABLES

export const TABLE_SCALES = Object.keys(TABLES).map(Number) as TableScale[]

// What the native module answers under Android 14 or later at one of the table's own text sizes.
export function tableAt(scale: TableScale): number[] {
  const drawn = TABLES[scale]
  return Array.from({ length: 100 }, (_, i) => {
    const size = i + 1
    const over = SIZES.findIndex(known => known >= size)
    const [fromSize, fromDrawn] = over === 0 ? [0, 0] : [SIZES[over - 1]!, drawn[over - 1]!]
    return fromDrawn + ((drawn[over]! - fromDrawn) * (size - fromSize)) / (SIZES[over]! - fromSize)
  })
}
