import Network
import UIKit

// The receipt's native side, for src/wallet/receiptOut.ts. It relays what the platform says and decides
// nothing, since what the counter may offer from it is counterOffers' to say (src/wallet/merchant.ts). It
// draws nothing of its own either. Every output is the one PNG that JS drew, and a second layout here
// would drift from the receipt the person was shown. Nothing is logged or kept on disk.
@objcMembers public final class VoltzReceiptCore: NSObject {
  public typealias Reject = (String, String) -> Void

  public static let shared = VoltzReceiptCore()

  private static let failed = "E_FAILED"

  private let controller: @MainActor () -> UIPrintInteractionController
  private let picker: @MainActor (UIPrinter?) -> UIPrinterPickerController
  private let contact: @MainActor (UIPrinter, @escaping (Bool) -> Void) -> Void
  private let presenter: @MainActor () -> UIViewController?
  private let guided: @MainActor () -> Bool

  // Main thread only. The printers this process picked or reached, by URL. One made from its URL alone takes a
  // print as well, since the system then asks it for its paper.
  private var printers: [String: UIPrinter] = [:]
  private var job: ReceiptPrintJob?
  private var pick: PrinterPick?

  init(
    controller: @escaping @MainActor () -> UIPrintInteractionController = { .shared },
    picker: @escaping @MainActor (UIPrinter?) -> UIPrinterPickerController = {
      UIPrinterPickerController(initiallySelectedPrinter: $0)
    },
    contact: @escaping @MainActor (UIPrinter, @escaping (Bool) -> Void) -> Void = {
      $0.contactPrinter($1)
    },
    presenter: @escaping @MainActor () -> UIViewController? = { VoltzReceiptCore.topController() },
    guided: @escaping @MainActor () -> Bool = { UIAccessibility.isGuidedAccessEnabled }
  ) {
    self.controller = controller
    self.picker = picker
    self.contact = contact
    self.presenter = presenter
    self.guided = guided
    super.init()
  }

  public func lockState(_ resolve: @escaping (String) -> Void) {
    DispatchQueue.main.async {
      resolve(self.guided() ? "guided" : "none")
    }
  }

  public func writePdf(_ png: String, pdf: String, widthMm: Double, resolve: @escaping () -> Void, reject: @escaping Reject) {
    guard let receipt = ReceiptImage(path: png, widthMm: widthMm) else {
      reject(Self.failed, "the receipt's image could not be read")
      return
    }
    // A page is whole points. Rounded up, so it never cuts the image, whose own edges are white.
    let page = CGRect(x: 0, y: 0, width: receipt.size.width.rounded(.up), height: receipt.size.height.rounded(.up))
    do {
      try UIGraphicsPDFRenderer(bounds: page).writePDF(to: URL(fileURLWithPath: pdf)) { context in
        context.beginPage()
        receipt.image.draw(in: CGRect(origin: .zero, size: receipt.size))
      }
      resolve()
    } catch {
      try? FileManager.default.removeItem(atPath: pdf)
      reject(Self.failed, error.localizedDescription)
    }
  }

  public func printAvailable(_ resolve: @escaping (Bool) -> Void) {
    DispatchQueue.main.async {
      resolve(UIPrintInteractionController.isPrintingAvailable)
    }
  }

  public func print(
    _ png: String,
    name: String,
    widthMm: Double,
    resolve: @escaping (String) -> Void,
    reject: @escaping Reject
  ) {
    DispatchQueue.main.async {
      self.start(png, name: name, widthMm: widthMm, on: nil, resolve: resolve, reject: reject)
    }
  }

  public func pickPrinter(
    _ current: String?,
    resolve: @escaping ([String: String]?) -> Void,
    reject: @escaping Reject
  ) {
    DispatchQueue.main.async {
      // A list still up is answered for as closed, so a list that never says how it ended cannot keep the
      // next one away.
      self.pick?.close()
      guard let over = self.presenter() else {
        reject(Self.failed, "no view controller to pick over")
        return
      }
      let shown = current.flatMap { self.printers[$0] ?? URL(string: $0).map(UIPrinter.init) }
      let picker = self.picker(shown)
      let pick = PrinterPick(picker, over: over, resolve: resolve)
      self.pick = pick
      let opened = picker.present(animated: true) { picker, selected, error in
        if self.pick === pick {
          self.pick = nil
        }
        guard selected, error == nil, let printer = picker.selectedPrinter else {
          pick.answer(nil)
          return
        }
        let url = printer.url.absoluteString
        self.printers[url] = printer
        pick.answer(["url": url, "name": printer.displayName])
      }
      if !opened {
        self.pick = nil
        reject(Self.failed, "the list of printers could not open")
      }
    }
  }

