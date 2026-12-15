import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import React from 'react'
import { Platform } from 'react-native'
import { act, create, type ReactTestRenderer, type ReactTestRendererJSON } from 'react-test-renderer'
import '../src/i18n'

// The component asks for its native views once, at import, so the platform is set before it loads.
const onPlatform = (os: typeof Platform.OS) => Object.defineProperty(Platform, 'OS', { value: os, configurable: true })
const ios = Platform.OS
onPlatform('android')
const { SecretScreen, OrdinaryScreen } =
  require('../src/components/SecretScreen') as typeof import('../src/components/SecretScreen')
const { BackupScreen } = require('../src/screens/BackupScreen') as typeof import('../src/screens/BackupScreen')
const { DiceScreen } = require('../src/screens/DiceScreen') as typeof import('../src/screens/DiceScreen')
const { ImportScreen } = require('../src/screens/ImportScreen') as typeof import('../src/screens/ImportScreen')
const { PassphraseScreen } =
  require('../src/screens/PassphraseScreen') as typeof import('../src/screens/PassphraseScreen')
const { PinScreen } = require('../src/screens/PinScreen') as typeof import('../src/screens/PinScreen')
const { VerifyBackupScreen } =
  require('../src/screens/VerifyBackupScreen') as typeof import('../src/screens/VerifyBackupScreen')
afterAll(() => {
  onPlatform(ios)
})

const ROOT = join(__dirname, '..')
const WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

// What a module writes in its JSX when it draws or takes a secret: the word grid, the passphrase
// field, a secure field, the PIN pad's keys, and a word or a passphrase as the text of an element.
const DRAWS =
  /<SeedWordGrid\b|<PassphraseField\b|<PadKey\b|\bsecureTextEntry\b|>\s*\{\s*(?:word|mnemonic|phrase|seed|passphrase|pass|pin|entered)\b[^{}]*\}\s*</g
