import UIKit
import XCTest

// The app's own VoltzPrivacyCover, driven through the Objective-C runtime. Its explicit
// @objc(VoltzPrivacyCover) name would clash with a second copy compiled into this bundle, so the
// cases reach the live instance by its selectors, and a method without @objc has none to call.
// Each case works on windows of its own in the host app's scene and leaves the app's window as host.
final class VoltzPrivacyCoverTests: XCTestCase {
  private typealias Call = @convention(c) (AnyObject, Selector) -> Void
  private typealias CallWithWindow = @convention(c) (AnyObject, Selector, UIWindow?) -> Void
  private typealias CallForTrip = @convention(c) (AnyObject, Selector) -> Double

  private struct MissingSelector: Error {
    let name: String
  }

  private var cover: NSObject?
  private var scene: UIWindowScene!
  // The cover holds its host weakly, so the case keeps it.
  private var host: UIWindow?

  override func setUpWithError() throws {
    let type: AnyClass = try XCTUnwrap(NSClassFromString("VoltzPrivacyCover"))
    let live = try XCTUnwrap(
      (type as AnyObject).perform(NSSelectorFromString("shared"))?.takeUnretainedValue() as? NSObject
    )
    // A selector the instance lacks would crash the case below instead of failing it.
    let selectors = [
      "start", "coverIfAway", "detach", "installWithHost:",
      "didEnterBackground", "didBecomeActive", "takeAway",
    ]
    for name in selectors where !live.responds(to: NSSelectorFromString(name)) {
      XCTFail("VoltzPrivacyCover does not answer \(name)")
      throw MissingSelector(name: name)
    }
    cover = live
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    scene = try XCTUnwrap(scenes.first { $0.activationState == .foregroundActive } ?? scenes.first)
    reset()
  }

  override func tearDown() {
    if cover != nil {
      reset()
      install(UIApplication.shared.delegate?.window ?? nil)
    }
    host = nil
    cover = nil
    super.tearDown()
  }

  // Helpers

  private func call(_ name: String) {
    guard let cover else { return }
    let selector = NSSelectorFromString(name)
    unsafeBitCast(cover.method(for: selector), to: Call.self)(cover, selector)
  }

  private func install(_ window: UIWindow?) {
    guard let cover else { return }
    let selector = NSSelectorFromString("installWithHost:")
    unsafeBitCast(cover.method(for: selector), to: CallWithWindow.self)(cover, selector, window)
  }

  private func takeAway() {
    guard let cover else { return }
    let selector = NSSelectorFromString("takeAway")
    _ = unsafeBitCast(cover.method(for: selector), to: CallForTrip.self)(cover, selector)
  }

  // Back in front, no stamp left, no cover and no host.
  private func reset() {
    call("didBecomeActive")
    takeAway()
    call("detach")
  }

  private func newHost() -> UIWindow {
    let window = UIWindow(windowScene: scene)
    host = window
    install(window)
    return window
  }

  // What UIKit would photograph above the app: a cover is a window at .alert + 1 in the scene.
  private func visibleCovers() -> [UIWindow] {
    scene.windows.filter { $0.windowLevel == .alert + 1 && !$0.isHidden }
  }

  // Cases

  // A window's scene is weak, so the cover of a scene UIKit released is left with none, and showing it
  // again would draw nothing over the next snapshot. The next leave makes a cover in the host's scene.
  func testALeaveAfterTheCoversSceneWentRaisesANewCoverInTheHostsScene() throws {
    _ = newHost()
    call("didEnterBackground")
    let first = try XCTUnwrap(visibleCovers().first)
    XCTAssertEqual(visibleCovers().count, 1)

    first.windowScene = nil
    // The released cover is out of the scene, so the search below can tell it from a new one.
    XCTAssertTrue(visibleCovers().isEmpty)

    call("didEnterBackground")
    let second = try XCTUnwrap(visibleCovers().first)
    XCTAssertFalse(second === first)
    XCTAssertEqual(visibleCovers().count, 1)
  }

  // sceneDidDisconnect lets the cover and its host go; with no host there is no app window to hide.
  func testDetachTakesTheCoverDownAndALeaveWithoutAHostShowsNone() {
    _ = newHost()
    call("didEnterBackground")
    XCTAssertEqual(visibleCovers().count, 1)

    call("detach")
    XCTAssertTrue(visibleCovers().isEmpty)

    call("didEnterBackground")
    XCTAssertTrue(visibleCovers().isEmpty)
  }

  // A scene connected while a leave is pending is covered from its first frame; one connected with no
  // leave pending is not.
  func testCoverIfAwayCoversTheNextScenesWindowOnlyWhileALeaveIsPending() {
    _ = newHost()
    call("coverIfAway")
    XCTAssertTrue(visibleCovers().isEmpty)

    call("didEnterBackground")
    call("detach")
    XCTAssertTrue(visibleCovers().isEmpty)

    _ = newHost()
    call("coverIfAway")
    XCTAssertEqual(visibleCovers().count, 1)

    call("didBecomeActive")
    call("detach")
    _ = newHost()
    call("coverIfAway")
    XCTAssertTrue(visibleCovers().isEmpty)
  }
}
