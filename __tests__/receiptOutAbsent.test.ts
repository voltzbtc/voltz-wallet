// The spec and its reader as a binary runs them, with no double, so the module is what the platform
// registered: nothing on a build made before it.
function build(): { spec: unknown; lockState: () => Promise<string> } {
  let loaded: { spec: unknown; lockState: () => Promise<string> } | undefined
  jest.isolateModules(() => {
    loaded = {
      spec: require('../specs/NativeVoltzReceipt').default,
      lockState: require('../src/wallet/receiptOut').lockState,
    }
  })
  return loaded!
}

afterEach(() => {
  delete require('react-native').NativeModules.NativeVoltzReceipt
})

test('a binary without the module loads, and its lock state is unknown (I7)', async () => {
  const { spec, lockState } = build()
  expect(spec).toBeNull()
  expect(await lockState()).toBe('unknown')
})

test('a binary with the module is read, which makes the null above an absence', async () => {
  const registered = { lockState: jest.fn(async () => 'none') }
  require('react-native').NativeModules.NativeVoltzReceipt = registered
  const { spec, lockState } = build()
  expect(spec).toBe(registered)
  expect(await lockState()).toBe('none')
})
