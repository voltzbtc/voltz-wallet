// Links the C interface of native/dnssec into one binary with the Breez SDK's binding, as the app
// does, and runs it: one step and one verification of the proof in the file it is given.
//
// The calls sit in an ObjC @try and the binary carries a C++ try (probe-cxx.cpp), so its image holds
// the ObjC and C++ personality routines beside the SDK's Rust one, as the app's does. A fourth in the
// same image is past what compact unwind encodes, and the link fails as the app's would.
//
// probe <user> <domain> <file with the proof in hex>

#import <Foundation/Foundation.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "voltz_dnssec.h"

// A function of the SDK's uniffi binding that needs no setup. Calling it makes the linker take the
// SDK's code, its std included, into the same binary.
extern uint32_t ffi_breez_sdk_spark_uniffi_contract_version(void);

// probe-cxx.cpp: throws and catches a C++ exception, and answers 1 when the catch ran.
extern int probe_cxx_unwinds(void);

static char *read_hex(const char *path) {
  FILE *file = fopen(path, "rb");
  if (file == NULL) {
    return NULL;
  }
  size_t size = 0;
  size_t used = 0;
  char *text = NULL;
  int c;
  while ((c = fgetc(file)) != EOF) {
    if (c == '\n' || c == '\r' || c == ' ') {
      continue;
    }
    if (used + 1 >= size) {
      size = size ? size * 2 : 4096;
      char *grown = realloc(text, size);
      if (grown == NULL) {
        free(text);
        fclose(file);
        return NULL;
      }
      text = grown;
    }
    text[used++] = (char)c;
  }
  fclose(file);
  if (text != NULL) {
    text[used] = '\0';
  }
  return text;
}

int main(int argc, char **argv) {
  if (argc != 4) {
    fprintf(stderr, "usage: %s <user> <domain> <proof hex file>\n", argv[0]);
    return 2;
  }
  char *proof = read_hex(argv[3]);
  if (proof == NULL) {
    fprintf(stderr, "probe: cannot read %s\n", argv[3]);
    return 2;
  }
  printf("breez contract %u\n", ffi_breez_sdk_spark_uniffi_contract_version());
  printf("c++ unwinds %d\n", probe_cxx_unwinds());
  char *steps = NULL;
  char *verdict = NULL;
  @try {
    steps = voltz_dnssec_step(argv[1], argv[2], "");
    verdict = voltz_dnssec_verify(argv[1], argv[2], proof);
  } @catch (NSException *exception) {
    printf("objc exception %s\n", exception.name.UTF8String);
  }
  printf("step %s\nverify %s\n", steps ? steps : "(null)", verdict ? verdict : "(null)");
  int ok = steps != NULL && verdict != NULL;
  voltz_dnssec_free(steps);
  voltz_dnssec_free(verdict);
  free(proof);
  return ok ? 0 : 1;
}
