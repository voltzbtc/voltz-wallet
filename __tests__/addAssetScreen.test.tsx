import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AccessibilityInfo, Dimensions, StyleSheet, Text, TextInput, View } from 'react-native'
import i18n from '../src/i18n'
import { AddAssetScreen } from '../src/screens/AddAssetScreen'
import { sparkGetTokenBalances, sparkResolveToken } from '../src/wallet/spark'
import { addToken, loadHomeTokens, mergeCatalog } from '../src/wallet/tokenPrefs'
import { DEPIX, KNOWN_TOKENS } from '../src/wallet/tokens'
import { Field } from '../src/components/Field'
import { GradientButton } from '../src/components/GradientButton'
import { Txt } from '../src/components/Txt'
import { FooterAnswer } from '../src/components/Screen'
import { Skeleton } from '../src/components/Skeleton'
import { SectionLabel } from '../src/components/SectionLabel'
import { font, rhythm, space } from '../src/theme'

const mockGoBack = jest.fn()
let mockScanned: string | undefined

jest.mock('../src/wallet/spark', () => ({ sparkResolveToken: jest.fn(), sparkGetTokenBalances: jest.fn() }))
jest.mock('../src/wallet/tokenPrefs', () => ({
  ...jest.requireActual('../src/wallet/tokenPrefs'),
  addToken: jest.fn(),
  loadHomeTokens: jest.fn(),
}))
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: mockGoBack, navigate: jest.fn() }),
  useRoute: () => ({ params: mockScanned ? { scanned: mockScanned } : undefined }),
}))

const USDB = KNOWN_TOKENS[0]!
const OTHER = {
  identifier: 'btkn1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq',
  name: 'Some Token',
  ticker: 'SOME',
  decimals: 6,
}

type Lookup = { resolve: (found: typeof OTHER | null) => void; reject: (error: Error) => void }

function texts(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType(Text).flatMap(n => {
    const c = n.props.children
    return (Array.isArray(c) ? c : [c]).filter((x): x is string => typeof x === 'string')
  })
}

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await ReactTestRenderer.act(async () => {
      await Promise.resolve()
    })
  }
}

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<AddAssetScreen />)
  })
  await settle()
  return tree
}

async function type(tree: ReactTestRenderer.ReactTestRenderer, value: string): Promise<void> {
  await ReactTestRenderer.act(async () => {
    tree.root.findByType(TextInput).props.onChangeText(value)
  })
  await settle()
}

const addButton = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root
    .findAll(n => typeof n.props.onPress === 'function')
    .find(n => n.findAllByType(Text).some(x => x.props.children === i18n.t('addAsset.add')))!

beforeEach(() => {
  jest.clearAllMocks()
  mockScanned = undefined
  // Shaped like the real loader, which always carries the defaults, so the catalog is never empty.
  jest.mocked(loadHomeTokens).mockResolvedValue({ catalog: mergeCatalog([]), hidden: [] })
  jest.mocked(sparkResolveToken).mockResolvedValue(OTHER)
  jest.mocked(addToken).mockResolvedValue(undefined as never)
  jest.mocked(sparkGetTokenBalances).mockResolvedValue([])
})

it('will not add anything until an identifier has resolved', async () => {
  // The button is the only way out of this screen, and pressing it before a lookup lands would add
  // whatever was last in state, which is nothing.
  const tree = await render()
  expect(addButton(tree).props.disabled).toBe(true)
  await type(tree, OTHER.identifier)
  expect(addButton(tree).props.disabled).toBe(false)
})

it('shows the token it found, so the identifier is not the only thing to check against', async () => {
  // A `btkn1...` string is sixty characters of noise. The name and ticker are what a person can
  // actually recognise before committing.
  const shown = texts(
    await (async () => {
      const tree = await render()
      await type(tree, OTHER.identifier)
      return tree
    })(),
  )
  expect(shown).toContain(OTHER.name)
  expect(shown).toContain(OTHER.ticker)
})

