import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Dimensions, Text, TextInput } from 'react-native'
import Clipboard from '@react-native-clipboard/clipboard'
import i18n from '../src/i18n'
import { ImportScreen } from '../src/screens/ImportScreen'
import { FooterAnswer } from '../src/components/Screen'
import { FontScaleProvider } from '../src/components/Text'
import { ScreenTitle } from '../src/components/ScreenTitle'
import { font, palettes, radius, space, textScale } from '../src/theme'
import { fingerprintFromMnemonic, fingerprintFromMnemonicAsync } from '../src/wallet/fingerprint'
import { formatFingerprint } from '../src/wallet/walletIdentity'

// The suite reads the dark palette, which every install opens in.
const colors = palettes.dark

// Both derivations stay real and are recorded, so a call to the synchronous one shows.
jest.mock('../src/wallet/fingerprint', () => {
  const actual = jest.requireActual('../src/wallet/fingerprint')
  return {
    ...actual,
    fingerprintFromMnemonic: jest.fn(actual.fingerprintFromMnemonic),
    fingerprintFromMnemonicAsync: jest.fn(actual.fingerprintFromMnemonicAsync),
  }
})

function render(
  onImported: (mnemonic: string, passphrase?: string) => void = () => undefined,
): ReactTestRenderer.ReactTestRenderer {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <ImportScreen onImported={onImported} onBack={() => undefined} />,
    )
  })
  return tree
}

const cells = (tree: ReactTestRenderer.ReactTestRenderer) => tree.root.findAllByType(TextInput)
// The box around a field: the first native view above it, since the app's TextInput wraps React
// Native's and adds a level.
const box = (node: ReactTestRenderer.ReactTestInstance): ReactTestRenderer.ReactTestInstance => {
  let up = node.parent
  while (up && typeof up.type !== 'string') up = up.parent
  return up!
}

// Numbers count. The cell index renders as a raw number, so a string-only filter reports a grid with
// no numbering as identical to one that has it.
const words = (tree: ReactTestRenderer.ReactTestRenderer): string[] =>
  tree.root.findAllByType(Text).flatMap(n => {
    const c = n.props.children
    return (Array.isArray(c) ? c : [c])
      .filter((x): x is string | number => typeof x === 'string' || typeof x === 'number')
      .map(String)
  })

const flat = (style: unknown): Record<string, unknown> =>
  Object.assign({}, ...[style].flat(Infinity).filter(s => s && typeof s === 'object'))

function type(tree: ReactTestRenderer.ReactTestRenderer, index: number, value: string): void {
  ReactTestRenderer.act(() => {
    cells(tree)[index]!.props.onChangeText(value)
  })
}

// Lets the async fingerprint derivation, which yields between its rounds, finish and render.
async function derivations(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await ReactTestRenderer.act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
  }
}

function focus(tree: ReactTestRenderer.ReactTestRenderer, index: number): void {
  ReactTestRenderer.act(() => {
    cells(tree)[index]!.props.onFocus?.({})
  })
}

// The canonical BIP39 test vector. The first twelve wordlist entries in order look like a phrase
// and fail the checksum, so a restore case built on them would pass for the wrong reason, by taking
// the invalid path.
const PHRASE =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

it('opens with twelve empty cells, numbered', () => {
  const tree = render()
  expect(cells(tree)).toHaveLength(12)
  expect(words(tree)).toContain('1')
  expect(words(tree)).toContain('12')
})

it('numbers the cells in the digits of the language on screen', async () => {
  await i18n.changeLanguage('ar-EG')
  try {
    const tree = render()
    expect(words(tree)).toContain('١')
    expect(words(tree)).toContain('١٢')
    expect(words(tree)).not.toContain('12')
  } finally {
    await ReactTestRenderer.act(async () => {
      await i18n.changeLanguage('en-US')
    })
  }
})

