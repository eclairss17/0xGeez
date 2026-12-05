#!/usr/bin/env bash
# Reproduce every 0xGeez benchmark from a clean checkout. Run from the repo root: bash bench/run-all.sh
# Outputs raw data to bench/results/raw/ (gitignored) and committed summaries to bench/results/*.{json,csv}
# plus SVG charts in bench/results/charts/. Gas is deterministic (load-independent); WALL-CLOCK timing
# measures (signer, guardian/keystore, leanVM aggregation, dual-sign, RS sweep) should be run under
# load < 2 — the scripts record load; re-run anything captured with load5 > 2.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
echo "== env ==";            bash bench/lib/capture-env.sh > bench/results/env.json

echo "== Measure 1: WOTS+ verification gas ==";   bash bench/measure/forge.sh bench/gas "forge test --match-contract WotsGasTest"
node bench/measure/gas-merge.mjs
echo "== Measure 3: escrow/pool gas ==";          bash bench/measure/forge.sh bench/gas "forge test --match-contract EscrowPoolGasTest"
node bench/measure/gas-escrow-merge.mjs
cp bench/results/raw/gas-escrow-pool.csv bench/results/gas-escrow-pool-samples.csv
echo "== Measure 6: w sweep ==";                  bash bench/measure/forge.sh bench/gas "forge test --match-contract WotsWSweepTest"
node bench/measure/wsweep-merge.mjs
cat bench/results/raw/gas-wsweep-w4.csv bench/results/raw/gas-wsweep-w16.csv bench/results/raw/gas-wsweep-w256.csv > bench/results/gas-wsweep-samples.csv
echo "== Measure 8: ecrecover baseline ==";       bash bench/measure/forge.sh bench/gas "forge test --match-contract EcrecoverGasTest"
cp bench/results/raw/gas-ecrecover.csv bench/results/gas-ecrecover-samples.csv

echo "== Measure 2: cost curve (derived) ==";     node bench/measure/cost-curve.mjs

echo "== Measure 5: leanVM aggregation (WALL-CLOCK; nice; ~20-35 min) ==";  SAMPLES=3 KEYS=4 bash bench/measure/leanvm.sh 16 32 64 128 256 512
echo "== Measure 4: signer throughput (WALL-CLOCK) ==";                     bash bench/measure/signer.sh
echo "== Measure 7: guardian/keystore (WALL-CLOCK) ==";                     bash bench/measure/agent-timing.sh
echo "== Measure 9: dual-sign (derived) ==";                                node bench/measure/dualsign-merge.mjs
echo "== Measure 10: RS LOG_INV_RATE sweep (WALL-CLOCK; optional) ==";      [ -x bench/measure/rs-sweep.sh ] && bash bench/measure/rs-sweep.sh || echo "  (rs-sweep.sh not set up; skip)"

echo "== charts ==";                              node bench/measure/charts.mjs
echo "ALL DONE. Summaries in bench/results/, charts in bench/results/charts/."
