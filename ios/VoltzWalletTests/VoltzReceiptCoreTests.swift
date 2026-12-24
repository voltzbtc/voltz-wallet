import CoreGraphics
import UIKit
import XCTest

// The receipt's core, with the system's print controller, its list of printers and the contact with a
// printer stood in for, since a simulator has no printer. What the stand-ins answer is what iOS 27.3
// answered to a printer on the same network.
final class VoltzReceiptCoreTests: XCTestCase {
  private static let counter = "ipps://counter.local.:631/ipp/print"
  private static let office = "ipps://office.local.:631/ipp/print"
  private static let name = "voltz-receipt-2026-12-21.pdf"

  private var folder: URL!
  private var png: String!
  private var prints: FakePrints!
  private var lists: [FakeList] = []
  // The printers that are on, under the URL each was picked with.
  private var reachable: Set<String> = []
  // Every URL the system was asked about.
  private var asked: [String] = []
  private var presenter: UIViewController?
  private var guided = false
  private var core: VoltzReceiptCore!

  @MainActor override func setUpWithError() throws {
    folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    png = try image(width: 384, height: 768)
    prints = FakePrints()
    lists = []
    reachable = []
    asked = []
    presenter = UIViewController()
    core = newProcess()
  }

  @MainActor private func newProcess() -> VoltzReceiptCore {
    VoltzReceiptCore(
      controller: { self.prints },
      picker: { shown in
        let list = FakeList()
        list.shown = shown
        self.lists.append(list)
        return list
      },
      contact: { $1(self.contact($0.url.absoluteString)) },
      presenter: { self.presenter },
      guided: { self.guided }
    )
  }

  // As iOS 27.3 answers. A URL it has printed on is a yes from memory, and any other is asked of the printer,
  // which answers to its name with and without the final dot.
  private func contact(_ url: String) -> Bool {
    let bare = { (url: String) in url.replacingOccurrences(of: ".:", with: ":") }
    asked.append(url)
    return prints.sentTo.contains(url) || reachable.contains { bare($0) == bare(url) }
  }

  override func tearDownWithError() throws {
    try FileManager.default.removeItem(at: folder)
  }

  // The size on paper

  @MainActor func testTheReceiptKeepsItsSizeOnALargePageAndSitsAtTheTopOfIt() throws {
    let receipt = try XCTUnwrap(ReceiptImage(path: png, widthMm: 58))
    XCTAssertEqual(receipt.size.width, 58 * 72 / 25.4, accuracy: 0.001)
    XCTAssertEqual(receipt.size.height, receipt.size.width * 2, accuracy: 0.001)
    let frame = receipt.frame(in: CGRect(x: 18, y: 40, width: 559, height: 762))
    XCTAssertEqual(frame.size.width, receipt.size.width, accuracy: 0.001)
    XCTAssertEqual(frame.size.height, receipt.size.height, accuracy: 0.001)
    XCTAssertEqual(frame.minY, 40)
    XCTAssertEqual(frame.midX, 18 + 559 / 2, accuracy: 0.001)
  }

  @MainActor func testTheReceiptShrinksToTheHeadOfANarrowRollAndToAShortPage() throws {
    let receipt = try XCTUnwrap(ReceiptImage(path: png, widthMm: 58))
    let head = CGFloat(48 * 72 / 25.4)
    let narrow = receipt.frame(in: CGRect(x: 0, y: 0, width: head, height: 5000))
    XCTAssertEqual(narrow.width, head, accuracy: 0.001)
    XCTAssertEqual(narrow.height, head * 2, accuracy: 0.001)
    let short = receipt.frame(in: CGRect(x: 0, y: 0, width: 500, height: 100))
    XCTAssertEqual(short.height, 100, accuracy: 0.001)
    XCTAssertEqual(short.width, 50, accuracy: 0.001)
  }

