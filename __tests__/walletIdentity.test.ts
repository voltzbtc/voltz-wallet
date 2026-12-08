import {
  formatFingerprint,
  avatarMonogram,
  avatarColor,
  validateWalletName,
  resolveWalletDisplay,
} from '../src/wallet/walletIdentity'
import { hueColor, palettes } from '../src/theme'

describe('formatFingerprint', () => {
  it('returns the full 8-char fingerprint lowercased and unbroken', () => {
    expect(formatFingerprint('C3C60DC8')).toBe('c3c60dc8')
  })
  it('trims surrounding whitespace', () => {
    expect(formatFingerprint('  A1B2C3D4  ')).toBe('a1b2c3d4')
  })
  it('empty stays empty, never throws', () => {
    expect(formatFingerprint('')).toBe('')
  })
})

describe('avatarMonogram', () => {
  it('takes the first two chars, uppercased', () => {
    expect(avatarMonogram('a1b2c3d4')).toBe('A1')
  })
})

describe('avatarColor', () => {
  it('is deterministic for the same fingerprint', () => {
    expect(avatarColor('a1b2c3d4')).toBe(avatarColor('a1b2c3d4'))
  })
  it('differs for different fingerprints', () => {
    expect(avatarColor('a1b2c3d4')).not.toBe(avatarColor('ffffffff'))
  })
  it('returns a fixed-sat/lightness hsl string', () => {
    expect(avatarColor('a1b2c3d4')).toMatch(/^hsl\(\d{1,3}, 55%, 38%\)$/)
  })

  // The disc's initials are white in both themes, so every hue the fingerprint can land on holds them at
  // the 3:1 WCAG 1.4.11 asks of a graphic, through the same 8-bit rounding React Native applies.
  it('holds a white monogram at 3:1 or better on every hue', () => {
    const channel = (c: number): number => {
      const v = c / 255
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
    }
    const luminance = (rgb: number[]): number =>
      0.2126 * channel(rgb[0]!) + 0.7152 * channel(rgb[1]!) + 0.0722 * channel(rgb[2]!)
    const rgbOf = (css: string): number[] => {
      const [h, s, l] = css.match(/[\d.]+/g)!.map(Number) as [number, number, number]
      const a = (s / 100) * Math.min(l / 100, 1 - l / 100)
      const k = (n: number) => (n + h / 30) % 12
      const f = (n: number) => l / 100 - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))
      return [f(0), f(8), f(4)].map(x => Math.round(x * 255))
    }
    const white = luminance([255, 255, 255])
    expect(palettes.dark.onWalletColor).toBe('#ffffff')
    expect(palettes.light.onWalletColor).toBe('#ffffff')
    for (let hue = 0; hue < 360; hue++) {
      const ratio = (white + 0.05) / (luminance(rgbOf(hueColor(hue))) + 0.05)
      expect({ hue, holds: ratio >= 3 }).toEqual({ hue, holds: true })
    }
  })
})

describe('validateWalletName', () => {
  it('trims surrounding whitespace', () => {
    expect(validateWalletName('  Principal  ')).toBe('Principal')
  })
  it('caps the length at 24 chars', () => {
    expect(validateWalletName('x'.repeat(40))).toHaveLength(24)
  })
})

describe('resolveWalletDisplay', () => {
  const fp = 'c3c60dc8'

  it('falls back to fingerprint-derived defaults when there is no meta', () => {
    const d = resolveWalletDisplay(fp, null, 'Wallet')
    expect(d.name).toBe('Wallet')
    expect(d.imagePath).toBeNull()
    expect(d.color).toBe(avatarColor(fp))
    expect(d.monogram).toBe('C3')
  })

  it('uses the custom name, image and color when set', () => {
    const d = resolveWalletDisplay(
      fp,
      { name: 'Savings', imagePath: '/a/b.jpg', color: '#123456' },
      'Wallet',
    )
    expect(d.name).toBe('Savings')
    expect(d.imagePath).toBe('/a/b.jpg')
    expect(d.color).toBe('#123456')
  })

  it('treats a blank custom name as unset and falls back to the default', () => {
    expect(resolveWalletDisplay(fp, { name: '   ' }, 'Wallet').name).toBe('Wallet')
  })
})
