import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { readFileSync } from 'fs'
import { dirname, join } from 'path'
import { execFileSync } from 'child_process'
import { runInNewContext } from 'vm'
import '../src/i18n'
import i18n from '../src/i18n'
import { DrawerContent } from '../src/navigation/DrawerContent'
import { MenuRow } from '../src/components/MenuRow'
import { __setAllowancesLiveForTests } from '../src/wallet/allowance'

// The live switch (I21). Off, the drawer has no charges entry, the navigator has no charges route, and
// nothing builds account 2 or asks the SDK about allowances; on, the entry opens the charges screen.
// The removal question with the switch off is held in allowanceRemovalScreens.test.tsx, and Home with
// account 2 in any state in allowanceHome.test.tsx.

const mockNavigate = jest.fn()
const mockScrollStyle: { current: unknown } = { current: null }
jest.mock('@react-navigation/drawer', () => ({
  DrawerContentScrollView: ({
    children,
    contentContainerStyle,
  }: {
    children: React.ReactNode
    contentContainerStyle: unknown
  }) => {
    mockScrollStyle.current = contentContainerStyle
    return children
  },
}))
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  // DrawerContent registers more than one focus effect, so refocus() has to fire every callback.
  const holder: { cbs: Set<() => void> } = { cbs: new Set() }
  return {
    __holder: holder,
    // Main never loses focus here; drawerReturn.test covers the drawer closing when it does.
    useNavigation: () => ({ navigate: mockNavigate, isFocused: () => true, addListener: () => () => undefined }),
    useFocusEffect: (cb: () => void) => {
      holder.cbs.add(cb)
      react.useEffect(cb, [])
    },
  }
})
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))
jest.mock('../src/wallet/pin', () => ({ hasPin: jest.fn(async () => false) }))
jest.mock('../src/wallet/settings', () => ({ loadDisplayCurrency: jest.fn(async () => null) }))
// The switch announcement, kept so a case can switch the active wallet with the drawer open.
const mockWalletChanged = new Set<(id: string) => void>()
jest.mock('../src/wallet/wallet', () => ({
  getWalletIdentity: jest.fn(async () => ({ fingerprint: '' })),
  onActiveWalletChanged: (cb: (id: string) => void) => {
    mockWalletChanged.add(cb)
    return () => mockWalletChanged.delete(cb)
  },
}))
jest.mock('../src/wallet/walletMeta', () => ({ loadWalletMeta: jest.fn(async () => null) }))
jest.mock('react-native-localize', () => ({
  getCurrencies: jest.fn(() => []),
  findBestLanguageTag: () => ({ languageTag: 'en-US', isRTL: false }),
}))


const binding = require('@breeztech/breez-sdk-spark-react-native') as {
  __sdkInstance: Record<string, jest.Mock>
  __allowance: { builders: unknown[]; reset: () => void }
}

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await ReactTestRenderer.act(async () => {
      await Promise.resolve()
    })
  }
}

let current: ReactTestRenderer.ReactTestRenderer | null = null

async function renderDrawer(): Promise<ReactTestRenderer.ReactTestRenderer> {
  await ReactTestRenderer.act(async () => {
    current = ReactTestRenderer.create(<DrawerContent {...({} as React.ComponentProps<typeof DrawerContent>)} />)
  })
  await settle()
  return current!
}

const entry = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root.findAllByType(MenuRow).find(row => row.props.label === i18n.t('allowance.menu'))

beforeEach(() => {
  binding.__allowance.reset()
  mockNavigate.mockReset()
})

afterEach(async () => {
  if (current) {
    await ReactTestRenderer.act(async () => current!.unmount())
    current = null
  }
  __setAllowancesLiveForTests(null)
})

test('off, the drawer has no charges entry and nothing reaches account 2', async () => {
  __setAllowancesLiveForTests(false)
  const tree = await renderDrawer()
  expect(entry(tree)).toBeUndefined()
  expect(binding.__allowance.builders).toEqual([])
  expect(binding.__sdkInstance.listTokenAllowances ?? jest.fn()).not.toHaveBeenCalled()
})

test('with no override, the switch is off as shipped', async () => {
  const tree = await renderDrawer()
  expect(entry(tree)).toBeUndefined()
})

