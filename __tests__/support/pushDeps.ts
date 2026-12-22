import type { PushPaymentText, PushWebhook } from '../../src/wallet/push'

// Every notice worded and a secret drawn, which a registration needs before it signs anything.
const US = '\u001f'

export function pushText(): PushPaymentText {
  return {
    locale: 'en-US',
    titleTemplate: 'Payment received',
    bodyTemplate: 'You received {amount} sats',
    expiryTitles: ['T-month', 'T-week', 'T-lastDay', 'T-stopped', 'T-stillOff'].join(US),
    expiryBodies: ['B-month', 'B-week', 'B-lastDay', 'B-stopped', 'B-stillOff'].join(US),
    readyTitle: 'T-ready',
    readyBody: 'B-ready',
    paymentTitles: ['T-lnReceived', 'T-lnSent', 'T-lnSendFailed', 'T-onchainSent', 'T-onchainReceived'].join(US),
    paymentBodies: ['B-lnReceived', 'B-lnSent', 'B-lnSendFailed', 'B-onchainSent', 'B-onchainReceived'].join(US),
  }
}

export function pushWebhook(): PushWebhook {
  return { secret: '0123456789abcdef'.repeat(4), save: async () => undefined, forgotten: async () => undefined }
}
