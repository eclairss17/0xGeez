//! leanVM aggregation benchmark + verifiable-evidence tool for 0xGeez (Measure 5).
//!
//! Two modes:
//!
//!   benchmark (default):  leanagg-bench [SIZES...]
//!     For each batch size N (default 16 32 64 128 256 512):
//!       - individually verify every leanXMSS signature (PublicKey::verify) BEFORE aggregating
//!         (explicit cross-check; aggregate() also re-verifies), recording the count.
//!       - aggregate (SAMPLES repeats), record agg_ms and the encoded proof size.
//!       - decode+verify the proof (Aggregate::from_bytes verifies against the claims), SAMPLES repeats.
//!       - persist the proof bytes to <COMMIT_PROOF_DIR or INTERNAL_PROOF_DIR>/agg-n<N>.bin and its
//!         claims (pubkey hex, message hex) to agg-n<N>.claims.json.
//!     Signing/verification throughput is measured once over the largest N (reported in `meta`).
//!     Output: one JSON object per line (meta, then one per run).
//!
//!   verify:  leanagg-bench verify <proof.bin> <claims.json>
//!     Decodes+verifies the proof against its claims (>=10 samples -> verify_ms), then two negatives:
//!       (a) flip one proof byte -> must fail; (b) change one claim's message -> must fail.
//!     Output: one JSON object.
//!
//! Env: SAMPLES (default 3), KEYS (default 4), COMMIT_PROOF_DIR, INTERNAL_PROOF_DIR.
use lean_pq::{aggregate, setup, xmss, Aggregate, Message, PUBLIC_KEY_LEN};
use std::fs;
use std::path::Path;
use std::time::Instant;

fn now() -> Instant { Instant::now() }
fn ms(t: Instant) -> f64 { t.elapsed().as_secs_f64() * 1e3 }

fn to_hex(b: &[u8]) -> String {
    let mut s = String::with_capacity(2 + b.len() * 2);
    s.push_str("0x");
    for x in b { s.push_str(&format!("{x:02x}")); }
    s
}
fn hex32(s: &str) -> [u8; 32] {
    let s = s.trim_start_matches("0x");
    let mut out = [0u8; 32];
    for i in 0..32 { out[i] = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).expect("hex byte"); }
    out
}
/// Extract all 0x-prefixed 32-byte hex tokens in order (claims.json has pubkey,message,... alternating).
fn hex_tokens(text: &str) -> Vec<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i + 2 <= bytes.len() {
        if bytes[i] == b'0' && i + 1 < bytes.len() && bytes[i + 1] == b'x' {
            let start = i + 2;
            let mut j = start;
            while j < bytes.len() && (bytes[j] as char).is_ascii_hexdigit() { j += 1; }
            if j - start == 64 { out.push(format!("0x{}", &text[start..j])); }
            i = j;
        } else { i += 1; }
    }
    out
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(|s| s.as_str()) == Some("verify") {
        verify_mode(&args[1], &args[2]);
        return;
    }
    benchmark_mode(&args);
}

fn verify_mode(bin_path: &str, claims_path: &str) {
    let bytes = fs::read(bin_path).expect("read proof .bin");
    let claims_text = fs::read_to_string(claims_path).expect("read claims.json");
    let toks = hex_tokens(&claims_text);
    assert!(toks.len() % 2 == 0 && !toks.is_empty(), "claims.json: expected pubkey,message pairs");
    let claims: Vec<(xmss::PublicKey, Message)> = toks
        .chunks(2)
        .map(|c| (xmss::PublicKey::from_bytes(&hex32(&c[0])).expect("pubkey"), hex32(&c[1])))
        .collect();

    setup();
    // Positive: decode+verify, >=10 samples.
    let mut verify_ms = Vec::new();
    for _ in 0..12 {
        let t = now();
        Aggregate::from_bytes(&bytes, &claims, &[]).expect("proof must verify against its claims");
        verify_ms.push(ms(t));
    }

    // Negative 1: flip one proof byte.
    let mut tampered = bytes.clone();
    let mid = tampered.len() / 2;
    tampered[mid] ^= 1;
    let neg_flip_failed = Aggregate::from_bytes(&tampered, &claims, &[]).is_err();

    // Negative 2: change one claim's message.
    let mut bad_claims = claims.clone();
    bad_claims[0].1[0] ^= 1;
    let neg_claim_failed = Aggregate::from_bytes(&bytes, &bad_claims, &[]).is_err();

    let med = median(&verify_ms);
    let vm: Vec<String> = verify_ms.iter().map(|v| format!("{v:.2}")).collect();
    println!(
        "{{\"file\":\"{}\",\"n_claims\":{},\"proof_bytes\":{},\"verify_ms\":[{}],\"median_verify_ms\":{:.2},\"negative_flip_proof_byte\":\"{}\",\"negative_change_claim_message\":\"{}\",\"ok\":{}}}",
        bin_path, claims.len(), bytes.len(), vm.join(","), med,
        if neg_flip_failed { "failed-as-expected" } else { "ACCEPTED-BUG" },
        if neg_claim_failed { "failed-as-expected" } else { "ACCEPTED-BUG" },
        neg_flip_failed && neg_claim_failed
    );
}

