package app.usevoltz.privacy

import android.content.Context
import android.graphics.Canvas
import android.view.View
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.views.view.ReactViewGroup
import com.facebook.react.views.view.ReactViewManager

// The two views src/components/SecretScreen.tsx mounts, which tell SecureWindow what is on screen. They
// are plain view managers with no codegen spec: Fabric takes them through its interop
// (ComponentDescriptorRegistry.cpp, useFabricInterop), and a spec would also generate code for iOS,
// where neither exists.

// Holds a screen that draws a secret. Being its ancestor is what makes the guard sound: no view is drawn
// unless every ancestor is attached, so the secret is never on screen without this one counted, through
// any transition.
internal class SecretView(context: Context) : ReactViewGroup(context) {

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    SecureWindow.secretAttached(this)
    // Measurement branch only: a busy main thread between the flag and its traversal.
    val stall = android.provider.Settings.Global.getInt(context.contentResolver, "voltz_test_stall_ms", 0)
    if (stall > 0) Thread.sleep(stall.toLong())
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    SecureWindow.secretDetached(this)
  }

  override fun dispatchDraw(canvas: Canvas) {
    val wait = SecureWindow.untilDrawable()
    if (wait > 0) {
      postInvalidateDelayed(wait)
      return
    }
    super.dispatchDraw(canvas)
  }
}

internal class SecretViewManager : ReactViewManager() {
  override fun getName(): String = "VoltzSecretView"

  override fun createViewInstance(context: ThemedReactContext): ReactViewGroup = SecretView(context)
}

// Says that an ordinary screen is up. It draws nothing.
internal class OrdinaryView(context: Context) : View(context) {

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    SecureWindow.ordinaryAttached(this)
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    SecureWindow.ordinaryDetached(this)
  }
}

internal class OrdinaryViewManager : SimpleViewManager<OrdinaryView>() {
  override fun getName(): String = "VoltzOrdinaryView"

  override fun createViewInstance(context: ThemedReactContext): OrdinaryView = OrdinaryView(context)
}
