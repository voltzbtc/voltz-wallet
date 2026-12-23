import React from 'react'
import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'
import { StyleSheet } from 'react-native'
import ReactTestRenderer from 'react-test-renderer'
import { AddressCard } from '../src/components/AddressCard'
import { PaperReceipt } from '../src/components/PaperReceipt'
import { ReceiptCard } from '../src/components/ReceiptCard'
import { SegmentedControl } from '../src/components/SegmentedControl'
import { WalletAvatar } from '../src/components/WalletAvatar'
import { ThemeScope } from '../src/hooks/useTheme'
import { gradients, palettes, qrFrame, qrFrameLarge, themes, walletColors, type Palette, type ThemeName } from '../src/theme'

// WCAG 2.2 relative luminance and contrast ratio, as softPairs.test.ts computes them.
type Rgb = [number, number, number]
const hex = (value: string): Rgb => {
  expect(value).toMatch(/^#[0-9a-fA-F]{6}$/)
  return [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16)) as Rgb
}
const channel = (c: number): number => {
  const v = c / 255
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
const luminance = ([r, g, b]: Rgb): number => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
function contrast(a: string, b: string): number {
  const [high, low] = [luminance(hex(a)), luminance(hex(b))].sort((x, y) => y - x) as [number, number]
  return (high + 0.05) / (low + 0.05)
}

const NAMES = Object.keys(palettes) as ThemeName[]

// What text and marks are drawn in, and the grounds they are drawn on: a page, a card, a field or a
// row at rest, and a sheet. The orange and the green are fills, under black content of their own, and
// their inks are what a word or an icon in them is drawn with.
const INKS = ['text', 'textSecondary', 'primaryInk', 'dollarInk', 'danger', 'success'] as const
const GROUNDS = ['background', 'surface', 'surfaceVariant', 'sheet'] as const

// The pairs of the dark palette that were below AA before the light one existed, each with the figure
// it has. The light theme leaves the dark palette as it was, so these stand as measured; a pair that
// drops further, or a new pair below the line, fails.
const DARK_BELOW_AA: Record<string, number> = {
  'dollarInk on surface': 3.82,
  'dollarInk on surfaceVariant': 3.32,
  'dollarInk on sheet': 4.24,
}

describe.each(NAMES)('the %s palette', name => {
  const colors: Palette = palettes[name]

  it.each(INKS.flatMap(ink => GROUNDS.map(ground => [ink, ground] as const)))(
    'draws %s on %s at 4.5:1 or better',
    (ink, ground) => {
      const measured = contrast(colors[ink], colors[ground])
      const known = name === 'dark' ? DARK_BELOW_AA[`${ink} on ${ground}`] : undefined
      if (known !== undefined) {
        expect(measured).toBeCloseTo(known, 2)
      } else {
        expect(measured).toBeGreaterThanOrEqual(4.5)
      }
    },
  )

  // A focused field steps up to surfaceRaised, and what is drawn on it is the caret and the typed text.
  it('keeps the caret at 3:1 and the text at 4.5:1 on a focused field', () => {
    expect(contrast(colors.text, colors.surfaceRaised)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(colors.textSecondary, colors.surfaceRaised)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(colors.primaryInk, colors.surfaceRaised)).toBeGreaterThanOrEqual(3)
  })

  // With no outline, the fill is all a focused field, an empty checkbox and a switch's off track have:
  // it steps off a field at rest and off a card, and the switch's white thumb stands off it.
  it('steps surfaceRaised clear of what it sits on, and the thumb clear of it', () => {
    expect(contrast(colors.surfaceRaised, colors.surfaceVariant)).toBeGreaterThanOrEqual(1.15)
    expect(contrast(colors.surfaceRaised, colors.surface)).toBeGreaterThanOrEqual(1.25)
    expect(contrast(colors.toggleThumb, colors.surfaceRaised)).toBeGreaterThanOrEqual(1.4)
  })

  // The chosen segment has no outline either, so its fill stands off the surfaceVariant track, and its
  // label is drawn on it in text.
  it('stands the chosen segment off its track', () => {
    expect(contrast(colors.segmentActive, colors.surfaceVariant)).toBeGreaterThanOrEqual(1.15)
    expect(contrast(colors.text, colors.segmentActive)).toBeGreaterThanOrEqual(4.5)
  })

  it('draws black content on the brand fills at 4.5:1 or better', () => {
    for (const fill of [colors.primary, colors.dollar, ...gradients.primary, ...gradients.dollar]) {
      expect(contrast(colors.onPrimary, fill)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('carries the same keys as the other palette', () => {
    const other = palettes[name === 'dark' ? 'light' : 'dark']
    expect(Object.keys(colors).sort()).toEqual(Object.keys(other).sort())
  })

  it('describes itself in the theme that carries it', () => {
    expect(themes[name].colors).toBe(colors)
    expect(themes[name].statusBar).toBe(name === 'dark' ? 'light-content' : 'dark-content')
    expect(themes[name].keyboard).toBe(name)
  })
})

// The light theme keeps the brand's own orange and green as fills and darkens only their ink, so the
// orange of a button, a checked box and the logo is the same orange in both themes.
it('keeps the brand fills the same and darkens only the ink in light', () => {
  expect(palettes.light.primary).toBe(palettes.dark.primary)
  expect(palettes.light.dollar).toBe(palettes.dark.dollar)
  expect(palettes.dark.primaryInk).toBe(palettes.dark.primary)
  expect(contrast(palettes.light.primary, palettes.light.background)).toBeLessThan(4.5)
  expect(contrast(palettes.light.primaryInk, palettes.light.background)).toBeGreaterThanOrEqual(4.5)
})

// Nothing is written on a loading block, so it holds only by standing off what it lies on. Dark keeps
// the block and the chosen segment it drew before the keys existed.
it('stands a skeleton off every ground in light, and keeps the dark ones as they were', () => {
  for (const ground of GROUNDS) {
    expect(contrast(palettes.light.skeleton, palettes.light[ground])).toBeGreaterThanOrEqual(1.15)
  }
  expect(palettes.dark.skeleton).toBe(palettes.dark.surfaceVariant)
  expect(palettes.dark.segmentActive).toBe(palettes.dark.surface)
})

// Skeleton runs on reanimated, which Jest stubs out (jest.setup.js), so its fill is read from source.
it('draws the loading block in skeleton', () => {
  const source = readFileSync(join(__dirname, '..', 'src', 'components', 'Skeleton.tsx'), 'utf8')
  expect(source).toMatch(/backgroundColor: colors\.skeleton,/)
  expect(source).not.toMatch(/surfaceVariant/)
})

describe.each(NAMES)('a chosen segment in %s', name => {
  const drawIn = (node: React.JSX.Element) => {
    let tree!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<ThemeScope name={name}>{node}</ThemeScope>)
    })
    return tree
  }

  it('draws the chosen segment in segmentActive', () => {
    const tree = drawIn(
      <SegmentedControl
        options={[
          { label: 'Spark', value: 'spark' },
          { label: 'Lightning', value: 'ln' },
        ]}
        value="spark"
        onChange={() => undefined}
      />,
    )
    const chosen = tree.root.find(n => typeof n.props.style === 'function' && n.props.accessibilityState?.selected === true)
    expect(StyleSheet.flatten(chosen.props.style({ pressed: false })).backgroundColor).toBe(palettes[name].segmentActive)
  })
})

// A code is read by a camera that expects dark modules on light, so its ground is white in both themes.
// The frames every on-screen code sits in are module constants, so no theme reaches them.
it('gives a code the same white ground in both themes', () => {
  expect(palettes.light.qrSurface).toBe('#ffffff')
  expect(palettes.dark.qrSurface).toBe(palettes.light.qrSurface)
  expect(qrFrame.backgroundColor).toBe('#ffffff')
  expect(qrFrameLarge.backgroundColor).toBe('#ffffff')
})

// The address card and the receipt leave the app as images, which must not depend on a setting of the
// phone that made them. Drawn in each theme, they come out the same.
describe('an image that leaves the app', () => {
  const drawIn = (name: ThemeName, node: React.JSX.Element) => {
    let tree!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<ThemeScope name={name}>{node}</ThemeScope>)
    })
    return tree
  }
  // The fill of the shape laid at the card's corner, which is its ground: the dark page whatever the
  // theme around it.
  const ground = (tree: ReactTestRenderer.ReactTestRenderer) => {
    const corner = tree.root.findAll(node => node.props.x === 0 && node.props.y === 0 && node.props.fill != null)
    expect(corner.length).toBeGreaterThan(0)
    return corner[0]!.props.fill
  }

  it('draws the address card the same in both themes, on the dark ground', () => {
    const card = (
      <AddressCard address="satoshi@usevoltz.app" qrValue="lnurl1dp68gurn8ghj7" invite="Pay me" size={300} label="card" />
    )
    const dark = drawIn('dark', card)
    const light = drawIn('light', card)
    expect(JSON.stringify(light.toJSON())).toBe(JSON.stringify(dark.toJSON()))
    expect(ground(light)).toBe(palettes.dark.background)
  })

  it('draws the receipt the same in both themes, on the dark ground', () => {
    const view = { title: 'Payment sent', amount: '21 sats', rows: [{ label: 'Network', value: 'Spark' }], ids: [], qr: null }
    const receipt = <ReceiptCard view={view} width={300} label="receipt" />
    const dark = drawIn('dark', receipt)
    const light = drawIn('light', receipt)
    expect(JSON.stringify(light.toJSON())).toBe(JSON.stringify(dark.toJSON()))
    expect(ground(light)).toBe(palettes.dark.background)
  })

  it('draws the paper receipt the same in both themes, black on white', () => {
    const view = { title: 'Payment receipt', amount: 'R$ 21,00', rows: [{ label: 'Network', value: 'Lightning' }], ids: [], qr: null }
    const paper = <PaperReceipt view={view} width={300} mark="brand" label="receipt" />
    const dark = drawIn('dark', paper)
    const light = drawIn('light', paper)
    expect(JSON.stringify(light.toJSON())).toBe(JSON.stringify(dark.toJSON()))
    expect(ground(light)).toBe('#ffffff')
  })
})

