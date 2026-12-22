import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { Buffer } from 'buffer'
import { loadRegistry } from './walletRegistry'
import { loadWalletMeta } from './walletMeta'
import { loadWebhookState } from './webhookSecret'

// Which wallet of this phone a notice is about. A phone that notifies every wallet it registered gets a
// `ref` on every message, which the gateway derives from the secret this phone drew for that wallet, so
// the message names no key, no label and nothing the gateway did not already hold. The app derives the
// same value from the same secret and finds the wallet by it. Read only: it never draws a secret, and it
// writes nothing.

// Lowercase hex HMAC-SHA256 keyed with the secret's UTF-8 bytes, as the forget proof is (webhook.ts), over
// a statement of its own, so a reference never stands for a forget proof made with the same secret. The
// first 16 hex characters. The gateway pins the same vector (its test/pushRef.test.ts).
export const PUSH_REF_STATEMENT = 'voltz-push-ref:v1'

const REF = /^[0-9a-f]{16}$/

export function pushRef(secret: string): string {
  const mac = hmac(sha256, Buffer.from(secret, 'utf8'), Buffer.from(PUSH_REF_STATEMENT, 'utf8'))
  return Buffer.from(mac).toString('hex').slice(0, 16)
}

export function isPushRef(value: unknown): value is string {
  return typeof value === 'string' && REF.test(value)
}

// The wallet a reference names, with the name its card shows (null for one the person never named), its
// fingerprint, which tells unnamed wallets apart as the drawer does, and whether it is the open one.
export type RefWallet = { id: string; name: string | null; fingerprint: string; open: boolean }

// Resolved against the session's own list (loadRegistry), so the decoy session finds the decoy wallet and
// no other, whatever the message names. Null for a reference no listed wallet's secret gives. A read that
// throws propagates, since a guessed wallet is worse than none.
export async function walletOfRef(ref: string): Promise<RefWallet | null> {
  if (!isPushRef(ref)) {
    return null
  }
  const registry = await loadRegistry()
  for (const wallet of registry.wallets) {
    const state = await loadWebhookState(wallet.id)
    if (state && pushRef(state.secret) === ref) {
      const meta = await loadWalletMeta(wallet.fingerprint)
      return {
        id: wallet.id,
        name: meta.name?.trim() || null,
        fingerprint: wallet.fingerprint,
        open: wallet.id === registry.active,
      }
    }
  }
  return null
}
