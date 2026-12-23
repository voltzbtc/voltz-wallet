#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

// Both of UIKit's capture signals and the one read of them, kept out of the TurboModule so that XCTest
// can drive them without React. RCTNativeVoltzCapture is the one caller in the app.
@interface VoltzCaptureWatch : NSObject

// Calls `change` on the main thread with the capture state after every screen capture notification
// and, from iOS 17, every change of a window scene's sceneCaptureState, an unchanged answer included.
// A second start on the same watch does nothing.
- (void)startWithChange:(void (^)(BOOL captured))change;

// After it, `change` is never called again.
- (void)stop;

// The capture state now, as a boolean NSNumber. Main thread only.
+ (NSNumber *)capturedNow;

@end

NS_ASSUME_NONNULL_END