// The wordmark is the brand orange wherever it is drawn: never white, never the darker ink. A mask
// that cuts the splash's shine to its shape draws nothing of its own, so it is left out. Printed paper
// has one ink, so the paper receipt alone takes its colour from the caller, and paperReceipt.test.tsx
// holds the two it can be.
it('draws the wordmark only in the brand orange', () => {
  const files: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      if (statSync(full).isDirectory()) {
        walk(full)
      } else if (/\.tsx?$/.test(entry)) {
        files.push(full)
      }
    }
  }
  walk(join(__dirname, '..', 'src'))
  // Every element that draws a mark's path, animated or not, from its tag to its end, and the paints
  // it carries. The received overlay follows the wallet's mode, so it takes the accent's fill.
  const marks = files.flatMap(file => {
    const text = readFileSync(file, 'utf8')
    return [...text.matchAll(/<(?:Animated)?Path\s+d=\{(?:LETTERS_D|BOLT_D)\}[^>]*?\/>/gs)]
      .filter(m => text.lastIndexOf('<Mask', m.index) <= text.lastIndexOf('</Mask>', m.index))
      .map(m => ({
        file: relative(join(__dirname, '..'), file),
        paints: [...m[0].matchAll(/\b(?:fill|stroke)=(?:\{([^}]+)\}|"([^"]+)")/g)].map(p => p[1] ?? p[2]),
      }))
  })
  expect(marks.length).toBeGreaterThanOrEqual(8)
  const OWN_PAINT: Record<string, string[] | undefined> = {
    [join('src', 'components', 'ReceivedOverlay.tsx')]: ['fill', 'none'],
    [join('src', 'components', 'PaperReceipt.tsx')]: ['markFill'],
  }
  for (const mark of marks) {
    const allowed = OWN_PAINT[mark.file] ?? ['colors.primary']
    expect(mark.paints.length).toBeGreaterThan(0)
    for (const paint of mark.paints) {
      expect({ file: mark.file, allowed: allowed.includes(paint) ? true : paint }).toEqual({ file: mark.file, allowed: true })
    }
  }
  // The tab bar's wordmark follows the wallet's mode, in its fill and never its ink.
  const tabs = readFileSync(join(__dirname, '..', 'src', 'navigation', 'HomeTabs.tsx'), 'utf8')
  expect(tabs).toMatch(/<VoltzWordmark [^>]*color=\{fill\} \/>/)
  expect(tabs).toMatch(/const \{ fill \} = useAccent\(\)/)
})

