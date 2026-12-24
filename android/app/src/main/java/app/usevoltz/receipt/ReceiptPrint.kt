package app.usevoltz.receipt

import android.content.Context
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintJob
import android.print.PrintJobInfo
import android.print.pdf.PrintedPdfDocument
import java.io.FileOutputStream
import kotlin.concurrent.thread

// The receipt as the one page the print screen asks for, per
// developer.android.com/training/printing/custom-docs. The screen asks again each time the person picks
// another printer or paper, and every call below arrives on the main thread.
internal class ReceiptPrintAdapter(
  private val context: Context,
  private val name: String,
  private val image: ReceiptImage,
) : PrintDocumentAdapter() {

  private var paper: PrintAttributes? = null

  override fun onLayout(
    oldAttributes: PrintAttributes?,
    newAttributes: PrintAttributes,
    cancellationSignal: CancellationSignal?,
    callback: LayoutResultCallback,
    extras: Bundle?,
  ) {
    if (cancellationSignal?.isCanceled == true) {
      callback.onLayoutCancelled()
      return
    }
    paper = newAttributes
    val info =
      PrintDocumentInfo.Builder(name)
        .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
        .setPageCount(1)
        .build()
    callback.onLayoutFinished(info, newAttributes != oldAttributes)
  }

  override fun onWrite(
    pages: Array<out PageRange>?,
    destination: ParcelFileDescriptor,
    cancellationSignal: CancellationSignal?,
    callback: WriteResultCallback,
  ) {
    val chosen = paper
    if (chosen == null) {
      callback.onWriteFailed(null)
      return
    }
    // The destination is a pipe that the spooler empties at its own pace, so writing it on the main
    // thread could hold the app still.
    thread(name = "receipt-print") {
      try {
        val document = PrintedPdfDocument(context, chosen)
        try {
          val page = document.startPage(0)
          try {
            // The page's canvas starts at the printable area. The receipt keeps its size on paper and only
            // shrinks to fit, since an A4 page would blow it up to a poster.
            val area = page.info.contentRect
            val scale = minOf(1f, area.width() / image.width, area.height() / image.height)
            image.draw(page.canvas, (area.width() - image.width * scale) / 2, scale)
          } finally {
            document.finishPage(page)
          }
          if (cancellationSignal?.isCanceled == true) {
            callback.onWriteCancelled()
          } else {
            // Left open, since the framework closes the descriptor once the callback is called.
            document.writeTo(FileOutputStream(destination.fileDescriptor))
            callback.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
          }
        } finally {
          document.close()
        }
      } catch (error: Exception) {
        // The print screen shows a message of its own, and the job ends as cancelled or failed.
        callback.onWriteFailed(null)
      }
    }
  }
}

// Follows a print job until there is something true to say of it, on the main thread. The platform has no
// listener for an app's own job, only a state to read again. `inFront` says whether the app is the screen in
// front, and `gone` whether the activity that opened the print screen is destroyed.
internal class PrintJobWatch(
  private val job: PrintJob,
  private val handler: Handler,
  private val inFront: () -> Boolean,
  private val gone: () -> Boolean,
  private val onAnswer: (String) -> Unit,
) : Runnable {

  // Whether the job was seen in a print service's hands. Until then no printer has anything to answer.
  private var sent = false
  // Whether the app left the front since the call, which is the print screen opening.
  private var left = false
  private var frontAt = SystemClock.elapsedRealtime()
  // Where the wait under way began, at the call, at the first read after the app's return or at the job's
  // handover. None behind the print screen, where the person's time has no limit of its own.
  private var since: Long? = frontAt

  override fun run() {
    val answer = answer()
    if (answer == null) {
      handler.postDelayed(this, POLL_MS)
    } else {
      onAnswer(answer)
    }
  }

  private fun answer(): String? {
    val now = SystemClock.elapsedRealtime()
    val front = inFront()
    if (front) {
      frontAt = now
    }
    // The job holds the activity that printed, so the watch ends with it, and after a long time away.
    val last = gone() || now - frontAt >= AWAY_MS
    if (last && !sent) {
      return "unsent"
    }
    if (!front && !last) {
      // A state read behind the print screen is no end, since that screen can fail a job and stay up.
      if (!sent) {
        left = true
        since = null
      }
      return null
    }
    val info =
      try {
        job.info
      } catch (error: RuntimeException) {
        null
      }
    when (info?.state) {
      PrintJobInfo.STATE_COMPLETED ->
        return when (info.printerId?.localId) {
          null,
          PDF_PRINTER -> "saved"
          else -> "completed"
        }
      PrintJobInfo.STATE_CANCELED -> return "cancelled"
      PrintJobInfo.STATE_QUEUED,
      PrintJobInfo.STATE_STARTED,
      PrintJobInfo.STATE_BLOCKED ->
        if (!sent) {
          sent = true
          since = now
        }
    }
    val waited = now - (since ?: now.also { since = it })
    if (sent) {
      return when {
        info?.state == PrintJobInfo.STATE_FAILED -> "failed"
        waited < WAIT_MS && !last -> null
        // A blocked job goes on by itself once the printer is ready, and it stays in the phone's queue.
        info?.state == PrintJobInfo.STATE_BLOCKED -> "blocked"
        else -> "noAnswer"
      }
    }
    return when {
      waited < (if (left) SETTLE_MS else WAIT_MS) -> null
      info?.state == PrintJobInfo.STATE_FAILED -> "failed"
      // The print screen never came up, and the one intent that opens it is spent.
      info?.state == PrintJobInfo.STATE_CREATED && !left -> "failed"
      // The app's icon takes the print screen down from behind, and the platform then leaves the job as
      // created for good, with nothing left that could send it.
      else -> "unsent"
    }
  }

  private companion object {
    // The print screen's own Save as PDF, which completes a job as a printer would. AOSP's PrintActivity
    // gives it this local id, and nothing else public says that the job went to a file.
    const val PDF_PRINTER = "PDF printer"
    const val POLL_MS = 500L
    // For the printer, once it has the job.
    const val WAIT_MS = 30_000L
    // For the print screen's last word, which reaches the app a moment after the app is back in front.
    const val SETTLE_MS = 3_000L
    // RELOCK_AFTER_OWN_MS in src/wallet/relock.ts. A later return meets the lock, or in charge mode, which has
    // none, a receipt that says nothing of its print.
    const val AWAY_MS = 600_000L
  }
}