  @MainActor func testARollIsCutWhereTheReceiptEndsWithItsOwnMarginsAndNeverBefore() throws {
    let receipt = try XCTUnwrap(ReceiptImage(path: png, widthMm: 58))
    // 80 mm paper, which the receipt fits at its size, and 58 mm paper, whose head is narrower than it.
    for (paper, head) in [(80.0, 72.0), (58.0, 48.0)] {
      let point = 72 / 25.4
      let roll = CGSize(width: paper * point, height: 5669)
      let printable = CGRect(x: (paper - head) / 2 * point, y: 10, width: head * point, height: 5669 - 24)
      let cut = receipt.cutLength(paper: roll, printable: printable)
      let left = CGRect(x: printable.minX, y: 10, width: printable.width, height: cut - 24)
      let drawn = receipt.frame(in: left)
      XCTAssertEqual(drawn.width, min(58, head) * point, accuracy: 0.001, "\(paper) mm")
      XCTAssertEqual(left.height, drawn.height, accuracy: 1, "\(paper) mm")
    }
  }

  // The PDF

  @MainActor func testThePdfIsOnePageOfTheReceiptsSize() throws {
    let pdf = folder.appendingPathComponent(Self.name)
    var ended = false
    core.writePdf(png, pdf: pdf.path, widthMm: 58, resolve: { ended = true }, reject: { XCTFail($1) })
    XCTAssertTrue(ended)
    let document = try XCTUnwrap(CGPDFDocument(pdf as CFURL))
    XCTAssertEqual(document.numberOfPages, 1)
    let page = try XCTUnwrap(document.page(at: 1)).getBoxRect(.mediaBox)
    XCTAssertEqual(page.width, 165)
    XCTAssertEqual(page.height, 329)
  }

  @MainActor func testAPdfThatCannotBeMadeIsRefusedAndLeavesNoFile() throws {
    let pdf = folder.appendingPathComponent(Self.name)
    let broken = folder.appendingPathComponent("broken.png")
    try Data("not an image".utf8).write(to: broken)
    for image in [broken.path, folder.appendingPathComponent("gone.png").path] {
      var refused = false
      core.writePdf(image, pdf: pdf.path, widthMm: 58, resolve: { XCTFail("wrote \(image)") }, reject: { _, _ in refused = true })
      XCTAssertTrue(refused)
      XCTAssertFalse(FileManager.default.fileExists(atPath: pdf.path))
    }
    // A file that refuses the write stands for one cut short, which a share would otherwise send.
    try Data("%PDF cut short".utf8).write(to: pdf)
    try FileManager.default.setAttributes([.posixPermissions: 0o444], ofItemAtPath: pdf.path)
    var refused = false
    core.writePdf(png, pdf: pdf.path, widthMm: 58, resolve: { XCTFail("wrote over it") }, reject: { _, _ in refused = true })
    XCTAssertTrue(refused)
    XCTAssertFalse(FileManager.default.fileExists(atPath: pdf.path))
  }

  // The phone's print screen

  @MainActor func testWhatBecameOfAPrintFromThePrintScreen() throws {
    let cases: [(completed: Bool, error: Error?, printer: String?, word: String)] = [
      (true, nil, Self.office, "completed"),
      // Copy and Save to Files, from the print screen's own share button.
      (true, nil, nil, "unsent"),
      (false, nil, nil, "cancelled"),
      (false, nil, Self.office, "cancelled"),
      (false, UIPrintError(.jobFailed), Self.office, "failed"),
      (true, UIPrintError(.jobFailed), Self.office, "failed"),
    ]
    for each in cases {
      let answer = printOpen()
      XCTAssertNil(answer.word)
      prints.printInfo?.printerID = each.printer
      prints.end(each.completed, each.error)
      XCTAssertEqual(answer.word, each.word, "\(each)")
    }
    XCTAssertEqual(prints.screens, cases.count)
    XCTAssertEqual(prints.sentTo, [])
  }

  @MainActor func testThePrintScreenGetsOnePageOverTheAppAndLetsGoOfItAtTheEnd() throws {
    let answer = printOpen()
    XCTAssertEqual(prints.printPageRenderer?.numberOfPages, 1)
    XCTAssertEqual(prints.printInfo?.jobName, "voltz-receipt-2026-12-21")
    XCTAssertEqual(prints.printInfo?.outputType, .grayscale)
    let delegate = try XCTUnwrap(prints.delegate)
    XCTAssertIdentical(delegate.printInteractionControllerParentViewController?(prints), presenter)
    prints.end(false, nil)
    XCTAssertEqual(answer.word, "cancelled")
    XCTAssertNil(prints.printPageRenderer)
    XCTAssertNil(prints.delegate)
  }

