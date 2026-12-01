import type { TurboModule } from 'react-native'
import { TurboModuleRegistry } from 'react-native'

// The codegen spec of the bridge to native/dnssec, the Rust crate that proves a BIP-353 payment record
// on the device with dnssec-prover. The JS side only carries DNS wire answers; every verdict about the
// record comes from the crate. Each call passes strings through to the crate's C interface
// (native/dnssec/include/voltz_dnssec.h) and resolves with its JSON text, so nothing here holds state.
//
// A binary built without the crate's artifacts still registers the module, and then every call
// rejects with E_UNAVAILABLE; a binary older than the module has none, so `get` answers null. Both
// mean the record is not proved.
export interface Spec extends TurboModule {
  // Replays `answers` (each wire answer in lowercase hex, joined by commas, '' for none) through a
  // fresh proof builder for <user>.user._bitcoin-payment.<domain>, and resolves with
  // {"queries":["<hex>",...],"proof":"<hex>"|null} or {"error":"<code>"}.
  step(user: string, domain: string, answers: string): Promise<string>
  // Verifies `proof` (hex) from the root trust anchors at the device clock and resolves with
  // {"record":"bitcoin:...","validFrom":n,"expires":n,"maxCacheTtl":n} or {"error":"<code>"}.
  verify(user: string, domain: string, proof: string): Promise<string>
}

export default TurboModuleRegistry.get<Spec>('NativeVoltzDnssec')
