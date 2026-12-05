// Shared statistics helpers for 0xGeez benchmarks. No external dependencies.
export function summarize(xs) {
  const a = [...xs].map(Number).filter((x) => Number.isFinite(x)).sort((p, q) => p - q);
  const n = a.length;
  if (n === 0) return { n: 0, min: null, max: null, mean: null, median: null, p95: null };
  const q = (p) => {
    const idx = (n - 1) * p;
    const lo = Math.floor(idx), hi = Math.ceil(idx);
    return lo === hi ? a[lo] : a[lo] + (a[hi] - a[lo]) * (idx - lo);
  };
  const mean = a.reduce((s, x) => s + x, 0) / n;
  return { n, min: a[0], max: a[n - 1], mean, median: q(0.5), p95: q(0.95) };
}

export function round(x, dp = 2) {
  if (x === null || x === undefined || !Number.isFinite(x)) return x;
  const f = 10 ** dp;
  return Math.round(x * f) / f;
}

// CSV helper: rows is an array of objects; cols is the ordered key list.
export function toCsv(cols, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n") + "\n";
}
