import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { existsSync } from "node:fs";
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

export default defineConfig({
  root,
  plugins: [resolveTsFromJs(), react()],
  server: {
    fs: { allow: [repoRoot] },
  },
  build: {
    outDir: "dist",
    target: "es2020",
    sourcemap: false,
  },
});