describe('when the lookup does not produce a token', () => {
  it('says the identifier is malformed rather than searching for it', async () => {
    const tree = await render()
    await type(tree, 'not-an-identifier')
    expect(texts(tree)).toContain(i18n.t('addAsset.invalid'))
    expect(sparkResolveToken).not.toHaveBeenCalled()
  })

  it('distinguishes a token nobody knows from a lookup that failed', async () => {
    // One means the identifier is wrong and the other means try again, so the two stay apart.
    const tree = await render()
    jest.mocked(sparkResolveToken).mockResolvedValue(null)
    await type(tree, OTHER.identifier)
    expect(texts(tree)).toContain(i18n.t('addAsset.notFound'))

    jest.mocked(sparkResolveToken).mockRejectedValue(new Error('offline'))
    await type(tree, OTHER.identifier.replace(/q$/, 'p'))
    expect(texts(tree)).toContain(i18n.t('addAsset.error'))
  })

  it('leaves the button out of reach in both cases', async () => {
    const tree = await render()
    jest.mocked(sparkResolveToken).mockResolvedValue(null)
    await type(tree, OTHER.identifier)
    expect(addButton(tree).props.disabled).toBe(true)
  })

  // At the largest text a line at the end of the body is under the fold, past the list, the field and
  // both buttons, so the answer stands with what it answers.
  it.each([
    ['cleared', ''],
    ['broken', 'nope'],
  ])('a token found after the text was %s is neither shown nor offered', async (_name, after) => {
    let lookup!: Lookup
    jest.mocked(sparkResolveToken).mockImplementationOnce(
      () => new Promise((resolve, reject) => (lookup = { resolve, reject })),
    )
    const tree = await render()
    await type(tree, OTHER.identifier)
    await type(tree, after)
    await ReactTestRenderer.act(async () => lookup.resolve(OTHER))
    await settle()

    expect(texts(tree)).not.toContain(OTHER.name)
    expect(addButton(tree).props.disabled).toBe(true)
  })

  it('return closes the keyboard, since an identifier has no second line', async () => {
    expect((await render()).root.findByType(TextInput).props.submitBehavior).toBe('blurAndSubmit')
  })

  describe('the answer is a line of the field', () => {
    const drawn = (node: ReactTestRenderer.ReactTestInstance, text: string) =>
      node.findAll(n => n.type === Text && n.props.children === text)
    let announce: jest.SpyInstance

    beforeEach(() => {
      announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
    })
    afterEach(() => announce.mockRestore())

    const said = (text: string) => announce.mock.calls.filter(call => call[0] === text)

    it.each([
      ['addAsset.invalid', 'not-an-identifier', () => undefined],
      ['addAsset.notFound', OTHER.identifier, () => jest.mocked(sparkResolveToken).mockResolvedValue(null)],
      ['addAsset.error', OTHER.identifier, () => jest.mocked(sparkResolveToken).mockRejectedValue(new Error('offline'))],
    ])('%s is drawn once, under the field, and announced once', async (key, value, arrange) => {
      arrange()
      const tree = await render()
      await type(tree, value)

      const text = i18n.t(key)
      expect(drawn(tree.root, text)).toHaveLength(1)
      expect(drawn(tree.root.findByType(Field), text)).toHaveLength(1)
      expect(said(text)).toHaveLength(1)
    })

    it.each([
      ['not found, over a cleared field', '', (settleLookup: Lookup) => settleLookup.resolve(null), null],
      ['not found, over text that is no identifier', 'nope', (settleLookup: Lookup) => settleLookup.resolve(null), 'addAsset.invalid'],
      ['failed, over a cleared field', '', (settleLookup: Lookup) => settleLookup.reject(new Error('offline')), null],
      ['failed, over text that is no identifier', 'nope', (settleLookup: Lookup) => settleLookup.reject(new Error('offline')), 'addAsset.invalid'],
    ])('a late answer is not said: %s', async (_name, after, land, stands) => {
      let lookup!: Lookup
      jest.mocked(sparkResolveToken).mockImplementationOnce(
        () => new Promise((resolve, reject) => (lookup = { resolve, reject })),
      )
      const tree = await render()
      await type(tree, OTHER.identifier)
      await type(tree, after)
      await ReactTestRenderer.act(async () => land(lookup))
      await settle()

      for (const key of ['addAsset.invalid', 'addAsset.notFound', 'addAsset.error']) {
        expect(drawn(tree.root, i18n.t(key))).toHaveLength(key === stands ? 1 : 0)
        expect(said(i18n.t(key))).toHaveLength(key === stands ? 1 : 0)
      }
    })

    it('is not read aloud again by an add that went through', async () => {
      jest.mocked(sparkResolveToken).mockResolvedValue(null)
      const tree = await render()
      await type(tree, OTHER.identifier)
      const depix = tree.root
        .findAll(n => typeof n.props.onPress === 'function')
        .find(n => n.findAllByType(Text).some(x => x.props.children === DEPIX.name))!
      // Held open, so the screen is drawn while the add runs.
      let finish!: (added: never) => void
      jest.mocked(addToken).mockImplementationOnce(() => new Promise(resolve => (finish = resolve)))
      await ReactTestRenderer.act(async () => {
        depix.props.onPress()
      })
      await ReactTestRenderer.act(async () => finish(undefined as never))
      await settle()

      expect(mockGoBack).toHaveBeenCalledTimes(1)
      expect(said(i18n.t('addAsset.notFound'))).toHaveLength(1)
    })

    // The refused add is said over Add, and the lookup's line does not come back while a retry runs.
    it('gives way to an add, and is not announced again by a second try', async () => {
      jest.mocked(sparkResolveToken).mockResolvedValue(null)
      const tree = await render()
      await type(tree, OTHER.identifier)
      const depix = () =>
        tree.root
          .findAll(n => typeof n.props.onPress === 'function')
          .find(n => n.findAllByType(Text).some(x => x.props.children === DEPIX.name))!
      // Held open, so the screen is drawn while each add runs.
      for (let i = 0; i < 2; i++) {
        let refuse!: (error: Error) => void
        jest.mocked(addToken).mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)))
        // The press returns the add itself, which act would wait for.
        await ReactTestRenderer.act(async () => {
          depix().props.onPress()
        })
        await ReactTestRenderer.act(async () => refuse(new Error('no wallet in front')))
        await settle()
      }

      expect(drawn(tree.root, i18n.t('addAsset.notFound'))).toHaveLength(0)
      expect(drawn(tree.root.findByType(FooterAnswer), i18n.t('addAsset.addFailed'))).toHaveLength(1)
      expect(said(i18n.t('addAsset.notFound'))).toHaveLength(1)
    })
  })
})

