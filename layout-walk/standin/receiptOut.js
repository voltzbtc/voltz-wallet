// The counter's receipt module with its three answers fixed: nothing pins the phone to the app, it can
// print, and the printer answers what the screen asks for. No printer is ever reached.
import { Platform } from 'react-native'
import { printReceipt as realPrintReceipt } from '../../src/wallet/receiptOut'
import { walk } from './walk'

export * from '../../src/wallet/receiptOut'

export const lockState = async () => 'none'
export const canPrint = async () => true
export const printReceiptTo = async () => walk.screen?.print ?? 'completed'
// Android prints only through its own print screen, so there a screen that names an answer gets it here.
export const printReceipt = async (...args) =>
  Platform.OS === 'android' && walk.screen?.print ? walk.screen.print : realPrintReceipt(...args)