fn benchmark_mode(args: &[String]) {
    let mut sizes: Vec<usize> = args.iter().map(|s| s.parse().expect("batch size")).collect();
    if sizes.is_empty() { sizes = vec![16, 32, 64, 128, 256, 512]; }
    let samples: usize = std::env::var("SAMPLES").ok().and_then(|v| v.parse().ok()).unwrap_or(3usize).max(1);
    let max_n = *sizes.iter().max().unwrap();
    let keys_n: usize = std::env::var("KEYS").ok().and_then(|v| v.parse().ok()).unwrap_or(4usize).max(1).min(max_n);
    let commit_dir = std::env::var("COMMIT_PROOF_DIR").unwrap_or_else(|_| "./proofs".into());
    let internal_dir = std::env::var("INTERNAL_PROOF_DIR").unwrap_or_else(|_| "./proofs".into());

    let t = now(); setup(); let setup_ms = ms(t);

    let t = now();
    let keys: Vec<xmss::SecretKey> = (0..keys_n)
        .map(|a| { let s = xmss::SecretKey::from_seed([(a as u8) ^ 0x5a; 32]); s.prepare(0); s })
        .collect();
    let keygen_ms_total = ms(t);

    let mut items: Vec<(xmss::PublicKey, Message, xmss::Signature)> = Vec::with_capacity(max_n);
    let t = now();
    for i in 0..max_n {
        let sk = &keys[i % keys_n];
        let leaf = (i / keys_n) as u32;
        let mut m = [0u8; 32];
        m[..8].copy_from_slice(&(i as u64).to_le_bytes());
        m[8] = 0x9e;
        items.push((sk.public_key(), m, sk.sign(&m, leaf)));
    }
    let sign_ms_total = ms(t);

    let t = now();
    for (pk, m, s) in &items { pk.verify(m, s).expect("verify"); }
    let verify_ms_total = ms(t);

    let sig_len = xmss::SIGNATURE_LEN;
    println!(
        "{{\"type\":\"meta\",\"lean_pq_bindings_rev\":\"051469466187ff870747830484635b552c5e289b\",\"log_inv_rate\":2,\"setup_ms\":{:.0},\"keys\":{},\"keygen_ms_total\":{:.0},\"keygen_ms_per_key\":{:.0},\"signed_items\":{},\"sign_ms_total\":{:.1},\"verify_ms_total\":{:.3},\"sign_ms_per_sig\":{:.3},\"verify_ms_per_sig\":{:.4},\"sign_sigs_per_s\":{:.1},\"verify_sigs_per_s\":{:.1},\"xmss_sig_len_bytes\":{},\"xmss_pubkey_len_bytes\":{},\"samples\":{}}}",
        setup_ms, keys_n, keygen_ms_total, keygen_ms_total / keys_n as f64, max_n,
        sign_ms_total, verify_ms_total, sign_ms_total / max_n as f64, verify_ms_total / max_n as f64,
        max_n as f64 / (sign_ms_total / 1e3), max_n as f64 / (verify_ms_total / 1e3),
        sig_len, PUBLIC_KEY_LEN, samples
    );

    for &n in &sizes {
        let subset = &items[..n];

        // Cross-check: individually verify every leanXMSS signature before aggregating.
        let mut individually_verified = 0usize;
        for (pk, m, s) in subset {
            if pk.verify(m, s).is_ok() { individually_verified += 1; }
        }

        let claims: Vec<(xmss::PublicKey, Message)> = subset.iter().map(|(pk, m, _)| (*pk, *m)).collect();

        let mut agg_ms = Vec::with_capacity(samples);
        let mut proof_bytes = 0usize;
        let mut last_bytes: Vec<u8> = Vec::new();
        for _ in 0..samples {
            let t = now();
            let agg = aggregate(&[], subset, &[]).expect("aggregate");
            agg_ms.push(ms(t));
            last_bytes = agg.to_bytes();
            proof_bytes = last_bytes.len();
        }

        let mut decode_verify_ms = Vec::with_capacity(samples);
        for _ in 0..samples {
            let t = now();
            let got = Aggregate::from_bytes(&last_bytes, &claims, &[]).expect("decode+verify");
            decode_verify_ms.push(ms(t));
            std::hint::black_box(got.xmss_claims().len());
        }

        // Persist artifacts: commit small proofs (N in {16,64}), keep larger ones internal.
        let dir = if n == 16 || n == 64 { &commit_dir } else { &internal_dir };
        let _ = fs::create_dir_all(dir);
        let bin_path = format!("{}/agg-n{}.bin", dir, n);
        let claims_path = format!("{}/agg-n{}.claims.json", dir, n);
        fs::write(&bin_path, &last_bytes).expect("write proof .bin");
        write_claims(&claims_path, n, sig_len, &claims);

        let raw = n * sig_len;
        let agg_json: Vec<String> = agg_ms.iter().map(|v| format!("{v:.0}")).collect();
        let dv_json: Vec<String> = decode_verify_ms.iter().map(|v| format!("{v:.1}")).collect();
        let med_agg = median(&agg_ms);
        let committed = n == 16 || n == 64;
        println!(
            "{{\"type\":\"run\",\"n\":{},\"keys\":{},\"individually_verified\":{},\"raw_sig_bytes\":{},\"proof_bytes\":{},\"agg_ms\":[{}],\"decode_verify_ms\":[{}],\"median_agg_ms\":{:.0},\"agg_sigs_per_s\":{:.2},\"bytes_per_sig_pooled\":{:.1},\"compression_vs_raw\":{:.3},\"proof_bin\":\"{}\",\"claims_json\":\"{}\",\"committed\":{}}}",
            n, keys_n, individually_verified, raw, proof_bytes, agg_json.join(","), dv_json.join(","),
            med_agg, n as f64 / (med_agg / 1e3), proof_bytes as f64 / n as f64, raw as f64 / proof_bytes as f64,
            Path::new(&bin_path).file_name().unwrap().to_string_lossy(),
            Path::new(&claims_path).file_name().unwrap().to_string_lossy(),
            committed
        );
    }
}

fn write_claims(path: &str, n: usize, sig_len: usize, claims: &[(xmss::PublicKey, Message)]) {
    let mut s = String::new();
    s.push_str(&format!(
        "{{\n  \"scheme\": \"lean-xmss\",\n  \"n\": {},\n  \"pubkey_len_bytes\": {},\n  \"sig_len_bytes\": {},\n  \"claims\": [\n",
        n, PUBLIC_KEY_LEN, sig_len
    ));
    for (i, (pk, m)) in claims.iter().enumerate() {
        s.push_str(&format!(
            "    {{ \"pubkey\": \"{}\", \"message\": \"{}\" }}{}\n",
            to_hex(&pk.to_bytes()), to_hex(m), if i + 1 < claims.len() { "," } else { "" }
        ));
    }
    s.push_str("  ]\n}\n");
    fs::write(path, s).expect("write claims.json");
}

fn median(xs: &[f64]) -> f64 {
    let mut a = xs.to_vec();
    a.sort_by(|p, q| p.partial_cmp(q).unwrap());
    let n = a.len();
    if n == 0 { return f64::NAN; }
    if n % 2 == 1 { a[n / 2] } else { (a[n / 2 - 1] + a[n / 2]) / 2.0 }
}
