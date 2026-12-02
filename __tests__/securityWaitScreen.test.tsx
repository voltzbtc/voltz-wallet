import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Text } from 'react-native'
import { NavigationContext } from '@react-navigation/native'
import i18n from '../src/i18n'
import { SecurityWait } from '../src/screens/SecurityWait'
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

beforeEach(async () => {
  installKeychainStore()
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
