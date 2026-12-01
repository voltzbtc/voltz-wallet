#ifndef VOLTZ_DNSSEC_H
#define VOLTZ_DNSSEC_H

// The C interface of native/dnssec. Every function takes NUL-terminated UTF-8 and returns JSON text in
// ASCII, allocated by the library and released with voltz_dnssec_free. A null or unreadable argument
// answers {"error":"input"}; no call keeps state between calls.

#ifdef __cplusplus
extern "C" {
#endif

// Replays `answers_hex` (each DNS wire answer in hex, joined by commas, empty for none) through a fresh
// proof builder for the TXT record at <user>.user._bitcoin-payment.<domain>. Answers
// {"queries":["<hex>",...],"proof":"<hex>"|null}: every query asked so far, in order, and the proof
// once each has its answer. Or {"error":"<code>"}.
char *voltz_dnssec_step(const char *user, const char *domain, const char *answers_hex);

// Verifies `proof_hex` from the root trust anchors at the device clock and answers the one bitcoin:
// record at <user>.user._bitcoin-payment.<domain> as
// {"record":"bitcoin:...","validFrom":n,"expires":n,"maxCacheTtl":n}, or {"error":"<code>"}.
char *voltz_dnssec_verify(const char *user, const char *domain, const char *proof_hex);

void voltz_dnssec_free(char *text);

#ifdef __cplusplus
}
#endif

#endif
