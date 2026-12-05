#!/usr/bin/env bash
# Capture machine, commit, tool versions and system load as JSON on stdout.
# Usage: bench/lib/capture-env.sh > bench/results/env.json
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

cpu_model="$(grep -m1 'model name' /proc/cpuinfo | sed 's/.*: //')"
cores="$(nproc)"
ram_gb="$(free -g | awk '/^Mem:/{print $2}')"
ram_mb="$(free -m | awk '/^Mem:/{print $2}')"
commit="$(git -C "$REPO_ROOT" rev-parse HEAD 2>/dev/null || echo unknown)"
commit_short="$(git -C "$REPO_ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown)"
read -r load1 load5 load15 _ < /proc/loadavg
uptime_str="$(uptime | sed 's/^ *//')"
ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

ver() { "$@" 2>/dev/null | head -1 || echo "n/a"; }
node_v="$(ver node --version)"
npm_v="$(ver npm --version)"
python_v="$(ver python3 --version)"
cargo_v="$(ver "$HOME/.cargo/bin/cargo" --version)"
rustc_v="$(ver "$HOME/.cargo/bin/rustc" --version)"
docker_v="$(ver docker --version)"
jq_v="$(ver jq --version)"
foundry_img="ghcr.io/foundry-rs/foundry:latest"
# solc/forge version is pinned inside the foundry docker image; recorded per-run by the gas harness.

cat <<JSON
{
  "captured_at": "$ts",
  "machine": {
    "cpu": "$cpu_model",
    "cores": $cores,
    "ram_gb": $ram_gb,
    "ram_mb": $ram_mb
  },
  "git_commit": "$commit",
  "git_commit_short": "$commit_short",
  "load_at_start": { "load1": $load1, "load5": $load5, "load15": $load15 },
  "uptime": "$uptime_str",
  "tools": {
    "node": "$node_v",
    "npm": "$npm_v",
    "python3": "$python_v",
    "cargo": "$cargo_v",
    "rustc": "$rustc_v",
    "docker": "$docker_v",
    "jq": "$jq_v",
    "foundry_image": "$foundry_img"
  },
  "notes": "Shared 8-core box; other agents may run concurrently. load5>2 at capture means re-run CPU-heavy measurements."
}
JSON
