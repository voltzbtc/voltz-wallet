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
        // Whether the app was built to turn, so a window that did not is a failure and not the finding.
        let turns: Bool
        let freshInstall: Bool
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
        var spent: [String: Double] = [:]
    }

    struct Report: Encodable {
        let name: String
        var metrics: String?
        var screensOnDevice: [Size]
        var hingeReadBack: Double?
        var orientationReadBack: Int?
        var refused: String?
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
        _ = wait(for: "WALK-METRICS", seconds: 60)
        pose(plan)
        report.metrics = settledMetrics(plan)
        report.screensOnDevice = XCUIScreen.screens.map { Size($0.screenshot().image.size) }
        report.hingeReadBack = plan.hinge == nil ? nil : XCUIDevice.shared.hinge.map { Double($0.angle) * 180 / .pi }
        report.orientationReadBack = XCUIDevice.shared.orientation.rawValue
        if report.metrics == nil {
            report.notes.append("the metrics page never came up")
        }
        report.refused = refusal(plan, report)
        report.notes += heard + (report.refused.map { [$0] } ?? [])
        heard = []
        if report.refused == nil {
            _ = photograph("metrics", to: out, hinge: plan.hinge)
        }
        save(report)
        if plan.freshInstall, report.refused == nil {
            report.notes += allowCamera()
        }

        for screen in plan.screens {
            if let why = reasonToStop(report, deadline) {
                report.shots.append(Shot(name: screen.name, status: "missing", notes: [why], remarks: [], seconds: 0))
                continue
            }
            report.shots.append(walk(screen, out: out, hinge: plan.hinge))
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
        if let refused = report.refused {
            return "not tried, \(refused)"
        }
        if report.shots.count >= 5, !report.shots.contains(where: { $0.status == "ok" }) {
            return "not tried, the first five screens all failed"
        }
        return nil
    }

    private func walk(_ screen: Screen, out: URL, hinge: Double?) -> Shot {
        let began = Date()
        var spent: [String: Double] = [:]
        var mark = began
        let lap = { (name: String) in
            spent[name] = ((spent[name] ?? 0) + Date().timeIntervalSince(mark) * 10).rounded() / 10
            mark = Date()
        }
        heard = []
        launch(screen.name)
        lap("launch")
        var problems: [String] = []
        for step in screen.steps {
            if let text = step.waitFor, !wait(for: text, seconds: 20) {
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
        lap("steps")
        for text in screen.expect where !wait(for: text, seconds: problems.isEmpty ? 15 : 3) {
            problems.append("no \"\(text)\" on screen")
        }
        lap("words")
        // The longest transition, a sheet's, is over by then.
        pause(0.8)
        if springboard.alerts.firstMatch.exists {
            problems.append("a system alert is up: \(springboard.alerts.firstMatch.label)")
        }
        if let failed = look().first(where: { $0.label.contains("WALK FAILED") }) {
            problems.append(String(failed.label.prefix(300)))
        }
        lap("checks")
        let taken = photograph(screen.name, to: out, hinge: hinge)
        if app.state != .runningForeground {
            problems.append("the app is not in front (state \(app.state.rawValue))")
        }
        lap("photo")
        return Shot(
            name: screen.name,
            status: taken.file == nil ? "missing" : problems.isEmpty ? "ok" : "failed",
            file: taken.file,
            notes: problems + (problems.isEmpty ? [] : heard) + (taken.file == nil ? ["photo not written"] : []),
            remarks: (taken.remark.map { [$0] } ?? []) + (problems.isEmpty ? heard : []),
            window: Size(window),
            image: taken.size.map { Size($0) },
            seconds: (Date().timeIntervalSince(began) * 10).rounded() / 10,
            spent: spent
        )
    }

    // Launching ends the instance that is running, so nothing terminates it first.
    private func launch(_ screen: String) {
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
        // The inner display is wide when the device is upright, so there the two orientations trade places. A
        // configuration is named by the shape of its window.
        let inner = (plan.hinge ?? 0) > 0
        XCUIDevice.shared.orientation = (plan.orientation == "landscape") != inner ? .landscapeLeft : .portrait
        pause(1.5)
    }

    // The metrics page again after the posture settled, since the window it printed first can be the one the
    // device had before it turned or opened.
    private func settledMetrics(_ plan: Plan) -> String? {
        let limit = Date().addingTimeInterval(10)
        var last: String?
        repeat {
            last = look().first { $0.label.contains("WALK-METRICS") }?.label
            if last != nil, turned(plan), onItsDisplay(plan) {
                pause(0.5)
                return look().first { $0.label.contains("WALK-METRICS") }?.label ?? last
            }
            pause(0.5)
        } while Date() < limit
        return last
    }

    private func turned(_ plan: Plan) -> Bool {
        !plan.turns || (window.width > window.height) == (plan.orientation == "landscape")
    }

    // The outer display is 466 points on its short side and the inner one 669. An app that does not turn is
    // held in a window of its own on a display lying down, so its size says nothing.
    private func onItsDisplay(_ plan: Plan) -> Bool {
        guard plan.turns, let asked = plan.hinge else {
            return true
        }
        return (min(window.width, window.height) < 500) == (asked == 0)
    }

    // Why this posture cannot be photographed under its name, or nil when the device reads back as asked.
    private func refusal(_ plan: Plan, _ report: Report) -> String? {
        guard report.metrics != nil else {
            return nil
        }
        let size = "\(Int(window.width)) x \(Int(window.height))"
        if let asked = plan.hinge {
            let unread = heard.contains { $0.contains("hinge angle is unsupported") }
            // Without the hinge the device stays closed, which the outer display's window proves.
            if unread, asked > 0 {
                return "this runtime does not move the hinge, and the window is \(size)"
            }
            if !unread, abs((report.hingeReadBack ?? -1) - asked) > 5 {
                return "the hinge reads \(report.hingeReadBack ?? -1) degrees and not \(asked)"
            }
            if !onItsDisplay(plan) {
                return "the hinge was put at \(asked) degrees and the window is \(size), the other display's"
            }
        }
        if !turned(plan) {
            return "asked for \(plan.orientation) and the window is \(size)"
        }
        return nil
    }

    // The camera's question, answered once per install. simctl's privacy list has no camera, and an alert
    // left up covers every screen after the first that opens the camera.
    private func allowCamera() -> [String] {
        launch("scan")
        let alert = springboard.alerts.firstMatch
        guard alert.waitForExistence(timeout: 10) else {
            return ["no camera question came up"]
        }
        let allow = alert.buttons["Allow"]
        guard allow.exists else {
            return ["the system alert has no Allow button: \(alert.label)"]
        }
        // The system ignores a tap that lands right after its alert came up.
        for _ in 0 ..< 5 where alert.exists {
            pause(1.5)
            if allow.exists {
                allow.tap()
            }
            pause(1)
        }
        // A tap inside the app makes XCTest answer an alert in the way by itself.
        if alert.exists {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            pause(1.5)
        }
        return alert.exists ? ["the camera question stayed up"] : []
    }

    private func pause(_ seconds: TimeInterval) {
        RunLoop.current.run(until: Date().addingTimeInterval(seconds))
    }

    private struct Seen {
        let label: String
        let frame: CGRect
    }

    private var window: CGSize = .zero

    // Everything on screen in one reading. Each XCUIElement query takes a reading of its own, and
    // waitForExistence looks once a second, which together were most of a screen's time.
    private func look() -> [Seen] {
        guard let root = try? app.snapshot() else {
            return []
        }
        var found: [Seen] = []
        var queue: [any XCUIElementSnapshot] = [root]
        var first: CGSize?
        while let next = queue.popLast() {
            if next.elementType == .window, first == nil || next.frame.width * next.frame.height > first!.width * first!.height {
                first = next.frame.size
            }
            // A field with no label of its own is known by its hint.
            let label = next.label.isEmpty ? (next.placeholderValue ?? "") : next.label
            if !label.isEmpty {
                found.append(Seen(label: label, frame: next.frame))
            }
            queue += next.children
        }
        window = first ?? root.frame.size
        return found
    }

    // Section headings are drawn in capitals over the same words, so case never tells two screens apart.
    private func wait(for text: String, seconds: TimeInterval) -> Bool {
        let limit = Date().addingTimeInterval(seconds)
        repeat {
            // A closed drawer is in the tree with its words, to one side of the window.
            if look().contains(where: {
                $0.label.range(of: text, options: .caseInsensitive) != nil && (0 ... window.width).contains($0.frame.midX)
            }) {
                return true
            }
            pause(0.15)
        } while Date() < limit
        return false
    }

    // The control with exactly those words, or else the first that holds them, brought into reach by
    // scrolling when it is below the window.
    private func press(_ text: String) -> Bool {
        guard wait(for: text, seconds: 20) else {
            return false
        }
        pause(0.6)
        let exact = NSPredicate(format: "label ==[c] %@", text)
        let loose = NSPredicate(format: "label CONTAINS[c] %@", text)
        // Drawn disabled until the reads behind it answer, and a tap by then is lost.
        let button = app.buttons.matching(exact).firstMatch
        for _ in 0 ..< 10 where button.exists && !button.isEnabled {
            pause(0.4)
        }
        for attempt in 0 ..< 6 {
            let any = app.descendants(matching: .any)
            for query in [app.buttons.matching(exact), any.matching(exact), any.matching(loose)] {
                for index in 0 ..< min(query.count, 6) {
                    let found = query.element(boundBy: index)
                    if found.exists, found.isHittable {
                        found.tap()
                        pause(0.6)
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

    // The lit display, drawn upright and scaled down. A device with two displays lists both, and their
    // proportions are within 3% of each other, so the one the app is on is told by its size in points. An
    // app held in a smaller window than its display matches neither, and there the hinge says which is lit.
    private func photograph(_ name: String, to out: URL, hinge: Double?) -> (file: String?, size: CGSize?, remark: String?) {
        var image = XCUIScreen.main.screenshot().image
        if !fits(image.size, window), let hinge {
            let area = { (one: UIImage) in one.size.width * one.size.height }
            let all = XCUIScreen.screens.map { $0.screenshot().image }.sorted { area($0) < area($1) }
            image = all.first { fits($0.size, window) } ?? (hinge > 0 ? all.last : all.first) ?? image
        }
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
        let remark = fits(image.size, window) ? nil
            : "the display is \(Int(image.size.width)) x \(Int(image.size.height)) and the window \(Int(window.width)) x \(Int(window.height))"
        return (file, size, remark)
    }

    private func fits(_ image: CGSize, _ window: CGSize) -> Bool {
        abs(image.width - window.width) < 3 && abs(image.height - window.height) < 3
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
