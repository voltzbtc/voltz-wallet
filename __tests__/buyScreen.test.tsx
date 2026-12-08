import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'
import { Linking, Platform, Text } from 'react-native'
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native'
import i18n from '../src/i18n'
import { OnRampCard } from '../src/components/OnRampCard'
import { HomeTabs, type HomeTabsParamList } from '../src/navigation/HomeTabs'
import { BuyScreen } from '../src/screens/BuyScreen'
import { sparkBuyBitcoinUrl, sparkSatsfactionLink } from '../src/wallet/spark'
import { deviceCountry } from '../src/wallet/deviceLocale'
import { getSatsfactionPartnerId } from '../src/config'
import { ReceiveHeldByExit } from '../src/wallet/errors'

jest.mock('../src/wallet/spark', () => ({ sparkBuyBitcoinUrl: jest.fn(), sparkSatsfactionLink: jest.fn() }))
jest.mock('../src/wallet/deviceLocale', () => ({ deviceCountry: jest.fn(() => 'BR') }))
jest.mock('../src/config', () => ({
  ...jest.requireActual('../src/config'),
  getSatsfactionPartnerId: jest.fn(() => 'wp_test'),
}))
jest.mock('../specs/NativeVoltzBrowser')
// The tabs host Home and History, which pull the SDK and the asset pipeline. Buy's screen is the
// real one, so the tabs below reach the same cards the cases above press.
jest.mock('../src/screens/HomeScreen', () => ({ HomeScreen: () => null }))
jest.mock('../src/screens/HistoryScreen', () => ({ HistoryScreen: () => null }))

const { browserTab } = jest.requireMock('../specs/NativeVoltzBrowser') as {
  browserTab: { opened: () => string[]; rejects: (code: string) => void; reset: () => void }
}
const LINK = 'https://compra.satsfaction.app/#v=1&p=wp_test&n=spark&to=spark1x&ts=1&sig=00'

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

const names = (tree: ReactTestRenderer.ReactTestRenderer): string[] =>
  tree.root.findAllByType(OnRampCard).map(card => card.props.name)

const originalOs = Platform.OS
function onPlatform(os: typeof Platform.OS): void {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true })
}

beforeEach(() => {
  jest.clearAllMocks()
  browserTab.reset()
  onPlatform('android')
  jest.mocked(deviceCountry).mockReturnValue('BR')
  jest.mocked(getSatsfactionPartnerId).mockReturnValue('wp_test')
  jest.mocked(sparkBuyBitcoinUrl).mockResolvedValue('https://buy.moonpay/session')
  jest.mocked(sparkSatsfactionLink).mockResolvedValue(LINK)
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
})

afterEach(() => {
  jest.restoreAllMocks()
  onPlatform(originalOs)
})

describe('the providers', () => {
  test('a phone in Brazil sees Pix first, and both are listed', async () => {
    const tree = await render()
    expect(names(tree)).toEqual(['Satsfaction', 'MoonPay'])
  })

  test('a phone elsewhere sees the card first, and still sees Pix', async () => {
    jest.mocked(deviceCountry).mockReturnValue('US')
    const tree = await render()
    expect(names(tree)).toEqual(['MoonPay', 'Satsfaction'])
  })

  test('a phone that names no region orders them as elsewhere', async () => {
    jest.mocked(deviceCountry).mockReturnValue('')
    const tree = await render()
    expect(names(tree)).toEqual(['MoonPay', 'Satsfaction'])
  })

  // Satsfaction's page opens nothing before it gives the Voltz its partner id.
  test('without the partner id only the card provider is listed', async () => {
    jest.mocked(getSatsfactionPartnerId).mockReturnValue(null)
    const tree = await render()
    expect(names(tree)).toEqual(['MoonPay'])
    expect(texts(tree).join(' ')).not.toContain('Satsfaction')
    expect(texts(tree).join(' ')).not.toMatch(/(?<![a-z])pix/i)
  })

  // The line is on screen before the tap that leaves the app: who sells, and whose support answers.
  // Satsfaction's line names its support; that it fits the card's two lines was measured in Figma, not here.
  test('each card says the purchase and its support are the provider\'s', async () => {
    const tree = await render()
    expect(texts(tree)).toContain(
      i18n.t('buy.leavingAt', { provider: 'Satsfaction', support: 'suporte@satsfaction.app' }),
    )
    expect(texts(tree)).toContain(i18n.t('buy.leaving', { provider: 'MoonPay' }))
    expect(texts(tree).join(' ')).toContain('suporte@satsfaction.app')
    expect(texts(tree).filter(line => line.includes('suporte@'))).toHaveLength(1)
    expect(texts(tree)).toContain(i18n.t('buy.methodPix'))
    expect(texts(tree)).toContain(i18n.t('buy.methodCard'))
  })
})

