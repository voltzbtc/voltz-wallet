import UIKit
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import FirebaseCore

// What lives once per process. The window and React Native's start belong to SceneDelegate, since
// UIKit connects the app's scene only after didFinishLaunching returns.
@main
class AppDelegate: UIResponder, UIApplicationDelegate {
  // The connected scene's window, set by SceneDelegate. The age range sheet presents over it, and RNFB
  // and React Native's profiler read it too.
  var window: UIWindow?

  var reactNativeDelegate: ReactNativeDelegate?
  var reactNativeFactory: RCTReactNativeFactory?
  // The root React Native made in the first scene. A scene connected later in the same process takes
  // this one, because a second start would run a second JS app beside the first.
  var reactRoot: UIViewController?

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // Before the React tree, because the JS side asks for a token as soon as a screen mounts and a
    // request that arrives before configure() throws inside the SDK. Reads GoogleService-Info.plist
    // from the bundle, and raises when that file is missing.
    FirebaseApp.configure()

    // Apple asks for the notification center's delegate before launch finishes, or the tap that
    // launched the app may not reach it. RNFB sets it on UIApplicationDidFinishLaunchingNotification,
    // which nothing orders against a scene's delivery; its own later call finds this done.
    RNFBMessagingUNUserNotificationCenter.sharedInstance().observe()

    // Before the React tree as well. Apple delivers the transactions left unfinished to the
    // Transaction.updates listener right after launch, and the store module is created much later,
    // so the core listens from here and queues until the JS side drains it.
    VoltzStoreCore.shared.start()

    VoltzPrivacyCover.shared.start()

    let delegate = ReactNativeDelegate()
    let factory = RCTReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory

    return true
  }
}

class ReactNativeDelegate: RCTDefaultReactNativeFactoryDelegate {
  override func sourceURL(for bridge: RCTBridge) -> URL? {
    self.bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
#else
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}