describe('the suggestion bar', () => {
  // How a person completes a BIP39 word without typing all of it.
  it('offers wordlist matches for what is being typed', () => {
    const tree = render()
    focus(tree, 0)
    type(tree, 0, 'aban')
    expect(words(tree)).toContain('abandon')
  })

  it('offers nothing before a cell has focus, so the bar does not sit there empty', () => {
    const tree = render()
    type(tree, 0, 'aban')
    expect(words(tree)).not.toContain('abandon')
  })

  it('does not suggest the word already typed in full', () => {
    const tree = render()
    focus(tree, 0)
    type(tree, 0, 'abandon')
    expect(words(tree).filter(w => w === 'abandon')).toHaveLength(0)
  })
})

describe('a word that is not in the wordlist', () => {
  it('is marked when the cell loses focus, and not while it is being typed', () => {
    // Turning red on the second keystroke of every word would make the screen shout at a person
    // doing nothing wrong.
    const tree = render()
    focus(tree, 0)
    type(tree, 0, 'zzz')
    // The cell is the View holding the input, found through the input rather than by counting Views.
    const fill = () => flat(box(cells(tree)[0]!).props.style).backgroundColor
    // While typing a cell is in its focus step, like every other field.
    expect(fill()).toBe(colors.surfaceRaised)
    ReactTestRenderer.act(() => cells(tree)[0]!.props.onBlur?.({}))
    expect(fill()).toBe(colors.dangerSoft)
  })
})

describe('restoring', () => {
  it('will not restore a phrase whose checksum does not hold, and says so', () => {
    const done: string[] = []
    const tree = render(m => done.push(m))
    const wrong = PHRASE.split(' ')
    wrong[11] = 'zoo'
    wrong.forEach((w, i) => type(tree, i, w))
    const button = tree.root
      .findAll(n => typeof n.props.onPress === 'function')
      .find(n => n.findAllByType(Text).some(x => x.props.children === i18n.t('import.restore')))!
    ReactTestRenderer.act(() => button.props.onPress())
    expect(done).toEqual([])
    const message = tree.root
      .findAllByType(Text)
      .find(n => n.props.children === i18n.t('import.invalid'))!
    expect(message).toBeDefined()
    // The colour is the message's whole register: in the muted grey it reads as a note about the
    // form rather than as a refusal to restore.
    expect(flat(message.props.style).color).toBe(colors.danger)
  })

  // Twelve fields stand between Restore and the end of the body, so an answer drawn down there is
  // out of sight of the tap that asked for it.
  it('answers a refused phrase above Restore, and nowhere in the body (I4)', async () => {
    const tree = render()
    const wrong = PHRASE.split(' ')
    wrong[11] = 'zoo'
    wrong.forEach((w, i) => type(tree, i, w))
    const restore = () =>
      tree.root
        .findAll(n => typeof n.props.onPress === 'function')
        .find(n => n.findAllByType(Text).some(x => x.props.children === i18n.t('import.restore')))!
    ReactTestRenderer.act(() => restore().props.onPress())

    const refusal = (n: ReactTestRenderer.ReactTestInstance) =>
      n.type === Text && n.props.children === i18n.t('import.invalid')
    expect(tree.root.findAll(refusal)).toHaveLength(1)
    const answer = tree.root.findByType(FooterAnswer)
    expect(answer.findAll(refusal)).toHaveLength(1)
    const order = words(tree)
    expect(order.indexOf(i18n.t('import.invalid'))).toBeLessThan(order.lastIndexOf(i18n.t('import.restore')))

    // The whole phrase is right from here, so the wallet id is worked out before the test ends.
    await ReactTestRenderer.act(async () => type(tree, 11, 'about'))
    expect(tree.root.findAll(refusal)).toHaveLength(0)
  })

  it('answers with the last thing Restore said, so a save that failed does not come back over new words', async () => {
    const tree = render(() => {
      throw new Error('the disk is full')
    })
    await ReactTestRenderer.act(async () => PHRASE.split(' ').forEach((w, i) => type(tree, i, w)))
    const restore = () =>
      tree.root
        .findAll(n => typeof n.props.onPress === 'function')
        .find(n => n.findAllByType(Text).some(x => x.props.children === i18n.t('import.restore')))!
    const said = () =>
      words(tree).filter(line => [i18n.t('import.invalid'), i18n.t('backup.saveFailed')].includes(line))

    await ReactTestRenderer.act(async () => restore().props.onPress())
    expect(said()).toEqual([i18n.t('backup.saveFailed')])
    expect(tree.root.findAllByType(FooterAnswer)).toHaveLength(1)

    type(tree, 11, 'zoo')
    await ReactTestRenderer.act(async () => restore().props.onPress())
    expect(said()).toEqual([i18n.t('import.invalid')])
    await ReactTestRenderer.act(async () => type(tree, 11, 'about'))
    expect(said()).toEqual([])
  })

  // A suggestion changes the words without any typing, so the refusal of the words before it would
  // stay on screen and stand over whatever Restore answers next.
  it('drops a refusal when a suggestion completes the word, and then answers for the new phrase', async () => {
    const tree = render(() => {
      throw new Error('the disk is full')
    })
    const started = PHRASE.split(' ')
    started[11] = 'abou'
    started.forEach((w, i) => type(tree, i, w))
    const button = (label: string) =>
      tree.root
        .findAll(n => typeof n.props.onPress === 'function')
        .find(n => n.findAllByType(Text).some(x => x.props.children === label))!
    const said = () =>
      words(tree).filter(line => [i18n.t('import.invalid'), i18n.t('backup.saveFailed')].includes(line))

    await ReactTestRenderer.act(async () => button(i18n.t('import.restore')).props.onPress())
    expect(said()).toEqual([i18n.t('import.invalid')])

    focus(tree, 11)
    await ReactTestRenderer.act(async () => button('about').props.onPress())
    expect(cells(tree)[11]!.props.value).toBe('about')
    expect(said()).toEqual([])

    await ReactTestRenderer.act(async () => button(i18n.t('import.restore')).props.onPress())
    expect(said()).toEqual([i18n.t('backup.saveFailed')])
  })

  it('restores a valid phrase and shows which wallet it resolved to first', async () => {
    // The fingerprint is the only confirmation that the right seed went in, before anything is saved.
    const done: string[] = []
    const tree = render(m => done.push(m))
    PHRASE.split(' ').forEach((w, i) => type(tree, i, w))
    await derivations()
    expect(words(tree)).toContain(i18n.t('import.walletId'))
    const button = tree.root
      .findAll(n => typeof n.props.onPress === 'function')
      .find(n => n.findAllByType(Text).some(x => x.props.children === i18n.t('import.restore')))!
    await ReactTestRenderer.act(async () => button.props.onPress())
    expect(done).toEqual([PHRASE])
  })
})