describe('the suggested list', () => {
  // The screen's own gap plus the list's margin: a hint's distance under the intro, and a section's
  // over the field.
  it('stands apart from the text over it and the field under it by the rhythm', async () => {
    const tree = await render()
    let box = tree.root.findByType(SectionLabel).parent!
    while (typeof box.type !== 'string') {
      box = box.parent!
    }
    const style = StyleSheet.flatten(box.props.style)
    const above = Number(style.marginTop ?? style.marginVertical ?? 0)
    const below = Number(style.marginBottom ?? style.marginVertical ?? 0)
    expect(above + space.lg).toBe(rhythm.hintToContent)
    expect(below + space.lg).toBe(rhythm.section)
  })

  it('marks a token already on the list as added, with nothing to press', async () => {
    const tree = await render()
    const row = tree.root
      .findAll(n => typeof n.props.onPress === 'function')
      .find(n => n.findAllByType(Text).some(x => x.props.children === USDB.name))
    expect(texts(tree)).toContain(i18n.t('addAsset.added'))
    expect(row).toBeUndefined()
  })

  // A tap on "+" adds nothing for a default and then leaves the screen, so it must not be offered
  // in the moment before the list file is read.
  it('shows USDB as added before the list file is read', async () => {
    jest.mocked(loadHomeTokens).mockReturnValue(new Promise(() => undefined))
    const tree = await render()
    const row = tree.root
      .findAll(n => typeof n.props.onPress === 'function')
      .find(n => n.findAllByType(Text).some(x => x.props.children === USDB.name))
    expect(texts(tree)).toContain(i18n.t('addAsset.added'))
    expect(row).toBeUndefined()
  })

  it('offers a hidden one back, and adding it leaves the screen', async () => {
    jest.mocked(loadHomeTokens).mockResolvedValue({ catalog: mergeCatalog([]), hidden: [USDB.identifier] })
    const tree = await render()
    expect(texts(tree)).not.toContain(i18n.t('addAsset.added'))
    const row = tree.root
      .findAll(n => typeof n.props.onPress === 'function')
      .find(n => n.findAllByType(Text).some(x => x.props.children === USDB.name))!
    await ReactTestRenderer.act(async () => row.props.onPress())
    await settle()
    expect(jest.mocked(addToken).mock.calls[0]![0]).toMatchObject({
      identifier: USDB.identifier,
    })
    expect(mockGoBack).toHaveBeenCalled()
  })
})

