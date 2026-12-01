//! Verifies the DNSSEC proof of a BIP-353 payment record on the device.
//!
//! The app fetches DNS wire answers over HTTPS and hands the bytes here. What the resolver says about
//! validation is never taken on its own (BIP-353 asks the client not to rely on a remote resolver):
//! the chain is checked from the root trust anchors with dnssec-prover, the verifier the Breez SDK
//! runs, and the one `bitcoin:` record at `<user>.user._bitcoin-payment.<domain>` comes back only
//! while the device clock sits inside the proof's validity window.
//!
//! Each entry point takes text and answers JSON text, so the native modules on both systems pass
//! strings through and hold no state. Binary data crosses as lowercase hex.

use std::ffi::{c_char, CStr, CString};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::time::{SystemTime, UNIX_EPOCH};

use dnssec_prover::query::{ProofBuilder, ProofBuildingError, QueryBuf};
use dnssec_prover::rr::{Name, RR};
use dnssec_prover::ser::parse_rr_stream;
use dnssec_prover::validation::{verify_rr_stream, ValidationError};

#[cfg(target_os = "android")]
mod jni;

/// The most answers one proof takes: dnssec-prover stops asking after 20 queries.
pub const MAX_ANSWERS: usize = 20;
/// The longest record the Breez SDK's parser reads (`MAX_INPUT_LENGTH`), so a longer one is refused
/// here rather than handed to a parse that refuses it.
pub const MAX_RECORD_LEN: usize = 32 * 1024;
const TXT_TYPE: u16 = 16;
const BIP21_PREFIX: &[u8] = b"bitcoin:";

/// Why a step or a verification gave nothing. Every variant means the record is not to be used.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    /// An argument was null, not UTF-8, or not the hex this interface takes.
    Input,
    /// The user and domain do not form one DNS name.
    Name,
    TooManyAnswers,
    NoSuchName,
    MissingRecord,
    ServerFailure,
    InvalidResponse,
    Unauthenticated,
    NoResponseExpected,
    TooManySteps,
    ProofParse,
    Invalid,
    UnsupportedAlgorithm,
    ValidationLimit,
    NotYetValid,
    Expired,
    NoRecord,
    MultipleRecords,
    RecordTooLong,
    NotUtf8,
    Panic,
}

impl Failure {
    pub fn code(self) -> &'static str {
        match self {
            Failure::Input => "input",
            Failure::Name => "name",
            Failure::TooManyAnswers => "tooManyAnswers",
            Failure::NoSuchName => "noSuchName",
            Failure::MissingRecord => "missingRecord",
            Failure::ServerFailure => "serverFailure",
            Failure::InvalidResponse => "invalidResponse",
            Failure::Unauthenticated => "unauthenticated",
            Failure::NoResponseExpected => "noResponseExpected",
            Failure::TooManySteps => "tooManySteps",
            Failure::ProofParse => "proofParse",
            Failure::Invalid => "invalid",
            Failure::UnsupportedAlgorithm => "unsupportedAlgorithm",
            Failure::ValidationLimit => "validationLimit",
            Failure::NotYetValid => "notYetValid",
            Failure::Expired => "expired",
            Failure::NoRecord => "noRecord",
            Failure::MultipleRecords => "multipleRecords",
            Failure::RecordTooLong => "recordTooLong",
            Failure::NotUtf8 => "notUtf8",
            Failure::Panic => "panic",
        }
    }
}

fn building(error: ProofBuildingError) -> Failure {
    match error {
        ProofBuildingError::InvalidResponse => Failure::InvalidResponse,
        ProofBuildingError::ServerFailure => Failure::ServerFailure,
        ProofBuildingError::NoSuchName => Failure::NoSuchName,
        ProofBuildingError::MissingRecord => Failure::MissingRecord,
        ProofBuildingError::Unauthenticated => Failure::Unauthenticated,
        ProofBuildingError::NoResponseExpected => Failure::NoResponseExpected,
    }
}

fn validation(error: ValidationError) -> Failure {
    match error {
        ValidationError::UnsupportedAlgorithm => Failure::UnsupportedAlgorithm,
        ValidationError::Invalid => Failure::Invalid,
        ValidationError::ValidationCountLimited => Failure::ValidationLimit,
    }
}

/// The name a BIP-353 record lives at. The two parts are taken apart rather than as one string, so
/// no caller can ask for a record anywhere else.
pub fn record_name(user: &str, domain: &str) -> Result<Name, Failure> {
    // Name accepts empty labels and `*`; neither belongs in a payment name.
    let part_ok = |part: &str| {
        !part.is_empty()
            && !part.starts_with('.')
            && !part.ends_with('.')
            && !part.contains("..")
            && !part.contains('*')
    };
    if !part_ok(user) || !part_ok(domain) {
        return Err(Failure::Name);
    }
    Name::try_from(format!("{user}.user._bitcoin-payment.{domain}.")).map_err(|()| Failure::Name)
}

