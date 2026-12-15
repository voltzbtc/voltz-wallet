import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import i18n from '../src/i18n'
import { ScanScreen } from '../src/screens/ScanScreen'
import { sparkClassify } from '../src/wallet/spark'
import { OTHER_ADDRESS, OTHER_INVOICE, OWN_ADDRESS, texts } from './support/allowanceScreens'

// Scan in Spark address mode (T13): only the shape of a plain Spark address goes back to the new
// authorization; a payment request or any other code says so and stays on the camera (D-e, M14).

jest.mock('../src/wallet/spark', () => ({ sparkClassify: jest.fn() }))

const mockNavigate = jest.fn()
const mockPopTo = jest.fn()
const mockReplace = jest.fn()
jest.mock('@react-navigation/native', () => ({
  useRoute: () => ({ params: { mode: 'spark' } }),
  useNavigation: () => ({ replace: mockReplace, navigate: mockNavigate, popTo: mockPopTo }),
  useFocusEffect: () => {},
  useIsFocused: () => true,
}))

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<ScanScreen />)
  })
  return tree
}

async function scan(tree: ReactTestRenderer.ReactTestRenderer, value: string): Promise<void> {
  await ReactTestRenderer.act(async () => {
    tree.root.findByType('Camera' as never).props.codeScanner.onCodeScanned([{ value }])
  })
  await ReactTestRenderer.act(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 0))
  })
}

const notSpark = () => i18n.t('scan.notSpark')

beforeEach(() => {
  jest.clearAllMocks()
})

test('the camera asks for the Spark address of whoever will charge', async () => {
  const tree = await render()
  expect(texts(tree)).toContain(i18n.t('scan.hint'))
  expect(texts(tree)).not.toContain(i18n.t('scan.instruction'))
})

test('a plain Spark address goes back to the form, and nothing is classified as a payment', async () => {
  const tree = await render()
  await scan(tree, `  ${OTHER_ADDRESS} `)
  expect(mockPopTo).toHaveBeenCalledTimes(1)
  expect(mockPopTo).toHaveBeenCalledWith('AllowanceNew', { scanned: OTHER_ADDRESS, picked: expect.any(Number) })
  expect(mockNavigate).not.toHaveBeenCalled()
  expect(mockReplace).not.toHaveBeenCalled()
  expect(sparkClassify).not.toHaveBeenCalled()
  expect(texts(tree)).not.toContain(notSpark())
})

test('an own address still goes back, since the form is what refuses it', async () => {
  const tree = await render()
  await scan(tree, OWN_ADDRESS)
  expect(mockPopTo).toHaveBeenCalledWith('AllowanceNew', { scanned: OWN_ADDRESS, picked: expect.any(Number) })
})

test.each([
  ['a Spark invoice', OTHER_INVOICE],
  ['a Lightning invoice', 'lnbc10u1pjexample'],
  ['a bitcoin address', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'],
  ['a lightning address', 'ana@usevoltz.app'],
  ['any other text', 'hello'],
])('%s says it is not a Spark address and stays on the camera', async (_label, value) => {
  const tree = await render()
  await scan(tree, value)
  expect(texts(tree)).toContain(notSpark())
  expect(mockPopTo).not.toHaveBeenCalled()
  expect(mockNavigate).not.toHaveBeenCalled()
  expect(mockReplace).not.toHaveBeenCalled()
  expect(sparkClassify).not.toHaveBeenCalled()
})

test('after a refused code the camera reads again, and an address then goes back', async () => {
  const tree = await render()
  await scan(tree, OTHER_INVOICE)
  expect(texts(tree)).toContain(notSpark())
  await scan(tree, OTHER_ADDRESS)
  expect(mockPopTo).toHaveBeenCalledWith('AllowanceNew', { scanned: OTHER_ADDRESS, picked: expect.any(Number) })
  expect(texts(tree)).not.toContain(notSpark())
})
