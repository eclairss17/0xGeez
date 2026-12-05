#!/usr/bin/env bash
# Measure 5: leanVM aggregation. Runs the niced Rust harness, captures load before/after,
# writes raw JSONL to bench/results/raw/ (gitignored), then merges to committed JSON+CSV.
# Usage: bench/measure/leanvm.sh [batch sizes...]   (default: 16 32 64 128 256 512)
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT/bench/leanagg"
TS="$(date -u +%Y%m%dT%H%M%SZ)"
RAW="$REPO_ROOT/bench/results/raw/leanvm-$TS.jsonl"
mkdir -p "$REPO_ROOT/bench/results/raw"

read -r l1 l5 l15 _ < /proc/loadavg
echo "{\"type\":\"env\",\"started_at\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"load_at_start\":{\"load1\":$l1,\"load5\":$l5,\"load15\":$l15},\"samples\":\"${SAMPLES:-3}\",\"keys\":\"${KEYS:-4}\"}" > "$RAW"

nice -n 19 ./target/release/leanagg-bench "$@" >> "$RAW"

read -r e1 e5 e15 _ < /proc/loadavg
echo "{\"type\":\"env_end\",\"ended_at\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"load_at_end\":{\"load1\":$e1,\"load5\":$e5,\"load15\":$e15}}" >> "$RAW"

node "$REPO_ROOT/bench/measure/leanvm-merge.mjs" "$RAW"
echo "raw: $RAW"
