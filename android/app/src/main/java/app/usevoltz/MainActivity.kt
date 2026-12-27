package app.usevoltz

import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import androidx.core.view.WindowInsetsControllerCompat
import app.usevoltz.display.WindowSize
import app.usevoltz.privacy.PrivacyCover
import app.usevoltz.privacy.SecureWindow
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  // The window starts with FLAG_SECURE, and SecureWindow alone decides when a screenshot may be taken:
  // never while the recovery words, a passphrase or a PIN pad is on screen.
  //
  // The saved state is dropped by choice: react-native-screens' fragments throw when the system
  // restores them, which a per-app language change or a return to an app the system killed in the
  // background both do. Both paths were measured on an API 36 emulator, crashing with the state
  // passed and drawing the PIN screen again without it. React draws the screens again from JS. The
  // route the library's README documents keeps the state and sets RNScreensFragmentFactory instead.
  //
  // FLAG_SECURE does not reach accessibility services, which read the text of every view. From
  // Android 14 a view marked accessibility data sensitive answers only services declared as
  // accessibility tools (TalkBack, Switch Access, Voice Access), and a view's descendants inherit the
  // mark (View.calculateAccessibilityDataSensitive). Marked on the decor before the window is attached,
  // it covers every view the window draws, so the recovery words and the passphrase carry it on every
  // screen that draws them, whatever field or grid draws them. It stays for as long as the window does,
  // whether FLAG_SECURE is set or not. A React Native Modal is a window of its own that the mark does
  // not reach, and none draws either; __tests__/androidActivity.test.ts holds both.
  override fun onCreate(savedInstanceState: Bundle?) {
    SecureWindow.onCreate(this)
    super.onCreate(null)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      window.decorView.setAccessibilityDataSensitive(View.ACCESSIBILITY_DATA_SENSITIVE_YES)
    }
  }

  // Stamps the leave and raises the cover before super, which is where React Native hears of the
  // pause, so the time away and the cover never wait on JS, and the cover is the top window before the
  // system can freeze the process. The JS side lowers it once it has decided (src/hooks/useRelock.ts).
  // The window is secured first, which also covers the pauses the cover raises nothing for.
  override fun onPause() {
    SecureWindow.onPause()
    PrivacyCover.onPause(this)
    super.onPause()
  }

  // Before super, so a new activity that replaces one destroyed while away is covered before React
  // Native hears of the return.
  override fun onResume() {
    PrivacyCover.onResume(this)
    super.onResume()
  }

  // The return is complete only here: a biometric prompt shown before it fails, so the JS side waits
  // for it before deciding, and the cover ignores a hide that comes sooner.
  override fun onPostResume() {
    super.onPostResume()
    PrivacyCover.onPostResume()
    SecureWindow.onPostResume()
  }

  override fun onDestroy() {
    PrivacyCover.release(this)
    SecureWindow.onDestroy(this)
    super.onDestroy()
  }

  // React Native sets the navigation bar's buttons light or dark once, from the night mode the window
  // was created in (WindowUtil.enableEdgeToEdge). The app's appearance reaches the night mode through
  // Appearance.setColorScheme without recreating the activity, since configChanges holds uiMode, so the
  // buttons follow it here as enableEdgeToEdge would have set them. The status bar's icons follow the
  // StatusBar component in JS.
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    WindowSize.sendAgain(this)
    PrivacyCover.repaint(this)
    val dark = (newConfig.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    val bars = WindowInsetsControllerCompat(window, window.decorView)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      if (window.isNavigationBarContrastEnforced) {
        bars.isAppearanceLightNavigationBars = !dark
      }
    } else {
      val light = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !dark
      // The scrims React Native draws below API 29 (WindowUtil.LightNavigationBarColor and
      // DarkNavigationBarColor), which are internal to it.
      @Suppress("DEPRECATION")
      window.navigationBarColor =
        if (light) Color.argb(0xe6, 0xff, 0xff, 0xff) else Color.argb(0x80, 0x1b, 0x1b, 0x1b)
      bars.isAppearanceLightNavigationBars = light
    }
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "VoltzWallet"

  // A zap invoice, a lightning URI, opened while the app is already running (singleTask) arrives here.
  // Forward to React (super) so JS's Linking 'url' event fires, and update the activity intent so a
  // later getInitialURL() sees it too.
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
  }

  /**
   * Returns the instance of the [ReactActivityDelegate]. [DefaultReactActivityDelegate] enables the
   * New Architecture through the single boolean flag [fabricEnabled].
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
