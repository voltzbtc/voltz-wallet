import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Text } from 'react-native'
import i18n from '../src/i18n'
import { ChangePinFlow } from '../src/navigation/RootNavigator'
import { verifyPin } from '../src/wallet/pin'

// The keypad's check, over the comparison each case decides, with no wrong-PIN wait.
jest.mock('../src/wallet/pin', () => {
  const compare = jest.fn()
  return {
    hasPin: jest.fn(), savePin: jest.fn(), verifyPin: compare,
    enterPin: jest.fn(async (pin: string) => ((await compare(pin)) ? { ok: true } : { ok: false, waitMs: 0 })),
    pinWaitLeft: jest.fn(async () => 0),
    clearPinFailures: jest.fn(async () => undefined),
  }
})

async function flush(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    await Promise.resolve()
  })
}

async function pressDigit(tree: ReactTestRenderer.ReactTestRenderer, digit: string): Promise<void> {
  const key = tree.root
    .findAll(n => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function')
    .find(n => n.findAllByType(Text).some(t => t.props.children === digit))
  if (!key) {
    throw new Error(`keypad digit not found: ${digit}`)
  }
  await ReactTestRenderer.act(async () => {
    key.props.onPress()
  })
  await flush()
}

async function pressMany(tree: ReactTestRenderer.ReactTestRenderer, digit: string, times: number): Promise<void> {
  for (let i = 0; i < times; i++) {
    await pressDigit(tree, digit)
  }
}

function titles(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType(Text).flatMap(n => {
    const c = n.props.children
    return typeof c === 'string' ? [c] : []
  })
}

// Without distinct keys React reuses the PinScreen instance across both phases, carrying the six
// filled dots from the verified PIN into the new step and freezing input.
test('the new-PIN step starts empty and accepts a fresh PIN after verifying the current one', async () => {
  jest.mocked(verifyPin).mockResolvedValue(true)
  const onDone = jest.fn()

  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<ChangePinFlow onDone={onDone} />)
  })
  await flush()

  for (const d of ['1', '2', '3', '4', '5', '6']) {
    await pressDigit(tree, d)
  }

  expect(titles(tree)).toContain('Enter new PIN')

  // Set mode asks for the new PIN and then its confirmation, hence the two runs.
  await pressMany(tree, '9', 6)
  await pressMany(tree, '9', 6)
  expect(onDone).toHaveBeenCalledWith('999999')
})

test('changing the PIN offers no way out of a forgotten one, since the app is already open', async () => {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<ChangePinFlow onDone={() => undefined} />)
  })
  expect(tree.root.findAllByType(Text).some(node => node.props.children === i18n.t('pin.forgot'))).toBe(false)
})

// The decoy session's Change PIN is a counted attempt (wallet/pin.ts, changePinInDecoySession), refused
// while a wait runs. The new-PIN step then draws the wait as the lock's keypad does, takes no digit until
// it ends, and offers no Try again, since nothing failed to write.
test('the new-PIN step draws a wait the change was refused for, and takes digits again once it has run', async () => {
  const { PinWaitRunning } = jest.requireActual('../src/wallet/pin') as typeof import('../src/wallet/pin')
  let steady = 5_000
  jest.spyOn(performance, 'now').mockImplementation(() => steady)
  jest.useFakeTimers({ doNotFake: ['performance'] })
  try {
    jest.mocked(verifyPin).mockResolvedValue(true)
    const onDone = jest.fn(async (_pin: string): Promise<void> => {
      throw new PinWaitRunning(30_000)
    })
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<ChangePinFlow onDone={onDone} />)
    })
    await flush()
    await pressMany(tree, '1', 6)
    await pressMany(tree, '9', 6)
    await pressMany(tree, '9', 6)
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(titles(tree)).toContain(i18n.t('pin.wait', { time: '0:30' }))
    expect(titles(tree)).not.toContain(i18n.t('pin.saveFailed'))

    await pressMany(tree, '8', 12)
    expect(onDone).toHaveBeenCalledTimes(1)

    steady += 30_000
    await ReactTestRenderer.act(async () => {
      jest.advanceTimersByTime(1_000)
    })
    expect(titles(tree)).toContain('Enter new PIN')
    onDone.mockResolvedValueOnce(undefined)
    await pressMany(tree, '8', 12)
    expect(onDone).toHaveBeenLastCalledWith('888888')
  } finally {
    jest.useRealTimers()
    jest.restoreAllMocks()
  }
})
