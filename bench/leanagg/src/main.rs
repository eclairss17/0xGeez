//! Baseline benchmark: leanXMSS sign/verify and leanVM recursive aggregation on THIS machine.
//! Output: one JSON line per batch size: {n, sign_ms, verify_ms, agg_ms, proof_bytes, raw_sig_bytes}
use lean_pq::{aggregate, setup, xmss};
use std::time::Instant;

fn main() {
    let sizes: Vec<usize> = std::env::args().skip(1).map(|s| s.parse().expect("batch size")).collect();
    let sizes = if sizes.is_empty() { vec![1, 4, 16, 64] } else { sizes };
    let t = Instant::now(); setup(); eprintln!("setup_ms {}", t.elapsed().as_millis());
    for n in sizes {
        // Long-lived agent keys (keygen amortized, as in production); each agent signs n/K messages at fresh leaves.
        let k = std::env::var("KEYS").ok().and_then(|v| v.parse().ok()).unwrap_or(4usize).min(n);
        let t = Instant::now();
        let keys: Vec<_> = (0..k).map(|a| { let s = xmss::SecretKey::from_seed([a as u8 ^ 0x5a; 32]); s.prepare(0); s }).collect();
        let keygen_ms = t.elapsed().as_secs_f64() * 1e3;
        let mut items = Vec::with_capacity(n);
        let t = Instant::now();
        for i in 0..n {
            let sk = &keys[i % k]; let leaf = (i / k) as u32;
            let mut m = [0u8; 32]; m[..8].copy_from_slice(&(i as u64).to_le_bytes());
            items.push((sk.public_key(), m, sk.sign(&m, leaf)));
        }
        let sign_ms = t.elapsed().as_secs_f64() * 1e3;
        let t = Instant::now();
        for (pk, m, s) in &items { pk.verify(m, s).expect("verify"); }
        let verify_ms = t.elapsed().as_secs_f64() * 1e3;
        let t = Instant::now();
        let agg = aggregate(&[], &items, &[]).expect("aggregate");
        let agg_ms = t.elapsed().as_secs_f64() * 1e3;
        let proof = agg.to_bytes().len();
        println!("{{\"n\":{n},\"keys\":{k},\"keygen_ms\":{keygen_ms:.0},\"sign_ms\":{sign_ms:.1},\"verify_ms\":{verify_ms:.2},\"agg_ms\":{agg_ms:.0},\"proof_bytes\":{proof},\"raw_sig_bytes\":{}}}", n * xmss::SIGNATURE_LEN);
    }
}
