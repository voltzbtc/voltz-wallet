import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AppState, Linking, Text } from 'react-native'
import '../src/i18n'
import i18n from '../src/i18n'
import { StreetProtectionScreen } from '../src/screens/StreetProtectionScreen'
import { StreetLimitScreen } from '../src/screens/StreetLimitScreen'
import { GradientButton } from '../src/components/GradientButton'
import { Field } from '../src/components/Field'
import { Toggle } from '../src/components/Toggle'
import { Skeleton } from '../src/components/Skeleton'
import { ConfirmBody } from '../src/components/ConfirmSheet'
import {
  StreetNotConfirmed,
  applyPending,
  cancelPending,
  lowerLimit,
  pendingPhase,
  readStreet,
  requestOff,
  requestRaise,
  turnOn,
  type Street,
} from '../src/wallet/streetGuard'
import { getBiometryKind, isBiometricUnlockEnabled } from '../src/wallet/biometrics'
import { sparkGetFiatRates, sparkStreetSent } from '../src/wallet/spark'
import { LOOSEN_WAIT_MS } from '../src/wallet/streetLimit'
import { pastSaveGuard } from './support/saveGuard'

jest.mock('../src/wallet/streetGuard', () => {
  const actual = jest.requireActual('../src/wallet/streetGuard')
  return {
    StreetNotConfirmed: actual.StreetNotConfirmed,
    StreetRefused: actual.StreetRefused,
    StreetBiometricNeeded: actual.StreetBiometricNeeded,
    readStreet: jest.fn(),
    pendingPhase: jest.fn(),
    turnOn: jest.fn(async () => undefined),
    lowerLimit: jest.fn(async () => undefined),
    requestRaise: jest.fn(async () => undefined),
    requestOff: jest.fn(async () => undefined),
    cancelPending: jest.fn(async () => undefined),
    applyPending: jest.fn(async () => undefined),
  }
})
jest.mock('../src/wallet/biometrics', () => ({
  getBiometryKind: jest.fn(),
  isBiometricUnlockEnabled: jest.fn(),
}))
jest.mock('../src/wallet/spark', () => ({
  sparkGetFiatRates: jest.fn(),
  sparkStreetSent: jest.fn(),
  sparkListFiatCurrencies: jest.fn(async () => []),
}))
jest.mock('../src/wallet/fiatDisplay', () => ({
  resolveDisplayCurrency: jest.fn(async () => 'USD'),
}))
const mockNavigate = jest.fn()
const mockGoBack = jest.fn()
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    ...jest.requireActual('@react-navigation/native'),
    useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
    useFocusEffect: (callback: () => void | (() => void)) => react.useEffect(callback, [callback]),
  }
})

const LIMIT = { currency: 'USD', amount: 100 }
const ON: Street = { state: 'on', limit: LIMIT }
const STAMP = { boot: 'b', at: 1 }

let tree: ReactTestRenderer.ReactTestRenderer | undefined

beforeEach(async () => {
  jest.clearAllMocks()
  await i18n.changeLanguage('en-US')
  jest.mocked(readStreet).mockResolvedValue({ state: 'off' })
  jest.mocked(getBiometryKind).mockResolvedValue('face')
  jest.mocked(isBiometricUnlockEnabled).mockResolvedValue(true)
  jest.mocked(sparkGetFiatRates).mockResolvedValue({ USD: 100_000 })
  jest.mocked(sparkStreetSent).mockResolvedValue(21)
})

afterEach(() => {
  ReactTestRenderer.act(() => {
    tree?.unmount()
  })
  tree = undefined
})

afterAll(async () => {
  await i18n.changeLanguage('pt-BR')
})

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await ReactTestRenderer.act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
  }
}

async function render(screen: React.ReactElement = <StreetProtectionScreen />) {
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(screen)
  })
  await flush()
  return tree!
}

const shown = (root: ReactTestRenderer.ReactTestRenderer): string[] =>
  root.root.findAllByType(Text).flatMap(node => (typeof node.props.children === 'string' ? [node.props.children] : []))

const button = (root: ReactTestRenderer.ReactTestRenderer, label: string) =>
  root.root.findAllByType(GradientButton).find(node => node.props.label === label)

async function press(root: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const target = button(root, label)
  if (!target) {
    throw new Error(`no button: ${label}\n${shown(root).join(' | ')}`)
  }
  await ReactTestRenderer.act(async () => {
    target.props.onPress()
  })
  await flush()
}

