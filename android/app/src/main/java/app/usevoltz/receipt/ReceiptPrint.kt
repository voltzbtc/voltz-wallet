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

// Follows a print job to its end, on the main thread. The platform has no listener for an app's own job,
// only a state to read again. `inFront` says whether the app is the screen in front.
internal class PrintJobWatch(
  private val job: PrintJob,
  private val handler: Handler,
  private val inFront: () -> Boolean,
  private val onAnswer: (String) -> Unit,
) : Runnable {

  private var deadline = SystemClock.elapsedRealtime() + WAIT_MS

  override fun run() {
    val state =
      try {
        job.info.state
      } catch (error: RuntimeException) {
        // The job was handed over, so a state that cannot be read is no proof that it did not print.
        onAnswer("noAnswer")
        return
      }
    val ended =
      when (state) {
        PrintJobInfo.STATE_COMPLETED -> "completed"
        PrintJobInfo.STATE_FAILED -> "failed"
        PrintJobInfo.STATE_CANCELED -> "cancelled"
        else -> null
      }
    if (ended != null) {
      onAnswer(ended)
      return
    }
    val now = SystemClock.elapsedRealtime()
    // The person may stay on the print screen for as long as they like. The wait is the printer's alone, so
    // it starts when that screen is gone.
    if (state == PrintJobInfo.STATE_CREATED && !inFront()) {
      deadline = now + WAIT_MS
    }
    if (now >= deadline) {
      // A blocked job goes on by itself once the printer is ready, so it counts only when it stands blocked
      // at the end. It stays in the phone's print queue.
      onAnswer(if (state == PrintJobInfo.STATE_BLOCKED) "blocked" else "noAnswer")
      return
    }
    handler.postDelayed(this, POLL_MS)
  }

  private companion object {
    const val WAIT_MS = 30_000L
    const val POLL_MS = 500L
  }
}
