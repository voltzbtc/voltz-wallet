// The spec and its reader as a binary runs them, with no double, so the module is what the platform
// registered: nothing on a build made before it.
interface Build {
  spec: unknown
  lockState: () => Promise<string>
  counterHasReceipts: () => boolean
}

function build(): Build {
  let loaded: Build | undefined
  jest.isolateModules(() => {
    loaded = {
      spec: require('../specs/NativeVoltzReceipt').default,
      lockState: require('../src/wallet/receiptOut').lockState,
      counterHasReceipts: require('../src/wallet/receiptOut').counterHasReceipts,
    }
  })
  return loaded!
}

afterEach(() => {
  delete require('react-native').NativeModules.NativeVoltzReceipt
})

test('a binary without the module loads, and its lock state is unknown (I7)', async () => {
  const { spec, lockState, counterHasReceipts } = build()
  expect(spec).toBeNull()
  expect(await lockState()).toBe('unknown')
  expect(counterHasReceipts()).toBe(false)
})

test('a binary with the module is read, which makes the null above an absence', async () => {
  const registered = { lockState: jest.fn(async () => 'none') }
  require('react-native').NativeModules.NativeVoltzReceipt = registered
  const { spec, lockState, counterHasReceipts } = build()
  expect(spec).toBe(registered)
  expect(await lockState()).toBe('none')
  expect(counterHasReceipts()).toBe(true)
})
