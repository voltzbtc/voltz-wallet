import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Platform, StyleSheet, Text, TextInput } from 'react-native'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { MerchantIntroScreen } from '../src/screens/MerchantIntroScreen'
import { Card } from '../src/components/Card'
import { ErrorBox } from '../src/components/ErrorBox'
import { Field } from '../src/components/Field'
import { MenuRow } from '../src/components/MenuRow'
import { FooterAnswer, Screen } from '../src/components/Screen'
import { SectionLabel } from '../src/components/SectionLabel'
import { Toggle } from '../src/components/Toggle'
import { Txt } from '../src/components/Txt'
import { rhythm } from '../src/theme'
import { exitHoldOnSigner } from '../src/wallet/exitHold'
import { onChargeModeChanged, readChargeMode } from '../src/wallet/merchantMode'
import { canPickPrinter, counterHasReceipts, pickPrinter } from '../src/wallet/receiptOut'
import * as settings from '../src/wallet/settings'

const mockNavigate = jest.fn()
// `mockFocus.again()` stands for the screen gaining focus once more.
const mockFocus = { again: () => undefined as void }
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    ...jest.requireActual('@react-navigation/native'),
    useNavigation: () => ({ navigate: mockNavigate }),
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
  canPickPrinter: jest.fn(() => false),
  pickPrinter: jest.fn(async () => null),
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
  mockNavigate.mockClear()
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

// The way in for the owner, before the phone is handed over. It reads alone, so nothing on this screen holds it back.
describe('the row that checks a receipt', () => {
  const row = () => tree!.root.findAllByType(MenuRow).find(node => node.props.label === i18n.t('receiptCheck.row'))!

  test.each([true, false])('is first under the Receipts label with a receipt at the counter %s, in a card of its own', async has => {
    jest.mocked(counterHasReceipts).mockReturnValue(has)
    try {
      await mount()
      const [first, settingsCard, ...more] = tree!.root
        .findAllByType(Card)
        .slice(1)
        .map(card => card.findAllByType(MenuRow).map(node => node.props.label))
      expect(first).toEqual([i18n.t('receiptCheck.row')])
      expect(settingsCard !== undefined).toBe(has)
      expect(more).toHaveLength(0)
      const shown = text()
      expect(shown.indexOf(i18n.t('receiptCheck.row'))).toBe(shown.indexOf(i18n.t('merchant.receipts')) + 1)
      expect(row().props).toMatchObject({ icon: 'scan', divider: false })
    } finally {
      jest.mocked(counterHasReceipts).mockReturnValue(true)
    }
  })

  test.each(['none', 'exit', 'unread'] as const)('opens the camera for a receipt alone, with the exit read as %s', async hold => {
    jest.mocked(exitHoldOnSigner).mockResolvedValue(hold)
    await mount()
    await ReactTestRenderer.act(async () => row().props.onPress())
    expect(mockNavigate.mock.calls).toEqual([['Scan', { mode: 'receipt' }]])
    expect(await readChargeMode()).toEqual({ kind: 'off' })
  })
})

