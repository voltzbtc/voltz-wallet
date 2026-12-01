package app.usevoltz.dnssec

import app.usevoltz.store.NativeVoltzDnssecSpec
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext

// Passes the strings of specs/NativeVoltzDnssec.ts to the crate and resolves with its JSON text. The
// crate keeps no state and judges every input, so nothing is read or changed here. Promise methods of
// a TurboModule run on the native modules thread, so a verification never holds the JS thread.
class NativeVoltzDnssecModule(reactContext: ReactApplicationContext) : NativeVoltzDnssecSpec(reactContext) {

  override fun step(user: String, domain: String, answers: String, promise: Promise) =
    settle(promise) { VoltzDnssecLib.step(user, domain, answers) }

  override fun verify(user: String, domain: String, proof: String, promise: Promise) =
    settle(promise) { VoltzDnssecLib.verify(user, domain, proof) }

  private inline fun settle(promise: Promise, work: () -> String?) {
    if (!VoltzDnssecLib.loaded) {
      promise.reject("E_UNAVAILABLE", "The DNSSEC verifier is not in this build.")
      return
    }
    // When NewStringUTF cannot allocate the answer it returns null with an OutOfMemoryError pending,
    // which the JVM throws from work() here, so that case never arrives as null. A null comes only
    // when src/jni.rs could not hand an answer over, and is refused all the same.
    val answer = work()
    if (answer == null) {
      promise.reject("E_DNSSEC", "The DNSSEC verifier gave no answer.")
    } else {
      promise.resolve(answer)
    }
  }

  companion object {
    const val NAME = NativeVoltzDnssecSpec.NAME
  }
}
