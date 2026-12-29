import { font } from '../src/theme'
import { textSizes } from '../src/textSize'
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
    }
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