// The wallet id line under the phrase. PBKDF2 runs 2048 rounds, so it is derived with the async
// function, and a line on screen always belongs to the phrase and passphrase on screen.
describe('the wallet id line', () => {
  const toggle = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.find(n => n.props.accessibilityRole === 'switch' && n.props.onPress != null)
  const passField = (tree: ReactTestRenderer.ReactTestRenderer) =>
    cells(tree).find(c => c.props.placeholder === i18n.t('import.passphrasePlaceholder'))!
  const actual = jest.requireActual('../src/wallet/fingerprint') as typeof import('../src/wallet/fingerprint')
  const line = (tree: ReactTestRenderer.ReactTestRenderer): string | undefined => {
    const all = words(tree)
    const at = all.indexOf(i18n.t('import.walletId'))
    return at < 0 ? undefined : all[at + 1]
  }

  beforeEach(() => {
    jest.mocked(fingerprintFromMnemonic).mockClear()
    jest.mocked(fingerprintFromMnemonicAsync).mockClear()
  })

  it('is derived with the async function and never the synchronous one', async () => {
    const tree = render()
    PHRASE.split(' ').forEach((w, i) => type(tree, i, w))
    await derivations()

    expect(fingerprintFromMnemonicAsync).toHaveBeenCalledWith(PHRASE, undefined)
    expect(fingerprintFromMnemonic).not.toHaveBeenCalled()
    expect(line(tree)).toBe(formatFingerprint(actual.fingerprintFromMnemonic(PHRASE)))
  })

  it('shows nothing while the derivation runs, and nothing when it fails', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => (release = resolve))
    jest.mocked(fingerprintFromMnemonicAsync).mockImplementationOnce(async () => {
      await gate
      throw new Error('derivation failed')
    })
    const tree = render()
    PHRASE.split(' ').forEach((w, i) => type(tree, i, w))
    await derivations()
    expect(line(tree)).toBeUndefined()

    release()
    await derivations()
    expect(line(tree)).toBeUndefined()
  })

  it('never shows a late answer for an earlier input over the current one', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => (release = resolve))
    jest.mocked(fingerprintFromMnemonicAsync).mockImplementationOnce(async () => {
      await gate
      return 'deadbeef'
    })
    const tree = render()
    PHRASE.split(' ').forEach((w, i) => type(tree, i, w))
    await derivations()
    ReactTestRenderer.act(() => toggle(tree).props.onPress())
    ReactTestRenderer.act(() => passField(tree).props.onChangeText('x'))
    await derivations()
    const current = formatFingerprint(actual.fingerprintFromMnemonic(PHRASE, 'x'))
    expect(line(tree)).toBe(current)

    release()
    await derivations()
    expect(line(tree)).toBe(current)
  })

  it('takes the line for the earlier input down while the new one derives', async () => {
    const tree = render()
    PHRASE.split(' ').forEach((w, i) => type(tree, i, w))
    ReactTestRenderer.act(() => toggle(tree).props.onPress())
    await derivations()
    expect(line(tree)).toBe(formatFingerprint(actual.fingerprintFromMnemonic(PHRASE, '')))

    let release!: () => void
    const gate = new Promise<void>(resolve => (release = resolve))
    jest.mocked(fingerprintFromMnemonicAsync).mockImplementationOnce(async (mnemonic, passphrase) => {
      await gate
      return actual.fingerprintFromMnemonicAsync(mnemonic, passphrase)
    })
    ReactTestRenderer.act(() => passField(tree).props.onChangeText('x'))
    await derivations()
    expect(line(tree)).toBeUndefined()

    release()
    await derivations()
    expect(line(tree)).toBe(formatFingerprint(actual.fingerprintFromMnemonic(PHRASE, 'x')))
  })

  it('drops the line as soon as the phrase stops being valid', async () => {
    const tree = render()
    PHRASE.split(' ').forEach((w, i) => type(tree, i, w))
    await derivations()
    expect(line(tree)).toBeDefined()

    type(tree, 11, 'abandon')
    expect(line(tree)).toBeUndefined()
    type(tree, 11, 'about')
    expect(line(tree)).toBe(formatFingerprint(actual.fingerprintFromMnemonic(PHRASE)))
    await derivations()
  })
})