test('on, the entry sits after charge mode and opens the charges screen', async () => {
  __setAllowancesLiveForTests(true)
  const tree = await renderDrawer()
  const rows = tree.root.findAllByType(MenuRow).map(row => row.props.label)
  expect(rows.indexOf(i18n.t('allowance.menu'))).toBe(rows.indexOf(i18n.t('merchant.menu')) + 1)
  ReactTestRenderer.act(() => entry(tree)!.props.onPress())
  expect(mockNavigate).toHaveBeenCalledWith('Allowances')
  expect(binding.__allowance.builders).toEqual([])
})

// A route registered with the switch off could be reached by a link or a stale navigation state.
test('the navigator registers the charges routes only inside the switch', () => {
  const navigator = readFileSync(join(__dirname, '../src/navigation/RootNavigator.tsx'), 'utf8')
  const gate = navigator.indexOf('{allowancesLive() && (')
  expect(gate).toBeGreaterThan(0)
  const close = navigator.indexOf('\n        )}', gate)
  for (const name of ['Allowances', 'AllowanceDetail', 'AllowanceActivity', 'AllowanceCharge']) {
    const at = navigator.indexOf(`name="${name}"`)
    expect([name, at > gate && at < close]).toEqual([name, true])
    expect(navigator.indexOf(`name="${name}"`, at + 1)).toBe(-1)
  }
})

// The module as a bundle gets it: Babel inlines NODE_ENV from the environment its process started with
// (react-native-dotenv takes a copy once), so each build runs in a process of its own, as a Metro worker
// does, and Metro sets __DEV__. Built both ways the switch can ship, each direction is an ask that would
// change it. The build for Jest is the control that shows the harness sees a change. The module's imports
// load from the suite, since only this file's switch is under test.
describe('outside Jest the seam changes nothing, whichever way it is asked or the switch ships (I21)', () => {
  type Switch = typeof import('../src/wallet/allowance')
  const root = join(__dirname, '..')
  const file = join(root, 'src/wallet/allowance.ts')
  const SHIPPED = 'export const ALLOWANCES_LIVE = false\n'
  const TRANSFORM = `
    const { transformSync } = require('@babel/core')
    const { file, config, sources } = JSON.parse(require('fs').readFileSync(0, 'utf8'))
    const codes = sources.map(source => transformSync(source, { filename: file, babelrc: false, configFile: config }).code)
    process.stdout.write(JSON.stringify(codes))
  `
  const load = (id: string): unknown => require(id.startsWith('.') ? join(dirname(file), id) : id)

  const built = (nodeEnv: string, dev: boolean): Record<'on' | 'off', Switch> => {
    const source = readFileSync(file, 'utf8')
    expect(source).toContain(SHIPPED)
    const sources = [true, false].map(shipped => source.replace(SHIPPED, `export const ALLOWANCES_LIVE = ${shipped}\n`))
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: nodeEnv }
    delete env.BABEL_ENV
    const out = execFileSync(process.execPath, ['-e', TRANSFORM], {
      cwd: root,
      env,
      input: JSON.stringify({ file, config: join(root, 'babel.config.js'), sources }),
    })
    const [on, off] = (JSON.parse(out.toString()) as string[]).map(code => {
      const module = { exports: {} }
      runInNewContext(code, { module, exports: module.exports, require: load, __DEV__: dev })
      return module.exports as Switch
    })
    return { on, off }
  }

  test.each([
    ['a release bundle', 'production', false],
    ['a development bundle', 'development', true],
  ])('%s', (_, nodeEnv, dev) => {
    const { on, off } = built(nodeEnv as string, dev as boolean)
    for (const [allowances, shipped] of [[on, true], [off, false]] as const) {
      expect(allowances.ALLOWANCES_LIVE).toBe(shipped)
      for (const asked of [!shipped, shipped, null]) {
        allowances.__setAllowancesLiveForTests(asked)
        expect(allowances.allowancesLive()).toBe(shipped)
      }
    }
  }, 30_000)

  test('control: the same build for Jest is forced', () => {
    const { on, off } = built('test', true)
    on.__setAllowancesLiveForTests(false)
    off.__setAllowancesLiveForTests(true)
    expect([on.allowancesLive(), off.allowancesLive()]).toEqual([false, true])
  }, 30_000)
})