// A refused add leaves the token off Home, so going back as if it held would leave the person
// looking for a row that never comes.
describe('an add that is refused', () => {
  // Above Add, where the tap was, and once.
  const refusedIn = (node: ReactTestRenderer.ReactTestInstance) =>
    node.findAll(n => n.type === Text && n.props.children === i18n.t('addAsset.addFailed'))

  it('stays on the screen and says the asset was not added', async () => {
    jest.mocked(addToken).mockRejectedValueOnce(new Error('token lists not upgraded'))
    const tree = await render()
    await type(tree, OTHER.identifier)
    await ReactTestRenderer.act(async () => addButton(tree).props.onPress())
    await settle()

    expect(mockGoBack).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(i18n.t('addAsset.addFailed'))
    expect(refusedIn(tree.root)).toHaveLength(1)
    expect(refusedIn(tree.root.findByType(FooterAnswer))).toHaveLength(1)
    expect(addButton(tree).props.loading).toBe(false)
    expect(addButton(tree).props.disabled).toBe(false)
  })

  it('says so for a suggestion too, and a second tap that holds goes back', async () => {
    jest.mocked(addToken).mockRejectedValueOnce(new Error('no wallet in front'))
    const tree = await render()
    const depix = () =>
      tree.root
        .findAll(n => typeof n.props.onPress === 'function')
        .find(n => n.findAllByType(Text).some(x => x.props.children === DEPIX.name))!
    await ReactTestRenderer.act(async () => depix().props.onPress())
    await settle()
    expect(texts(tree)).toContain(i18n.t('addAsset.addFailed'))
    expect(refusedIn(tree.root.findByType(FooterAnswer))).toHaveLength(1)
    expect(mockGoBack).not.toHaveBeenCalled()

    await ReactTestRenderer.act(async () => depix().props.onPress())
    await settle()
    expect(mockGoBack).toHaveBeenCalledTimes(1)
  })

  it('gives way to what a new identifier says', async () => {
    jest.mocked(addToken).mockRejectedValueOnce(new Error('refused'))
    const tree = await render()
    await type(tree, OTHER.identifier)
    await ReactTestRenderer.act(async () => addButton(tree).props.onPress())
    await settle()
    await type(tree, 'not-an-identifier')

    expect(texts(tree)).not.toContain(i18n.t('addAsset.addFailed'))
    expect(texts(tree)).toContain(i18n.t('addAsset.invalid'))
  })
})

