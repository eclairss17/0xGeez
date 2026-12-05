// Measure 11: generate dependency-free SVG charts from committed result JSON, for the dashboard to reuse.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const resultsDir = join(here, "..", "results");
const chartsDir = join(resultsDir, "charts");
mkdirSync(chartsDir, { recursive: true });
const R = (f) => JSON.parse(readFileSync(join(resultsDir, f), "utf8"));

const W = 720, H = 420, M = { t: 48, r: 24, b: 56, l: 76 };
const PW = W - M.l - M.r, PH = H - M.t - M.b;
const COL = ["#4f8cff", "#ff5c7a", "#38c172", "#f0a000"];
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

function chart({ title, xlabel, ylabel, series, xs, xlog = false, ylog = false, legend = true, bars = false }) {
  const xv = xs.map(Number);
  const allY = series.flatMap((s) => s.y);
  const xmin = Math.min(...xv), xmax = Math.max(...xv);
  const ymin = ylog ? Math.max(Math.min(...allY), 1e-9) : 0;
  const ymax = Math.max(...allY) * 1.08;
  const sx = (x) => xlog ? M.l + (Math.log10(x) - Math.log10(xmin)) / (Math.log10(xmax) - Math.log10(xmin)) * PW : M.l + (x - xmin) / (xmax - xmin) * PW;
  const sy = (y) => ylog ? M.t + PH - (Math.log10(y) - Math.log10(ymin)) / (Math.log10(ymax) - Math.log10(ymin)) * PH : M.t + PH - (y - ymin) / (ymax - ymin) * PH;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="system-ui,sans-serif" font-size="13">`;
  svg += `<rect width="${W}" height="${H}" fill="#0d1117"/>`;
  svg += `<text x="${W / 2}" y="26" fill="#e6edf3" font-size="16" font-weight="600" text-anchor="middle">${esc(title)}</text>`;
  // axes
  svg += `<line x1="${M.l}" y1="${M.t}" x2="${M.l}" y2="${M.t + PH}" stroke="#30363d"/>`;
  svg += `<line x1="${M.l}" y1="${M.t + PH}" x2="${M.l + PW}" y2="${M.t + PH}" stroke="#30363d"/>`;
  // y gridlines
  for (let i = 0; i <= 4; i++) {
    const yy = M.t + PH - (i / 4) * PH;
    const val = ylog ? ymin * (ymax / ymin) ** (i / 4) : ymin + (i / 4) * (ymax - ymin);
    svg += `<line x1="${M.l}" y1="${yy}" x2="${M.l + PW}" y2="${yy}" stroke="#21262d"/>`;
    svg += `<text x="${M.l - 8}" y="${yy + 4}" fill="#8b949e" text-anchor="end">${fmt(val)}</text>`;
  }
  // x ticks
  for (const x of xv) svg += `<text x="${sx(x)}" y="${M.t + PH + 20}" fill="#8b949e" text-anchor="middle">${x}</text>`;
  svg += `<text x="${M.l + PW / 2}" y="${H - 14}" fill="#c9d1d9" text-anchor="middle">${esc(xlabel)}</text>`;
  svg += `<text transform="translate(18,${M.t + PH / 2}) rotate(-90)" fill="#c9d1d9" text-anchor="middle">${esc(ylabel)}</text>`;
  if (bars) {
    const bw = PW / (xv.length * (series.length + 1));
    xv.forEach((x, xi) => series.forEach((s, si) => {
      const bx = M.l + xi * (PW / xv.length) + bw * (si + 0.5);
      const by = sy(s.y[xi]), bh = M.t + PH - by;
      svg += `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="${COL[si % COL.length]}"/>`;
    }));
  } else {
    series.forEach((s, si) => {
      const pts = xv.map((x, i) => `${sx(x)},${sy(s.y[i])}`).join(" ");
      svg += `<polyline points="${pts}" fill="none" stroke="${COL[si % COL.length]}" stroke-width="2.5"/>`;
      xv.forEach((x, i) => { svg += `<circle cx="${sx(x)}" cy="${sy(s.y[i])}" r="3" fill="${COL[si % COL.length]}"/>`; });
    });
  }
  if (legend) series.forEach((s, si) => {
    const ly = M.t + 6 + si * 18;
    svg += `<rect x="${M.l + 12}" y="${ly - 9}" width="12" height="12" fill="${COL[si % COL.length]}"/>`;
    svg += `<text x="${M.l + 30}" y="${ly + 1}" fill="#c9d1d9">${esc(s.name)}</text>`;
  });
  return svg + `</svg>\n`;
}
function fmt(v) {
  if (v >= 1e6) return (v / 1e6).toFixed(1) + "M";
  if (v >= 1e3) return (v / 1e3).toFixed(0) + "k";
  if (v >= 1) return v.toFixed(0);
  return v.toFixed(2);
}
const write = (name, svg) => { writeFileSync(join(chartsDir, name), svg); console.log("chart:", name); };

// 1. Gas per signature (authorization): pool amortized vs direct, log-log.
const cc = R("cost-curve.json");
write("gas-per-signature.svg", chart({
  title: "On-chain gas per PQ signature: direct verify vs pooled (amortized)",
  xlabel: "batch size N", ylabel: "gas / signature (log)", xlog: true, ylog: true,
  xs: cc.curve.map((r) => r.N),
  series: [
    { name: "direct verifyAndConsume (full tx)", y: cc.curve.map((r) => r.verify_direct_per_sig) },
    { name: "pooled authorization (amortized)", y: cc.curve.map((r) => r.authorize_pool_per_sig) },
  ],
}));

// 2. On-chain bytes per payment compression.
write("compression.svg", chart({
  title: "On-chain bytes per payment: direct signature vs pooled",
  xlabel: "batch size N", ylabel: "bytes / payment (log)", xlog: true, ylog: true,
  xs: cc.curve.map((r) => r.N),
  series: [
    { name: "direct (2471 B signature)", y: cc.curve.map((r) => r.onchain_bytes_direct) },
    { name: "pooled (root/N + proof)", y: cc.curve.map((r) => r.onchain_bytes_pooled) },
  ],
}));

// 3. leanVM proof size vs raw signatures.
const lv = R("leanvm.json");
write("leanvm-proofsize.svg", chart({
  title: "leanVM: aggregate proof size vs raw signatures",
  xlabel: "signatures N", ylabel: "bytes (log)", xlog: true, ylog: true,
  xs: lv.runs.map((r) => r.n),
  series: [
    { name: "raw signatures (N x 2404 B)", y: lv.runs.map((r) => r.raw_sig_bytes) },
    { name: "aggregate proof", y: lv.runs.map((r) => r.proof_bytes) },
  ],
}));

// 4. w-sweep: signature bytes vs chain-walk hashes (bars).
const ws = R("gas-wsweep.json");
write("wsweep.svg", chart({
  title: "WOTS+ w sweep: signature size vs verification hashes",
  xlabel: "Winternitz w", ylabel: "value (log)", ylog: true, bars: true,
  xs: ws.runs.map((r) => r.w),
  series: [
    { name: "signature bytes", y: ws.runs.map((r) => r.signature_bytes) },
    { name: "avg chain-walk hashes", y: ws.runs.map((r) => r.avg_chainwalk_hashes) },
  ],
}));

console.log("charts written to bench/results/charts/");
