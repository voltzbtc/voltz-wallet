import { font } from '../src/theme'
import { atLeastDefault, textSizes } from '../src/textSize'
import { TABLE_SCALES, tableAt } from './support/textSizeTables'

const mockModule: { drawnSizes: jest.Mock | undefined } = { drawnSizes: undefined }
jest.mock('../specs/NativeVoltzTextSize', () => ({
  __esModule: true,
  get default() {
    return mockModule.drawnSizes ? { drawnSizes: mockModule.drawnSizes } : null
  },
}))

const { readDrawnSizes } = jest.requireActual<typeof import('../src/textSize')>('../src/textSize')

const answers = (answer: unknown) => {
  mockModule.drawnSizes = jest.fn(() => answer)
}

afterEach(() => {
  mockModule.drawnSizes = undefined
})

describe('one multiplier, as on iOS and before Android 14', () => {
  test.each([0.85, 1, 1.3, 2, 3.12])('at %s every size grows alike', scale => {
    const sizes = textSizes(scale, null)
    expect(sizes.even).toBe(true)
    for (const size of Object.values(font.size)) {
      expect(sizes.growth(size)).toBe(scale)
      expect(sizes.drawn(size)).toBe(size * scale)
      expect(sizes.asking(sizes.drawn(size))).toBeCloseTo(size, 10)
      expect(sizes.line(size, 20)).toBe(20 * scale)
    }
    expect(sizes.line(font.size.sm, font.leading.sm, 2)).toBe(font.leading.sm * Math.min(scale, 2))
  })

  test('a cap holds the size, and one under 1 is none, as React Native reads it', () => {
    const sizes = textSizes(3, null)
    expect(sizes.drawn(16, 2)).toBe(32)
    expect(sizes.drawn(16, 4)).toBe(48)
    expect(sizes.drawn(16, 0)).toBe(48)
    expect(sizes.drawn(16, 0.5)).toBe(48)
    expect(sizes.drawn(16, null)).toBe(48)
  })
})

describe('the table of Android 14 and later', () => {
  test('large type grows less than small type', () => {
    const sizes = textSizes(2, tableAt(2))
    expect(sizes.even).toBe(false)
    expect(sizes.drawn(font.size.xs)).toBeCloseTo(22)
    expect(sizes.drawn(font.size.sm)).toBeCloseTo(26)
    expect(sizes.drawn(font.size.base)).toBeCloseTo(28)
    expect(sizes.drawn(font.size.display)).toBeCloseTo(46.86, 2)
    expect(sizes.growth(font.size.display)).toBeCloseTo(1.17, 2)
  })

  test('a size between two whole ones, past the table and under its first are on its own lines', () => {
    const sizes = textSizes(2, tableAt(2))
    expect(sizes.drawn(16.5)).toBeCloseTo(28.5)
    expect(sizes.drawn(0.5)).toBeCloseTo(1)
    expect(sizes.drawn(100)).toBeCloseTo(100)
    expect(sizes.drawn(120)).toBeCloseTo(120)
  })

  // 14 grows more than the scale from 105% to 150%, so a room held by the scale is not even enough.
  test.each([
    [1.15, 16.4, 23.43, 23],
    [1.3, 18.8, 26.86, 26],
    [1.5, 22, 31.43, 30],
    [2, 26, 37.14, 40],
  ] as const)('at %s a line of 14 on 20 is drawn at %s and takes %s, where the scale says %s', (scale, points, takes, says) => {
    const sizes = textSizes(scale, tableAt(scale))
    expect(sizes.drawn(font.size.sm)).toBeCloseTo(points, 6)
    expect(sizes.line(font.size.sm, font.leading.sm)).toBeCloseTo(takes, 2)
    expect(font.leading.sm * scale).toBeCloseTo(says, 6)
  })

  test('a line follows its type past a cap too', () => {
    const sizes = textSizes(2, tableAt(2))
    expect(sizes.line(font.size.sm, font.leading.sm, 1.4)).toBeCloseTo(28)
    expect(sizes.line(font.size.display, font.leading.display, 1.4)).toBeCloseTo(56.23, 2)
  })

  test('a cap is the smaller of the two', () => {
    const sizes = textSizes(2, tableAt(2))
    expect(sizes.drawn(14, 1.4)).toBeCloseTo(19.6)
    // 40 is drawn at 46.9, under a cap of 1.4.
    expect(sizes.drawn(40, 1.4)).toBeCloseTo(46.86, 2)
  })

  test.each(TABLE_SCALES)('at %s the size a style asks for is drawn at the points asked, capped or not', scale => {
    const sizes = textSizes(scale, tableAt(scale))
    for (const cap of [undefined, 1, 1.4, 2]) {
      for (let points = 0.5; points <= 130; points += 0.5) {
        expect(sizes.drawn(sizes.asking(points, cap), cap)).toBeCloseTo(points, 6)
      }
    }
  })
})

describe('a room that never goes under the default size', () => {
  test('a multiplier under 1 counts as 1, and one over it stands', () => {
    expect(atLeastDefault(textSizes(0.85, null)).line(font.size.sm, font.leading.sm)).toBe(font.leading.sm)
    const larger = textSizes(1.3, null)
    expect(atLeastDefault(larger)).toBe(larger)
  })

  test.each(TABLE_SCALES)('at %s the table draws nothing under its own size, so it stands', scale => {
    const sizes = textSizes(scale, tableAt(scale))
    for (let size = 1; size <= 100; size++) {
      expect(sizes.drawn(size)).toBeGreaterThanOrEqual(size)
    }
    expect(atLeastDefault(sizes)).toBe(sizes)
  })
})

describe('what the native side answers', () => {
  test('the table is taken as it is', () => {
    answers(tableAt(1.3))
    expect(readDrawnSizes()).toEqual(tableAt(1.3))
  })

  test('a build without the module, or a call that throws, keeps the multiplier', () => {
    expect(readDrawnSizes()).toBeNull()
    mockModule.drawnSizes = jest.fn(() => {
      throw new Error('no scale')
    })
    expect(readDrawnSizes()).toBeNull()
  })

  test('sizes that all grow alike are the multiplier, in single precision too', () => {
    answers(Array.from({ length: 100 }, (_, i) => Math.fround((i + 1) * 1.1)))
    expect(readDrawnSizes()).toBeNull()
  })

  const table = tableAt(2)
  test.each([
    ['nothing', undefined],
    ['an empty list', []],
    ['a short list', table.slice(1)],
    ['a zero', [0, ...table.slice(1)]],
    ['a size that is no number', [...table.slice(0, 99), NaN]],
    ['a size drawn no larger than the one before', [...table.slice(0, 50), table[49], ...table.slice(51)]],
  ])('%s is no table', (_, answer) => {
    answers(answer)
    expect(readDrawnSizes()).toBeNull()
  })
})
