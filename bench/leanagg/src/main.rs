//! leanVM aggregation benchmark for 0xGeez (Measure 5).
//!
//! For each batch size N it reports, on THIS machine:
//!   - aggregation time (SAMPLES repeats, reusing one signed item set)
//!   - encoded proof size in bytes
//!   - proof decode+verify time (Aggregate::from_bytes decodes AND verifies against the claims)
//!   - raw per-signature bytes vs proof bytes (compression / break-even)
//! Signing and verification throughput are measured once over the largest N and reported in `meta`
//! (both are per-signature costs, independent of batch size).
//!
//! Output: one JSON object per line.
//!   line 1: {"type":"meta", ...}
//!   then:   {"type":"run","n":..., "agg_ms":[...], "proof_bytes":..., "decode_verify_ms":[...], ...}
//!
//! Env: SAMPLES (default 3), KEYS (default 4). Args: batch sizes (default 16 32 64 128 256 512).
use lean_pq::{aggregate, setup, xmss, Aggregate, Message};
use std::time::Instant;

fn now() -> Instant {
    Instant::now()
}
fn ms(t: Instant) -> f64 {
    t.elapsed().as_secs_f64() * 1e3
}

fn main() {
    let mut sizes: Vec<usize> = std::env::args().skip(1).map(|s| s.parse().expect("batch size")).collect();
    if sizes.is_empty() {
        sizes = vec![16, 32, 64, 128, 256, 512];
    }
    let samples: usize = std::env::var("SAMPLES").ok().and_then(|v| v.parse().ok()).unwrap_or(3usize).max(1);
    let max_n = *sizes.iter().max().unwrap();
    let keys_n: usize = std::env::var("KEYS").ok().and_then(|v| v.parse().ok()).unwrap_or(4usize).max(1).min(max_n);

    let t = now();
    setup();
    let setup_ms = ms(t);

    // Long-lived agent keys: keygen is amortized across an agent's lifetime, so generate the pool once.
    let t = now();
    let keys: Vec<xmss::SecretKey> = (0..keys_n)
        .map(|a| {
            let s = xmss::SecretKey::from_seed([(a as u8) ^ 0x5a; 32]);
            s.prepare(0);
            s
        })
        .collect();
    let keygen_ms_total = ms(t);

    // Sign max_n messages once; each key signs at a fresh, strictly increasing leaf.
    let mut items: Vec<(xmss::PublicKey, Message, xmss::Signature)> = Vec::with_capacity(max_n);
    let t = now();
    for i in 0..max_n {
        let sk = &keys[i % keys_n];
        let leaf = (i / keys_n) as u32;
        let mut m = [0u8; 32];
        m[..8].copy_from_slice(&(i as u64).to_le_bytes());
        m[8] = 0x9e; // domain tag so messages are not all-near-zero
        items.push((sk.public_key(), m, sk.sign(&m, leaf)));
    }
    let sign_ms_total = ms(t);

    // Verify throughput over the same set.
    let t = now();
    for (pk, m, s) in &items {
        pk.verify(m, s).expect("verify");
    }
    let verify_ms_total = ms(t);

    let sig_len = xmss::SIGNATURE_LEN;
    println!(
        "{{\"type\":\"meta\",\"lean_pq_bindings_rev\":\"051469466187ff870747830484635b552c5e289b\",\"log_inv_rate\":2,\"setup_ms\":{:.0},\"keys\":{},\"keygen_ms_total\":{:.0},\"keygen_ms_per_key\":{:.0},\"signed_items\":{},\"sign_ms_total\":{:.1},\"verify_ms_total\":{:.3},\"sign_ms_per_sig\":{:.3},\"verify_ms_per_sig\":{:.4},\"sign_sigs_per_s\":{:.1},\"verify_sigs_per_s\":{:.1},\"xmss_sig_len_bytes\":{},\"samples\":{}}}",
        setup_ms, keys_n, keygen_ms_total, keygen_ms_total / keys_n as f64, max_n,
        sign_ms_total, verify_ms_total,
        sign_ms_total / max_n as f64, verify_ms_total / max_n as f64,
        max_n as f64 / (sign_ms_total / 1e3), max_n as f64 / (verify_ms_total / 1e3),
        sig_len, samples
    );

    for &n in &sizes {
        let subset = &items[..n];
        let claims: Vec<(xmss::PublicKey, Message)> = subset.iter().map(|(pk, m, _)| (pk.clone(), *m)).collect();

        // Aggregation timing (reuse the same item set across samples; proof bytes are deterministic).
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

        // Decode + verify timing on the encoded proof (from_bytes verifies against the claims).
        let mut decode_verify_ms = Vec::with_capacity(samples);
        for _ in 0..samples {
            let t = now();
            let got = Aggregate::from_bytes(&last_bytes, &claims, &[]).expect("decode+verify");
            decode_verify_ms.push(ms(t));
            std::hint::black_box(got.xmss_claims().len());
        }

        let raw = n * sig_len;
        let agg_json: Vec<String> = agg_ms.iter().map(|v| format!("{v:.0}")).collect();
        let dv_json: Vec<String> = decode_verify_ms.iter().map(|v| format!("{v:.1}")).collect();
        let med_agg = median(&agg_ms);
        println!(
            "{{\"type\":\"run\",\"n\":{},\"keys\":{},\"raw_sig_bytes\":{},\"proof_bytes\":{},\"agg_ms\":[{}],\"decode_verify_ms\":[{}],\"median_agg_ms\":{:.0},\"agg_sigs_per_s\":{:.2},\"bytes_per_sig_pooled\":{:.1},\"compression_vs_raw\":{:.3}}}",
            n, keys_n, raw, proof_bytes, agg_json.join(","), dv_json.join(","),
            med_agg, n as f64 / (med_agg / 1e3), proof_bytes as f64 / n as f64, raw as f64 / proof_bytes as f64
        );
    }
}

fn median(xs: &[f64]) -> f64 {
    let mut a = xs.to_vec();
    a.sort_by(|p, q| p.partial_cmp(q).unwrap());
    let n = a.len();
    if n == 0 {
        return f64::NAN;
    }
    if n % 2 == 1 {
        a[n / 2]
    } else {
        (a[n / 2 - 1] + a[n / 2]) / 2.0
    }
}
