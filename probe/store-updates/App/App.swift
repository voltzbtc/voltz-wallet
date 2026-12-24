import StoreKit
import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
  func application(_ a: UIApplication, didFinishLaunchingWithOptions o: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    if ProcessInfo.processInfo.environment["LISTEN"] == "1" { VoltzStoreCore.shared.start() }
    if ProcessInfo.processInfo.environment["LISTFIRST"] == "1" { Task { _ = try? await Product.products(for: ["name_long"]) } }
    return true
  }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    let window = UIWindow(windowScene: scene)
    let root = UIViewController()
    root.view.backgroundColor = .systemTeal
    window.rootViewController = root
    window.makeKeyAndVisible()
    self.window = window
  }
}