describe('reading the setting', () => {
  it('shows a skeleton while the read is in flight, never the off state', async () => {
    jest.mocked(readStreet).mockReturnValue(new Promise(() => undefined))
    const root = await render()
    expect(root.root.findAllByType(Skeleton).length).toBeGreaterThan(0)
    expect(button(root, i18n.t('street.turnOn'))).toBeUndefined()
    expect(shown(root)).not.toContain(i18n.t('street.offTitleFace'))
  })

  it('treats a setting it cannot read as on, and offers to read again', async () => {
    jest.mocked(readStreet).mockResolvedValueOnce({ state: 'unreadable' })
    const root = await render()
    expect(shown(root)).toContain(i18n.t('street.unreadableFace'))
    expect(button(root, i18n.t('street.turnOn'))).toBeUndefined()
    await press(root, i18n.t('common.retry'))
    expect(shown(root)).toContain(i18n.t('street.offTitleFace'))
  })

  it('treats a pending change the boot clock cannot date as unreadable', async () => {
    jest.mocked(readStreet).mockResolvedValue({ ...ON, pending: { kind: 'off', requested: STAMP } })
    jest.mocked(pendingPhase).mockImplementation(() => {
      throw new Error('boot clock unreadable')
    })
    const root = await render()
    expect(shown(root)).toContain(i18n.t('street.unreadableFace'))
  })
})

describe('turning on', () => {
  it('offers the suggested limit in the display currency and turns on after the biometric', async () => {
    const root = await render()
    expect(shown(root)).toContain(i18n.t('street.offTitleFace'))
    expect(root.root.findByType(Field).props.value).toBe('100')
    expect(button(root, i18n.t('street.turnOn'))?.props.icon?.props.name).toBe('faceid')
    await press(root, i18n.t('street.turnOn'))
    expect(turnOn).toHaveBeenCalledWith({ currency: 'USD', amount: 100 }, expect.objectContaining({
      title: i18n.t('street.promptOn'),
    }))
  })

  it('leaves the field empty without rates, and takes what the person types', async () => {
    jest.mocked(sparkGetFiatRates).mockRejectedValue(new Error('offline'))
    const root = await render()
    const field = root.root.findByType(Field)
    expect(field.props.value).toBe('')
    expect(button(root, i18n.t('street.turnOn'))?.props.disabled).toBe(true)
    await ReactTestRenderer.act(async () => {
      field.props.onChangeText('50')
    })
    await press(root, i18n.t('street.turnOn'))
    expect(turnOn).toHaveBeenCalledWith({ currency: 'USD', amount: 50 }, expect.anything())
  })

  it('asks the biometric to be turned on first, and never turns on without it', async () => {
    jest.mocked(isBiometricUnlockEnabled).mockResolvedValue(false)
    const root = await render()
    expect(shown(root)).toContain(i18n.t('street.needBioTitleFace'))
    expect(button(root, i18n.t('street.turnOn'))).toBeUndefined()
    await press(root, i18n.t('street.turnOnBioFace'))
    expect(mockNavigate).toHaveBeenCalledWith('EnableBiometrics')
    expect(turnOn).not.toHaveBeenCalled()
  })

  it('counts a biometric entry it cannot read as off', async () => {
    jest.mocked(isBiometricUnlockEnabled).mockRejectedValue(new Error('keychain'))
    const root = await render()
    expect(shown(root)).toContain(i18n.t('street.needBioTitleFace'))
    expect(turnOn).not.toHaveBeenCalled()
  })

  it('sends a phone with no biometry to its settings', async () => {
    jest.mocked(getBiometryKind).mockResolvedValue(null)
    jest.mocked(isBiometricUnlockEnabled).mockResolvedValue(false)
    const root = await render()
    expect(shown(root)).toContain(i18n.t('street.noBioBody'))
    expect(button(root, i18n.t('street.openSettings'))).toBeDefined()
  })

  it('says nothing changed when the biometric does not confirm', async () => {
    jest.mocked(turnOn).mockRejectedValueOnce(new StreetNotConfirmed())
    const root = await render()
    await press(root, i18n.t('street.turnOn'))
    expect(shown(root)).toContain(i18n.t('street.notConfirmedFace'))
    expect(shown(root)).toContain(i18n.t('street.offTitleFace'))
  })

  it('says the write failed and keeps the state as read', async () => {
    jest.mocked(turnOn).mockRejectedValueOnce(new Error('keychain refused'))
    const root = await render()
    const reads = jest.mocked(readStreet).mock.calls.length
    await press(root, i18n.t('street.turnOn'))
    expect(shown(root)).toContain(i18n.t('street.writeFailed'))
    expect(jest.mocked(readStreet).mock.calls.length).toBe(reads)
  })
})