test('the card provider opens its purchase URL in the browser', async () => {
  const tree = await render()

  await press(tree, 'MoonPay')

  expect(sparkBuyBitcoinUrl).toHaveBeenCalled()
  expect(Linking.openURL).toHaveBeenCalledWith('https://buy.moonpay/session')
  expect(sparkSatsfactionLink).not.toHaveBeenCalled()
  expect(browserTab.opened()).toEqual([])
})

// No asset in the link, so the page offers what Satsfaction sells right now, and the page's language
// follows the app's.
test('Satsfaction opens the signed link in a Custom Tab', async () => {
  const tree = await render()

  await press(tree, 'Satsfaction')

  expect(sparkSatsfactionLink).toHaveBeenCalledWith(undefined, 'en')
  expect(browserTab.opened()).toEqual([LINK])
  expect(Linking.openURL).not.toHaveBeenCalled()
  expect(sparkBuyBitcoinUrl).not.toHaveBeenCalled()
})

test.each([
  ['the link cannot be signed', () => jest.mocked(sparkSatsfactionLink).mockRejectedValueOnce(new Error('spark not connected'))],
  ['no browser opens it', () => browserTab.rejects('E_NO_BROWSER')],
])('says so when %s', async (_name, fail) => {
  fail()
  const tree = await render()
  await press(tree, 'Satsfaction')

  expect(texts(tree)).toContain(i18n.t('buy.failed'))
})

test('shows an error when opening the URL fails', async () => {
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no browser'))

  const tree = await render()
  await press(tree, 'MoonPay')

  expect(texts(tree).join(' ')).toContain('Could not open the purchase')
})

// While one page opens, the card being opened is busy and the other takes no press.
test('while one page opens the other card takes no press', async () => {
  jest.mocked(sparkSatsfactionLink).mockImplementationOnce(() => new Promise(() => undefined))
  const tree = await render()
  await press(tree, 'Satsfaction')

  const cards = tree.root.findAllByType(OnRampCard)
  expect(cards.map(card => [card.props.name, card.props.busy, card.props.disabled])).toEqual([
    ['Satsfaction', true, false],
    ['MoonPay', false, true],
  ])
  await press(tree, 'MoonPay')
  expect(sparkBuyBitcoinUrl).not.toHaveBeenCalled()
})

// A purchase lands at the wallet's own address, so spark.ts holds it during an exit like any receive.
describe.each([
  ['MoonPay', () => jest.mocked(sparkBuyBitcoinUrl)],
  ['Satsfaction', () => jest.mocked(sparkSatsfactionLink)],
] as const)('%s', (provider, source) => {
  test.each([
    ['exit', 'emergencyExit.receiveHeld'],
    ['unread', 'emergencyExit.receiveHeldUnread'],
  ] as const)('held by the exit (%s) says why and opens nothing', async (hold, key) => {
    source().mockRejectedValueOnce(new ReceiveHeldByExit(hold))
    const tree = await render()
    await press(tree, provider)

    expect(Linking.openURL).not.toHaveBeenCalled()
    expect(browserTab.opened()).toEqual([])
    expect(texts(tree)).toContain(i18n.t(key))
    expect(texts(tree)).not.toContain(i18n.t('buy.failed'))
  })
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
    expect(texts(tree)).not.toContain('MoonPay')
    expect(texts(tree)).not.toContain('Satsfaction')
    expect(sparkBuyBitcoinUrl).not.toHaveBeenCalled()
    expect(sparkSatsfactionLink).not.toHaveBeenCalled()
    expect(Linking.openURL).not.toHaveBeenCalled()
    expect(browserTab.opened()).toEqual([])
  })

  test('on Android the Buy tab mounts BuyScreen, whose cards open the providers', async () => {
    onPlatform('android')
    const unhandled: string[] = []
    const tree = await renderTabs(unhandled)

    expect(unhandled).toEqual([])
    expect(tree.root.findAllByType(BuyScreen)).toHaveLength(1)
    await press(tree, 'MoonPay')
    expect(sparkBuyBitcoinUrl).toHaveBeenCalledTimes(1)
    expect(Linking.openURL).toHaveBeenCalledWith('https://buy.moonpay/session')
    await press(tree, 'Satsfaction')
    expect(sparkSatsfactionLink).toHaveBeenCalledTimes(1)
    expect(browserTab.opened()).toEqual([LINK])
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
    expect(naming(/\bsparkSatsfactionLink\b/)).toEqual(['src/screens/BuyScreen.tsx', 'src/wallet/spark.ts'])
    expect(naming(/\bopenInTab\b/)).toEqual(['src/screens/BuyScreen.tsx', 'src/wallet/browserTab.ts'])
    expect(naming(/NativeVoltzBrowser/)).toEqual(['src/wallet/browserTab.ts'])
    expect(naming(/\.buyBitcoin\(/)).toEqual(['src/wallet/spark.ts'])
  })

  test('no navigation, link or push route names the Buy route but the tab itself', () => {
    expect(naming(/['"`]Buy['"`]/)).toEqual(['src/navigation/HomeTabs.tsx'])
  })
})
