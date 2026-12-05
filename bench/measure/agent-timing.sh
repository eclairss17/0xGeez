#!/usr/bin/env bash
# Measure 7 (+ two-counter keystore for Measure 9): guardian throughput, keystore latency, recovery.
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"
nice -n 10 "$REPO_ROOT/agent/node_modules/.bin/tsx" bench/agent-timing/measure7.ts
echo "wrote bench/results/guardian-keystore.json"
