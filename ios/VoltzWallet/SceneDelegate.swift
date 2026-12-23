import UIKit
import React
import React_RCTAppDelegate

// The window of the app's one scene, and that scene's events. What lives once per process (Firebase,
// the store listener, the React Native factory and the root it made) stays in AppDelegate, so a scene
// UIKit releases and connects again in the same process gets the same React root, never a second JS
// app beside the first.
//
// The shape of React Native 0.88's template SceneDelegate. 0.86 has neither of its two upstream entry
// points, so the link that started the app is moved into the launch options here, where
// Linking.getInitialURL() reads it, and later links go to RCTLinkingManager as before scenes.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene,
          let app = UIApplication.shared.delegate as? AppDelegate else {
      return
    }
    let window = UIWindow(windowScene: windowScene)
    self.window = window
    app.window = window
    VoltzPrivacyCover.shared.install(host: window)

    if let root = app.reactRoot {
      window.rootViewController = root
      // The process stayed while the scene went, so a leave can still be pending: cover first.
      VoltzPrivacyCover.shared.coverIfAway()
      window.makeKeyAndVisible()
      // React is already running, so a link that brought the scene back takes the warm way.
      openFirst(connectionOptions.urlContexts)
      return
    }

    app.reactNativeFactory?.startReactNative(
      withModuleName: "VoltzWallet",
      in: window,
      launchOptions: Self.launchOptions(connectionOptions)
    )
    app.reactRoot = window.rootViewController
  }

  // UIKit takes the app switcher snapshot once this returns, so the leave is stamped and the cover
  // raised here. Resigning active is not a leave: the Face ID prompt and Control Center do it too.
  func sceneDidEnterBackground(_ scene: UIScene) {
    VoltzPrivacyCover.shared.didEnterBackground()
#if DEBUG
    dropOnFirstBackground(scene)
#endif
  }

  // The cover also clears its away flag on UIApplication.didBecomeActiveNotification, which UIKit does
  // not order against this callback; whichever comes first does it.
  func sceneDidBecomeActive(_ scene: UIScene) {
    VoltzPrivacyCover.shared.didBecomeActive()
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    openFirst(URLContexts)
  }

  func sceneDidDisconnect(_ scene: UIScene) {
    VoltzPrivacyCover.shared.detach()
    if let app = UIApplication.shared.delegate as? AppDelegate, app.window === window {
      app.window = nil
    }
    window = nil
  }

  // React Native 0.88's RCTConvertConnectionOptionsToLaunchOptions, the URL part: a cold start's link
  // arrives in the connection options, and Linking.getInitialURL() reads the launch options.
  private static func launchOptions(
    _ options: UIScene.ConnectionOptions
  ) -> [UIApplication.LaunchOptionsKey: Any]? {
    guard let url = options.urlContexts.first?.url else {
      return nil
    }
    return [.url: url]
  }

  // The first context only, as React Native 0.88's scene:openURLContexts: forwards it; JS hears it as
  // Linking's 'url' event.
  private func openFirst(_ contexts: Set<UIOpenURLContext>) {
    guard let context = contexts.first else {
      return
    }
    _ = RCTLinkingManager.application(UIApplication.shared, open: context.url, options: [:])
  }

#if DEBUG
  // Walk W16 launches with `-VoltzDropSceneOnBackground YES` to have UIKit release the scene while
  // the process stays, then reopens the app: the new scene must come back covered, with the same
  // React root and its state. Once per process, so the reopened scene is left alone.
  private static var droppedScene = false

  private func dropOnFirstBackground(_ scene: UIScene) {
    guard !Self.droppedScene, UserDefaults.standard.bool(forKey: "VoltzDropSceneOnBackground") else {
      return
    }
    Self.droppedScene = true
    UIApplication.shared.requestSceneSessionDestruction(scene.session, options: nil) { error in
      NSLog("VoltzDropSceneOnBackground: %@", error.localizedDescription)
    }
  }
#endif
}
