package app.usevoltz.receipt

import android.app.ActivityManager
import app.usevoltz.store.NativeVoltzReceiptSpec
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext

// The receipt's native side, for src/wallet/receiptOut.ts. It relays what the platform says and decides
// nothing: what the counter may offer from it is counterOffers' to say (src/wallet/merchant.ts).
class NativeVoltzReceiptModule(reactContext: ReactApplicationContext) : NativeVoltzReceiptSpec(reactContext) {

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

  companion object {
    const val NAME = NativeVoltzReceiptSpec.NAME
    private const val E_FAILED = "E_FAILED"
  }
}
