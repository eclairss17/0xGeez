#!/usr/bin/env bash
# Measure 5: leanVM aggregation + verifiable evidence. Runs the niced Rust harness, captures load,
# persists proof/claims artifacts (N=16,64 committed under bench/results/proofs; larger under the
# internal raw dir), verifies the committed proofs (incl. negative checks), then merges to JSON+CSV.
# Usage: bench/measure/leanvm.sh [batch sizes...]   (default: 16 32 64 128 256 512)
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BIN="$REPO_ROOT/bench/leanagg/target/release/leanagg-bench"
cd "$REPO_ROOT/bench/leanagg"
TS="$(date -u +%Y%m%dT%H%M%SZ)"
RAW="$REPO_ROOT/bench/results/raw/leanvm-$TS.jsonl"
export COMMIT_PROOF_DIR="$REPO_ROOT/bench/results/proofs"
export INTERNAL_PROOF_DIR="/local/home/ekleen/0xgeez-internal/raw"
mkdir -p "$REPO_ROOT/bench/results/raw" "$COMMIT_PROOF_DIR" "$INTERNAL_PROOF_DIR"

read -r l1 l5 l15 _ < /proc/loadavg
echo "{\"type\":\"env\",\"started_at\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"load_at_start\":{\"load1\":$l1,\"load5\":$l5,\"load15\":$l15},\"samples\":\"${SAMPLES:-3}\",\"keys\":\"${KEYS:-4}\"}" > "$RAW"

nice -n 19 "$BIN" "$@" >> "$RAW"

read -r e1 e5 e15 _ < /proc/loadavg
echo "{\"type\":\"env_end\",\"ended_at\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"load_at_end\":{\"load1\":$e1,\"load5\":$e5,\"load15\":$e15}}" >> "$RAW"

# Verify the committed proofs (positive + two negative checks); collect one JSON per proof.
VERIFY="$REPO_ROOT/bench/results/leanvm-verify.json"
echo "[" > "$VERIFY"
first=1
for N in 16 64; do
  BINF="$COMMIT_PROOF_DIR/agg-n$N.bin"
  CLAIMS="$COMMIT_PROOF_DIR/agg-n$N.claims.json"
  if [ -f "$BINF" ] && [ -f "$CLAIMS" ]; then
    [ $first -eq 0 ] && echo "," >> "$VERIFY"; first=0
    nice -n 19 "$BIN" verify "$BINF" "$CLAIMS" >> "$VERIFY"
  fi
done
echo "]" >> "$VERIFY"

node "$REPO_ROOT/bench/measure/leanvm-merge.mjs" "$RAW"
echo "raw: $RAW"
echo "verify: $VERIFY"