it('marks a bad word in the last cell too, which needs the field to report losing focus', () => {
  // The deferral ends when the cell itself loses focus, not only when another cell takes it.
  // Otherwise the twelfth word never turns red, and a person gets "phrase is invalid" with nothing
  // saying which of the twelve to look at.
  const tree = render()
  focus(tree, 11)
  type(tree, 11, 'zzz')
  ReactTestRenderer.act(() => cells(tree)[11]!.props.onBlur?.({}))
  expect(flat(box(cells(tree)[11]!).props.style).backgroundColor).toBe(colors.dangerSoft)
})

describe('the passphrase switch', () => {
  const toggle = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.find(n => n.props.accessibilityRole === 'switch' && n.props.onPress != null)

  it('reports whether it is on, which is the only way a reader can tell', () => {
    // The checkbox is a bare square: it carries its state in colour and in nothing else, so the
    // accessibility state is the whole of what a screen reader has to go on.
    const tree = render()
    expect(toggle(tree).props.accessibilityState).toMatchObject({ checked: false })
    ReactTestRenderer.act(() => toggle(tree).props.onPress())
    expect(toggle(tree).props.accessibilityState).toMatchObject({ checked: true })
  })

  it('keeps its contents at the left edge, being full width with nothing flexible inside', () => {
    // Touch centres what it holds, so this row needs to say otherwise or the checkbox and its label
    // drift into the middle. It is one of the two places in the app where the floor moves content.
    const style = flat(toggle(render()).props.style({ pressed: false }))
    expect(style.justifyContent).toBe('flex-start')
  })

  it('opens a masked field when switched on, and nothing before', () => {
    const tree = render()
    expect(cells(tree)).toHaveLength(12)
    ReactTestRenderer.act(() => toggle(tree).props.onPress())
    const added = cells(tree).filter(c => c.props.secureTextEntry === true)
    expect(added).toHaveLength(1)
  })

  // The field opens below the words, under the fixed footer, and the focus is what scrolls it into
  // view. A field restored with the passphrase from an earlier visit is not one the person just asked
  // for, so it waits to be tapped.
  it('focuses the field it opens, and not a field restored from an earlier visit', async () => {
    const tree = render()
    ReactTestRenderer.act(() => toggle(tree).props.onPress())
    expect(cells(tree).filter(c => c.props.secureTextEntry === true).map(c => c.props.autoFocus)).toEqual([true])

    let restored!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      restored = ReactTestRenderer.create(
        <ImportScreen onImported={() => undefined} onBack={() => undefined} initial={{ phrase: PHRASE, passphrase: 'kept' }} />,
      )
    })
    expect(cells(restored).filter(c => c.props.secureTextEntry === true).map(c => c.props.autoFocus)).toEqual([false])
    await derivations()
  })
})

