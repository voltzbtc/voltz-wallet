#import "RCTNativeVoltzDnssec.h"

#include "../../../native/dnssec/include/voltz_dnssec.h"

// VOLTZ_DNSSEC_LINKED comes from ios/VoltzDnssec/VoltzDnssec.podspec, which the Podfile installs only
// when `npm run setup` put the verified xcframework in place. Without it the module still registers
// and every call is refused, so a build without the artifact never reaches a missing symbol and the
// JS side reads names as it did before the verifier.
//
// The crate keeps no state and judges every input; these methods pass strings through and resolve
// with its JSON text. A TurboModule without a methodQueue gets a serial queue of its own, so a
// verification never runs on the JS thread.

#if VOLTZ_DNSSEC_LINKED
static void VoltzDnssecSettle(char *answer, RCTPromiseResolveBlock resolve, RCTPromiseRejectBlock reject)
{
  if (answer == NULL) {
    reject(@"E_DNSSEC", @"The DNSSEC verifier gave no answer.", nil);
    return;
  }
  NSString *text = [NSString stringWithUTF8String:answer];
  voltz_dnssec_free(answer);
  resolve(text);
}
#else
static void VoltzDnssecUnavailable(RCTPromiseRejectBlock reject)
{
  reject(@"E_UNAVAILABLE", @"The DNSSEC verifier is not in this build.", nil);
}
#endif

@implementation RCTNativeVoltzDnssec

+ (NSString *)moduleName
{
  return @"NativeVoltzDnssec";
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeVoltzDnssecSpecJSI>(params);
}

- (void)step:(NSString *)user
        domain:(NSString *)domain
       answers:(NSString *)answers
       resolve:(RCTPromiseResolveBlock)resolve
        reject:(RCTPromiseRejectBlock)reject
{
#if VOLTZ_DNSSEC_LINKED
  VoltzDnssecSettle(voltz_dnssec_step(user.UTF8String, domain.UTF8String, answers.UTF8String), resolve, reject);
#else
  VoltzDnssecUnavailable(reject);
#endif
}

- (void)verify:(NSString *)user
        domain:(NSString *)domain
         proof:(NSString *)proof
       resolve:(RCTPromiseResolveBlock)resolve
        reject:(RCTPromiseRejectBlock)reject
{
#if VOLTZ_DNSSEC_LINKED
  VoltzDnssecSettle(voltz_dnssec_verify(user.UTF8String, domain.UTF8String, proof.UTF8String), resolve, reject);
#else
  VoltzDnssecUnavailable(reject);
#endif
}

@end