/// Where a proof stands after the answers given so far.
#[derive(Debug, PartialEq, Eq)]
pub struct Step {
    /// Every query the builder has asked for, the first one included, in the order it asked. The list
    /// only grows as answers are appended, so the queries still to send are the ones past the count
    /// already sent.
    pub queries: Vec<Vec<u8>>,
    /// The proof, once every query has its answer.
    pub proof: Option<Vec<u8>>,
}

/// Replays the answers, in the order they arrived, through a fresh `ProofBuilder`. The builder is
/// rebuilt on each call so that nothing is kept between calls; at most 20 answers of a few kilobytes
/// make the replay cheap.
pub fn step(name: &Name, answers: &[Vec<u8>]) -> Result<Step, Failure> {
    if answers.len() > MAX_ANSWERS {
        return Err(Failure::TooManyAnswers);
    }
    let (mut builder, first) = ProofBuilder::new(name, TXT_TYPE);
    let mut queries = vec![first.into_vec()];
    for answer in answers {
        let len = u16::try_from(answer.len()).map_err(|_| Failure::InvalidResponse)?;
        let mut buf = QueryBuf::new_zeroed(len);
        buf.copy_from_slice(answer);
        for query in builder.process_response(&buf).map_err(building)? {
            queries.push(query.into_vec());
        }
    }
    if builder.awaiting_responses() {
        return Ok(Step {
            queries,
            proof: None,
        });
    }
    match builder.finish_proof() {
        Ok((proof, _ttl)) => Ok(Step {
            queries,
            proof: Some(proof),
        }),
        Err(()) => Err(Failure::TooManySteps),
    }
}

/// A record the proof establishes, with the window and the cache limit the proof gives it.
#[derive(Debug, PartialEq, Eq)]
pub struct Record {
    pub uri: String,
    pub valid_from: u64,
    pub expires: u64,
    /// The lowest original TTL of the signatures; BIP-353 allows no caching past it.
    pub max_cache_ttl: u32,
}

fn has_bip21_prefix(bytes: &[u8]) -> bool {
    bytes.len() >= BIP21_PREFIX.len()
        && bytes[..BIP21_PREFIX.len()].eq_ignore_ascii_case(BIP21_PREFIX)
}

/// The one `bitcoin:` record among the TXT records of a name, each given as its joined bytes. Any
/// other TXT is skipped, as BIP-353 asks; the signatures are checked before this is reached.
pub fn bitcoin_record(txts: impl IntoIterator<Item = Vec<u8>>) -> Result<String, Failure> {
    let mut found = None;
    for bytes in txts {
        if has_bip21_prefix(&bytes) {
            if found.is_some() {
                return Err(Failure::MultipleRecords);
            }
            found = Some(bytes);
        }
    }
    let bytes = found.ok_or(Failure::NoRecord)?;
    if bytes.len() > MAX_RECORD_LEN {
        return Err(Failure::RecordTooLong);
    }
    // A lossy decode would pay a text other than the one signed.
    String::from_utf8(bytes).map_err(|_| Failure::NotUtf8)
}

/// Checks `proof` from the root anchors at the unix time `now` and returns the one `bitcoin:` record
/// at `name`, following CNAME and DNAME records the proof signs.
pub fn verify_at(name: &Name, proof: &[u8], now: u64) -> Result<Record, Failure> {
    let rrs = parse_rr_stream(proof).map_err(|()| Failure::ProofParse)?;
    let verified = verify_rr_stream(&rrs).map_err(validation)?;
    if now < verified.valid_from {
        return Err(Failure::NotYetValid);
    }
    if now > verified.expires {
        return Err(Failure::Expired);
    }
    // Only the records at the name asked for count; a signed TXT elsewhere in the proof is not this
    // name's record. The character-strings of one TXT record join in RDATA order with no separator
    // (BIP-353).
    let txts = verified
        .resolve_name(name)
        .into_iter()
        .filter_map(|rr| match rr {
            RR::Txt(txt) => Some(txt.data.as_vec()),
            _ => None,
        });
    let uri = bitcoin_record(txts)?;
    Ok(Record {
        uri,
        valid_from: verified.valid_from,
        expires: verified.expires,
        max_cache_ttl: verified.max_cache_ttl,
    })
}

fn now_secs() -> u64 {
    // A clock before 1970 reads as 0, which no proof's window contains.
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

fn nibble(c: u8) -> Option<u8> {
    match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        b'A'..=b'F' => Some(c - b'A' + 10),
        _ => None,
    }
}

pub fn decode_hex(text: &str) -> Option<Vec<u8>> {
    let bytes = text.as_bytes();
    if bytes.len() % 2 != 0 {
        return None;
    }
    bytes
        .chunks(2)
        .map(|pair| Some(nibble(pair[0])? << 4 | nibble(pair[1])?))
        .collect()
}

pub fn encode_hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push(DIGITS[(b >> 4) as usize] as char);
        out.push(DIGITS[(b & 0x0f) as usize] as char);
    }
    out
}