  // The print screen asks for its page again and again, and the next receipt removes the file.
  @MainActor func testThePageIsDrawnWithItsFileGone() throws {
    _ = printOpen()
    try FileManager.default.removeItem(atPath: png)
    let page = try XCTUnwrap(prints.printPageRenderer)
    let area = CGRect(x: 0, y: 0, width: 200, height: 400)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let drawn = UIGraphicsImageRenderer(bounds: area, format: format).image { context in
      UIColor.white.setFill()
      context.fill(area)
      page.drawPage(at: 0, in: area)
    }
    // The image is black, 164 points wide in the middle of 200.
    XCTAssertEqual(try grey(drawn, x: 100, y: 5), 0)
    XCTAssertEqual(try grey(drawn, x: 5, y: 5), 255)
    XCTAssertEqual(try grey(drawn, x: 100, y: 395), 255)
  }

  @MainActor func testAPrintThatCannotStartIsRefusedAndTheNextOneCan() throws {
    presenter = nil
    XCTAssertTrue(printOpen().refused)
    presenter = UIViewController()
    prints.opens = false
    XCTAssertTrue(printOpen().refused)
    prints.opens = true
    let answer = printOpen()
    XCTAssertFalse(answer.refused)
    prints.printInfo?.printerID = Self.office
    prints.end(true, nil)
    XCTAssertEqual(answer.word, "completed")
  }

  // A second receipt would take the place of the first on the system's one controller.
  @MainActor func testASecondPrintLeavesTheFirstOnesPageAlone() throws {
    let first = printOpen()
    let page = try XCTUnwrap(prints.printPageRenderer)
    let second = printOpen()
    XCTAssertEqual(second.word, "noAnswer")
    XCTAssertIdentical(prints.printPageRenderer, page)
    XCTAssertEqual(prints.screens, 1)
    prints.end(false, nil)
    XCTAssertEqual(first.word, "cancelled")
  }

  // The printer the owner picked

  @MainActor func testAPrinterReachedTakesThePrintWithNoPrintScreen() throws {
    reachable = [Self.counter]
    XCTAssertEqual(reach(Self.counter), true)
    let answer = printTo(Self.counter)
    prints.end(true, nil)
    XCTAssertEqual(answer.word, "completed")
    XCTAssertEqual(prints.sentTo, [Self.counter])
    XCTAssertEqual(prints.screens, 0)
  }

  @MainActor func testAPrinterThatIsNotReachedPrintsNothingAndOpensNothing() throws {
    XCTAssertEqual(reach(Self.counter), false)
    XCTAssertEqual(printTo(Self.counter).word, "unavailable")
    reachable = [Self.office]
    XCTAssertEqual(reach(Self.office), true)
    XCTAssertEqual(printTo(Self.counter).word, "unavailable")
    XCTAssertEqual(reach(""), false)
    XCTAssertEqual(prints.sentTo, [])
    XCTAssertEqual(prints.screens, 0)
  }

  // The system says yes from memory for a URL it has printed on, in a new process too.
  @MainActor func testAPrinterPrintedOnBeforeIsAskedAgainAndPrintsNothingWhileItIsOff() throws {
    for own in [Self.counter, "ipp://counter.local:631/ipp/print"] {
      reachable = [own]
      XCTAssertEqual(reach(own), true)
      _ = printTo(own)
      prints.end(true, nil)
      let sent = prints.sentTo

      reachable = []
      XCTAssertTrue(contact(own))
      XCTAssertEqual(reach(own), false, own)
      core = newProcess()
      XCTAssertEqual(reach(own), false, own)
      XCTAssertEqual(printTo(own).word, "unavailable")
      XCTAssertEqual(prints.sentTo, sent)

      reachable = [own]
      XCTAssertEqual(reach(own), true)
      _ = printTo(own)
      prints.end(true, nil)
      XCTAssertEqual(prints.sentTo, sent + [own])
    }
  }

  // A print on the spelling asked about would make the system answer for it from memory from then on.
  @MainActor func testThePrintGoesToThePrintersOwnUrlAndNeverToTheSpellingAskedAbout() throws {
    let spellings = [Self.counter, "ipps://counter.local:631/ipp/print"]
    for (own, other) in [(spellings[0], spellings[1]), (spellings[1], spellings[0])] {
      prints.sentTo = []
      asked = []
      core = newProcess()
      reachable = [own]
      XCTAssertEqual(reach(own), true)
      _ = printTo(own)
      prints.end(true, nil)
      XCTAssertEqual(asked, [other])
      XCTAssertEqual(prints.sentTo, [own])
    }
  }

