package app.usevoltz.dnssec

// The JNI half of native/dnssec (src/jni.rs). `npm run setup` puts libvoltz_dnssec.so in jniLibs once
// its hash matches native/dnssec/artifacts.json; a build without it still starts, and `loaded` stays
// false so every call is refused before it reaches a missing symbol.
internal object VoltzDnssecLib {
  val loaded: Boolean =
    try {
      System.loadLibrary("voltz_dnssec")
      true
    } catch (error: UnsatisfiedLinkError) {
      false
    }

  external fun step(user: String, domain: String, answers: String): String?

  external fun verify(user: String, domain: String, proof: String): String?
}
