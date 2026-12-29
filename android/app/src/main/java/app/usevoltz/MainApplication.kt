package app.usevoltz

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import app.usevoltz.age.NativeVoltzAgePackage
import app.usevoltz.biometric.NativeVoltzBiometricPackage
import app.usevoltz.browser.NativeVoltzBrowserPackage
import app.usevoltz.dnssec.NativeVoltzDnssecPackage
import app.usevoltz.durable.NativeVoltzDurablePackage
import app.usevoltz.privacy.NativeVoltzPrivacyPackage
import app.usevoltz.receipt.NativeVoltzReceiptPackage
import app.usevoltz.review.NativeVoltzReviewPackage
import app.usevoltz.qrimage.NativeVoltzQrImagePackage
import app.usevoltz.restart.VoltzRestartPackage
import app.usevoltz.share.NativeVoltzSharePackage
import app.usevoltz.store.NativeVoltzStorePackage
import app.usevoltz.textsize.NativeVoltzTextSizePackage
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Autolinking finds library packages only, so the app's own modules are added here.
          add(NativeVoltzStorePackage())
          add(VoltzRestartPackage())
          add(NativeVoltzQrImagePackage())
          add(NativeVoltzPrivacyPackage())
          add(NativeVoltzDurablePackage())
          add(NativeVoltzBiometricPackage())
          add(NativeVoltzAgePackage())
          add(NativeVoltzReviewPackage())
          add(NativeVoltzSharePackage())
          add(NativeVoltzReceiptPackage())
          add(NativeVoltzDnssecPackage())
          add(NativeVoltzBrowserPackage())
          add(NativeVoltzTextSizePackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    loadReactNative(this)
    createNotificationChannel()
  }

  // Android 8 and up refuses to draw a notification whose channel does not exist, and refuses it in
  // silence: the message is delivered and accepted by FCM, Firebase logs nothing beyond a warning,
  // and the device shows nothing.
  //
  // Created here rather than from JS, because a message arriving while the app is not running has
  // no JS to run, and that is the case the notification exists for.
  //
  // The class itself is missing below Android 8, and minSdk is 24, so touching it there ends the app
  // at launch. Those versions draw a notification without a channel.
  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      return
    }
    val id = getString(R.string.default_notification_channel_id)
    val channel =
      NotificationChannel(id, getString(R.string.default_notification_channel_name), NotificationManager.IMPORTANCE_HIGH)
    val manager = getSystemService(NotificationManager::class.java)
    manager?.createNotificationChannel(channel)
  }
}
