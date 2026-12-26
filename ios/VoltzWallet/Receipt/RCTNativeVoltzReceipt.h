#import <Foundation/Foundation.h>
#import <VoltzStoreSpec/VoltzStoreSpec.h>

NS_ASSUME_NONNULL_BEGIN

// The receipt's TurboModule. It only adapts the codegen spec to VoltzReceiptCore, which holds the PDF, the
// lock state and the prints, and which the tests drive without React.
@interface RCTNativeVoltzReceipt : NSObject <NativeVoltzReceiptSpec>

@end

NS_ASSUME_NONNULL_END
