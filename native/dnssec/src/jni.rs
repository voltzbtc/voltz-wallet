//! The JNI entry points behind `app.usevoltz.dnssec.VoltzDnssecLib`, a Kotlin object, so each takes
//! the object's instance after the environment. Strings cross as JNI's modified UTF-8, which matches
//! UTF-8 for every input a valid call carries, and the JSON going back is ASCII.

use std::ffi::{CStr, CString};

use jni_sys::{jobject, jstring, JNIEnv};

use crate::{failure_json, guarded, now_secs, step_json, verify_json_at, Failure};

unsafe fn read(env: *mut JNIEnv, value: jstring) -> Option<String> {
    if value.is_null() {
        return None;
    }
    let chars = (**env).GetStringUTFChars?(env, value, std::ptr::null_mut());
    if chars.is_null() {
        return None;
    }
    let owned = CStr::from_ptr(chars).to_str().ok().map(str::to_owned);
    if let Some(release) = (**env).ReleaseStringUTFChars {
        release(env, value, chars);
    }
    owned
}

unsafe fn answer(env: *mut JNIEnv, json: String) -> jstring {
    match (CString::new(json), (**env).NewStringUTF) {
        (Ok(text), Some(new_string)) => new_string(env, text.as_ptr()),
        _ => std::ptr::null_mut(),
    }
}

/// # Safety
/// Called by the JVM with a valid environment and three strings.
#[no_mangle]
pub unsafe extern "system" fn Java_app_usevoltz_dnssec_VoltzDnssecLib_step(
    env: *mut JNIEnv,
    _this: jobject,
    user: jstring,
    domain: jstring,
    answers_hex: jstring,
) -> jstring {
    let args = (read(env, user), read(env, domain), read(env, answers_hex));
    let json = guarded(|| match args {
        (Some(user), Some(domain), Some(answers)) => step_json(&user, &domain, &answers),
        _ => failure_json(Failure::Input),
    });
    answer(env, json)
}

/// # Safety
/// Called by the JVM with a valid environment and three strings.
#[no_mangle]
pub unsafe extern "system" fn Java_app_usevoltz_dnssec_VoltzDnssecLib_verify(
    env: *mut JNIEnv,
    _this: jobject,
    user: jstring,
    domain: jstring,
    proof_hex: jstring,
) -> jstring {
    let args = (read(env, user), read(env, domain), read(env, proof_hex));
    let json = guarded(|| match args {
        (Some(user), Some(domain), Some(proof)) => {
            verify_json_at(&user, &domain, &proof, now_secs())
        }
        _ => failure_json(Failure::Input),
    });
    answer(env, json)
}
