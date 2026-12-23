import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Platform, Text } from 'react-native'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { MerchantIntroScreen } from '../src/screens/MerchantIntroScreen'
import { ErrorBox } from '../src/components/ErrorBox'
import { Field } from '../src/components/Field'
import { FooterAnswer } from '../src/components/Screen'
import { Toggle } from '../src/components/Toggle'
import { exitHoldOnSigner } from '../src/wallet/exitHold'
import { onChargeModeChanged, readChargeMode } from '../src/wallet/merchantMode'
import { counterHasReceipts } from '../src/wallet/receiptOut'
import * as settings from '../src/wallet/settings'

// `mockFocus.again()` stands for the screen gaining focus once more.
const mockFocus = { again: () => undefined as void }
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    ...jest.requireActual('@react-navigation/native'),
    useFocusEffect: (effect: () => void | (() => void)) => {
      const [focus, setFocus] = react.useState(0)
      mockFocus.again = () => setFocus((n: number) => n + 1)
      react.useEffect(effect, [effect, focus])
    },
  }
})
jest.mock('../src/wallet/exitHold', () => ({ exitHoldOnSigner: jest.fn(async () => 'none') }))
jest.mock('../src/wallet/receiptOut', () => ({
  ...jest.requireActual('../src/wallet/receiptOut'),
  counterHasReceipts: jest.fn(() => true),
}))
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

test('a start that cannot be written says so above Start, and Start goes again', async () => {
  await mount()
  const write = jest.spyOn(RNFS, 'writeFile').mockRejectedValue(new Error('ENOSPC'))
  try {
    await ReactTestRenderer.act(async () => {
      start()[0].props.onPress()
    })
    await settle()
  } finally {
    write.mockRestore()
  }
  const refusal = (node: ReactTestRenderer.ReactTestInstance) =>
    node.type === Text && node.props.children === i18n.t('merchant.startFailed')
  expect(tree!.root.findAll(refusal)).toHaveLength(1)
  expect(tree!.root.findByType(FooterAnswer).findAll(refusal)).toHaveLength(1)
  expect(start().length).toBeGreaterThan(0)
})

// A wallet whose funds are on their way out on-chain never hands its phone to the counter.
test('an emergency exit under way keeps it off and says why', async () => {
  jest.mocked(exitHoldOnSigner).mockResolvedValue('exit')
  await mount()
  expect(text()).toContain(i18n.t('merchant.exitHeld'))
  expect(text()).not.toContain(i18n.t('merchant.exitUnknown'))
  expect(start()).toHaveLength(0)
  expect(await readChargeMode()).toEqual({ kind: 'off' })
})

// A plan that could not be read may be an exit or nothing, so the start stays off and the notice
// says only that the wallet could not be checked.
test.each([
  ['an unread plan', () => jest.mocked(exitHoldOnSigner).mockResolvedValue('unread')],
  ['a read that throws', () => jest.mocked(exitHoldOnSigner).mockRejectedValue(new Error('EIO'))],
])('%s keeps it off without speaking of an exit', async (_name, arrange) => {
  arrange()
  await mount()
  expect(text()).toContain(i18n.t('merchant.exitUnknown'))
  expect(text()).not.toContain(i18n.t('merchant.exitHeld'))
  expect(start()).toHaveLength(0)
  expect(await readChargeMode()).toEqual({ kind: 'off' })
})

test('the next focus reads the exit again', async () => {
  jest.mocked(exitHoldOnSigner).mockResolvedValue('unread')
  await mount()
  expect(text()).toContain(i18n.t('merchant.exitUnknown'))
  jest.mocked(exitHoldOnSigner).mockResolvedValue('none')
  await ReactTestRenderer.act(async () => mockFocus.again())
  await settle()
  expect(text()).not.toContain(i18n.t('merchant.exitUnknown'))
  expect(start()[0].props.disabled).toBeFalsy()
})

// The refusal at the press names no cause, so the notice comes from a read of its own.
test('a start refused on an unread plan says it could not check, not that an exit is under way', async () => {
  jest.mocked(exitHoldOnSigner).mockResolvedValueOnce('none').mockResolvedValue('unread')
  await mount()
  await ReactTestRenderer.act(async () => {
    start()[0].props.onPress()
  })
  await settle()
  expect(text()).toContain(i18n.t('merchant.exitUnknown'))
  expect(text()).not.toContain(i18n.t('merchant.exitHeld'))
  expect(await readChargeMode()).toEqual({ kind: 'off' })
})