  func testTheOtherSpellingMovesTheFinalDotOfANameAndNothingElse() {
    let cases = [
      ("ipp://counter.local.:631/ipp/print", "ipp://counter.local:631/ipp/print"),
      ("ipps://Counter.local./ipp/print?a=b%2Fc.", "ipps://Counter.local/ipp/print?a=b%2Fc."),
      ("ipp://counter.example.com/ipp/print", "ipp://counter.example.com./ipp/print"),
      (
        "ipps://Counter%20%282nd%20floor%29._ipps._tcp.local.:631/",
        "ipps://Counter%20%282nd%20floor%29._ipps._tcp.local:631/"
      ),
    ]
    for (one, other) in cases {
      XCTAssertEqual(VoltzReceiptCore.otherSpelling(one), other)
      XCTAssertEqual(VoltzReceiptCore.otherSpelling(other), one)
    }
  }

  @MainActor func testAnAddressInNumbersHasNoOtherSpellingAndIsAskedAsItIs() throws {
    for url in ["ipp://192.168.0.21:631/ipp/print", "ipp://[fe80::1%25en0]:631/ipp/print", "ipp://[::1]/ipp/print"] {
      XCTAssertNil(VoltzReceiptCore.otherSpelling(url), url)
      asked = []
      reachable = [url]
      XCTAssertEqual(reach(url), true, url)
      XCTAssertEqual(asked, [url])
    }
  }

  @MainActor func testAPrintToThePickedPrinterThatDoesNotStartOpensNoPrintScreen() throws {
    reachable = [Self.counter]
    XCTAssertEqual(reach(Self.counter), true)
    prints.opens = false
    XCTAssertTrue(printTo(Self.counter).refused)
    prints.opens = true
    let answer = printTo(Self.counter)
    prints.end(false, UIPrintError(.jobFailed))
    XCTAssertEqual(answer.word, "failed")
    XCTAssertEqual(prints.screens, 0)
  }

  // The list of printers

  @MainActor func testThePrinterPickedIsNamedAndTakesThePrint() throws {
    let answer = pick(from: nil)
    let list = try XCTUnwrap(lists.first)
    XCTAssertNil(list.shown)
    XCTAssertIdentical(list.delegate?.printerPickerControllerParentViewController?(list), presenter)
    list.end(with: Self.counter)
    let picked = try XCTUnwrap(list.selectedPrinter)
    XCTAssertEqual(answer.printer, ["url": Self.counter, "name": picked.displayName])
    let sent = printTo(Self.counter)
    prints.end(true, nil)
    XCTAssertEqual(sent.word, "completed")
  }

  @MainActor func testTheListOpensOnThePrinterChosenAndClosingItPicksNone() throws {
    let answer = pick(from: Self.counter)
    let list = try XCTUnwrap(lists.first)
    XCTAssertEqual(list.shown?.url.absoluteString, Self.counter)
    list.end(with: nil)
    XCTAssertTrue(answer.closed)
    XCTAssertNil(answer.printer)
  }

  @MainActor func testASecondListClosesTheFirst() throws {
    let first = pick(from: nil)
    let second = pick(from: nil)
    XCTAssertTrue(first.closed)
    XCTAssertEqual(lists.map(\.dismissed), [true, false])
    // The first says how it ended late, which takes nothing from the second.
    lists[0].end(with: Self.office)
    XCTAssertNil(first.printer)
    XCTAssertFalse(second.closed)
    lists[1].end(with: Self.counter)
    XCTAssertEqual(second.printer?["url"], Self.counter)
  }

  // Where the system's sheets go

  // The privacy cover is a window of its own above the app's (VoltzPrivacyCover), and a sheet over it
  // would show under a return that has not been decided yet.
  @MainActor func testTheSheetsGoOverTheAppsWindowAndNeverOverTheCover() throws {
    let app = try XCTUnwrap(UIApplication.shared.delegate?.window ?? nil)
    let cover = UIWindow(windowScene: try XCTUnwrap(app.windowScene))
    cover.windowLevel = .alert + 1
    cover.rootViewController = UIViewController()
    cover.makeKeyAndVisible()
    defer {
      cover.isHidden = true
      app.makeKey()
    }
    let over = try XCTUnwrap(VoltzReceiptCore.topController())
    XCTAssertIdentical(over.viewIfLoaded?.window, app)
  }

