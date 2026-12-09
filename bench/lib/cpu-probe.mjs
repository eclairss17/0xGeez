import { readFileSync } from "node:fs";
// CPU-feature probe for the leanVM verify path (Linux). The portable verify build runs on ANY
// x86_64 (verify ~17 ms); avx2+pclmulqdq only speed PROVING, not verification. An API function can
// call cpuFeatures() and attach it to its response so a caller knows which kernels the host has.
export function cpuFeatures() {
  let flags = "";
  try { flags = (readFileSync("/proc/cpuinfo", "utf8").match(/^flags\s*:.*$/m) || [""])[0]; }
  catch { return { avx2: null, pclmulqdq: null, vpclmulqdq: null, note: "no /proc/cpuinfo" }; }
  const has = (f) => new RegExp(`\\b${f}\\b`).test(flags);
  return { avx2: has("avx2"), pclmulqdq: has("pclmulqdq"), vpclmulqdq: has("vpclmulqdq") };
}
if (import.meta.url === `file://${process.argv[1]}`) console.log(JSON.stringify(cpuFeatures()));
