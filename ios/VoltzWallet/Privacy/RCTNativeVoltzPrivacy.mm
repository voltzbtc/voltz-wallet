#import "RCTNativeVoltzPrivacy.h"

// The generated Swift header declares the app delegate's ReactNativeDelegate, whose superclass it
// brings in with @import, which Objective-C++ without C++ modules skips. Importing the superclass
// header first lets this file read the header.
#import <React-RCTAppDelegate/RCTDefaultReactNativeFactoryDelegate.h>

#import "VoltzWallet-Swift.h"

#include <sys/sysctl.h>
#include <time.h>

@implementation RCTNativeVoltzPrivacy

+ (NSString *)moduleName
{
  return @"NativeVoltzPrivacy";
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeVoltzPrivacySpecJSI>(params);
}

// Synchronous, on the JS thread; the stamp is behind the cover's own lock. iOS shows the app's own
// activities inside the app, so no trip begins in one.
- (NSDictionary *)takeAway
{
  return @{@"left" : @([VoltzPrivacyCover.shared takeAway]), @"own" : @(VoltzPrivacyCover.noLeave)};
}

// The clock VoltzPrivacyCover stamps the leave on (CLOCK_MONOTONIC_RAW: counts sleep, nothing sets
// it), and the boot session's identity, so a record from an earlier boot is told apart. A read that
// fails answers zero and an empty identity, which the JS side treats as a clock it cannot trust.
- (NSDictionary *)bootClock
{
  uint64_t ns = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW);
  NSString *boot = @"";
  char session[64] = {0};
  size_t size = sizeof(session) - 1;
  if (sysctlbyname("kern.bootsessionuuid", session, &size, NULL, 0) == 0 && size > 0) {
    boot = [NSString stringWithUTF8String:session] ?: @"";
  }
  return @{@"ms" : @((double)(ns / 1000000ULL)), @"boot" : boot};
}

- (void)hideCover
{
  [VoltzPrivacyCover.shared hide];
}

// A Modal reads its animationType from the same update that hides it on iOS
// (RCTModalHostViewComponentView), so one the lock closes is dismissed unanimated, under the cover, and
// nothing is left to wait for.
- (void)hideCoverAfterModals
{
  [VoltzPrivacyCover.shared hide];
}

- (void)whenInFront:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [VoltzPrivacyCover.shared whenInFront:^(BOOL inFront) {
    resolve(@(inFront));
  }];
}

// iOS shows the app's pickers and prompts inside the app, without a leave, so there is nothing to
// bracket.
- (void)beginOwnActivity
{
}

- (void)endOwnActivity
{
}

- (void)dismissPresented:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [VoltzPrivacyCover.shared dismissPresented:^{
    resolve(nil);
  }];
}

@end
