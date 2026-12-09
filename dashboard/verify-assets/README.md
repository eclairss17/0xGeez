# verify-assets — bundle for GET /api/verify-proof

`vercel.json` bundles this directory into the `api/verify-proof` serverless function
(`functions."api/verify-proof.ts".includeFiles = "verify-assets/**"`). The handler runs the committed
leanVM verifier against the committed proofs, so the public dashboard can verify a leanVM proof live.

Committed here:
- `leanagg-verify` — the **portable** release binary from `bench/leanagg/dist/` (baseline x86-64, max
  GLIBC_2.25, **no AVX2/PCLMULQDQ required**). SHA-256
  `87732d1637bb6f4b09a2eebd59c0f15cf5bd04d1c710b3907b58dcd35185f483`, 4,177,120 bytes — pinned and
  asserted by `api/verify-proof.test.ts`. This must be the dist build, never the AVX2 `target/release`
  build. For local dev the handler falls back to `bench/leanagg/dist/leanagg-verify`.
- `agg-n16.bin` / `agg-n16.claims.json` — the N=16 aggregate proof + its claims
- `agg-n64.bin` / `agg-n64.claims.json` — the N=64 aggregate proof + its claims

The binary is invoked with fixed args only: `verify <agg-nN.bin> <agg-nN.claims.json>` (no shell, no
user-supplied paths). If it cannot run (spawn failure, timeout, missing file) the endpoint returns
`{ available: false, reason }` and the UI falls back to the recorded output. The `cpu` flags in the
response are informational only — availability does not gate on them.
