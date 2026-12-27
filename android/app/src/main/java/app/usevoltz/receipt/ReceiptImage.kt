package app.usevoltz.receipt

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.RectF

// The receipt as JS drew it, and its size on paper in points, the unit a PDF page is measured in.
internal class ReceiptImage private constructor(private val bitmap: Bitmap, widthMm: Double) {
  val width: Float = (widthMm * POINTS_PER_INCH / MM_PER_INCH).toFloat()
  val height: Float = width * bitmap.height / bitmap.width

  // Draws it at `scale` of its size on paper, with its top left corner at `left` and the canvas's top.
  fun draw(canvas: Canvas, left: Float, scale: Float) {
    canvas.drawBitmap(bitmap, null, RectF(left, 0f, left + width * scale, height * scale), null)
  }

  companion object {
    private const val POINTS_PER_INCH = 72
    private const val MM_PER_INCH = 25.4

    // Null when there is no image at `path`, or none that can be read.
    fun read(path: String, widthMm: Double): ReceiptImage? =
      BitmapFactory.decodeFile(path)?.let { ReceiptImage(it, widthMm) }
  }
}
