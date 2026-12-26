// The counter's receipt module with its three answers fixed: nothing pins the phone to the app, it can
// print, and the printer answers what the screen asks for. No printer is ever reached.
import { walk } from './walk'

export * from '../../src/wallet/receiptOut'

export const lockState = async () => 'none'
export const canPrint = async () => true
export const printReceiptTo = async () => walk.screen?.print ?? 'completed'