describe('while on', () => {
  beforeEach(() => {
    jest.mocked(readStreet).mockResolvedValue(ON)
  })

  it('states the sum of the window only when it is known', async () => {
    const root = await render()
    const sentence = i18n.t('street.sent', { sent: '$21.00', limit: '$100.00' })
    expect(shown(root).some(line => line.startsWith(sentence))).toBe(true)
    expect(shown(root)).toContain('$100.00')
  })

  // A send made since the last read moves the sum, so the earlier figure is gone from the caption while
  // the next one is asked, and the caption is the rules alone until it answers.
  it('drops the earlier sum as soon as it reads again, before the new sum answers', async () => {
    const root = await render()
    // React Native's Jest setup makes addEventListener a mock, so the screen's listener is in its calls.
    const listeners = jest.mocked(AppState.addEventListener).mock.calls.filter(([type]) => type === 'change')
    const back = listeners[listeners.length - 1]![1] as (state: string) => void
    const before = i18n.t('street.sent', { sent: '$21.00', limit: '$100.00' })
    expect(shown(root).some(line => line.startsWith(before))).toBe(true)

    let answer!: (amount: number) => void
    jest.mocked(sparkStreetSent).mockReturnValue(new Promise(resolve => (answer = resolve)))
    await ReactTestRenderer.act(async () => back('active'))
    await flush()
    expect(shown(root).some(line => line.startsWith(before))).toBe(false)
    expect(shown(root)).toContain(i18n.t('street.rules'))

    await ReactTestRenderer.act(async () => answer(42))
    await flush()
    const after = i18n.t('street.sent', { sent: '$42.00', limit: '$100.00' })
    expect(shown(root).some(line => line.startsWith(after))).toBe(true)
  })

  it('leaves the sum out, never a zero, when it cannot be known', async () => {
    jest.mocked(sparkStreetSent).mockResolvedValue(null)
    const root = await render()
    expect(shown(root)).toContain(i18n.t('street.rules'))
    expect(shown(root).some(line => line.includes(' of $100.00'))).toBe(false)
    jest.mocked(sparkStreetSent).mockRejectedValue(new Error('offline'))
    const again = await render()
    expect(shown(again)).toContain(i18n.t('street.rules'))
  })

  it('asks before turning off, and turning off goes through the request with its wait', async () => {
    const root = await render()
    await ReactTestRenderer.act(async () => {
      root.root.findByType(Toggle).props.onValueChange(false)
    })
    const sheet = root.root.findByType(ConfirmBody)
    expect(sheet.props.request.body).toBe(i18n.t('street.offAskBodyFace', { limit: '$100.00' }))
    expect(requestOff).not.toHaveBeenCalled()
    await ReactTestRenderer.act(async () => {
      sheet.props.request.onConfirm(false)
    })
    await flush()
    expect(requestOff).toHaveBeenCalledWith(expect.objectContaining({ title: i18n.t('street.promptOff') }))
    expect(applyPending).not.toHaveBeenCalled()
  })

  it('shows the danger notice when biometric unlock is off, with the way to turn it back on', async () => {
    jest.mocked(isBiometricUnlockEnabled).mockResolvedValue(false)
    const root = await render()
    expect(shown(root)).toContain(i18n.t('street.bioOffFace', { limit: '$100.00' }))
    await press(root, i18n.t('street.turnOnBioFace'))
    expect(mockNavigate).toHaveBeenCalledWith('EnableBiometrics')
  })
})

describe('protection on with biometric unlock gone and nothing enrolled', () => {
  it('opens the system settings, since EnableBiometrics cannot enroll anything', async () => {
    jest.mocked(readStreet).mockResolvedValue(ON)
    jest.mocked(getBiometryKind).mockResolvedValue(null)
    jest.mocked(isBiometricUnlockEnabled).mockResolvedValue(false)
    const spy = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined)
    const root = await render()
    expect(button(root, i18n.t('street.turnOnBioFace'))).toBeUndefined()
    await press(root, i18n.t('street.openSettings'))
    expect(spy).toHaveBeenCalledTimes(1)
    expect(mockNavigate).not.toHaveBeenCalled()
    spy.mockRestore()
  })
})