// The one place the owner says what a receipt at the counter may do, before the phone is handed over.
describe('the Receipts card', () => {
  const NOT_SAVED = (): string => i18n.t('street.writeFailed')
  const NAME = 'Padaria e Confeitaria Vinte e Um'
  const LINE = 'Rua das Laranjeiras, 2100, loja 21, (21) 2121-2121'
  const LINE_KEY = 'merchant.shopLine'
  const field = (key = 'merchant.shopName') =>
    tree!.root.findAllByType(Field).find(node => node.props.label === i18n.t(key))!
  const input = (key?: string) => field(key).findByType(TextInput)
  const toggle = () => tree!.root.findByType(Toggle)
  const type = (typed: string, key?: string) => ReactTestRenderer.act(async () => field(key).props.onChangeText(typed))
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

  test('stands a section under what comes before it', async () => {
    await mount()
    const label = tree!.root.findAllByType(SectionLabel).find(node => node.props.children === i18n.t('merchant.receipts'))!
    expect(StyleSheet.flatten(label.props.style)).toMatchObject({
      marginTop: rhythm.section,
      marginBottom: rhythm.sectionLabelToList,
    })
  })

  test('starts with no name or line and the phone’s screens shut, and says what they show on this phone', async () => {
    await mount()
    const optional = i18n.t('merchant.shopNameOptional')
    expect(tree!.root.findAllByType(Field).map(({ props }) => [props.label, props.value, props.placeholder, props.maxLength])).toEqual([
      [i18n.t('merchant.shopName'), '', optional, settings.SHOP_NAME_MAX],
      [i18n.t('merchant.shopLine'), '', optional, settings.SHOP_LINE_MAX],
    ])
    expect(toggle().props.value).toBe(false)
    const [here, there] =
      Platform.OS === 'ios'
        ? ['merchant.phoneScreensIos', 'merchant.phoneScreensAndroid']
        : ['merchant.phoneScreensAndroid', 'merchant.phoneScreensIos']
    expect(text()).toContain(i18n.t(here!))
    expect(text()).not.toContain(i18n.t(there!))
  })

  test('its title and its switch keep their words whole at any text size', async () => {
    await mount()
    for (const key of ['merchant.receipts', 'merchant.phoneScreens']) {
      const [line] = tree!.root.findAllByType(Txt).filter(node => node.props.children === i18n.t(key))
      expect(line!.props).toMatchObject({ wholeWords: true, unspacedWraps: true })
    }
  })

  // Both are printed for the customer as typed, and are longer than their line on most phones.
  test('the shop’s name and line are never corrected, and each is drawn by its field alone', async () => {
    await settings.saveReceiptPrefs('w2', { shopName: NAME, shopLine: LINE })
    await mount()
    expect(input().props).toMatchObject({ value: NAME, autoCorrect: false })
    expect(input(LINE_KEY).props).toMatchObject({ value: LINE, autoCorrect: false })
    expect(text()).not.toContain(NAME)
    expect(text()).not.toContain(LINE)
  })

  // Android scrolls the line to the caret, and leaves both where the name was typed to.
  describe('a name longer than its line', () => {
    const START = { start: 0, end: 0 }
    const fires = (event: 'onFocus' | 'onSelectionChange' | 'onBlur', key?: string) =>
      ReactTestRenderer.act(async () => input(key).props[event]({ nativeEvent: { selection: { start: 7, end: 7 } } }))

    beforeEach(() => settings.saveReceiptPrefs('w2', { shopName: NAME, shopLine: LINE }))

    test('is held by itself, and so is the line under it', async () => {
      jest.replaceProperty(Platform, 'OS', 'android')
      await mount()
      await fires('onFocus', LINE_KEY)
      expect([input().props.selection, input(LINE_KEY).props.selection]).toEqual([START, undefined])
      await fires('onBlur', LINE_KEY)
      await fires('onFocus')
      expect([input().props.selection, input(LINE_KEY).props.selection]).toEqual([undefined, START])
    })

    test('shows its start on Android at rest, and leaves the caret to the touch while in use', async () => {
      jest.replaceProperty(Platform, 'OS', 'android')
      await mount()
      expect(input().props.selection).toEqual(START)
      await fires('onFocus')
      expect(input().props.selection).toBeUndefined()
      await fires('onSelectionChange')
      expect(input().props.selection).toBeUndefined()
      await fires('onBlur')
      expect(input().props.selection).toEqual(START)
    })

    test('lets go of the caret at the touch’s own report of it, which Android sends before the focus', async () => {
      jest.replaceProperty(Platform, 'OS', 'android')
      await mount()
      await fires('onSelectionChange')
      expect(input().props.selection).toBeUndefined()
    })

    test('is left to iOS, which shows its start by itself', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios')
      await mount()
      expect(input().props.selection).toBeUndefined()
      await fires('onFocus')
      await fires('onBlur')
      expect(input().props.selection).toBeUndefined()
    })
  })

  test('is not there on a build that cannot hand over a receipt, and Start still starts and writes none of it', async () => {
    jest.mocked(counterHasReceipts).mockReturnValue(false)
    const kept = { ...settings.NO_RECEIPT_PREFS, shopName: 'Padaria 21', phoneScreens: true }
    await settings.saveReceiptPrefs('w2', kept)
    const saved = jest.spyOn(settings, 'saveReceiptPrefs')
    try {
      await mount()
      expect(tree!.root.findByType(Screen).props.keyboard).toBe(false)
      expect(text()).not.toContain(i18n.t('merchant.phoneScreens'))
      expect(tree!.root.findAllByType(Field)).toHaveLength(0)
      expect(tree!.root.findAllByType(Toggle)).toHaveLength(0)
      await ReactTestRenderer.act(async () => {
        start()[0].props.onPress()
      })
      await settle()
      expect(await readChargeMode()).toMatchObject({ kind: 'on' })
      expect(saved).not.toHaveBeenCalled()
      expect(await settings.loadReceiptPrefs('w2')).toEqual(kept)
    } finally {
      jest.mocked(counterHasReceipts).mockReturnValue(true)
    }
  })

  test('opens on what this wallet keeps, and draws no switch before it is read', async () => {
    await settings.saveReceiptPrefs('w1', { shopName: 'Other wallet', shopLine: 'Other line', phoneScreens: false })
    await settings.saveReceiptPrefs('w2', { shopName: 'Padaria 21', shopLine: LINE, phoneScreens: true })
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
    expect(field(LINE_KEY).props.value).toBe(LINE)
    expect(toggle().props.value).toBe(true)
  })

  test('draws no switch over a file the platform refuses to read, which may hold it on', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await settings.saveReceiptPrefs('w2', { phoneScreens: true })
    const readFile = RNFS.readFile
    jest
      .spyOn(RNFS, 'readFile')
      .mockImplementation((path: string, ...rest: unknown[]) =>
        path.includes('settings') ? Promise.reject(new Error('refused')) : readFile(path, ...(rest as [])),
      )
    await mount()
    expect(tree!.root.findAllByType(Toggle)).toHaveLength(0)
    expect(tree!.root.findAllByType(Field)).toHaveLength(0)
  })

  test('keeps the switch at once, and the name when its field is left', async () => {
    await mount()
    await flip(true)
    expect(await settings.loadReceiptPrefs('w2')).toEqual({ ...settings.NO_RECEIPT_PREFS, phoneScreens: true })
    await type('Padaria 21')
    expect((await settings.loadReceiptPrefs('w2')).shopName).toBeNull()
    await ReactTestRenderer.act(async () => field().props.onBlur())
    await settle()
    expect(await settings.loadReceiptPrefs('w2')).toEqual({
      ...settings.NO_RECEIPT_PREFS,
      shopName: 'Padaria 21',
      phoneScreens: true,
    })
    expect(await settings.loadReceiptPrefs('w1')).toEqual(settings.NO_RECEIPT_PREFS)
  })

  test('keeps the line when its field is left, and the name as it was', async () => {
    await settings.saveReceiptPrefs('w2', { shopName: 'Padaria 21' })
    await mount()
    await type(LINE, LINE_KEY)
    expect((await settings.loadReceiptPrefs('w2')).shopLine).toBeNull()
    const saved = jest.spyOn(settings, 'saveReceiptPrefs')
    await ReactTestRenderer.act(async () => field(LINE_KEY).props.onBlur())
    await settle()
    expect(saved.mock.calls).toEqual([['w2', { shopLine: LINE }]])
    expect(await settings.loadReceiptPrefs('w2')).toMatchObject({ shopName: 'Padaria 21', shopLine: LINE })
    await ReactTestRenderer.act(async () => field(LINE_KEY).props.onBlur())
    expect(saved).toHaveBeenCalledTimes(1)
    await type('', LINE_KEY)
    await ReactTestRenderer.act(async () => field(LINE_KEY).props.onBlur())
    await settle()
    expect(await settings.loadReceiptPrefs('w2')).toMatchObject({ shopName: 'Padaria 21', shopLine: null })
  })

  test('keeps a name and a line typed and left by going back', async () => {
    await mount()
    await type('Padaria 21')
    await type(LINE, LINE_KEY)
    await ReactTestRenderer.act(async () => tree?.unmount())
    tree = null
    await settle()
    expect(await settings.loadReceiptPrefs('w2')).toMatchObject({ shopName: 'Padaria 21', shopLine: LINE })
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

  test('a start that fails after a refused setting says both', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await mount()
    jest.spyOn(settings, 'saveReceiptPrefs').mockRejectedValueOnce(new Error('ENOSPC'))
    await flip(true)
    const write = jest.spyOn(RNFS, 'writeFile').mockRejectedValue(new Error('ENOSPC'))
    try {
      await ReactTestRenderer.act(async () => {
        start()[0].props.onPress()
      })
      await settle()
    } finally {
      write.mockRestore()
    }
    const said = tree!.root.findByType(FooterAnswer).findAllByType(ErrorBox).map(box => box.props.message)
    expect(said).toEqual([NOT_SAVED(), i18n.t('merchant.startFailed')])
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

  test('Start writes a name and a line still being typed, and waits for them', async () => {
    await mount()
    await type('Padaria 21')
    await type(LINE, LINE_KEY)
    let atStart: settings.ReceiptPrefs | undefined
    const stop = onChargeModeChanged(() => {
      settings.loadReceiptPrefs('w2').then(prefs => (atStart = prefs))
    })
    await pressStart()
    stop()
    expect(atStart).toMatchObject({ shopName: 'Padaria 21', shopLine: LINE })
    expect(await readChargeMode()).toMatchObject({ kind: 'on' })
  })

  // The card is out of view at the largest text sizes when Start is pressed.
  test.each([
    ['name', 'merchant.shopName'],
    ['line', LINE_KEY],
  ])('a %s that cannot be written holds Start and says so over it, with an exit under way too', async (_, key) => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await mount()
    await type('Padaria 21', key)
    jest.spyOn(settings, 'saveReceiptPrefs').mockRejectedValueOnce(new Error('ENOSPC'))
    await pressStart()
    expect(await readChargeMode()).toEqual({ kind: 'off' })
    const said = () => tree!.root.findByType(FooterAnswer).findAllByType(ErrorBox).map(box => box.props.message)
    expect(said()).toEqual([NOT_SAVED()])
    jest.mocked(exitHoldOnSigner).mockResolvedValue('exit')
    await ReactTestRenderer.act(async () => mockFocus.again())
    await settle()
    expect(said()).toEqual([NOT_SAVED()])
    expect(text()).toContain(i18n.t('merchant.exitHeld'))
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

  // The printer the counter prints on with no screen of the phone's, chosen here since the mode opens no list.
  describe('Printer', () => {
    const COUNTER = { url: 'ipps://counter.local.:631/ipp/print', name: 'Counter' }
    const OFFICE = { url: 'ipps://office.local.:631/ipp/print', name: 'Office' }
    const row = (key: string) => tree!.root.findAllByType(MenuRow).find(node => node.props.label === i18n.t(key))
    const press = async (key: string) => {
      await ReactTestRenderer.act(async () => {
        row(key)!.props.onPress()
      })
      await settle()
    }
    const kept = async () => (await settings.loadReceiptPrefs('w2')).printer
    const NONE = (): string => i18n.t('merchant.choosePrinter')

    beforeEach(() => {
      jest.mocked(canPickPrinter).mockReturnValue(true)
      jest.mocked(pickPrinter).mockReset().mockResolvedValue(null)
    })
    afterEach(() => jest.mocked(canPickPrinter).mockReturnValue(false))

    test('is not there on a phone that prints through its print screen alone', async () => {
      jest.mocked(canPickPrinter).mockReturnValue(false)
      await mount()
      expect(text()).toContain(i18n.t('merchant.phoneScreens'))
      expect(tree!.root.findAllByType(MenuRow).map(node => node.props.label)).toEqual([i18n.t('receiptCheck.row')])
    })

    test('is chosen from the list, named, kept for this wallet and removed', async () => {
      await mount()
      expect(row('merchant.printer')!.props.value).toBe(NONE())
      expect(row('merchant.removePrinter')).toBeUndefined()
      expect(pickPrinter).not.toHaveBeenCalled()

      jest.mocked(pickPrinter).mockResolvedValueOnce(COUNTER)
      await press('merchant.printer')
      expect(pickPrinter).toHaveBeenLastCalledWith(null)
      expect(row('merchant.printer')!.props.value).toBe('Counter')
      expect(await kept()).toEqual(COUNTER)
      expect(await settings.loadReceiptPrefs('w1')).toEqual(settings.NO_RECEIPT_PREFS)

      await press('merchant.removePrinter')
      expect(row('merchant.printer')!.props.value).toBe(NONE())
      expect(row('merchant.removePrinter')).toBeUndefined()
      expect(await kept()).toBeNull()
    })

    test('opens the list on the one it holds, and a list closed without a choice, or not opened, changes nothing', async () => {
      jest.spyOn(console, 'warn').mockImplementation(() => undefined)
      await settings.saveReceiptPrefs('w2', { printer: COUNTER })
      await mount()
      expect(row('merchant.printer')!.props.value).toBe('Counter')
      await press('merchant.printer')
      expect(pickPrinter).toHaveBeenLastCalledWith(COUNTER)
      jest.mocked(pickPrinter).mockRejectedValueOnce(new Error('E_FAILED'))
      await press('merchant.printer')
      expect(row('merchant.printer')!.props.value).toBe('Counter')
      expect(await kept()).toEqual(COUNTER)
    })

    test('names no printer and opens no list before the settings are read', async () => {
      jest.spyOn(settings, 'loadReceiptPrefs').mockImplementationOnce(() => new Promise(() => undefined))
      await mount()
      expect(row('merchant.printer')!.props.onPress).toBeUndefined()
      expect(text()).not.toContain(NONE())
    })

    // The counter prints on what the file holds, so the row never names another.
    test('one the file refused, chosen or removed, goes back and says so', async () => {
      jest.spyOn(console, 'warn').mockImplementation(() => undefined)
      await settings.saveReceiptPrefs('w2', { printer: COUNTER })
      await mount()
      const refuse = () => jest.spyOn(settings, 'saveReceiptPrefs').mockRejectedValueOnce(new Error('ENOSPC'))
      refuse()
      jest.mocked(pickPrinter).mockResolvedValueOnce(OFFICE)
      await press('merchant.printer')
      expect(row('merchant.printer')!.props).toMatchObject({ value: 'Counter', disabled: false })
      expect(text()).toContain(NOT_SAVED())
      refuse()
      await press('merchant.removePrinter')
      expect(row('merchant.printer')!.props.value).toBe('Counter')
      expect(text()).toContain(NOT_SAVED())
      expect(await kept()).toEqual(COUNTER)
    })

    test('takes one change at a time, and Start waits for it', async () => {
      await settings.saveReceiptPrefs('w2', { printer: COUNTER })
      await mount()
      let land!: () => void
      jest.spyOn(settings, 'saveReceiptPrefs').mockImplementationOnce(() => new Promise(resolve => (land = resolve)))
      await press('merchant.removePrinter')
      expect(row('merchant.printer')!.props.disabled).toBe(true)
      await pressStart()
      expect(await readChargeMode()).toEqual({ kind: 'off' })
      await ReactTestRenderer.act(async () => land())
      await settle()
      expect(await readChargeMode()).toMatchObject({ kind: 'on' })
    })

    test('one picked after the screen is gone is not kept', async () => {
      let answer!: (printer: typeof COUNTER) => void
      jest.mocked(pickPrinter).mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
      await mount()
      await press('merchant.printer')
      await ReactTestRenderer.act(async () => tree?.unmount())
      tree = null
      answer(COUNTER)
      await settle()
      expect(await kept()).toBeNull()
    })
  })
})
