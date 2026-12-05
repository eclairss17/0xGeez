#!/usr/bin/env bash
# Measure 4: WOTS+/XMSS signer throughput/latency + key compaction. Uses the agent's tsx so the
# real agent/src/crypto resolves its ethers dependency.
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TSX="$REPO_ROOT/agent/node_modules/.bin/tsx"
cd "$REPO_ROOT"
nice -n 10 "$TSX" bench/signer/signer-bench.ts
echo "wrote bench/results/signer.json"
