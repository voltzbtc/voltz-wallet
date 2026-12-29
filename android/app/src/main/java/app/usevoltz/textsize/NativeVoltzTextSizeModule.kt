package app.usevoltz.textsize

import app.usevoltz.store.NativeVoltzTextSizeSpec
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.WritableArray
import com.facebook.react.uimanager.PixelUtil

// How large React Native draws each text size, asked of the call it draws with (TextAttributes.kt), so
// the answer cannot part from the text whatever table the system or the manufacturer uses. React Native
// refreshes the scale behind that call when it builds the view of a new activity, which a change of the
// system text size causes here, before it tells JS of the new scale.
class NativeVoltzTextSizeModule(reactContext: ReactApplicationContext) : NativeVoltzTextSizeSpec(reactContext) {

  override fun drawnSizes(): WritableArray =
    Arguments.createArray().apply {
      val density = PixelUtil.getDisplayMetricDensity()
      for (size in 1..LARGEST) {
        pushDouble((PixelUtil.toPixelFromSP(size.toFloat()) / density).toDouble())
      }
    }

  companion object {
    const val NAME = NativeVoltzTextSizeSpec.NAME

    // The system's table ends at 100, past which every size keeps the last step's ratio.
    private const val LARGEST = 100
  }
}