/// The answers as the bridge carries them: each wire answer in hex, joined by commas, and the empty
/// string for none.
pub fn decode_answers(text: &str) -> Result<Vec<Vec<u8>>, Failure> {
    if text.is_empty() {
        return Ok(Vec::new());
    }
    let mut answers = Vec::new();
    for piece in text.split(',') {
        if answers.len() == MAX_ANSWERS {
            return Err(Failure::TooManyAnswers);
        }
        let answer = decode_hex(piece).ok_or(Failure::Input)?;
        if answer.is_empty() {
            return Err(Failure::Input);
        }
        answers.push(answer);
    }
    Ok(answers)
}

/// A JSON string literal in ASCII alone: anything else is a `\u` escape, so the text crosses JNI's
/// modified UTF-8 and C strings unchanged.
pub fn json_string(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            ' '..='~' => out.push(c),
            _ => {
                let mut units = [0u16; 2];
                for unit in c.encode_utf16(&mut units) {
                    out.push_str(&format!("\\u{unit:04x}"));
                }
            }
        }
    }
    out.push('"');
    out
}

fn failure_json(failure: Failure) -> String {
    format!("{{\"error\":\"{}\"}}", failure.code())
}

/// `{"queries":["<hex>",...],"proof":"<hex>"|null}`, or `{"error":"<code>"}`.
pub fn step_json(user: &str, domain: &str, answers_hex: &str) -> String {
    let result = record_name(user, domain)
        .and_then(|name| Ok((name, decode_answers(answers_hex)?)))
        .and_then(|(name, answers)| step(&name, &answers));
    match result {
        Ok(step) => {
            let queries: Vec<String> = step
                .queries
                .iter()
                .map(|q| format!("\"{}\"", encode_hex(q)))
                .collect();
            let proof = step
                .proof
                .map_or("null".to_owned(), |p| format!("\"{}\"", encode_hex(&p)));
            format!(
                "{{\"queries\":[{}],\"proof\":{}}}",
                queries.join(","),
                proof
            )
        }
        Err(failure) => failure_json(failure),
    }
}

/// `{"record":"bitcoin:...","validFrom":n,"expires":n,"maxCacheTtl":n}`, or `{"error":"<code>"}`.
pub fn verify_json_at(user: &str, domain: &str, proof_hex: &str, now: u64) -> String {
    let result = record_name(user, domain)
        .and_then(|name| Ok((name, decode_hex(proof_hex).ok_or(Failure::Input)?)))
        .and_then(|(name, proof)| verify_at(&name, &proof, now));
    match result {
        Ok(record) => format!(
            "{{\"record\":{},\"validFrom\":{},\"expires\":{},\"maxCacheTtl\":{}}}",
            json_string(&record.uri),
            record.valid_from,
            record.expires,
            record.max_cache_ttl
        ),
        Err(failure) => failure_json(failure),
    }
}

/// Runs `work` so that a panic answers `{"error":"panic"}` instead of unwinding into C or the JVM,
/// which is undefined behaviour. Every entry point runs its work through this.
pub fn guarded(work: impl FnOnce() -> String) -> String {
    catch_unwind(AssertUnwindSafe(work)).unwrap_or_else(|_| failure_json(Failure::Panic))
}

unsafe fn text<'a>(ptr: *const c_char) -> Option<&'a str> {
    if ptr.is_null() {
        return None;
    }
    CStr::from_ptr(ptr).to_str().ok()
}

fn into_c(json: String) -> *mut c_char {
    // The JSON is ASCII with every control character escaped, so it holds no NUL.
    CString::new(json).map_or(std::ptr::null_mut(), CString::into_raw)
}

/// # Safety
/// Each argument is null or a NUL-terminated string. The result is freed with `voltz_dnssec_free`.
#[no_mangle]
pub unsafe extern "C" fn voltz_dnssec_step(
    user: *const c_char,
    domain: *const c_char,
    answers_hex: *const c_char,
) -> *mut c_char {
    into_c(guarded(|| {
        match (text(user), text(domain), text(answers_hex)) {
            (Some(user), Some(domain), Some(answers)) => step_json(user, domain, answers),
            _ => failure_json(Failure::Input),
        }
    }))
}

/// # Safety
/// Each argument is null or a NUL-terminated string. The result is freed with `voltz_dnssec_free`.
#[no_mangle]
pub unsafe extern "C" fn voltz_dnssec_verify(
    user: *const c_char,
    domain: *const c_char,
    proof_hex: *const c_char,
) -> *mut c_char {
    into_c(guarded(|| {
        match (text(user), text(domain), text(proof_hex)) {
            (Some(user), Some(domain), Some(proof)) => {
                verify_json_at(user, domain, proof, now_secs())
            }
            _ => failure_json(Failure::Input),
        }
    }))
}

/// # Safety
/// `text` is null or a pointer returned by this library, freed once.
#[no_mangle]
pub unsafe extern "C" fn voltz_dnssec_free(text: *mut c_char) {
    if !text.is_null() {
        drop(CString::from_raw(text));
    }
}
