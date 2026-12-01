// The example proofs of BIP-353 (CC0-1.0), each the proof that follows the name in the BIP's
// PSBT_OUT_DNSSEC_PROOF encoding. Their signatures date from August 2025, so every check runs at an
// injected clock inside, or just outside, the window the proof itself reports.

use std::ffi::{c_char, CStr, CString};

use voltz_dnssec::{
    bitcoin_record, decode_answers, decode_hex, guarded, json_string, record_name, step, step_json,
    verify_at, verify_json_at, voltz_dnssec_free, voltz_dnssec_step, voltz_dnssec_verify, Failure,
    MAX_ANSWERS, MAX_RECORD_LEN,
};

const DOMAIN: &str = "dnssec_proof_tests.bitcoin.ninja";
// 7 and 6 August 2025, 12:00 UTC, the days the BIP gives the proofs as valid.
const AUG_7: u64 = 1_754_568_000;
const AUG_6: u64 = 1_754_481_600;

fn proof(file: &str) -> Vec<u8> {
    let path = format!("{}/tests/vectors/{file}.hex", env!("CARGO_MANIFEST_DIR"));
    decode_hex(std::fs::read_to_string(path).unwrap().trim()).unwrap()
}

fn verify(user: &str, file: &str, now: u64) -> Result<voltz_dnssec::Record, Failure> {
    verify_at(&record_name(user, DOMAIN).unwrap(), &proof(file), now)
}

const CNAME_WILD_URI: &str = "bitcoin:bc1qztwy6xen3zdtt7z0vrgapmjtfz8acjkfp5fp7l?lno=lno1zr5qyugqgskrk70kqmuq7v3dnr2fnmhukps9n8hut48vkqpqnskt2svsqwjakp7k6pyhtkuxw7y2kqmsxlwruhzqv0zsnhh9q3t9xhx39suc6qsr07ekm5esdyum0w66mnx8vdquwvp7dp5jp7j3v5cp6aj0w329fnkqqv60q96sz5nkrc5r95qffx002q53tqdk8x9m2tmt85jtpmcycvfnrpx3lr45h2g7na3sec7xguctfzzcm8jjqtj5ya27te60j03vpt0vq9tm2n9yxl2hngfnmygesa25s4u4zlxewqpvp94xt7rur4rhxunwkthk9vly3lm5hh0pqv4aymcqejlgssnlpzwlggykkajp7yjs5jvr2agkyypcdlj280cy46jpynsezrcj2kwa2lyr8xvd6lfkph4xrxtk2xc3lpq";

#[test]
fn simple_returns_its_one_bitcoin_record_and_skips_the_other_txt() {
    let record = verify("simple", "simple", AUG_7).unwrap();
    assert_eq!(
        record.uri,
        "bitcoin:?bc=bc1qztwy6xen3zdtt7z0vrgapmjtfz8acjkfp5fp7l"
    );
    assert!(record.valid_from <= AUG_7 && AUG_7 <= record.expires);
    assert!(record.max_cache_ttl > 0);
}

#[test]
fn an_upper_case_prefix_is_a_bitcoin_record() {
    let record = verify("override.x_domain_cname_wild", "override", AUG_6).unwrap();
    assert_eq!(
        record.uri,
        "BITCOIN:?BC=BC1QYYQ734DCNHHCWYW8YJXSWXG4P7K9NXU0QT84QZ"
    );
}

#[test]
fn a_cname_to_another_domain_is_followed_and_strings_join_with_no_separator() {
    let record = verify("a.x_domain_cname_wild", "cname-wild", AUG_6).unwrap();
    // The record is longer than one 255 byte character-string, so it arrives in several.
    assert!(record.uri.len() > 255);
    assert_eq!(record.uri, CNAME_WILD_URI);
}

#[test]
fn two_bitcoin_records_give_none() {
    assert_eq!(
        verify("invalid", "two-records", AUG_7),
        Err(Failure::MultipleRecords)
    );
}

#[test]
fn a_wildcard_without_its_nsec3_proof_is_refused() {
    let result = verify("a.x_domain_cname_wild", "missing-nsec3", AUG_6);
    assert!(result.is_err(), "{result:?}");
    assert_ne!(result, Err(Failure::MultipleRecords));
}

#[test]
fn the_clock_bounds_the_window_on_both_sides() {
    let record = verify("simple", "simple", AUG_7).unwrap();
    assert!(verify("simple", "simple", record.valid_from).is_ok());
    assert!(verify("simple", "simple", record.expires).is_ok());
    assert_eq!(
        verify("simple", "simple", record.valid_from - 1),
        Err(Failure::NotYetValid)
    );
    assert_eq!(
        verify("simple", "simple", record.expires + 1),
        Err(Failure::Expired)
    );
    // The device clock, December 2026, is past every example proof's window.
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    assert_eq!(verify("simple", "simple", now), Err(Failure::Expired));
}

