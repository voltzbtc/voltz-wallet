import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'
import { Linking, Platform, Text } from 'react-native'
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native'
import i18n from '../src/i18n'
import { GradientButton } from '../src/components/GradientButton'
import { HomeTabs, type HomeTabsParamList } from '../src/navigation/HomeTabs'
import { BuyScreen } from '../src/screens/BuyScreen'
import { sparkBuyBitcoinUrl } from '../src/wallet/spark'
import { ReceiveHeldByExit } from '../src/wallet/errors'

jest.mock('../src/wallet/spark', () => ({ sparkBuyBitcoinUrl: jest.fn() }))
// The tabs host Home and History, which pull the SDK and the asset pipeline. Buy's screen is the
// real one, so the tabs below reach the same button the cases above press.
jest.mock('../src/screens/HomeScreen', () => ({ HomeScreen: () => null }))
jest.mock('../src/screens/HistoryScreen', () => ({ HistoryScreen: () => null }))

async function flush(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    await Promise.resolve()
  })
}

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<BuyScreen />)
  })
  return tree
}

function texts(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType(Text).flatMap(node => {
    const children = node.props.children
    return (Array.isArray(children) ? children : [children]).filter(
      (child): child is string => typeof child === 'string',
    )
  })
}

async function press(tree: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const btn = tree.root
    .findAll(n => typeof n.props.onPress === 'function')
    .find(n => n.findAllByType(Text).some(txt => txt.props.children === label))
  if (!btn) {
    throw new Error(`button not found: ${label}`)
  }
  await ReactTestRenderer.act(async () => {
    btn.props.onPress()
  })
  await flush()
}

const originalOs = Platform.OS
function onPlatform(os: typeof Platform.OS): void {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true })
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(sparkBuyBitcoinUrl).mockResolvedValue('https://buy.moonpay/session')
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
})

afterEach(() => {
  onPlatform(originalOs)
})

test('opens the Moonpay purchase URL', async () => {
  const tree = await render()

  await press(tree, i18n.t('buy.cta'))

  expect(sparkBuyBitcoinUrl).toHaveBeenCalled()
  expect(Linking.openURL).toHaveBeenCalledWith('https://buy.moonpay/session')
})

test('shows an error when opening the URL fails', async () => {
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no browser'))

  const tree = await render()
  await press(tree, i18n.t('buy.cta'))

  expect(texts(tree).join(' ')).toContain('Could not open the purchase')
})

// The spinner says it is working, so the button keeps naming the action beside it.
test('while the purchase opens the button keeps its label beside the spinner', async () => {
  jest.mocked(sparkBuyBitcoinUrl).mockImplementationOnce(() => new Promise(() => undefined))
  const tree = await render()
  await press(tree, i18n.t('buy.cta'))

  const button = tree.root.findByType(GradientButton)
  expect(button.props.loading).toBe(true)
  expect(button.props.label).toBe(i18n.t('buy.cta'))
})

// A purchase lands at the wallet's own address, so spark.ts holds it during an exit like any receive.
test.each([
  ['exit', 'emergencyExit.receiveHeld'],
  ['unread', 'emergencyExit.receiveHeldUnread'],
] as const)('a purchase held by the exit (%s) says why and opens nothing', async (hold, key) => {
  jest.mocked(sparkBuyBitcoinUrl).mockRejectedValueOnce(new ReceiveHeldByExit(hold))
  const tree = await render()
  await press(tree, i18n.t('buy.cta'))

  expect(Linking.openURL).not.toHaveBeenCalled()
  expect(texts(tree)).toContain(i18n.t(key))
  expect(texts(tree)).not.toContain(i18n.t('buy.failed'))
})

// The iOS build leaves Buy out, as the App Store asked, and Android keeps it. The tabs are BuyScreen's
// one mount, so what they mount on each platform is the whole path to the provider's link.
describe('the way to the purchase', () => {
  const navRef = createNavigationContainerRef<HomeTabsParamList>()

  async function renderTabs(unhandled: string[]): Promise<ReactTestRenderer.ReactTestRenderer> {
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(
        <NavigationContainer ref={navRef} onUnhandledAction={action => unhandled.push(action.type)}>
          <HomeTabs />
        </NavigationContainer>,
      )
    })
    await ReactTestRenderer.act(async () => {
      navRef.navigate('Buy')
    })
    return tree
  }

  test('on iOS the tabs never mount BuyScreen, so nothing asks the SDK for the link', async () => {
    onPlatform('ios')
    const unhandled: string[] = []
    const tree = await renderTabs(unhandled)

    expect(unhandled).toEqual(['NAVIGATE'])
    expect(tree.root.findAllByType(BuyScreen)).toHaveLength(0)
    expect(texts(tree)).not.toContain(i18n.t('buy.cta'))
    expect(sparkBuyBitcoinUrl).not.toHaveBeenCalled()
    expect(Linking.openURL).not.toHaveBeenCalled()
  })

  test('on Android the Buy tab mounts BuyScreen, whose button opens the provider link', async () => {
    onPlatform('android')
    const unhandled: string[] = []
    const tree = await renderTabs(unhandled)

    expect(unhandled).toEqual([])
    expect(tree.root.findAllByType(BuyScreen)).toHaveLength(1)
    await press(tree, i18n.t('buy.cta'))
    expect(sparkBuyBitcoinUrl).toHaveBeenCalledTimes(1)
    expect(Linking.openURL).toHaveBeenCalledWith('https://buy.moonpay/session')
  })

  // Read from the sources, so a second way in added anywhere (a link from Home, a drawer row, a deep
  // link or a push route naming Buy) fails here before it ships on iOS.
  const ROOT = join(__dirname, '..')
  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap(name => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) {
        return sources(path)
      }
      return /\.(ts|tsx|js)$/.test(name) ? [path] : []
    })
  }
  const files = [...sources(join(ROOT, 'src')), join(ROOT, 'App.tsx'), join(ROOT, 'index.js')].map(path => ({
    file: relative(ROOT, path),
    text: readFileSync(path, 'utf8'),
  }))
  const naming = (pattern: RegExp): string[] =>
    files
      .filter(({ text }) => pattern.test(text))
      .map(({ file }) => file)
      .sort()

  test('BuyScreen is mounted by the tabs alone, and only BuyScreen asks for the link', () => {
    expect(files.length).toBeGreaterThan(100)
    expect(naming(/\bBuyScreen\b/)).toEqual(['src/navigation/HomeTabs.tsx', 'src/screens/BuyScreen.tsx'])
    expect(naming(/\bsparkBuyBitcoinUrl\b/)).toEqual(['src/screens/BuyScreen.tsx', 'src/wallet/spark.ts'])
    expect(naming(/\.buyBitcoin\(/)).toEqual(['src/wallet/spark.ts'])
  })

  test('no navigation, link or push route names the Buy route but the tab itself', () => {
    expect(naming(/['"`]Buy['"`]/)).toEqual(['src/navigation/HomeTabs.tsx'])
  })
})
