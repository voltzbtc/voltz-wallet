import UIKit

// The receipt as JS drew it, and its size on paper in points, the unit a PDF page and a print are
// measured in.
struct ReceiptImage {
  let image: UIImage
  let size: CGSize

  // Nil when there is no image at `path`, or none that can be read. The bytes are read now, since a
  // print asks for its page later, when the file may be gone.
  init?(path: String, widthMm: Double) {
    guard let data = FileManager.default.contents(atPath: path),
          let image = UIImage(data: data), image.size.width > 0, widthMm > 0 else {
      return nil
    }
    let width = CGFloat(widthMm * 72 / 25.4)
    self.image = image
    size = CGSize(width: width, height: width * image.size.height / image.size.width)
  }

  // At the top of `area` and centred. The receipt keeps its size on paper and only shrinks to fit,
  // since an A4 page would blow it up to a poster.
  func frame(in area: CGRect) -> CGRect {
    let scale = min(1, area.width / size.width, area.height / size.height)
    let width = size.width * scale
    return CGRect(x: area.midX - width / 2, y: area.minY, width: width, height: size.height * scale)
  }

  // How long a roll is cut for it, the paper's own margins included. A roll has its width alone, so the
  // receipt shrinks to that and is never cut short.
  func cutLength(paper: CGSize, printable: CGRect) -> CGFloat {
    let scale = min(1, printable.width / size.width)
    return (paper.height - printable.height + size.height * scale).rounded(.up)
  }
}

// The one page of the print. A page renderer and not the PDF as `printingItem`, since the system picks
// the size of an item and only a renderer says how large the receipt lands on the paper.
final class ReceiptPage: UIPrintPageRenderer {
  private let receipt: ReceiptImage

  init(_ receipt: ReceiptImage) {
    self.receipt = receipt
    super.init()
  }

  override var numberOfPages: Int { 1 }

  override func drawPage(at pageIndex: Int, in printableRect: CGRect) {
    receipt.image.draw(in: receipt.frame(in: printableRect))
  }
}

// One print, from its start to the one answer it gives. The print controller holds its delegate weakly, so
// VoltzReceiptCore keeps the job while it runs.
//
// It leaves the paper to the system. `choosePaper` with `bestPaper` takes the smallest one loaded that holds
// the receipt, which on an office printer is an envelope, and without it the job goes to the tray that
// printer prints from. A receipt printer has its roll alone.
final class ReceiptPrintJob: NSObject, UIPrintInteractionControllerDelegate {
  private let receipt: ReceiptImage
  private let over: UIViewController
  private var resolve: ((String) -> Void)?

  init(_ receipt: ReceiptImage, over: UIViewController, resolve: @escaping (String) -> Void) {
    self.receipt = receipt
    self.over = over
    self.resolve = resolve
    super.init()
  }

  // Once, since a promise takes one answer.
  func answer(_ word: String) {
    resolve?(word)
    resolve = nil
  }

  func printInteractionControllerParentViewController(
    _ controller: UIPrintInteractionController
  ) -> UIViewController? {
    over
  }

  // Asked for a roll alone.
  func printInteractionController(
    _ controller: UIPrintInteractionController,
    cutLengthFor paper: UIPrintPaper
  ) -> CGFloat {
    receipt.cutLength(paper: paper.paperSize, printable: paper.printableRect)
  }
}
