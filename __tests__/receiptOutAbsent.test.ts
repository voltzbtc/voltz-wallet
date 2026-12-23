// The spec and its reader as a binary runs them, with no double, so the module is what the platform
// registered: nothing on a build made before it.
type Build = Pick<
  typeof import('../src/wallet/receiptOut'),
  'counterHasReceipts' | 'lockState' | 'canMakePdf' | 'writeReceiptPdf' | 'canPrint' | 'printReceipt'
> & { spec: unknown }
function build(): Build {
  let loaded: Build | undefined
  jest.isolateModules(() => {
    loaded = { ...require('../src/wallet/receiptOut'), spec: require('../specs/NativeVoltzReceipt').default }
  })
  return loaded!
}

afterEach(() => {
  delete require('react-native').NativeModules.NativeVoltzReceipt
})

test('a binary without the module loads, its lock state is unknown, and it makes no PDF and no print', async () => {
  const { spec, counterHasReceipts, lockState, canMakePdf, writeReceiptPdf, canPrint, printReceipt } = build()
  expect(spec).toBeNull()
  expect(counterHasReceipts()).toBe(false)
  expect(await lockState()).toBe('unknown')
  expect(canMakePdf()).toBe(false)
  await expect(writeReceiptPdf('png', 'receipt.pdf')).rejects.toThrow('pdf unavailable')
  expect(await canPrint()).toBe(false)
  expect(await printReceipt('png', 'receipt.pdf')).toBe('failed')
})

test('a binary whose module only reads the lock makes neither, and says so by failing', async () => {
  require('react-native').NativeModules.NativeVoltzReceipt = { lockState: async () => 'none' }
  const { lockState, writeReceiptPdf, canPrint, printReceipt } = build()
  expect(await lockState()).toBe('none')
  await expect(writeReceiptPdf('png', 'receipt.pdf')).rejects.toThrow()
  expect(await canPrint()).toBe(false)
  expect(await printReceipt('png', 'receipt.pdf')).toBe('failed')
})

test('a binary with the module is read, which makes the null above an absence', async () => {
  const registered = { lockState: jest.fn(async () => 'none') }
  require('react-native').NativeModules.NativeVoltzReceipt = registered
  const { spec, counterHasReceipts, lockState } = build()
  expect(spec).toBe(registered)
  expect(counterHasReceipts()).toBe(true)
  expect(await lockState()).toBe('none')
})
