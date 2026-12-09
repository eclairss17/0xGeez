# verify-assets — bundle for GET /api/verify-proof

`vercel.json` bundles this directory into the `api/verify-proof` serverless function
(`functions."api/verify-proof.ts".includeFiles = "verify-assets/**"`). The handler runs the committed
leanVM verifier against the committed proofs, so the public dashboard can verify a leanVM proof live.

Committed here:
- `agg-n16.bin` / `agg-n16.claims.json` — the N=16 aggregate proof + its claims
- `agg-n64.bin` / `agg-n64.claims.json` — the N=64 aggregate proof + its claims

**NOT committed (gitignored) — the publisher must drop it before deploy:**
- `leanagg-verify` — the portable release binary from `bench/leanagg/dist/` (produced by the bench agent).
  Copy it here and `chmod +x` it. Until it is present, `/api/verify-proof` returns
  `{ available: false, reason: "binary_unavailable" }` and the UI falls back to the recorded output.
  For local dev the handler instead falls back to `bench/leanagg/target/release/leanagg-bench`.

The binary is invoked with fixed args only: `verify <agg-nN.bin> <agg-nN.claims.json>` (no shell, no
user-supplied paths).
