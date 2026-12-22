#import <UserNotifications/UserNotifications.h>

// Declared in RNFBMessaging+UNUserNotificationCenter.h, which the pod keeps private, so it cannot be
// imported. AppDelegate sets the notification center's delegate through it inside didFinishLaunching.
// The class comes from the RNFBMessaging library, so a rename fails the link; __tests__/sceneLifecycle
// reads the pod's header for these two methods.
@interface RNFBMessagingUNUserNotificationCenter : NSObject <UNUserNotificationCenterDelegate>
+ (instancetype)sharedInstance;
- (void)observe;
@end
