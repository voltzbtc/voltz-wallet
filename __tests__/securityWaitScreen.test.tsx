import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { ScrollView, StyleSheet, Text } from 'react-native'
import { NavigationContext } from '@react-navigation/native'
import i18n from '../src/i18n'
import { GuardUnreadable, SecurityWait } from '../src/screens/SecurityWait'
import { ErrorBox } from '../src/components/ErrorBox'
import { GradientButton } from '../src/components/GradientButton'
import { space } from '../src/theme'
import { WAIT_MS, WINDOW_MS, readWait, startWait } from '../src/wallet/securityWait'
import { installKeychainStore } from './support/keychainStore'

// The read that finds a wait past its window removes the record, so every read after it says only that
// none runs. The note that the last wait closed stays on screen until something else happens.

const device: { advance(ms: number): void; reboot(afterMs?: number): void } =
  jest.requireMock('../specs/NativeVoltzPrivacy').device

let focus: () => void = () => undefined
const navigation = {
  addListener: (event: string, callback: () => void) => {
    if (event === 'focus') {
      focus = callback
    }
    return () => undefined
  },
}

let store: ReturnType<typeof installKeychainStore>

beforeEach(async () => {
  store = installKeychainStore()
  await i18n.changeLanguage('en-US')
})

afterAll(async () => {
  await i18n.changeLanguage('pt-BR')
})

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await ReactTestRenderer.act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
  }
}

const texts = (tree: ReactTestRenderer.ReactTestRenderer): string[] =>
  tree.root.findAllByType(Text).flatMap(node => (typeof node.props.children === 'string' ? [node.props.children] : []))

test('the note that the last wait closed survives the reads after it', async () => {
  await startWait()
  device.advance(WAIT_MS + WINDOW_MS)
  const wait = await readWait()
  expect(wait).toEqual({ phase: 'none', expired: true })

  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <NavigationContext.Provider value={navigation as never}>
        <SecurityWait purpose="words" wait={wait} onOpen={jest.fn()} onUnreadable={jest.fn()} />
      </NavigationContext.Provider>,
    )
  })
  await settle()
  expect(texts(tree)).toContain(i18n.t('securityWait.expired'))

  await ReactTestRenderer.act(async () => {
    focus()
  })
  await settle()
  expect(await readWait()).toEqual({ phase: 'none', expired: false })
  expect(texts(tree)).toContain(i18n.t('securityWait.expired'))
  expect(texts(tree)).toContain(i18n.t('securityWait.start'))
})

// The phone restarted in the middle of the wait and stayed off past its window, so the record is thrown
// away by the wall clock. The wait never ran, and the screen does not say it closed.
test('a wait thrown away across a restart shows no note that it closed', async () => {
  const wall = Date.now()
  await startWait()
  device.advance(20 * 60_000)
  device.reboot(60_000)
  const now = jest.spyOn(Date, 'now').mockReturnValue(wall + 3 * 60 * 60_000)
  const wait = await readWait()
  expect(wait).toEqual({ phase: 'none', expired: false, discarded: true })

  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <NavigationContext.Provider value={navigation as never}>
        <SecurityWait purpose="words" wait={wait} onOpen={jest.fn()} onUnreadable={jest.fn()} />
      </NavigationContext.Provider>,
    )
  })
  await settle()
  expect(texts(tree)).toContain(i18n.t('securityWait.wordsTitle'))
  expect(texts(tree)).not.toContain(i18n.t('securityWait.expired'))
  now.mockRestore()
})

// At the largest text the start button is at the end of the scroll, so the wait that runs after it would
// open with its time above the edge if it took over the same scroll.
test('the running wait opens at its top, not where the start was left', async () => {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <NavigationContext.Provider value={navigation as never}>
        <SecurityWait purpose="words" wait={{ phase: 'none', expired: false }} onOpen={jest.fn()} onUnreadable={jest.fn()} />
      </NavigationContext.Provider>,
    )
  })
  const start = tree.root.findByType(ScrollView).instance
  await ReactTestRenderer.act(async () => {
    tree.root.findByType(GradientButton).props.onPress()
  })
  await settle()
  expect((await readWait()).phase).toBe('running')
  expect(texts(tree)).not.toContain(i18n.t('securityWait.start'))
  expect(tree.root.findByType(ScrollView).instance).not.toBe(start)
})