// What says that a module holds one even when it draws it some other way: the hook that withholds
// words on iOS, and the rolls a phrase is made from.
const HOLDS = /\buseScreenCapture\(|\bmnemonicFromDiceRolls\(/
// The amount keypad draws the same keys and types an amount.
const NOT_SECRET = ['src/components/AmountKeypad']

type Sources = ReadonlyMap<string, string>
const strip = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
const listed = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory()
      ? listed(join(dir, entry.name))
      : /\.tsx$/.test(entry.name)
        ? [join(dir, entry.name)]
        : [],
  )
const moduleOf = (path: string): string => relative(ROOT, path).replace(/\.tsx$/, '')
const app: Sources = new Map(
  [join(ROOT, 'App.tsx'), ...listed(join(ROOT, 'src'))].map(path => [moduleOf(path), strip(readFileSync(path, 'utf8'))]),
)

const importsOf = (sources: Sources, module: string): string[] =>
  [...sources.get(module)!.matchAll(/from '(\.{1,2}\/[^']+)'/g)]
    .map(match => moduleOf(resolve(ROOT, dirname(module), match[1])))
    .filter(found => sources.has(found))
const inside = (text: string): [number, number][] =>
  [...text.matchAll(/<SecretScreen>/g)].map(match => [match.index, text.indexOf('</SecretScreen>', match.index)])

// Every way a secret could reach the screen outside the guard. A component that draws one unguarded
// hands the duty to whatever imports it, up to the first module that guards it; a screen, the navigator
// or the app reached on the way has drawn it in the open.
function exposed(sources: Sources): string[] {
  const draws = [...sources.keys()].filter(
    module => !NOT_SECRET.includes(module) && (sources.get(module)!.search(DRAWS) >= 0 || HOLDS.test(sources.get(module)!)),
  )
  const found = new Set<string>()
  const seen = new Set<string>()
  const queue = [...draws]
  for (let module = queue.pop(); module !== undefined; module = queue.pop()) {
    if (seen.has(module)) {
      continue
    }
    seen.add(module)
    const text = sources.get(module)!
    const guards = inside(text)
    if (guards.length > 0) {
      for (const { index } of text.matchAll(DRAWS)) {
        if (!guards.some(([from, to]) => from < index && index < to)) {
          found.add(`${module} draws a secret beside its guard`)
        }
      }
      continue
    }
    if (!module.startsWith('src/components/')) {
      found.add(`${module} has no guard`)
      continue
    }
    queue.push(...[...sources.keys()].filter(other => importsOf(sources, other).includes(module)))
  }
  return [...found].sort()
}

const planted = (module: string, text: string): string[] => exposed(new Map([...app, [module, text]]))

describe('every module that draws a secret is guarded on Android', () => {
  test('none is drawn in the open', () => {
    expect(app.size).toBeGreaterThan(100)
    expect(exposed(app)).toEqual([])
  })

  test('the guarded screens are the ones known to hold a secret', () => {
    expect([...app].filter(([, text]) => inside(text).length > 0).map(([module]) => module).sort()).toEqual([
      'src/screens/BackupScreen',
      'src/screens/DiceScreen',
      'src/screens/ImportScreen',
      'src/screens/PassphraseScreen',
      'src/screens/PinScreen',
      'src/screens/RecoveryPhraseScreen',
      'src/screens/VerifyBackupScreen',
    ])
  })

  test.each([
    ['the word grid', `<SeedWordGrid words={list} />`],
    ['the passphrase field', `<PassphraseField value={value} onChangeText={setValue} />`],
    ['a secure field', `<Field value={value} secureTextEntry />`],
    ['a PIN pad of its own', `<PadKey label="1" onPress={press} />`],
    ['a word as text', `<Txt role="body">\n  {word}\n</Txt>`],
    ['words behind the iOS capture hook', `<Custom />{useScreenCapture(true)}`],
  ])('a new screen that draws %s without the guard is found', (_, jsx) => {
    const screen = 'src/screens/PlantedScreen'
    expect(planted(screen, `return (<Screen>${jsx}</Screen>)`)).toEqual([`${screen} has no guard`])
    expect(planted(screen, `return (<SecretScreen><Screen>${jsx}</Screen></SecretScreen>)`)).toEqual([])
  })

  test('a secret beside the guard is found', () => {
    const screen = 'src/screens/PlantedScreen'
    expect(planted(screen, 'return (<><SecretScreen><Screen /></SecretScreen><SeedWordGrid words={w} /></>)')).toEqual([
      `${screen} draws a secret beside its guard`,
    ])
  })

  test('a component that draws a secret passes the duty to the screen that uses it', () => {
    const sources = new Map([
      ...app,
      ['src/components/PlantedWords', 'return <Txt>{word}</Txt>'] as const,
      ['src/screens/PlantedScreen', `import { PlantedWords } from '../components/PlantedWords'`] as const,
    ])
    expect(exposed(sources)).toEqual(['src/screens/PlantedScreen has no guard'])
  })

  test('the amount keypad takes no PIN, so it needs none', () => {
    for (const module of NOT_SECRET) {
      expect(app.get(module)).toMatch(/<PadKey\b/)
      expect(app.get(module)).not.toMatch(/wallet\/(pin|decoy|seed|wordsGuard)'/)
    }
  })
})

// The window opens on one marker, which the boot and its lock never mount.
test('only the app says an ordinary screen is up, past the boot and its lock', () => {
  const marking = [...app].filter(([, text]) => text.includes('<OrdinaryScreen')).map(([module]) => module)
  expect(marking).toEqual(['App'])
  expect(app.get('App')!.match(/<OrdinaryScreen/g)).toHaveLength(1)
  expect(app.get('App')).toMatch(/\{stage !== 'loading' && stage !== 'locked' && <OrdinaryScreen \/>\}/)
})

describe('on the tree', () => {
  let tree: ReactTestRenderer
  const draw = async (element: React.JSX.Element): Promise<ReactTestRendererJSON> => {
    await act(async () => {
      tree = create(element)
    })
    const drawn = tree.toJSON()
    if (drawn === null || Array.isArray(drawn)) {
      throw new Error('expected one root')
    }
    return drawn
  }
  afterEach(async () => {
    await act(async () => tree.unmount())
  })

  const noop = () => undefined
  test.each<[string, React.JSX.Element]>([
    ['the words', <BackupScreen mnemonic={WORDS} length={12} onConfirm={noop} />],
    ['the check of the words', <VerifyBackupScreen mnemonic={WORDS} onVerified={noop} />],
    ['the restore', <ImportScreen onImported={noop} />],
    ['the passphrase', <PassphraseScreen onDone={noop} />],
    ['the dice', <DiceScreen onGenerated={noop} />],
    ['a new PIN', <PinScreen mode="set" onDone={noop} />],
    ['the PIN asked', <PinScreen mode="enter" biometrics={false} onDone={noop} />],
  ])('the guard is the root of %s on Android', async (_, element) => {
    const drawn = await draw(element)
    expect(drawn.type).toBe('VoltzSecretView')
    expect(drawn.children).toHaveLength(1)
  })

  test('the marker draws nothing and takes no touch', async () => {
    const drawn = await draw(<OrdinaryScreen />)
    expect(drawn.type).toBe('VoltzOrdinaryView')
    expect(drawn.props).toMatchObject({ pointerEvents: 'none', style: { position: 'absolute', width: 0, height: 0 } })
  })

  test('iOS gets the screen alone, with no view of ours around it', async () => {
    onPlatform('ios')
    let onIos!: typeof import('../src/components/SecretScreen')
    jest.isolateModules(() => {
      jest.doMock('react', () => React)
      onIos = require('../src/components/SecretScreen')
    })
    onPlatform('android')
    const drawn = await draw(
      <onIos.SecretScreen>
        <SecretProbe />
        <onIos.OrdinaryScreen />
      </onIos.SecretScreen>,
    )
    expect(drawn.type).toBe('probe')
    expect(SecretScreen).not.toBe(onIos.SecretScreen)
  })
})

const SecretProbe = (): React.JSX.Element => React.createElement('probe')