// A token the wallet holds shows on Home whether or not it was added, so the list says so too.
describe('a token the wallet holds', () => {
  const holding = (balanceBaseUnits: number) =>
    jest.mocked(sparkGetTokenBalances).mockResolvedValue([
      { identifier: DEPIX.identifier, ticker: DEPIX.ticker, name: DEPIX.name, decimals: DEPIX.decimals, balanceBaseUnits },
    ])
  const depixRow = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root
      .findAll(n => typeof n.props.onPress === 'function')
      .find(n => n.findAllByType(Text).some(x => x.props.children === DEPIX.name))

  it('reads as added when it was never added, with nothing to press', async () => {
    holding(100_000_000)
    const tree = await render()
    expect(texts(tree).filter(text => text === i18n.t('addAsset.added'))).toHaveLength(2)
    expect(depixRow(tree)).toBeUndefined()
  })

  it('is still offered at a zero balance', async () => {
    holding(0)
    const tree = await render()
    expect(texts(tree).filter(text => text === i18n.t('addAsset.added'))).toHaveLength(1)
    expect(depixRow(tree)).toBeDefined()
  })

  it('leaves the lists to decide when the balances cannot be read', async () => {
    jest.mocked(sparkGetTokenBalances).mockRejectedValue(new Error('spark not connected'))
    const tree = await render()
    expect(depixRow(tree)).toBeDefined()
  })
})

describe('DePix', () => {
  const DEPIX_META = { identifier: DEPIX.identifier, name: DEPIX.name, ticker: DEPIX.ticker, decimals: DEPIX.decimals }
  // Anyone can issue a token under this name on Spark; only the identifier differs.
  const FAKE = { ...DEPIX_META, identifier: `btkn1${'p'.repeat(58)}` }
  const lookalikeText = () => i18n.t('addAsset.lookalike', { ticker: 'DePix' })
  const svgMarks = (node: ReactTestRenderer.ReactTestInstance) => node.findAll(n => (n.type as unknown) === 'SvgMock')

  it('is suggested with its mark, and one tap adds it', async () => {
    const tree = await render()
    const row = tree.root
      .findAll(n => typeof n.props.onPress === 'function')
      .find(n => n.findAllByType(Text).some(x => x.props.children === DEPIX.name))!
    expect(svgMarks(row).length).toBeGreaterThan(0)
    await ReactTestRenderer.act(async () => row.props.onPress())
    await settle()
    expect(jest.mocked(addToken).mock.calls[0]![0]).toMatchObject({ identifier: DEPIX.identifier })
  })

  it('a pasted token under its name warns that it is not the official one, and keeps a letter', async () => {
    jest.mocked(sparkResolveToken).mockResolvedValue(FAKE)
    const tree = await render()
    await type(tree, FAKE.identifier)
    expect(texts(tree)).toContain(lookalikeText())
    // The suggested DePix draws the official mark, so the one letter badge is the preview's.
    expect(texts(tree).filter(text => text === 'D')).toHaveLength(1)
  })

  it('the official identifier resolves with no warning', async () => {
    jest.mocked(sparkResolveToken).mockResolvedValue(DEPIX_META)
    const tree = await render()
    await type(tree, DEPIX.identifier)
    expect(texts(tree).filter(text => text === DEPIX.name)).toHaveLength(2)
    expect(texts(tree)).not.toContain(lookalikeText())
  })
})

it('resolves an identifier arriving from the scanner without anyone typing', async () => {
  mockScanned = OTHER.identifier
  expect(texts(await render())).toContain(OTHER.name)
})

// The lookup's placeholder has the preview's lines, the name on the body line and the ticker on the
// label line under it, so the card does not grow when the token arrives.
it('the lookup draws the preview at its line heights while it runs', async () => {
  jest.mocked(sparkResolveToken).mockImplementationOnce(() => new Promise(() => undefined))
  const tree = await render()
  await type(tree, OTHER.identifier)

  const bars = tree.root.findAllByType(Skeleton).map(bar => bar.props.height)
  expect(bars).toEqual([40, font.leading.base, font.leading.sm])
})

