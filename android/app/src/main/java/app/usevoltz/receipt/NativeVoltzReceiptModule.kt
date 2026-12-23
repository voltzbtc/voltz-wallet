package app.usevoltz.receipt

import android.app.ActivityManager
import android.graphics.pdf.PdfDocument
import app.usevoltz.store.NativeVoltzReceiptSpec
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import java.io.File
import java.io.FileOutputStream
import kotlin.math.ceil

// The receipt's native side, for src/wallet/receiptOut.ts. It relays what the platform says and decides
// nothing, since what the counter may offer from it is counterOffers' to say (src/wallet/merchant.ts). It
// draws nothing of its own either. Every output is the one PNG that JS drew, and a second layout here
// would drift from the receipt the person was shown.
class NativeVoltzReceiptModule(reactContext: ReactApplicationContext) : NativeVoltzReceiptSpec(reactContext) {

  override fun lockState(promise: Promise) {
    val state =
      try {
        reactApplicationContext.getSystemService(ActivityManager::class.java)?.lockTaskModeState
      } catch (error: Exception) {
        promise.reject(E_FAILED, error.message, error)
        return
      }
    promise.resolve(
      when (state) {
        ActivityManager.LOCK_TASK_MODE_NONE -> "none"
        ActivityManager.LOCK_TASK_MODE_PINNED -> "pinned"
        ActivityManager.LOCK_TASK_MODE_LOCKED -> "locked"
        // No service, or a state newer than this build. JS shuts the phone's screens on it, as on a lock.
        else -> "unknown"
      },
    )
  }

  override fun writePdf(png: String, pdf: String, widthMm: Double, promise: Promise) {
    val image = ReceiptImage.read(png, widthMm)
    if (image == null) {
      promise.reject(E_FAILED, "the receipt's image could not be read")
      return
    }
    val file = File(pdf)
    try {
      val document = PdfDocument()
      try {
        // A page is whole points. Rounded up, so it never cuts the image, whose own edges are white.
        val size = PdfDocument.PageInfo.Builder(ceil(image.width).toInt(), ceil(image.height).toInt(), 1).create()
        val page = document.startPage(size)
        try {
          image.draw(page.canvas, 0f, 1f)
        } finally {
          // A document refuses to close over a page left open, which would hide the drawing's own error.
          document.finishPage(page)
        }
        FileOutputStream(file).use { document.writeTo(it) }
      } finally {
        document.close()
      }
      promise.resolve(null)
    } catch (error: Exception) {
      file.delete()
      promise.reject(E_FAILED, error.message, error)
    }
  }

  companion object {
    const val NAME = NativeVoltzReceiptSpec.NAME
    private const val E_FAILED = "E_FAILED"
  }
}
