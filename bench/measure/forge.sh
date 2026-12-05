#!/usr/bin/env bash
# Run Foundry (forge) via Docker from a sub-project under the repo, with the whole repo mounted so
# bench/gas can import ../../contracts/src. Usage: bench/measure/forge.sh <subdir> "forge <args>"
# Example: bench/measure/forge.sh bench/gas "forge test --match-test test_gas_sweep -vv"
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SUBDIR="${1:?subdir relative to repo root}"
shift
exec docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$REPO_ROOT":/w -w "/w/$SUBDIR" \
  ghcr.io/foundry-rs/foundry:latest "$*"