  // Whether the printer itself answers, which can take 30 seconds, per UIPrinter.contactPrinter. The system
  // answers yes from memory for a URL it has printed on, with the printer off as well, so the question goes
  // out under the other spelling of the printer's name. Nothing prints on that spelling, or the system would
  // answer for it from memory too.
  public func reachPrinter(_ url: String, resolve: @escaping (Bool) -> Void) {
    DispatchQueue.main.async {
      guard let address = URL(string: url) else {
        resolve(false)
        return
      }
      let printer = self.printers[url] ?? UIPrinter(url: address)
      let asked = Self.otherSpelling(url).flatMap(URL.init).map(UIPrinter.init) ?? printer
      self.contact(asked) { available in
        DispatchQueue.main.async {
          if available {
            self.printers[url] = printer
          }
          resolve(available)
        }
      }
    }
  }

  // The same printer with the final dot of its host dropped, or added where there is none. Both names lead to
  // one host, and what the system remembers is the exact URL. Nil for an address in numbers, which has one
  // spelling alone.
  static func otherSpelling(_ url: String) -> String? {
    guard let parts = URLComponents(string: url), let host = parts.rangeOfHost, var other = parts.string else {
      return nil
    }
    let dotted = other[host].hasSuffix(".")
    let name = String(dotted ? other[host].dropLast() : other[host])
    guard !name.isEmpty, !name.contains(":"), IPv4Address(name) == nil else {
      return nil
    }
    other.replaceSubrange(host, with: dotted ? name : name + ".")
    return other
  }

  // Prints on a printer that was picked or reached in this process, and on no other. It never opens the
  // print screen, which would show the owner's things to whoever holds the phone.
  public func printTo(
    _ png: String,
    name: String,
    widthMm: Double,
    url: String,
    resolve: @escaping (String) -> Void,
    reject: @escaping Reject
  ) {
    DispatchQueue.main.async {
      guard let printer = self.printers[url] else {
        resolve("unavailable")
        return
      }
      self.start(png, name: name, widthMm: widthMm, on: printer, resolve: resolve, reject: reject)
    }
  }

  @MainActor private func start(
    _ png: String,
    name: String,
    widthMm: Double,
    on printer: UIPrinter?,
    resolve: @escaping (String) -> Void,
    reject: @escaping Reject
  ) {
    // The system has one print controller, and what is set on it now would change the page of a print it
    // has not ended yet. This receipt went nowhere, so there is no paper of it to look for.
    guard job == nil else {
      resolve("failed")
      return
    }
    guard let receipt = ReceiptImage(path: png, widthMm: widthMm) else {
      reject(Self.failed, "the receipt's image could not be read")
      return
    }
    guard let over = presenter() else {
      reject(Self.failed, "no view controller to print over")
      return
    }
    let controller = self.controller()
    let job = ReceiptPrintJob(receipt, over: over, resolve: resolve)
    let info = UIPrintInfo.printInfo()
    // The print queue adds an extension of its own.
    info.jobName = (name as NSString).deletingPathExtension
    info.outputType = .grayscale
    controller.printInfo = info
    controller.printPageRenderer = ReceiptPage(receipt)
    controller.delegate = job
    self.job = job
    let ended: UIPrintInteractionController.CompletionHandler = { controller, completed, error in
      // The system names the printer only once a job is its own. The print screen also shares the page to
      // apps and files, and it calls that completed too, with no printer named.
      let printed = printer != nil || controller.printInfo?.printerID != nil
      self.release(job, controller)
      job.answer(error != nil ? "failed" : !completed ? "cancelled" : printed ? "completed" : "unsent")
    }
    let opened = printer.map { controller.print(to: $0, completionHandler: ended) }
      ?? controller.present(animated: true, completionHandler: ended)
    if !opened {
      release(job, controller)
      reject(Self.failed, "the print could not start")
    }
  }

  // The shared controller outlives the print, so the receipt is taken off it.
  @MainActor private func release(_ job: ReceiptPrintJob, _ controller: UIPrintInteractionController) {
    guard self.job === job else {
      return
    }
    self.job = nil
    controller.printPageRenderer = nil
    controller.delegate = nil
  }

  // The topmost controller React Native presents from. The app delegate's window holds React's root, and
  // the privacy cover's window, which sits above it, is never the one to present over.
  @MainActor static func topController() -> UIViewController? {
    guard var top = UIApplication.shared.delegate?.window??.rootViewController else {
      return nil
    }
    while let next = top.presentedViewController, !next.isBeingDismissed {
      top = next
    }
    return top
  }
}

// The list of printers while it is up. The picker is no view controller, so nothing else keeps it, and it
// holds its delegate weakly.
private final class PrinterPick: NSObject, UIPrinterPickerControllerDelegate {
  private let picker: UIPrinterPickerController
  private let over: UIViewController
  private var resolve: (([String: String]?) -> Void)?

  init(
    _ picker: UIPrinterPickerController,
    over: UIViewController,
    resolve: @escaping ([String: String]?) -> Void
  ) {
    self.picker = picker
    self.over = over
    self.resolve = resolve
    super.init()
    picker.delegate = self
  }

  func close() {
    picker.dismiss(animated: false)
    answer(nil)
  }

  func answer(_ printer: [String: String]?) {
    resolve?(printer)
    resolve = nil
  }

  func printerPickerControllerParentViewController(
    _ controller: UIPrinterPickerController
  ) -> UIViewController? {
    over
  }
}