describe('a change that waits', () => {
  const raise = { kind: 'raise' as const, limit: { currency: 'USD', amount: 210 }, requested: STAMP }

  it('while it runs, says when it applies and only offers to cancel, which asks nothing', async () => {
    jest.mocked(readStreet).mockResolvedValue({ ...ON, pending: raise })
    jest.mocked(pendingPhase).mockReturnValue({ phase: 'running', leftMs: LOOSEN_WAIT_MS, restarted: true })
    const root = await render()
    const lines = shown(root)
    expect(lines.some(line => line.startsWith('Your new limit of $210.00 starts tomorrow at'))).toBe(true)
    expect(lines).toContain(i18n.t('street.restarted'))
    expect(button(root, i18n.t('street.applyLimit'))).toBeUndefined()
    await press(root, i18n.t('street.cancelChange'))
    expect(cancelPending).toHaveBeenCalledTimes(1)
    expect(applyPending).not.toHaveBeenCalled()
  })

  it('applies a raise only once its wait is ready, after the biometric', async () => {
    jest.mocked(readStreet).mockResolvedValue({ ...ON, pending: raise })
    jest.mocked(pendingPhase).mockReturnValue({ phase: 'ready' })
    const root = await render()
    expect(shown(root)).toContain(i18n.t('street.raiseReadyFace', { limit: '$210.00' }))
    await press(root, i18n.t('street.applyLimit'))
    expect(applyPending).toHaveBeenCalledWith(expect.objectContaining({ title: i18n.t('street.promptApply') }))
  })

  it('turns off once that wait is ready', async () => {
    jest.mocked(readStreet).mockResolvedValue({ ...ON, pending: { kind: 'off', requested: STAMP } })
    jest.mocked(pendingPhase).mockReturnValue({ phase: 'running', leftMs: 3_600_000, restarted: false })
    const waiting = await render()
    expect(shown(waiting).some(line => line.startsWith('Street protection turns off'))).toBe(true)
    expect(button(waiting, i18n.t('street.turnOff'))).toBeUndefined()
    jest.mocked(pendingPhase).mockReturnValue({ phase: 'ready' })
    const root = await render()
    expect(shown(root)).toContain(i18n.t('street.offReadyFace'))
    await press(root, i18n.t('street.turnOff'))
    expect(applyPending).toHaveBeenCalledTimes(1)
  })
})

describe('editing the limit', () => {
  beforeEach(() => {
    jest.mocked(readStreet).mockResolvedValue(ON)
  })

  async function save(text: string) {
    const root = await render(<StreetLimitScreen />)
    expect(root.root.findByType(Field).props.value).toBe('100')
    await ReactTestRenderer.act(async () => {
      root.root.findByType(Field).props.onChangeText(text)
    })
    await pastSaveGuard(() => press(root, i18n.t('street.save')))
    return root
  }

  // Save is there only for an amount other than the limit in force (I6).
  it('offers Save only for another amount, and hides it when the limit is typed back', async () => {
    const root = await render(<StreetLimitScreen />)
    expect(button(root, i18n.t('street.save'))).toBeUndefined()
    await ReactTestRenderer.act(async () => {
      root.root.findByType(Field).props.onChangeText('50')
    })
    expect(button(root, i18n.t('street.save'))).toBeDefined()
    await ReactTestRenderer.act(async () => {
      root.root.findByType(Field).props.onChangeText('100')
    })
    expect(button(root, i18n.t('street.save'))).toBeUndefined()
  })

  it('lowers at once and asks nothing', async () => {
    await save('50')
    expect(lowerLimit).toHaveBeenCalledWith({ currency: 'USD', amount: 50 })
    expect(requestRaise).not.toHaveBeenCalled()
    expect(mockGoBack).toHaveBeenCalled()
  })

  it('raises through the request, which asks the biometric and waits', async () => {
    await save('210')
    expect(requestRaise).toHaveBeenCalledWith(
      { currency: 'USD', amount: 210 },
      expect.objectContaining({ title: i18n.t('street.promptRaise') }),
    )
    expect(lowerLimit).not.toHaveBeenCalled()
  })

  it('stays and says nothing changed when the biometric does not confirm a raise', async () => {
    jest.mocked(requestRaise).mockRejectedValueOnce(new StreetNotConfirmed())
    const root = await save('210')
    expect(shown(root)).toContain(i18n.t('street.notConfirmedFace'))
    expect(mockGoBack).not.toHaveBeenCalled()
  })
})