// The wallet palette is the same saturated hues in both themes, so what is drawn on it is white in both.
// A disc of a surface token (a contact) is passed the theme's own text colour instead.
describe('a wallet avatar', () => {
  const initialsColor = (name: ThemeName, ink?: string): unknown => {
    let tree!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <ThemeScope name={name}>
          <WalletAvatar color={walletColors[6]} monogram="B1" ink={ink} />
        </ThemeScope>,
      )
    })
    const text = tree.root.findAll(n => n.props.children === 'B1' && n.props.style !== undefined)[0]!
    return StyleSheet.flatten(text.props.style).color
  }

  it.each(NAMES)('draws the initials white on a wallet colour in %s', name => {
    expect(initialsColor(name)).toBe('#ffffff')
  })

  it('draws them in the ink it is given', () => {
    expect(initialsColor('light', palettes.light.text)).toBe(palettes.light.text)
  })

  it('draws a chosen swatch check and a contact initial in the colour for their disc', () => {
    const editor = readFileSync(join(__dirname, '..', 'src', 'screens', 'EditWalletScreen.tsx'), 'utf8')
    expect(editor).toMatch(/<TabIcon name="check" color=\{colors\.onWalletColor\}/)
    // A contact's disc is drawn by ContactAvatar, for the list, the hold sheet and the editor alike.
    const contacts = readFileSync(join(__dirname, '..', 'src', 'components', 'ContactAvatar.tsx'), 'utf8')
    // Read as the element's attributes, so a line break between them does not matter.
    const disc = contacts.match(/<WalletAvatar\b[^>]*>/)?.[0] ?? ''
    expect(disc).toMatch(/\scolor=\{colors\.surfaceRaised\}(?=[\s/>])/)
    expect(disc).toMatch(/\sink=\{colors\.text\}(?=[\s/>])/)
  })
})
