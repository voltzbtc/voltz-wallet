import UIKit
import XCTest

// The app's own VoltzCaptureWatch, driven through the Objective-C runtime as VoltzPrivacyCoverTests
// drives the cover, since a second copy of the class compiled into this bundle would clash with the
// app's. Each case starts a watch of its own on the host app's window scene, moves the scene's
// sceneCaptureState through its trait overrides and posts the screen's notification, in both orders.
// A simulator's screen cannot be made to say captured, so a late trait beside a capturing screen rests
// on __tests__/captureWatch.test.ts and on a device.
final class VoltzCaptureWatchTests: XCTestCase {
  private typealias Start = @convention(c) (AnyObject, Selector, @convention(block) (Bool) -> Void) -> Void
  private typealias Stop = @convention(c) (AnyObject, Selector) -> Void

  private struct Unusable: Error {
    let reason: String
  }

  private var type: AnyClass?
  private var watch: NSObject?
  private var scene: UIWindowScene!
  private var answers: [Bool] = []

  override func setUpWithError() throws {
    guard #available(iOS 17.0, *) else {
      throw XCTSkip("sceneCaptureState and trait change registration start at iOS 17")
    }
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    scene = try XCTUnwrap(scenes.first { $0.activationState == .foregroundActive } ?? scenes.first)
    scene.traitOverrides.remove(UITraitSceneCaptureState.self)
    settle()
    // A recording simulator would answer captured for a reason of its own, and every NO below would
    // fail for it rather than for the watch.
    if scene.screen.isCaptured || scene.traitCollection.sceneCaptureState == .active {
      XCTFail("the host's scene reports a capture before the case starts")
      throw Unusable(reason: "captured before the case")
    }

    let found: AnyClass = try XCTUnwrap(NSClassFromString("VoltzCaptureWatch"))
    // A selector the class lacks would crash the case below instead of failing it.
    guard (found as AnyObject).responds(to: NSSelectorFromString("capturedNow")) else {
      XCTFail("VoltzCaptureWatch does not answer capturedNow")
      throw Unusable(reason: "capturedNow")
    }
    let made = try XCTUnwrap((found as? NSObject.Type)?.init())
    for name in ["startWithChange:", "stop"] where !made.responds(to: NSSelectorFromString(name)) {
      XCTFail("VoltzCaptureWatch does not answer \(name)")
      throw Unusable(reason: name)
    }
    type = found
    watch = made
    answers = []
    let selector = NSSelectorFromString("startWithChange:")
    let record: @convention(block) (Bool) -> Void = { [weak self] captured in
      self?.answers.append(captured)
    }
    unsafeBitCast(made.method(for: selector), to: Start.self)(made, selector, record)
  }

  override func tearDown() {
    if #available(iOS 17.0, *), let scene {
      scene.traitOverrides.remove(UITraitSceneCaptureState.self)
    }
    if let watch {
      let selector = NSSelectorFromString("stop")
      unsafeBitCast(watch.method(for: selector), to: Stop.self)(watch, selector)
    }
    watch = nil
    type = nil
    scene = nil
    super.tearDown()
  }

  // Helpers

  private func settle(_ seconds: TimeInterval = 0.3) {
    RunLoop.main.run(until: Date().addingTimeInterval(seconds))
  }

  // The override can reach the scene's collection a turn later, so the main run loop turns until the
  // answer comes, for up to a second.
  private func waitForAnswer(after count: Int) {
    let deadline = Date().addingTimeInterval(1)
    while answers.count <= count && Date() < deadline {
      RunLoop.main.run(until: Date().addingTimeInterval(0.01))
    }
  }

  private func capturedNow() -> Bool? {
    guard let type else { return nil }
    let answer = (type as AnyObject).perform(NSSelectorFromString("capturedNow"))?.takeUnretainedValue()
    return (answer as? NSNumber)?.boolValue
  }

  @available(iOS 17.0, *)
  private func trait(active: Bool) {
    if active {
      scene.traitOverrides.sceneCaptureState = .active
    } else {
      scene.traitOverrides.remove(UITraitSceneCaptureState.self)
    }
  }

  // The scene's screen says not captured here, which is the late source when the trait says captured.
  private func postScreenChange() {
    NotificationCenter.default.post(name: UIScreen.capturedDidChangeNotification, object: scene.screen)
  }

  // One trigger and what every answer it brought says. A trait waits for its answer; a post settles
  // first, and the settle has to bring one.
  private func step(
    _ name: String,
    answers expected: Bool,
    settles: Bool,
    file: StaticString = #filePath,
    line: UInt = #line,
    _ act: () -> Void
  ) {
    let before = answers.count
    act()
    if settles {
      settle()
    } else {
      waitForAnswer(after: before)
    }
    XCTAssertGreaterThan(answers.count, before, "\(name): no answer", file: file, line: line)
    let brought = Array(answers[before...])
    XCTAssertEqual(brought, Array(repeating: expected, count: brought.count), name, file: file, line: line)
    XCTAssertEqual(capturedNow(), expected, "\(name): capturedNow", file: file, line: line)
  }

  // Cases

  // The trait turns first and the screen, which says no, signals after it: the guard holds until the
  // trait itself ends.
  func testATraitAheadOfTheScreenKeepsTheGuardUntilTheTraitEnds() throws {
    guard #available(iOS 17.0, *) else { throw XCTSkip("iOS 17") }
    step("trait active", answers: true, settles: false) { trait(active: true) }
    step("screen says no while the trait is active", answers: true, settles: true) { postScreenChange() }
    step("screen again while the trait is active", answers: true, settles: true) { postScreenChange() }
    step("trait removed", answers: false, settles: false) { trait(active: false) }
  }

  // The screen signals first with nothing captured, then the trait alone starts and ends the guard.
  func testAScreenSignalAheadOfTheTraitLeavesTheTraitToStartAndEndTheGuard() throws {
    guard #available(iOS 17.0, *) else { throw XCTSkip("iOS 17") }
    step("screen says no, trait inactive", answers: false, settles: true) { postScreenChange() }
    step("trait active", answers: true, settles: false) { trait(active: true) }
    step("trait removed", answers: false, settles: false) { trait(active: false) }
    step("screen says no again", answers: false, settles: true) { postScreenChange() }
  }
}