#[test]
fn a_signed_record_at_another_name_is_not_this_names_record() {
    assert_eq!(verify("other", "simple", AUG_7), Err(Failure::NoRecord));
    assert_eq!(
        verify_at(
            &record_name("simple", "bitcoin.ninja").unwrap(),
            &proof("simple"),
            AUG_7
        ),
        Err(Failure::NoRecord)
    );
}

#[test]
fn a_changed_byte_breaks_the_proof() {
    let mut bytes = proof("simple");
    // A byte inside the signed TXT data, "bitcoin:" of the record.
    let at = bytes.windows(8).position(|w| w == b"bitcoin:").unwrap() + 9;
    bytes[at] ^= 0x01;
    let result = verify_at(&record_name("simple", DOMAIN).unwrap(), &bytes, AUG_7);
    assert_eq!(result, Err(Failure::Invalid));
    assert_eq!(
        verify_at(
            &record_name("simple", DOMAIN).unwrap(),
            &bytes[..bytes.len() - 3],
            AUG_7
        ),
        Err(Failure::ProofParse)
    );
    assert_eq!(
        verify_at(&record_name("simple", DOMAIN).unwrap(), &[], AUG_7),
        Err(Failure::Invalid)
    );
}

#[test]
fn names_outside_one_dns_name_are_refused() {
    for (user, domain) in [
        ("", DOMAIN),
        ("simple", ""),
        (".simple", DOMAIN),
        ("simple.", DOMAIN),
        ("a..b", DOMAIN),
        ("*", DOMAIN),
        ("simple", "*.ninja"),
        ("simple", "bitcoin.ninja."),
        ("sim ple", DOMAIN),
        ("josé", DOMAIN),
        ("simple", &"a".repeat(64)),
    ] {
        assert_eq!(
            record_name(user, domain),
            Err(Failure::Name),
            "{user:?} {domain:?}"
        );
    }
    assert_eq!(
        record_name("Simple", "Bitcoin.Ninja").unwrap().as_str(),
        "simple.user._bitcoin-payment.bitcoin.ninja."
    );
}

#[test]
fn the_first_step_asks_for_the_txt_record_with_dnssec() {
    let name = record_name("simple", DOMAIN).unwrap();
    let first = step(&name, &[]).unwrap();
    assert_eq!(first.proof, None);
    assert_eq!(first.queries.len(), 1);
    let query = &first.queries[0];
    // RD and AD set, one question, an OPT record with the DO bit.
    assert_eq!(query[2..4], [0x01, 0x20]);
    let qname: Vec<u8> =
        b"\x06simple\x04user\x10_bitcoin-payment\x12dnssec_proof_tests\x07bitcoin\x05ninja\x00"
            .to_vec();
    assert_eq!(query[12..12 + qname.len()], qname[..]);
    assert_eq!(query[12 + qname.len()..14 + qname.len()], [0x00, 0x10]);
    assert_eq!(query[query.len() - 4..query.len() - 2], [0x80, 0x00]);
}

// A wire answer built by hand: the first query echoed with the given rcode and no records.
fn empty_answer(query: &[u8], rcode: u8) -> Vec<u8> {
    let mut answer = query[..query.len() - 11].to_vec();
    answer[2] = 0x81;
    answer[3] = 0x80 | rcode;
    answer[10] = 0;
    answer[11] = 0;
    answer
}

#[test]
fn resolver_failures_end_the_proof() {
    let name = record_name("simple", DOMAIN).unwrap();
    let query = step(&name, &[]).unwrap().queries.remove(0);
    assert_eq!(
        step(&name, &[empty_answer(&query, 3)]),
        Err(Failure::NoSuchName)
    );
    assert_eq!(
        step(&name, &[empty_answer(&query, 2)]),
        Err(Failure::ServerFailure)
    );
    assert_eq!(step(&name, &[vec![0u8; 5]]), Err(Failure::InvalidResponse));
    assert_eq!(
        step(&name, &vec![vec![0u8; 12]; MAX_ANSWERS + 1]),
        Err(Failure::TooManyAnswers)
    );
}

#[test]
fn answers_cross_as_comma_separated_hex() {
    assert_eq!(decode_answers(""), Ok(vec![]));
    assert_eq!(
        decode_answers("00ff,0A"),
        Ok(vec![vec![0x00, 0xff], vec![0x0a]])
    );
    for bad in ["0", "zz", "00,,01", "00,", ",00", "0g"] {
        assert_eq!(decode_answers(bad), Err(Failure::Input), "{bad:?}");
    }
    let many = vec!["00"; MAX_ANSWERS + 1].join(",");
    assert_eq!(decode_answers(&many), Err(Failure::TooManyAnswers));
}

#[test]
fn json_text_is_ascii_and_escaped() {
    assert_eq!(json_string("a\"b\\c"), "\"a\\\"b\\\\c\"");
    assert_eq!(json_string("\n\u{0}"), "\"\\u000a\\u0000\"");
    assert_eq!(json_string("é😀"), "\"\\u00e9\\ud83d\\ude00\"");
}