describe('the passphrase field', () => {
  const toggle = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.find(n => n.props.accessibilityRole === 'switch' && n.props.onPress != null)
  const passField = (tree: ReactTestRenderer.ReactTestRenderer) =>
    cells(tree).find(c => c.props.placeholder === i18n.t('import.passphrasePlaceholder'))!
  const eye = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.find(
      n =>
        typeof n.props.onPress === 'function' &&
        [i18n.t('passphrase.reveal'), i18n.t('passphrase.hide')].includes(n.props.accessibilityLabel),
    )

  it('hands the passphrase to the restore exactly as typed, spaces and case included', async () => {
    const done: Array<[string, string | undefined]> = []
    const tree = render((m, p) => done.push([m, p]))
    PHRASE.split(' ').forEach((w, i) => type(tree, i, w))
    ReactTestRenderer.act(() => toggle(tree).props.onPress())
    ReactTestRenderer.act(() => passField(tree).props.onChangeText(' Correct horse '))
    const button = tree.root
      .findAll(n => typeof n.props.onPress === 'function')
      .find(n => n.findAllByType(Text).some(x => x.props.children === i18n.t('import.restore')))!
    await ReactTestRenderer.act(async () => button.props.onPress())
    expect(done).toEqual([[PHRASE, ' Correct horse ']])
  })

  it('is the app field, masked and kept out of autofill and the dictionary, with an eye to check it', () => {
    const tree = render()
    ReactTestRenderer.act(() => toggle(tree).props.onPress())
    const field = passField(tree)
    expect(field.props).toMatchObject({
      secureTextEntry: true,
      autoCorrect: false,
      spellCheck: false,
      autoComplete: 'off',
      // Not 'none': iOS still offers to save a secure field typed that way once Restore leaves the
      // screen, and iOS 26.5 does not offer a one-time code field to Passwords.
      textContentType: 'oneTimeCode',
      importantForAutofill: 'no',
    })
    // The box Field draws around the input, which a bare TextInput has none of.
    expect(flat(box(field).props.style)).toMatchObject({
      backgroundColor: colors.surfaceVariant,
      borderRadius: radius.lg,
    })

    ReactTestRenderer.act(() => eye(tree).props.onPress())
    expect(passField(tree).props.secureTextEntry).toBe(false)
    ReactTestRenderer.act(() => eye(tree).props.onPress())
    expect(passField(tree).props.secureTextEntry).toBe(true)
  })
})

it('sizes the number column as the word grid does, growing with the text size', () => {
  const dims = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 402, height: 800, scale: 3, fontScale: 1.5 })
  try {
    const tree = render()
    const numbers = cells(tree).map(cell => flat(box(cell).findAllByType(Text)[0]!.props.style))
    for (const style of numbers) {
      expect(style.width).toBeUndefined()
      expect(style.minWidth).toBeCloseTo(space.xl * 1.5)
    }
  } finally {
    dims.mockRestore()
  }
})