// The spacing of the Figma frames in "Security · words and biometrics": S8 puts the retry 12 + 16 below
// the error, as the recovery phrase's own read failure does, and S9 puts it the stack's gap below.
describe('spacing', () => {
  const margin = (node: ReactTestRenderer.ReactTestInstance, side: 'marginTop' | 'marginBottom') =>
    (StyleSheet.flatten(node.props.style) as Record<string, unknown> | undefined)?.[side]

  test('S8 sets the retry a large step below the error', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<GuardUnreadable message="unreadable" onRetry={jest.fn()} />)
    })
    expect(margin(tree.root.findByType(ErrorBox), 'marginBottom')).toBe(space.md)
    expect(margin(tree.root.findByType(GradientButton).parent!, 'marginTop')).toBe(space.lg)
  })

  test("S9 leaves the space between the error and the button to the stack's gap", async () => {
    store.fail('com.voltz.wallet.guard.wait', 'set')
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(
        <NavigationContext.Provider value={navigation as never}>
          <SecurityWait
            purpose="words"
            wait={{ phase: 'none', expired: false }}
            onOpen={jest.fn()}
            onUnreadable={jest.fn()}
          />
        </NavigationContext.Provider>,
      )
    })
    await ReactTestRenderer.act(async () => {
      tree.root.findByType(GradientButton).props.onPress()
    })
    await settle()
    const error = tree.root.findByType(ErrorBox)
    expect(error.props.message).toBe(i18n.t('securityWait.writeFailed'))
    expect(margin(error, 'marginBottom')).toBeUndefined()
    jest.restoreAllMocks()
  })
})

// While street protection is on, or its setting cannot be read, the wait runs 24 hours and every line
// that names its length says so; with the protection off it says one hour (frame A13).
describe('the length the screen names', () => {
  const STREET = 'com.voltz.wallet.street'

  async function shown(purpose: 'words' | 'biometric', wait = { phase: 'none', expired: false } as const) {
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(
        <NavigationContext.Provider value={navigation as never}>
          <SecurityWait purpose={purpose} wait={wait} onOpen={jest.fn()} onUnreadable={jest.fn()} />
        </NavigationContext.Provider>,
      )
    })
    await settle()
    return texts(tree)
  }

  test('one hour while the protection is off', async () => {
    const lines = await shown('words')
    expect(lines).toContain(i18n.t('securityWait.wordsTitle'))
    expect(lines).toContain(i18n.t('securityWait.start'))
    expect(lines).not.toContain(i18n.t('securityWait.wordsTitleDay'))
  })

  test('24 hours while the protection is on, for the words and for biometrics', async () => {
    store.entries.set(STREET, JSON.stringify({ v: 1, l: { c: 'USD', a: 100 } }))
    const words = await shown('words')
    expect(words).toContain(i18n.t('securityWait.wordsTitleDay'))
    expect(words).toContain(i18n.t('securityWait.wordsBodyDay'))
    expect(words).toContain(i18n.t('securityWait.startDay'))
    const biometric = await shown('biometric')
    expect(biometric).toContain(i18n.t('securityWait.biometricTitleDay'))
    expect(biometric).toContain(i18n.t('securityWait.biometricBodyDay'))
  })

  test('24 hours while the setting cannot be read, and the running wait says the day', async () => {
    store.entries.set(STREET, '{"v":1,')
    const running = await shown('words', { phase: 'running', leftMs: 23 * 60 * 60_000, restarted: false } as never)
    expect(running).toContain(i18n.t('securityWait.runningBodyDay'))
    expect(running.some(line => line.startsWith('Your recovery phrase opens '))).toBe(true)
  })
})