#[test]
fn the_json_entry_points_answer_records_and_errors() {
    let hex = std::fs::read_to_string(format!(
        "{}/tests/vectors/override.hex",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap();
    let ok = verify_json_at("override.x_domain_cname_wild", DOMAIN, hex.trim(), AUG_6);
    assert!(
        ok.starts_with(
            "{\"record\":\"BITCOIN:?BC=BC1QYYQ734DCNHHCWYW8YJXSWXG4P7K9NXU0QT84QZ\",\"validFrom\":"
        ),
        "{ok}"
    );
    assert!(
        ok.contains(",\"expires\":") && ok.contains(",\"maxCacheTtl\":"),
        "{ok}"
    );
    assert_eq!(
        verify_json_at(
            "override.x_domain_cname_wild",
            DOMAIN,
            hex.trim(),
            AUG_6 + 400 * 86_400
        ),
        "{\"error\":\"expired\"}"
    );
    assert_eq!(
        verify_json_at("simple", DOMAIN, "xyz", AUG_6),
        "{\"error\":\"input\"}"
    );
    assert_eq!(step_json("", DOMAIN, ""), "{\"error\":\"name\"}");
    let first = step_json("simple", DOMAIN, "");
    assert!(
        first.starts_with("{\"queries\":[\"") && first.ends_with("\"],\"proof\":null}"),
        "{first}"
    );
}

fn call(
    // c_char is i8 on some targets and u8 on others (aarch64 Linux and Android among them).
    f: unsafe extern "C" fn(*const c_char, *const c_char, *const c_char) -> *mut c_char,
    args: [&str; 3],
) -> String {
    let args = args.map(|a| CString::new(a).unwrap());
    unsafe {
        let out = f(args[0].as_ptr(), args[1].as_ptr(), args[2].as_ptr());
        let text = CStr::from_ptr(out).to_str().unwrap().to_owned();
        voltz_dnssec_free(out);
        text
    }
}

#[test]
fn the_c_abi_reads_the_device_clock_and_refuses_null() {
    let hex = std::fs::read_to_string(format!(
        "{}/tests/vectors/simple.hex",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap();
    // The example proofs expired in 2025, so the device clock refuses them.
    assert_eq!(
        call(voltz_dnssec_verify, ["simple", DOMAIN, hex.trim()]),
        "{\"error\":\"expired\"}"
    );
    assert!(call(voltz_dnssec_step, ["simple", DOMAIN, ""]).starts_with("{\"queries\":"));
    unsafe {
        let out = voltz_dnssec_verify(std::ptr::null(), std::ptr::null(), std::ptr::null());
        assert_eq!(
            CStr::from_ptr(out).to_str().unwrap(),
            "{\"error\":\"input\"}"
        );
        voltz_dnssec_free(out);
        voltz_dnssec_free(std::ptr::null_mut());
    }
}

// No example proof holds a record past the limit, one that is not UTF-8, or a TXT shorter than the
// prefix, and no proof can be signed here, so these rules are held on the TXT data that verify_at hands
// over once the signatures check.
fn bytes(text: &str) -> Vec<u8> {
    text.as_bytes().to_vec()
}

#[test]
fn a_txt_shorter_than_the_prefix_is_skipped_rather_than_read_past_its_end() {
    assert_eq!(
        bitcoin_record([vec![], bytes("b"), bytes("bitcoin"), bytes("bitcoin:?a=1")]),
        Ok("bitcoin:?a=1".to_owned())
    );
    assert_eq!(bitcoin_record([bytes("bitcoin")]), Err(Failure::NoRecord));
}

#[test]
fn a_record_longer_than_the_sdk_reads_is_refused() {
    let at_limit = format!("bitcoin:?a={}", "1".repeat(MAX_RECORD_LEN - 11));
    assert_eq!(at_limit.len(), MAX_RECORD_LEN);
    assert_eq!(bitcoin_record([bytes(&at_limit)]), Ok(at_limit.clone()));
    assert_eq!(
        bitcoin_record([bytes(&format!("{at_limit}1"))]),
        Err(Failure::RecordTooLong)
    );
}

#[test]
fn a_record_that_is_not_utf8_is_refused_rather_than_mended() {
    let mut record = bytes("bitcoin:?label=caf");
    record.push(0xe9);
    assert_eq!(bitcoin_record([record]), Err(Failure::NotUtf8));
    assert_eq!(
        bitcoin_record([bytes("bitcoin:?label=caf\u{e9}")]),
        Ok("bitcoin:?label=caf\u{e9}".to_owned())
    );
}

#[test]
fn a_panic_inside_an_entry_point_answers_json_rather_than_unwinding() {
    assert_eq!(
        guarded(|| panic!("forced by the test")),
        "{\"error\":\"panic\"}"
    );
    assert_eq!(guarded(|| "{}".to_owned()), "{}");
}