const flatStyle = (raw: unknown): Record<string, unknown> =>
  Object.assign({}, ...[raw].flat(Infinity).filter(x => x && typeof x === 'object'))

// A long name truncates inside the card rather than running past it, which needs the text column to
// take the row's width beside the mark, in the placeholder and in the preview alike.
it('the preview text takes the width beside the mark, so a long name stays inside the card', async () => {
  jest.mocked(sparkResolveToken).mockResolvedValue({ ...OTHER, name: 'A token with a very long name indeed' })
  const tree = await render()
  await type(tree, OTHER.identifier)

  const name = tree.root.findAllByType(Text).find(n => n.props.children === 'A token with a very long name indeed')!
  // The first view above the text, past the components that draw it, is the column that holds the
  // name and the ticker.
  let column = name.parent
  while (column && column.type !== View) {
    column = column.parent
  }
  expect(flatStyle(column?.props.style).flex).toBe(1)
})

// Where a label and its figure no longer sit side by side (402 wide at the largest iOS size).
describe('at the largest text size', () => {
  const start = Dimensions.get('window')
  const setScale = (fontScale: number) => {
    const window = { ...start, width: 402, height: 874, fontScale }
    ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
  }
  afterEach(() => ReactTestRenderer.act(() => Dimensions.set({ window: start, screen: start })))

  const nameOf = (tree: ReactTestRenderer.ReactTestRenderer, name: string) =>
    tree.root.findAll(n => n.type === Text && n.props.children === name)[0]!

  it('lets a suggested name wrap whole and puts its status under it, not beside it', async () => {
    setScale(3.571)
    const tree = await render()
    const txt = tree.root.findAll(n => n.type === Txt && n.props.children === USDB.name)[0]!
    expect(txt.props.wholeWords).toBe(true)
    expect(nameOf(tree, USDB.name).props.numberOfLines).toBeUndefined()
    let column = txt.parent!
    while (StyleSheet.flatten(column.props.style)?.gap !== space.xs) {
      column = column.parent!
    }
    expect(column.findAll(n => n.type === Txt && n.props.children === i18n.t('addAsset.added'))).toHaveLength(1)
  })

  it('stacks Paste and Scan across the screen, and keeps them in a row at the default size', async () => {
    // The nearest view above Paste that gaps its children is the group.
    const group = (tree: ReactTestRenderer.ReactTestRenderer) => {
      let node = tree.root.findAll(n => n.type === GradientButton && n.props.label === i18n.t('addAsset.paste'))[0]!
        .parent!
      while (StyleSheet.flatten(node.props.style)?.gap === undefined) {
        node = node.parent!
      }
      return StyleSheet.flatten(node.props.style)
    }
    setScale(3.571)
    expect(group(await render()).flexDirection).toBeUndefined()
    setScale(1)
    expect(group(await render()).flexDirection).toBe('row')
  })

  it('gives a concealed Add button no band, where at the default size it keeps its own', async () => {
    setScale(3.571)
    expect((await render()).root.findAll(n => n.props.label === i18n.t('addAsset.add'))).toHaveLength(0)
    setScale(1)
    expect((await render()).root.findAll(n => n.props.label === i18n.t('addAsset.add'))).not.toHaveLength(0)
  })

  // A field drawn anew loses its focus and its keyboard, and the screen its scroll.
  it.each([1, 3.571])('at %s keeps the field while the Add button comes and goes', async scale => {
    setScale(scale)
    jest.mocked(sparkResolveToken).mockResolvedValue(OTHER)
    const tree = await render()
    const field = tree.root.findByType(TextInput).instance
    // Compared here and not by the matcher, which prints both instances when they differ and runs out of
    // memory on them.
    const kept = () => tree.root.findByType(TextInput).instance === field
    expect(Boolean(field)).toBe(true)
    await type(tree, OTHER.identifier)
    expect(addButton(tree).props.disabled).toBe(false)
    expect(kept()).toBe(true)
    await type(tree, 'nope')
    expect(kept()).toBe(true)
  })
})
