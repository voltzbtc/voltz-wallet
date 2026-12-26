import ObjectiveC
import UIKit
import XCTest

// Drives the app its caller has installed, one configuration per run. The plan (which posture,
// which screens, which words prove each) and the output folder come in the environment, and each photo is
// written straight to the Mac's disk, so nothing has to be taken out of a result bundle.
@MainActor
final class WalkTests: XCTestCase {
    struct Step: Decodable {
        let tap: String?
        let waitFor: String?
        let scroll: String?
        let times: Int?
    }

    struct Screen: Decodable {
        let name: String
        let steps: [Step]
        let expect: [String]
    }

    struct Plan: Decodable {
        let name: String
        let hinge: Double?
        let orientation: String
        let minutes: Double
        let screens: [Screen]
    }

    struct Size: Encodable {
        let width: Double
        let height: Double
        init(_ size: CGSize) {
            width = Double(size.width)
            height = Double(size.height)
        }
    }

    struct Shot: Encodable {
        let name: String
        var status: String
        var file: String?
        var notes: [String]
        var remarks: [String]
        var window: Size?
        var image: Size?
        var seconds: Double
    }

    struct Report: Encodable {
        let name: String
        var metrics: String?
        var screensOnDevice: [Size]
        var hingeReadBack: Double?
        var notes: [String]
        var shots: [Shot]
    }

    private static let longSide: CGFloat = 1400
    private let app = XCUIApplication(bundleIdentifier: "app.usevoltz")
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    private var heard: [String] = []

    // A failure inside a step belongs to that screen's line in the report. The run goes on, and a screen
    // that did not come up is counted there.
    override nonisolated func record(_ issue: XCTIssue) {
        let text = issue.compactDescription
        MainActor.assumeIsolated { heard.append(text) }
    }

    func testWalk() throws {
        continueAfterFailure = true
        let environment = ProcessInfo.processInfo.environment
        let planPath = try XCTUnwrap(environment["WALK_PLAN"])
        let out = URL(fileURLWithPath: try XCTUnwrap(environment["WALK_OUT"]), isDirectory: true)
        let plan = try JSONDecoder().decode(Plan.self, from: Data(contentsOf: URL(fileURLWithPath: planPath)))
        try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)

        var report = Report(name: plan.name, screensOnDevice: [], notes: [], shots: [])
        report.notes += skipIdleWaits()
        let save = { (report: Report) in
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
            try? encoder.encode(report).write(to: out.appendingPathComponent("report.json"))
        }
        let deadline = Date().addingTimeInterval(plan.minutes * 60)

        pose(plan)
        launch("metrics")
        _ = element(containing: "WALK-METRICS").waitForExistence(timeout: 60)
        pose(plan)
        pause(2)
        report.metrics = element(containing: "WALK-METRICS").exists ? element(containing: "WALK-METRICS").label : nil
        report.screensOnDevice = XCUIScreen.screens.map { Size($0.screenshot().image.size) }
        report.hingeReadBack = XCUIDevice.shared.hinge.map { Double($0.angle) }
        if report.metrics == nil {
            report.notes.append("the metrics page never came up")
        }
        report.notes += heard
        heard = []
        _ = photograph("metrics", to: out)
        save(report)

