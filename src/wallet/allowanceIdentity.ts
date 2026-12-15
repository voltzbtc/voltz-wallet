import { HDKey } from '@scure/bip32'
import { mnemonicToSeed } from 'bip39'
import { Buffer } from 'buffer'

// Spark derives an account's identity key at m/8797555'/<account>'/0' from the BIP39 seed, words and
// passphrase together. The main connection is account 1 on mainnet, and authorized charges run on
// account 2. withAccountNumber resolves to nothing, so the identity an instance answers with is the
// only proof of which account it opened, and the expected keys are derived here, on the device, from
// the same words that built the instance, never read from another connection.

export type AccountIdentities = { id1: string; id2: string }

function identityAt(root: HDKey, account: 1 | 2): string {
  const node = root.derive(`m/8797555'/${account}'/0'`)
  const key = node.publicKey
  node.wipePrivateData()
  if (!key) {
    throw new Error('account identity: no public key')
  }
  return Buffer.from(key).toString('hex')
}

// Compressed public keys in lowercase hex, as the SDK's getInfo().identityPubkey writes them.
export async function accountIdentities(
  mnemonic: string,
  passphrase: string | undefined,
): Promise<AccountIdentities> {
  const seed = await mnemonicToSeed(mnemonic, passphrase)
  const root = HDKey.fromMasterSeed(seed)
  seed.fill(0)
  try {
    return { id1: identityAt(root, 1), id2: identityAt(root, 2) }
  } finally {
    root.wipePrivateData()
  }
}

// An instance counts as account 2 only when it answers id2 and id2 is not also id1. Any other answer,
// account 1 of these words included (a builder that ignored the account number), is refused.
export function isAllowanceIdentity(identity: string, ids: AccountIdentities): boolean {
  return ids.id2 !== ids.id1 && identity.toLowerCase() === ids.id2
}