// The stacking width at 402 points falls between a font scale of 1.34 and the largest standard 1.353.
describe('the word grid across the stacking width', () => {
  const start = Dimensions.get('window')
  const setScale = (fontScale: number): void => {
    const window = { ...start, width: 402, height: 874, fontScale }
    ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
  }
  afterEach(() => {
    ReactTestRenderer.act(() => Dimensions.set({ window: start, screen: start }))
  })

  const renderScaled = (): ReactTestRenderer.ReactTestRenderer => {
    let tree!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <FontScaleProvider>
          <ImportScreen onImported={() => undefined} onBack={() => undefined} />
        </FontScaleProvider>,
      )
    })
    return tree
  }
  const cellStyle = (cell: ReactTestRenderer.ReactTestInstance) => flat(box(box(cell)).props.style)
  const numberOf = (cell: ReactTestRenderer.ReactTestInstance) => box(cell).findAllByType(Text)[0]!
  const values = (tree: ReactTestRenderer.ReactTestRenderer) => cells(tree).map(cell => cell.props.value)

  it('keeps every typed word when the text size changes either way', () => {
    setScale(1)
    const tree = renderScaled()
    const typed = PHRASE.split(' ').map((word, index) => (index % 2 ? 'mushroom' : word))
    typed.forEach((word, index) => type(tree, index, word))
    for (const fontScale of [1.353, 3.571, 1]) {
      setScale(fontScale)
      expect(cellStyle(cells(tree)[0]!).width).toBe(fontScale === 1 ? '40%' : '100%')
      expect(values(tree)).toEqual(typed)
    }
  })

  // The provider mounts the app's texts again at a new size, so it is left out here and what is read is
  // the layout alone. A field mounted again would lose the fill of its focus.
  it('mounts no field again for the layout', () => {
    setScale(1)
    const tree = render()
    focus(tree, 3)
    const fill = () => flat(box(cells(tree)[3]!).props.style).backgroundColor
    expect(fill()).toBe(colors.surfaceRaised)
    setScale(3.571)
    expect(cellStyle(cells(tree)[3]!).width).toBe('100%')
    expect(fill()).toBe(colors.surfaceRaised)
  })

  // Yoga keeps the points a basis came to at the first layout, so a cell with one would stand by the
  // window it was opened in: three to a row once a phone is unfolded, one once it is folded.
  it.each([1, 1.235, 1.353, 3.571])('gives a word its share by a width, with no basis on either side, at %s', fontScale => {
    setScale(fontScale)
    for (const cell of cells(renderScaled())) {
      const style = cellStyle(cell)
      expect(style.flexGrow).toBe(1)
      expect(style.flexBasis).toBeUndefined()
      expect(style.width).toBe(fontScale > 1.34 ? '100%' : '40%')
    }
  })

  it.each([
    [1, undefined, 1],
    [1.353, undefined, 1.353],
    [2, undefined, 2],
    [3.571, textScale.crowdedMax, 2],
  ])('stops the word and its number at twice their size, floors included, at %s', (fontScale, cap, drawn) => {
    setScale(fontScale)
    for (const cell of cells(renderScaled())) {
      expect(cell.props.maxFontSizeMultiplier).toBe(cap)
      expect(flat(cell.props.style).minWidth).toBeCloseTo(font.size.base * drawn * 4)
      expect(numberOf(cell).props.maxFontSizeMultiplier).toBe(cap)
      expect(flat(numberOf(cell).props.style).minWidth).toBeCloseTo(space.xl * drawn)
    }
  })

  it('caps nothing but the grid, so the passphrase field follows the text size', () => {
    setScale(3.571)
    const tree = renderScaled()
    ReactTestRenderer.act(() => {
      tree.root
        .findAll(n => n.props.accessibilityRole === 'switch' && typeof n.props.onPress === 'function')[0]!
        .props.onPress()
    })
    expect(cells(tree)).toHaveLength(13)
    expect(cells(tree)[12]!.props.maxFontSizeMultiplier).toBeUndefined()
  })
})

