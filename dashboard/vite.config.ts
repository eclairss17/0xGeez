import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { existsSync, mkdirSync, readdirSync, copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(root, "..");

// The crypto verifier lives in ../agent/src/crypto and is written as ESM with explicit ".js"
// import specifiers (e.g. xmss.ts imports "./wots.js"), but the files on disk are ".ts". We import
// that source verbatim so the browser verify panel runs byte-identical code to the signer — never a
// copy. This plugin resolves those ".js" specifiers to their ".ts" sibling. We never edit agent/.
function resolveTsFromJs(): Plugin {
  return {
    name: "resolve-ts-from-js",
    enforce: "pre",
    async resolveId(source, importer) {
      if (!importer || !source.startsWith(".") || !source.endsWith(".js")) return null;
      const abs = resolve(dirname(importer), source);
      const ts = abs.replace(/\.js$/, ".ts");
      if (existsSync(ts)) return ts;
      return null;
    },
  };
}

// Copy the runner-written static JSON into dist so a Vercel static deploy serves it at /data/* and
// /deployments/*. The committed snapshot.json is the REPLAY baseline; the deployed link renders the
// full roster with no backend. (LIVE updates are served by the runner/API, not baked files.)
function copyRuntimeData(): Plugin {
  const copies: Array<[string, string]> = [];
  const dataDir = resolve(root, "data");
  const deployFile = resolve(repoRoot, "deployments", "testnet.json");
  return {
    name: "copy-runtime-data",
    apply: "build",
    closeBundle() {
      const outData = resolve(root, "dist", "data");
      if (existsSync(dataDir)) {
        mkdirSync(outData, { recursive: true });
        for (const f of readdirSync(dataDir)) {
          if (f.endsWith(".json")) copies.push([resolve(dataDir, f), resolve(outData, f)]);
        }
      }
      if (existsSync(deployFile)) {
        const outDep = resolve(root, "dist", "deployments");
        mkdirSync(outDep, { recursive: true });
        copies.push([deployFile, resolve(outDep, "testnet.json")]);
      }
      const resultsDir = resolve(repoRoot, "docs", "results");
      if (existsSync(resultsDir)) {
        const outRes = resolve(root, "dist", "results");
        mkdirSync(outRes, { recursive: true });
        for (const f of readdirSync(resultsDir)) {
          if (f.endsWith(".json")) copies.push([resolve(resultsDir, f), resolve(outRes, f)]);
        }
      }
      for (const [from, to] of copies) {
        try {
          copyFileSync(from, to);
        } catch {
          /* best effort */
        }
      }
      if (copies.length) console.log(`copy-runtime-data: copied ${copies.length} file(s) into dist`);
    },
  };
}

export default defineConfig({
  root,
  plugins: [resolveTsFromJs(), copyRuntimeData(), react()],
  server: {
    fs: { allow: [repoRoot] },
  },
  build: {
    outDir: "dist",
    target: "es2020",
    sourcemap: false,
  },
});
