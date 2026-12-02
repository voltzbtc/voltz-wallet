package app.usevoltz.browser

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import app.usevoltz.store.NativeVoltzBrowserSpec
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil

// Opens a partner's https page in a Custom Tab, for src/wallet/browserTab.ts. A Custom Tab is an
// ACTION_VIEW whose extras carry the session key, null for a tab with no session, which is all
// androidx.browser's CustomTabsIntent adds for a plain tab (CustomTabsIntent.Builder, EXTRA_SESSION),
// so the app needs no library for it. A browser without Custom Tabs ignores the extra and opens the
// page as a normal tab. Nothing is logged and nothing comes back from the page.
class NativeVoltzBrowserModule(reactContext: ReactApplicationContext) : NativeVoltzBrowserSpec(reactContext) {

  override fun openTab(url: String, promise: Promise) {
    val uri = Uri.parse(url)
    if (uri.scheme != "https" || uri.host.isNullOrEmpty()) {
      promise.reject(E_NOT_HTTPS, "only an https page opens in a tab")
      return
    }
    UiThreadUtil.runOnUiThread {
      val activity = reactApplicationContext.currentActivity
      if (activity == null) {
        promise.reject(E_NO_ACTIVITY, "no activity to open the tab over")
        return@runOnUiThread
      }
      val view =
        Intent(Intent.ACTION_VIEW, uri).apply {
          addCategory(Intent.CATEGORY_BROWSABLE)
          putExtras(Bundle().apply { putBinder(EXTRA_SESSION, null) })
        }
      try {
        activity.startActivity(view)
        promise.resolve(null)
      } catch (error: ActivityNotFoundException) {
        promise.reject(E_NO_BROWSER, "no app opens web pages")
      }
    }
  }

  companion object {
    const val NAME = "NativeVoltzBrowser"
    // androidx.browser.customtabs.CustomTabsIntent.EXTRA_SESSION.
    private const val EXTRA_SESSION = "android.support.customtabs.extra.SESSION"
    private const val E_NOT_HTTPS = "E_NOT_HTTPS"
    private const val E_NO_ACTIVITY = "E_NO_ACTIVITY"
    private const val E_NO_BROWSER = "E_NO_BROWSER"
  }
}
