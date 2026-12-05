#!/usr/bin/env bash
# Measure 10: Reed-Solomon LOG_INV_RATE sweep (1..4) at N=64,256.
# Upstream lean-pq hard-codes LOG_INV_RATE=2, so this uses a bench-only PATCHED copy kept OUTSIDE git
# under /local/home/ekleen/0xgeez-internal/lean-pq-patched (adds aggregate_with_rate + an rs-sweep bin).
# The exact patch recipe is in /local/home/ekleen/0xgeez-internal/RESEARCH_REPORT.md (Measure 10).
# WALL-CLOCK; nice; run under low load. Proof SIZE vs rate is load-independent.
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BIN=/local/home/ekleen/0xgeez-internal/lean-pq-patched/target/release/rs-sweep
if [ ! -x "$BIN" ]; then
  echo "rs-sweep binary missing. Build the patched copy per RESEARCH_REPORT.md (Measure 10), then re-run." >&2
  exit 0
fi
OUT="$REPO_ROOT/bench/results/raw/rs-sweep.jsonl"
read -r l1 l5 _ < /proc/loadavg
echo "{\"type\":\"env\",\"started\":\"$(date -u +%H:%M:%S)\",\"load1\":$l1,\"load5\":$l5}" > "$OUT"
SAMPLES="${SAMPLES:-1}" KEYS="${KEYS:-4}" nice -n 19 "$BIN" >> "$OUT"
read -r e1 e5 _ < /proc/loadavg
echo "{\"type\":\"env_end\",\"ended\":\"$(date -u +%H:%M:%S)\",\"load1\":$e1,\"load5\":$e5}" >> "$OUT"
node "$REPO_ROOT/bench/measure/rs-sweep-merge.mjs"