it('lays the word cells two to a row that grow to both gutters, as the control above does', () => {
  for (const cell of cells(render())) {
    // The group around the field's box, which is what sits in the grid.
    const style = flat(box(box(cell)).props.style)
    // Two and the gap fit a row, three never do, and growing takes the last of the row to the gutter.
    expect(['40%', '100%']).toContain(style.width)
    expect(style.flexGrow).toBe(1)
  }
})

// Back goes once a restore starts writing. The title beside it stays where it was, and the place the
// chevron held is nothing a screen reader can reach.
it('keeps the chevron\'s place once Back goes, so the title does not move', () => {
  const tree = render()
  const header = () => tree.root.findByProps({ testID: 'back-slot' })
  expect(tree.root.findAllByProps({ testID: 'back-slot' })).toHaveLength(0)
  const live = tree.root.find(n => typeof n.type === 'string' && n.props.accessibilityLabel === i18n.t('common.back'))
  const liveBox = flat(live.props.style)

  ReactTestRenderer.act(() => {
    tree.update(<ImportScreen onImported={() => undefined} />)
  })
  expect(tree.root.findAll(n => n.props.accessibilityLabel === i18n.t('common.back'))).toHaveLength(0)
  const slot = flat(header().props.style)
  expect(slot.minWidth).toBe(liveBox.minWidth)
  expect(slot.minHeight).toBe(liveBox.minHeight)
  expect(slot.marginLeft).toBe(liveBox.marginLeft)
  expect(slot.opacity).toBe(0)
  expect(header().props.importantForAccessibility).toBe('no-hide-descendants')
  expect(header().props.accessibilityElementsHidden).toBe(true)
})

it('leaves no gap where it never had a Back, as inside the navigator', () => {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<ImportScreen onImported={() => undefined} />)
  })
  expect(tree.root.findAllByProps({ testID: 'back-slot' })).toHaveLength(0)
})

// Above the text it was alone on a row of its own, and it pushed the opening down by that row.
test('Paste stands over the grid it fills, not with the title', () => {
  const tree = render()
  const paste = tree.root
    .findAll(n => typeof n.props.onPress === 'function')
    .find(n => n.findAllByType(Text).some(text => text.props.children === i18n.t('import.paste')))!
  expect(paste).toBeDefined()
  expect(tree.root.findByType(ScreenTitle).findAllByType(Text).map(n => n.props.children)).not.toContain(
    i18n.t('import.paste'),
  )

  const drawn = JSON.stringify(tree.toJSON())
  const pasteAt = drawn.indexOf(i18n.t('import.paste'))
  expect(pasteAt).toBeGreaterThan(drawn.indexOf(i18n.t('import.subtitle')))
  expect(pasteAt).toBeLessThan(drawn.indexOf(i18n.t('import.wordLabel', { number: '1' })))
})

describe('the Paste button', () => {
  const pasteButton = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root
      .findAll(n => typeof n.props.onPress === 'function')
      .find(n => n.findAllByType(Text).some(text => text.props.children === i18n.t('import.paste')))!

  beforeEach(() => {
    jest.mocked(Clipboard.setString).mockClear()
  })

  it('clears the clipboard as soon as the phrase is in the fields, with the screen still open', async () => {
    jest.mocked(Clipboard.getString).mockResolvedValueOnce(PHRASE)
    const tree = render()
    await ReactTestRenderer.act(async () => {
      await pasteButton(tree).props.onPress()
    })
    expect(cells(tree).slice(0, 12).map(c => c.props.value)).toEqual(PHRASE.split(' '))
    expect(Clipboard.setString).toHaveBeenCalledTimes(1)
    expect(Clipboard.setString).toHaveBeenCalledWith('')
  })

  it('leaves the clipboard alone when the read brings nothing', async () => {
    jest.mocked(Clipboard.getString).mockResolvedValueOnce('')
    const tree = render()
    await ReactTestRenderer.act(async () => {
      await pasteButton(tree).props.onPress()
    })
    expect(Clipboard.setString).not.toHaveBeenCalled()
  })
})
