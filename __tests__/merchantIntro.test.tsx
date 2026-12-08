import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Platform, Text } from 'react-native'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { MerchantIntroScreen } from '../src/screens/MerchantIntroScreen'
import { exitHoldOnSigner } from '../src/wallet/exitHold'
import { onChargeModeChanged, readChargeMode } from '../src/wallet/merchantMode'

jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    ...jest.requireActual('@react-navigation/native'),
    useFocusEffect: (effect: () => void | (() => void)) => react.useEffect(effect, [effect]),
  }
})
jest.mock('../src/wallet/exitHold', () => ({ exitHoldOnSigner: jest.fn(async () => 'none') }))
jest.mock('../src/wallet/fiatDisplay', () => ({ resolveDisplayCurrency: jest.fn(async () => 'BRL') }))

type Tree = ReactTestRenderer.ReactTestRenderer
let tree: Tree | null = null

const text = (): string[] =>
  tree!.root.findAllByType(Text).flatMap(node => {
    const children = node.props.children
    return (Array.isArray(children) ? children : [children]).filter((c): c is string => typeof c === 'string')
  })

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await ReactTestRenderer.act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
  }
}

async function mount(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<MerchantIntroScreen />)
  })
  await settle()
}

const start = () =>
  tree!.root.findAll(n => typeof n.props.onPress === 'function' && n.findAllByType(Text).some(t => t.props.children === i18n.t('merchant.start')))

beforeAll(async () => {
  await i18n.changeLanguage('en-US')
})

afterAll(async () => {
  await i18n.changeLanguage('pt-BR')
})

beforeEach(async () => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.mocked(exitHoldOnSigner).mockResolvedValue('none')
  await RNFS.writeFile(
    `${RNFS.DocumentDirectoryPath}/wallets.json`,
    JSON.stringify({ active: 'w2', wallets: [{ id: 'w2', fingerprint: 'fp' }] }),
    'utf8',
  )
})

afterEach(async () => {
  await ReactTestRenderer.act(async () => tree?.unmount())
  tree = null
})

test('says what the person at the counter can and cannot do, and how to keep the phone there', async () => {
  await mount()
  expect(text()).toEqual(
    expect.arrayContaining([
      i18n.t('merchant.introCan', { currency: 'BRL' }),
      i18n.t('merchant.introCannot'),
      i18n.t('merchant.introExit'),
      i18n.t(Platform.OS === 'ios' ? 'merchant.introPinIos' : 'merchant.introPinAndroid'),
    ]),
  )
})

test('Start turns the mode on for the active wallet', async () => {
  const heard: (string | null)[] = []
  const stop = onChargeModeChanged(id => heard.push(id))
  await mount()
  await ReactTestRenderer.act(async () => {
    start()[0].props.onPress()
  })
  await settle()
  expect(heard).toEqual(['w2'])
  expect(await readChargeMode()).toMatchObject({ kind: 'on', record: { walletId: 'w2' } })
  stop()
})

// A wallet whose funds are on their way out on-chain never hands its phone to the counter.
test.each(['exit', 'unread'] as const)('an emergency exit %s keeps it off and says why', async hold => {
  jest.mocked(exitHoldOnSigner).mockResolvedValue(hold)
  await mount()
  expect(text()).toContain(i18n.t('merchant.exitHeld'))
  expect(start()).toHaveLength(0)
  expect(await readChargeMode()).toEqual({ kind: 'off' })
})
