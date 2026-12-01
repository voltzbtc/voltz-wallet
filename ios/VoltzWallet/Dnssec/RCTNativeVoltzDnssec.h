#import <Foundation/Foundation.h>
#import <VoltzStoreSpec/VoltzStoreSpec.h>

NS_ASSUME_NONNULL_BEGIN

// The bridge to native/dnssec, which proves a BIP-353 payment record on the device.
@interface RCTNativeVoltzDnssec : NSObject <NativeVoltzDnssecSpec>

@end

NS_ASSUME_NONNULL_END
