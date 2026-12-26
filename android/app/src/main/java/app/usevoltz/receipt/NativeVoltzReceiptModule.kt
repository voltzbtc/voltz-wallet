package app.usevoltz.receipt

import android.app.ActivityManager
import android.content.pm.PackageManager
import android.graphics.pdf.PdfDocument
import android.os.Handler
import android.os.Looper
import android.print.PrintManager
import app.usevoltz.store.NativeVoltzReceiptSpec
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.common.LifecycleState
import java.io.File
import java.io.FileOutputStream
import kotlin.math.ceil

// The receipt's native side, for src/wallet/receiptOut.ts. It relays what the platform says and decides
// nothing, since what the counter may offer from it is counterOffers' to say (src/wallet/merchant.ts). It
// draws nothing of its own either. Every output is the one PNG that JS drew, and a second layout here
// would drift from the receipt the person was shown.
class NativeVoltzReceiptModule(reactContext: ReactApplicationContext) : NativeVoltzReceiptSpec(reactContext) {

  private val main = Handler(Looper.getMainLooper())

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

  // PrintManager answers null to every call on a phone without this feature.
  override fun printAvailable(promise: Promise) {
    promise.resolve(reactApplicationContext.packageManager.hasSystemFeature(PackageManager.FEATURE_PRINTING))
  }

  override fun print(png: String, name: String, widthMm: Double, promise: Promise) {
    // Read before the print screen opens and held by the job, since that screen asks for the page later,
    // when the file may be gone.
    val image = ReceiptImage.read(png, widthMm)
    if (image == null) {
      promise.reject(E_FAILED, "the receipt's image could not be read")
      return
    }
    UiThreadUtil.runOnUiThread {
      // The print screen opens over an activity, and PrintManager refuses any other context.
      val activity = reactApplicationContext.currentActivity
      val job =
        try {
          activity
            ?.getSystemService(PrintManager::class.java)
            ?.print(name, ReceiptPrintAdapter(activity, name, image), null)
        } catch (error: Exception) {
          promise.reject(E_FAILED, error.message, error)
          return@runOnUiThread
        }
      if (job == null) {
        promise.reject(E_FAILED, "the print screen could not open")
        return@runOnUiThread
      }
      PrintJobWatch(
          job = job,
          handler = main,
          inFront = { reactApplicationContext.lifecycleState == LifecycleState.RESUMED },
          gone = { activity?.isDestroyed != false },
          onAnswer = promise::resolve,
        )
        .run()
    }
  }

  // The iPhone's printer picked ahead, which prints with no print screen. PrintManager has no such call, so
  // here no printer is picked, none is reached and nothing is sent.
  override fun pickPrinter(current: String?, promise: Promise) {
    promise.resolve(null)
  }

  override fun reachPrinter(url: String, promise: Promise) {
    promise.resolve(false)
  }

  override fun printTo(png: String, name: String, widthMm: Double, url: String, promise: Promise) {
    promise.resolve("unavailable")
  }

  // A job still followed has nobody left to answer.
  override fun invalidate() {
    main.removeCallbacksAndMessages(null)
    super.invalidate()
  }

  companion object {
    const val NAME = NativeVoltzReceiptSpec.NAME
    private const val E_FAILED = "E_FAILED"
  }
}