  @MainActor func testGuidedAccessIsReadEachTimeItIsAsked() throws {
    for (on, word) in [(false, "none"), (true, "guided"), (false, "none")] {
      guided = on
      var state: String?
      core.lockState { state = $0 }
      settle()
      XCTAssertEqual(state, word)
    }
  }

  // Helpers

  private final class Answer {
    var word: String?
    var refused = false
    var printer: [String: String]?
    var closed = false
  }

  @MainActor private func printOpen() -> Answer {
    let answer = Answer()
    core.print(png, name: Self.name, widthMm: 58, resolve: { answer.word = $0 }, reject: { _, _ in answer.refused = true })
    settle()
    return answer
  }

  @MainActor private func printTo(_ url: String) -> Answer {
    let answer = Answer()
    core.printTo(
      png, name: Self.name, widthMm: 58, url: url,
      resolve: { answer.word = $0 }, reject: { _, _ in answer.refused = true }
    )
    settle()
    return answer
  }

  @MainActor private func reach(_ url: String) -> Bool? {
    var there: Bool?
    core.reachPrinter(url) { there = $0 }
    settle()
    return there
  }

  @MainActor private func pick(from current: String?) -> Answer {
    let answer = Answer()
    core.pickPrinter(
      current,
      resolve: {
        answer.printer = $0
        answer.closed = $0 == nil
      },
      reject: { _, _ in answer.refused = true }
    )
    settle()
    return answer
  }

  // The core hops to the main queue once for a call and once more for a printer's answer.
  @MainActor private func settle() {
    for _ in 0..<2 {
      let turn = expectation(description: "a turn of the main queue")
      DispatchQueue.main.async { turn.fulfill() }
      wait(for: [turn], timeout: 5)
    }
  }

  private func image(width: Int, height: Int) throws -> String {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let size = CGSize(width: width, height: height)
    let data = UIGraphicsImageRenderer(size: size, format: format).pngData { context in
      UIColor.black.setFill()
      context.fill(CGRect(origin: .zero, size: size))
    }
    let file = folder.appendingPathComponent("receipt.png")
    try data.write(to: file)
    return file.path
  }

  private func grey(_ image: UIImage, x: Int, y: Int) throws -> UInt8 {
    var pixel: UInt8 = 127
    let context = try XCTUnwrap(
      CGContext(
        data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 1,
        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
      )
    )
    let drawn = try XCTUnwrap(image.cgImage)
    context.draw(drawn, in: CGRect(x: -x, y: y - drawn.height + 1, width: drawn.width, height: drawn.height))
    return pixel
  }
}

// The system's print controller, which starts nothing and ends a print when the case says how.
private final class FakePrints: UIPrintInteractionController {
  var opens = true
  // Each time the print screen was asked for, opened or not.
  var screens = 0
  var sentTo: [String] = []
  private var ended: UIPrintInteractionController.CompletionHandler?

  override func present(
    animated: Bool,
    completionHandler completion: UIPrintInteractionController.CompletionHandler? = nil
  ) -> Bool {
    screens += 1
    ended = completion
    return opens
  }

  override func print(
    to printer: UIPrinter,
    completionHandler completion: UIPrintInteractionController.CompletionHandler? = nil
  ) -> Bool {
    if opens {
      sentTo.append(printer.url.absoluteString)
    }
    ended = completion
    return opens
  }

  func end(_ completed: Bool, _ error: Error?) {
    ended?(self, completed, error)
  }
}

private final class FakeList: UIPrinterPickerController {
  var shown: UIPrinter?
  var dismissed = false
  private var chosen: UIPrinter?
  private var ended: UIPrinterPickerController.CompletionHandler?

  override var selectedPrinter: UIPrinter? { chosen }

  override func present(
    animated: Bool,
    completionHandler completion: UIPrinterPickerController.CompletionHandler? = nil
  ) -> Bool {
    ended = completion
    return true
  }

  override func dismiss(animated: Bool) {
    dismissed = true
  }

  func end(with url: String?) {
    chosen = url.flatMap(URL.init).map(UIPrinter.init)
    ended?(self, chosen != nil, nil)
  }
}
