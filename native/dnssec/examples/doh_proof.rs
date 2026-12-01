// Drives a proof the way the app does, over DNS-over-HTTPS in wire format, and prints the verdict and
// the proof in hex. A development aid for fixtures and device checks: `curl` makes each request, so
// nothing here ships.
//
//   cargo run --example doh_proof -- <user> <domain>

use std::process::Command;

use voltz_dnssec::{encode_hex, record_name, step, verify_at};

const RESOLVER: &str = "https://cloudflare-dns.com/dns-query";

fn base64url(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let n = chunk
            .iter()
            .enumerate()
            .fold(0u32, |n, (i, b)| n | (*b as u32) << (16 - 8 * i));
        for i in 0..=chunk.len() {
            out.push(ALPHABET[(n >> (18 - 6 * i) & 63) as usize] as char);
        }
    }
    out
}

fn fetch(query: &[u8]) -> Vec<u8> {
    let url = format!("{RESOLVER}?dns={}", base64url(query));
    let output = Command::new("curl")
        .args([
            "-sS",
            "--fail",
            "-H",
            "accept: application/dns-message",
            &url,
        ])
        .output()
        .expect("curl runs");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    output.stdout
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [user, domain] = args.as_slice() else {
        eprintln!("usage: doh_proof <user> <domain>");
        std::process::exit(2);
    };
    let name = record_name(user, domain).expect("a payment name");
    let mut answers = Vec::new();
    let mut sent = 0;
    let proof = loop {
        let state = step(&name, &answers).unwrap_or_else(|f| panic!("step: {}", f.code()));
        if let Some(proof) = state.proof {
            break proof;
        }
        let pending: Vec<Vec<u8>> = state.queries[sent..].to_vec();
        sent = state.queries.len();
        for query in pending {
            answers.push(fetch(&query));
        }
    };
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    eprintln!("{} queries, {} byte proof", sent, proof.len());
    match verify_at(&name, &proof, now) {
        Ok(record) => eprintln!(
            "record {:?} valid {}..{} ttl {}",
            record.uri, record.valid_from, record.expires, record.max_cache_ttl
        ),
        Err(failure) => eprintln!("error {}", failure.code()),
    }
    println!("{}", encode_hex(&proof));
}