// The one place the owner says what a receipt at the counter may do, before the phone is handed over.
describe('the Receipts card', () => {
  const NOT_SAVED = (): string => i18n.t('street.writeFailed')
  const field = () => tree!.root.findByType(Field)
  const toggle = () => tree!.root.findByType(Toggle)
  const type = (name: string) => ReactTestRenderer.act(async () => field().props.onChangeText(name))
  const flip = async (on: boolean) => {
    await ReactTestRenderer.act(async () => {
      toggle().props.onValueChange(on)
    })
    await settle()
  }
  const pressStart = async () => {
    await ReactTestRenderer.act(async () => {
      start()[0].props.onPress()
    })
    await settle()
  }

  afterEach(() => jest.restoreAllMocks())

  test('starts with no name and the phone’s screens shut, and says what they show on this phone', async () => {
    await mount()
    expect(field().props).toMatchObject({ value: '', label: i18n.t('merchant.shopName'), maxLength: settings.SHOP_NAME_MAX })
    expect(toggle().props.value).toBe(false)
    const [here, there] =
      Platform.OS === 'ios'
        ? ['merchant.phoneScreensIos', 'merchant.phoneScreensAndroid']
        : ['merchant.phoneScreensAndroid', 'merchant.phoneScreensIos']
    expect(text()).toContain(i18n.t(here!))
    expect(text()).not.toContain(i18n.t(there!))
  })

  test('is not there on a build that cannot hand over a receipt, and Start still starts', async () => {
    jest.mocked(counterHasReceipts).mockReturnValue(false)
    try {
      await mount()
      expect(text()).not.toContain(i18n.t('merchant.receipts'))
      expect(tree!.root.findAllByType(Field)).toHaveLength(0)
      expect(tree!.root.findAllByType(Toggle)).toHaveLength(0)
      await ReactTestRenderer.act(async () => {
        start()[0].props.onPress()
      })
      await settle()
      expect(await readChargeMode()).toMatchObject({ kind: 'on' })
    } finally {
      jest.mocked(counterHasReceipts).mockReturnValue(true)
    }
  })

  test('opens on what this wallet keeps, and draws no switch before it is read', async () => {
    await settings.saveReceiptPrefs('w1', { shopName: 'Other wallet', phoneScreens: false })
    await settings.saveReceiptPrefs('w2', { shopName: 'Padaria 21', phoneScreens: true })
    let answer!: (prefs: settings.ReceiptPrefs) => void
    const read = jest
      .spyOn(settings, 'loadReceiptPrefs')
      .mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
    await mount()
    expect(tree!.root.findAllByType(Toggle)).toHaveLength(0)
    expect(tree!.root.findAllByType(Field)).toHaveLength(0)
    read.mockRestore()
    await ReactTestRenderer.act(async () => answer(await settings.loadReceiptPrefs('w2')))
    await settle()
    expect(field().props.value).toBe('Padaria 21')
    expect(toggle().props.value).toBe(true)
  })

  test('keeps the switch at once, and the name when its field is left', async () => {
    await mount()
    await flip(true)
    expect(await settings.loadReceiptPrefs('w2')).toEqual({ shopName: null, phoneScreens: true })
    await type('Padaria 21')
    expect((await settings.loadReceiptPrefs('w2')).shopName).toBeNull()
    await ReactTestRenderer.act(async () => field().props.onBlur())
    await settle()
    expect(await settings.loadReceiptPrefs('w2')).toEqual({ shopName: 'Padaria 21', phoneScreens: true })
    expect(await settings.loadReceiptPrefs('w1')).toEqual(settings.NO_RECEIPT_PREFS)
  })

  test('keeps a name typed and left by going back', async () => {
    await mount()
    await type('Padaria 21')
    await ReactTestRenderer.act(async () => tree?.unmount())
    tree = null
    await settle()
    expect((await settings.loadReceiptPrefs('w2')).shopName).toBe('Padaria 21')
  })

  // A switch drawn off over a file that kept it on would open those screens at the counter unseen.
  test('a switch that could not be saved goes back and says so', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await settings.saveReceiptPrefs('w2', { phoneScreens: true })
    await mount()
    jest.spyOn(settings, 'saveReceiptPrefs').mockRejectedValueOnce(new Error('ENOSPC'))
    await flip(false)
    expect(toggle().props).toMatchObject({ value: true, disabled: false })
    expect(tree!.root.findAllByType(ErrorBox).map(box => box.props.message)).toContain(NOT_SAVED())
    await flip(false)
    expect(toggle().props.value).toBe(false)
    expect(text()).not.toContain(NOT_SAVED())
    expect((await settings.loadReceiptPrefs('w2')).phoneScreens).toBe(false)
  })

  test('takes one flip at a time', async () => {
    let land!: () => void
    await mount()
    jest.spyOn(settings, 'saveReceiptPrefs').mockImplementationOnce(() => new Promise(resolve => (land = resolve)))
    await flip(true)
    expect(toggle().props).toMatchObject({ value: true, disabled: true })
    await ReactTestRenderer.act(async () => land())
    await settle()
    expect(toggle().props).toMatchObject({ value: true, disabled: false })
  })

  test('Start writes a name still being typed, and waits for it', async () => {
    await mount()
    await type('Padaria 21')
    let nameAtStart: string | null | undefined
    const stop = onChargeModeChanged(() => {
      settings.loadReceiptPrefs('w2').then(prefs => (nameAtStart = prefs.shopName))
    })
    await pressStart()
    stop()
    expect(nameAtStart).toBe('Padaria 21')
    expect(await readChargeMode()).toMatchObject({ kind: 'on' })
  })

  test('Start does not start over a flip that is not saved yet, nor over one that fails', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await settings.saveReceiptPrefs('w2', { phoneScreens: true })
    await mount()
    let refuse!: (err: Error) => void
    jest
      .spyOn(settings, 'saveReceiptPrefs')
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = reject)))
    await flip(false)
    await pressStart()
    expect(await readChargeMode()).toEqual({ kind: 'off' })
    await ReactTestRenderer.act(async () => refuse(new Error('ENOSPC')))
    await settle()
    expect(await readChargeMode()).toEqual({ kind: 'off' })
    expect(toggle().props.value).toBe(true)
    expect(text()).toContain(NOT_SAVED())
    await pressStart()
    expect(await readChargeMode()).toMatchObject({ kind: 'on' })
  })
})
