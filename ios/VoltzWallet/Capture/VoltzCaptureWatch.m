#import "VoltzCaptureWatch.h"

#import <UIKit/UIKit.h>

// Captured while any source says so; not captured only when every source says no at once. A source
// that has not caught up can delay the end of the guard, never end it while another still reports.
// UIKit documents no order between the screen's isCaptured and a scene's sceneCaptureState, so neither
// is trusted to have changed when the other's signal arrives. The screen is read through the
// notification's object and each window scene, never mainScreen, which the iOS 26 SDK deprecates and
// which need not be the scene's screen while the phone is mirrored.
static BOOL VoltzCaptured(UIScreen *_Nullable changed)
{
  if (changed.isCaptured) {
    return YES;
  }
  BOOL asked = NO;
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if (![scene isKindOfClass:UIWindowScene.class]) {
      continue;
    }
    UIWindowScene *windowScene = (UIWindowScene *)scene;
    asked = YES;
    if (windowScene.screen.isCaptured) {
      return YES;
    }
    if (@available(iOS 17.0, *)) {
      if (windowScene.traitCollection.sceneCaptureState == UISceneCaptureStateActive) {
        return YES;
      }
    }
  }
  // With no window scene there is nothing to ask and nothing drawn, and the return to the app reads again.
  return !asked;
}

// Scenes are read and registered on the main thread, where UIKit posts both signals, so the answers
// leave in the order they were read. A caller already there runs inline.
static void VoltzOnMain(dispatch_block_t work)
{
  if (NSThread.isMainThread) {
    work();
  } else {
    dispatch_async(dispatch_get_main_queue(), work);
  }
}

@implementation VoltzCaptureWatch {
  // Every ivar is read and written on the main thread only.
  void (^_change)(BOOL captured);
  BOOL _stopped;
  id<NSObject> _screenObserver;
  id<NSObject> _sceneObserver;
  // Weak keys, so a scene UIKit releases takes its registration with it.
  NSMapTable<UIWindowScene *, id> *_registrations;
}

- (void)startWithChange:(void (^)(BOOL captured))change
{
  void (^copied)(BOOL captured) = [change copy];
  VoltzOnMain(^{
    [self beginWithChange:copied];
  });
}

- (void)beginWithChange:(void (^)(BOOL captured))change
{
  // A stop that reached the main thread before this start wins, so a late start registers nothing.
  if (_change != nil || _stopped) {
    return;
  }
  _change = change;
  NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
  __weak VoltzCaptureWatch *weakSelf = self;
  // The object is the screen whose isCaptured changed, already holding the new value (UIScreen.h),
  // while a scene's trait may not have caught up.
  _screenObserver = [center addObserverForName:UIScreenCapturedDidChangeNotification
                                        object:nil
                                         queue:NSOperationQueue.mainQueue
                                    usingBlock:^(NSNotification *note) {
                                      UIScreen *changed = [note.object isKindOfClass:UIScreen.class] ? note.object : nil;
                                      [weakSelf send:VoltzCaptured(changed)];
                                    }];
  if (@available(iOS 17.0, *)) {
    _registrations = [NSMapTable weakToStrongObjectsMapTable];
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
      [self watchScene:scene];
    }
    // A scene that connects later, a reconnect included, is watched from the moment it connects.
    _sceneObserver = [center addObserverForName:UISceneWillConnectNotification
                                         object:nil
                                          queue:NSOperationQueue.mainQueue
                                     usingBlock:^(NSNotification *note) {
                                       [weakSelf watchScene:note.object];
                                     }];
  }
}

// One registration per window scene; the handler runs after the scene's collection changed.
- (void)watchScene:(id)scene
{
  if (_stopped || ![scene isKindOfClass:UIWindowScene.class]) {
    return;
  }
  if (@available(iOS 17.0, *)) {
    UIWindowScene *windowScene = (UIWindowScene *)scene;
    if ([_registrations objectForKey:windowScene] != nil) {
      return;
    }
    __weak VoltzCaptureWatch *weakSelf = self;
    id registration = [windowScene registerForTraitChanges:@[UITraitSceneCaptureState.class]
                                               withHandler:^(id<UITraitEnvironment> environment, UITraitCollection *previous) {
                                                 [weakSelf send:VoltzCaptured(nil)];
                                               }];
    [_registrations setObject:registration forKey:windowScene];
  }
}

// Every trigger sends, an unchanged answer too; after a stop nothing is sent, even a signal UIKit had
// already queued.
- (void)send:(BOOL)captured
{
  if (_change != nil) {
    _change(captured);
  }
}

- (void)stop
{
  VoltzOnMain(^{
    [self end];
  });
}

- (void)end
{
  _stopped = YES;
  _change = nil;
  NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
  if (_screenObserver != nil) {
    [center removeObserver:_screenObserver];
    _screenObserver = nil;
  }
  if (_sceneObserver != nil) {
    [center removeObserver:_sceneObserver];
    _sceneObserver = nil;
  }
  if (@available(iOS 17.0, *)) {
    // Only scenes still alive are listed; UIKit drops the registrations of the others with them.
    for (UIWindowScene *scene in _registrations.keyEnumerator.allObjects) {
      [scene unregisterForTraitChanges:[_registrations objectForKey:scene]];
    }
  }
  _registrations = nil;
}

+ (NSNumber *)capturedNow
{
  return @(VoltzCaptured(nil));
}

@end
