package app.usevoltz.privacy

import android.annotation.SuppressLint
import android.app.Activity
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.Window
import android.view.WindowManager
import com.facebook.react.interfaces.ExtraWindowEventListener

// The one writer of the activity window's FLAG_SECURE, which blocks screenshots, recordings and the
// recents thumbnail at once, and of the same flag on every React Native Modal, each a window of its own.
// The window is secure from onCreate and whenever anything below is unknown.
// It opens only while all of these hold: the system agreed to keep the app out of the recents thumbnail,
// the app is in front, JS has an ordinary screen up (OrdinaryView) and no screen with a secret is
// attached (SecretView).
//
// The views say so themselves as they attach, on the main thread and inside the mount that adds them.
// The flag then travels in the same traversal that first lays them out, ahead of its draw, which a call
// from JS could not promise. A screen that react-native-screens pops stays attached until its exit
// animation ends (ViewGroup.removeViewInternal keeps a transitioning child), so the flag outlives it.
//
// Phoenix marks chosen screens the same way (MarkWindowSecure) and Zeus keeps the recents thumbnail
// blank the same way (MainActivity.kt). Main thread only, as View attachment and the activity's
// callbacks are.
internal object SecureWindow {
  private const val TAG = "VoltzPrivacy"

  // The frame on screen when a secret leaves is still the one that shows it, and the window manager may
  // apply the cleared flag before the next one is presented. About eighteen frames at 60 Hz, which also
  // spares a return that locks a window that opens and closes again before the PIN is up.
  private const val RELEASE_HOLD_MS = 300L

  // From Android 14 the attributes cross to the window manager in a one-way call (ViewRootImpl's
  // relayoutAsync), so the first frame of a secret could be presented just before the flag holds. A
  // secret that arrives in an open window is drawn only once the flag was sent this long ago, about six
  // frames at 60 Hz. Nothing answers that the flag holds, so the wait is a time and not a signal.
  private const val SETTLE_MS = 100L

  private val main = Handler(Looper.getMainLooper())
  private var activity: Activity? = null
  private var recentsBlank = false
  private var away = true
  // When the flag of the activity's window left for the window manager, null until it has.
  private var sentAt: Long? = null
  private val secrets = mutableSetOf<View>()
  private val ordinary = mutableSetOf<View>()
  private val modals = mutableSetOf<Window>()
  // Setting the flag only schedules the traversal that sends it, and a main thread busy in between would
  // spend the whole wait before the flag left. The scheduled traversal holds back every message posted
  // after it (the sync barrier of ViewRootImpl.scheduleTraversals), so this one runs once it is sent.
  private val sent = Runnable { sentAt = SystemClock.uptimeMillis() }
  private val release = Runnable {
    val window = activity?.window
    if (window != null && mayOpen(window)) {
      (modals.filter(::isUp) + window).forEach { it.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
    }
  }

  // A Modal copies the activity's flag once, as it opens (ReactModalHostView.showOrUpdate). One that
  // opened over an ordinary screen would stay readable in a thumbnail taken from inside another app's
  // activity, and one that opened during the hold would refuse a screenshot for as long as it is up, so
  // each follows the activity's window until it closes.
  val modalWindows =
    object : ExtraWindowEventListener {
      override fun onExtraWindowCreate(window: Window) {
        modals.add(window)
        settle()
      }

      override fun onExtraWindowDestroy(window: Window) {
        modals.remove(window)
      }
    }

  // Before super.onCreate, so the window is never added without the flag.
  fun onCreate(created: Activity) {
    activity = created
    away = true
    secure(created.window)
    recentsBlank = blankRecents(created)
  }

  // Before super.onPause. The flag covers what the recents setting does not: with a translucent activity
  // of another app on top in this task (a permission dialog, the store's sheet), the system reads that
  // activity's setting and draws the whole task (TaskSnapshotController.getSnapshotMode), in which a
  // secure window comes out black.
  fun onPause() {
    away = true
    settle()
  }

  fun onPostResume() {
    away = false
    settle()
  }

  fun onDestroy(destroyed: Activity) {
    if (activity === destroyed) {
      main.removeCallbacks(release)
      activity = null
    }
  }

  fun secretAttached(view: View) {
    secrets.add(view)
    settle()
  }

  fun secretDetached(view: View) {
    secrets.remove(view)
    settle()
  }

  fun ordinaryAttached(view: View) {
    ordinary.add(view)
    settle()
  }

  fun ordinaryDetached(view: View) {
    ordinary.remove(view)
    settle()
  }

  // How long a secret still waits to be drawn, zero or less once the window is taken to hold the flag.
  fun untilDrawable(): Long {
    val window = activity?.window ?: return SETTLE_MS
    val at = sentAt
    return if (at != null && isSecure(window)) at + SETTLE_MS - SystemClock.uptimeMillis() else SETTLE_MS
  }

  // Closing is at once; opening waits, and every change starts the wait again.
  private fun settle() {
    main.removeCallbacks(release)
    val window = activity?.window ?: return
    val shown = modals.filter(::isUp) + window
    if (!mayOpen(window)) {
      shown.forEach(::secure)
    } else if (shown.any(::isSecure)) {
      main.postDelayed(release, RELEASE_HOLD_MS)
    }
  }

  // A window the window manager no longer has throws on a change of its attributes.
  private fun isUp(window: Window): Boolean = window.peekDecorView()?.parent != null

  // An ordinary screen of a window on its way out says nothing about the one that replaced it. A secret
  // counts wherever it is.
  private fun mayOpen(window: Window): Boolean =
    recentsBlank && !away && secrets.isEmpty() && ordinary.any { it.rootView === window.peekDecorView() }

  private fun isSecure(window: Window): Boolean =
    (window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE) != 0

  private fun test(window: Window, key: String): Boolean =
    android.provider.Settings.Global.getInt(window.context.contentResolver, key, 0) == 1

  private fun secure(window: Window) {
    if (test(window, "voltz_test_never_secure")) return
    if (!isSecure(window)) {
      window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      if (window === activity?.window) {
        sentAt = null
        main.removeCallbacks(sent)
        // Measurement branch only: the controls that must leak, so a clean recording means something.
        if (test(window, "voltz_test_old_wait")) sentAt = SystemClock.uptimeMillis() else main.post(sent)
      }
    }
  }

  // Takes the app's content out of the recents thumbnail without blocking a screenshot. The launcher's
  // swipe takes that thumbnail before onPause (RecentsAnimationController.screenshotTask), so nothing
  // done on the way out can stand in for it. The public call is API 33. From API 26 to 32 the same
  // switch is a hidden method that its greylist leaves open to every target SDK. Android 7 has neither,
  // so there, and wherever the call fails, the window stays secure for good.
  @SuppressLint("DiscouragedPrivateApi", "PrivateApi")
  private fun blankRecents(created: Activity): Boolean =
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        created.setRecentsScreenshotEnabled(false)
      } else {
        Activity::class.java
          .getMethod("setDisablePreviewScreenshots", Boolean::class.javaPrimitiveType)
          .invoke(created, true)
      }
      true
    } catch (error: Exception) {
      Log.w(TAG, "recents thumbnail not blanked, the window stays secure", error)
      false
    }
}