        for screen in plan.screens {
            if let why = reasonToStop(report, deadline) {
                report.shots.append(Shot(name: screen.name, status: "missing", notes: [why], remarks: [], seconds: 0))
                continue
            }
            report.shots.append(walk(screen, out: out))
            save(report)
        }
        save(report)
        app.terminate()
    }

    // A configuration that shows nothing would hold the runner through every timeout, so it ends early and
    // the rest of its screens are listed as missing.
    private func reasonToStop(_ report: Report, _ deadline: Date) -> String? {
        if Date() > deadline {
            return "out of time"
        }
        if report.metrics == nil {
            return "not tried, the app never drew its first page"
        }
        if report.shots.count >= 5, !report.shots.contains(where: { $0.status == "ok" }) {
            return "not tried, the first five screens all failed"
        }
        return nil
    }

    private func walk(_ screen: Screen, out: URL) -> Shot {
        let began = Date()
        heard = []
        launch(screen.name)
        var problems: [String] = []
        for step in screen.steps {
            if let text = step.waitFor, !element(containing: text).waitForExistence(timeout: 20) {
                problems.append("waited for \"\(text)\" and it never came")
            }
            if let text = step.tap, !press(text) {
                problems.append("nothing to tap named \"\(text)\"")
            }
            if step.scroll != nil {
                for _ in 0 ..< (step.times ?? 1) {
                    app.swipeUp()
                    pause(0.4)
                }
            }
        }
        for text in screen.expect where !element(containing: text).waitForExistence(timeout: problems.isEmpty ? 15 : 3) {
            problems.append("no \"\(text)\" on screen")
        }
        pause(1.2)
        if springboard.alerts.firstMatch.exists {
            problems.append("a system alert is up: \(springboard.alerts.firstMatch.label)")
        }
        let failed = element(containing: "WALK FAILED")
        if failed.exists {
            problems.append(String(failed.label.prefix(300)))
        }
        let taken = photograph(screen.name, to: out)
        if app.state != .runningForeground {
            problems.append("the app is not in front (state \(app.state.rawValue))")
        }
        return Shot(
            name: screen.name,
            status: taken.file == nil ? "missing" : problems.isEmpty ? "ok" : "failed",
            file: taken.file,
            notes: problems + (problems.isEmpty ? [] : heard) + (taken.file == nil ? ["photo not written"] : []),
            remarks: (taken.remark.map { [$0] } ?? []) + (problems.isEmpty ? heard : []),
            window: Size(app.windows.firstMatch.exists ? app.windows.firstMatch.frame.size : .zero),
            image: taken.size.map { Size($0) },
            seconds: (Date().timeIntervalSince(began) * 10).rounded() / 10
        )
    }

    private func launch(_ screen: String) {
        app.terminate()
        app.launchArguments = ["-walkScreen", screen, "-AppleLanguages", "(en-US)", "-AppleLocale", "en_US"]
        app.launch()
    }

    private func pose(_ plan: Plan) {
        if let degrees = plan.hinge {
            if let hinge = XCUIDevice.shared.hinge {
                hinge.angle = CGFloat(degrees * .pi / 180)
            } else {
                heard.append("this device has no hinge")
            }
        }
        XCUIDevice.shared.orientation = plan.orientation == "landscape" ? .landscapeLeft : .portrait
        pause(1.5)
    }

    private func pause(_ seconds: TimeInterval) {
        RunLoop.current.run(until: Date().addingTimeInterval(seconds))
    }

    private func element(containing text: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    // The control with exactly those words, or else the first that holds them, brought into reach by
    // scrolling when it is below the window.
    private func press(_ text: String) -> Bool {
        guard element(containing: text).waitForExistence(timeout: 20) else {
            return false
        }
        pause(0.8)
        let exact = NSPredicate(format: "label == %@", text)
        let loose = NSPredicate(format: "label CONTAINS %@", text)
        for attempt in 0 ..< 6 {
            let any = app.descendants(matching: .any)
            for query in [app.buttons.matching(exact), any.matching(exact), any.matching(loose)] {
                for index in 0 ..< min(query.count, 6) {
                    let found = query.element(boundBy: index)
                    if found.exists, found.isHittable {
                        found.tap()
                        pause(1)
                        return true
                    }
                }
            }
            if attempt < 5 {
                app.swipeUp(velocity: .slow)
                pause(0.4)
            }
        }
        return false
    }

    // The lit display, drawn upright and scaled down. A device with two displays lists both, and the one
    // the app is on is the one with the app window's proportions.
    private func photograph(_ name: String, to out: URL) -> (file: String?, size: CGSize?, remark: String?) {
        let window = app.windows.firstMatch.exists ? app.windows.firstMatch.frame.size : .zero
        var shots = [XCUIScreen.main.screenshot().image]
        if window != .zero, !matches(shots[0].size, window) {
            shots += XCUIScreen.screens.map { $0.screenshot().image }
        }
        let fitting = window == .zero ? nil : shots.first { matches($0.size, window) }
        let image = fitting ?? shots[0]
        let scale = min(1, Self.longSide / max(image.size.width * image.scale, image.size.height * image.scale))
        let size = CGSize(
            width: (image.size.width * image.scale * scale).rounded(),
            height: (image.size.height * image.scale * scale).rounded()
        )
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let data = UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.82) { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
        let file = "\(name).jpg"
        do {
            try data.write(to: out.appendingPathComponent(file))
        } catch {
            return (nil, nil, error.localizedDescription)
        }
        let remark = fitting == nil && window != .zero
            ? "the photo's proportions (\(Int(image.size.width))x\(Int(image.size.height))) are not the window's (\(Int(window.width))x\(Int(window.height)))"
            : nil
        return (file, size, remark)
    }

    private func matches(_ image: CGSize, _ window: CGSize) -> Bool {
        guard window.width > 0, window.height > 0, image.width > 0, image.height > 0 else {
            return false
        }
        return abs((image.width / image.height) / (window.width / window.height) - 1) < 0.03
    }

    // XCTest waits for the app to be idle before every query, and a skeleton that never stops moving holds
    // it for a minute each time. The walk waits for words instead, so that wait is turned off in the
    // test runner's own process.
    private func skipIdleWaits() -> [String] {
        guard let process: AnyClass = NSClassFromString("XCUIApplicationProcess") else {
            return ["XCUIApplicationProcess not found, idle waits stay on"]
        }
        let one: @convention(block) (AnyObject, Bool) -> Bool = { _, _ in true }
        let two: @convention(block) (AnyObject, Bool, Bool) -> Bool = { _, _, _ in true }
        var turned = 0
        for (name, block) in [
            ("waitForQuiescenceIncludingAnimationsIdle:", one as Any),
            ("waitForQuiescenceIncludingAnimationsIdle:isPreEvent:", two as Any),
        ] {
            if let method = class_getInstanceMethod(process, NSSelectorFromString(name)) {
                method_setImplementation(method, imp_implementationWithBlock(block))
                turned += 1
            }
        }
        return turned == 0 ? ["no idle wait found to turn off"] : []
    }
}
