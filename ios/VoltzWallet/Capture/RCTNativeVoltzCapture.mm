#import "RCTNativeVoltzCapture.h"

#import <React/RCTInvalidating.h>
#import <UIKit/UIKit.h>

#import "VoltzCaptureWatch.h"

@interface RCTNativeVoltzCapture () <RCTInvalidating>
@end

@implementation RCTNativeVoltzCapture {
  VoltzCaptureWatch *_watch;
  id<NSObject> _screenshotObserver;
}

+ (NSString *)moduleName
{
  return @"NativeVoltzCapture";
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeVoltzCaptureSpecJSI>(params);
}

// Observing starts here rather than in init, because an emit before this call runs an empty callback
// and aborts. Each block holds the module weakly: after a reload the old module is gone. The watch
// sends on every trigger, an unchanged answer too, and the hook sets the same phase again.
- (void)setEventEmitterCallback:(EventEmitterCallbackWrapper *)eventEmitterCallbackWrapper
{
  [super setEventEmitterCallback:eventEmitterCallbackWrapper];
  if (_watch != nil) {
    return;
  }
  NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
  NSOperationQueue *main = NSOperationQueue.mainQueue;
  __weak RCTNativeVoltzCapture *weakSelf = self;
  _watch = [VoltzCaptureWatch new];
  [_watch startWithChange:^(BOOL captured) {
    [weakSelf emitOnCapturedChange:captured];
  }];
  _screenshotObserver = [center addObserverForName:UIApplicationUserDidTakeScreenshotNotification
                                            object:nil
                                             queue:main
                                        usingBlock:^(NSNotification *note) {
                                          [weakSelf emitOnScreenshot];
                                        }];
}

// UIKit is read on the main thread, and this resolves on it rather than on the module's queue, with
// the same read every event sends.
- (void)isCaptured:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  dispatch_async(dispatch_get_main_queue(), ^{
    resolve(VoltzCaptureWatch.capturedNow);
  });
}

- (void)invalidate
{
  [_watch stop];
  _watch = nil;
  NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
  if (_screenshotObserver != nil) {
    [center removeObserver:_screenshotObserver];
    _screenshotObserver = nil;
  }
}

@end
