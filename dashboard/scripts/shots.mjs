// Screenshot each dashboard section at 1280x720 for the demo + README.
// Self-contained: starts a Vite preview server, shoots, shuts it down.
// Usage: npm run build && npm run shots   (optionally: npm run shots -- mock)
import { preview } from "vite";
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const ds = process.argv[2]; // omit for the true default (REPLAY)
const outDir = new URL("../screenshots/", import.meta.url).pathname;
mkdirSync(outDir, { recursive: true });

const sections = ["hero", "numbers", "verify", "guardian", "evidence", "keysafety", "swarm", "attack", "footer"];

const server = await preview({ preview: { port: 4173, strictPort: false } });
const origin = server.resolvedUrls.local[0].replace(/\/$/, "");
const base = ds ? `${origin}/?ds=${ds}` : `${origin}/`;
console.log("preview:", base);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
await page.goto(base, { waitUntil: "networkidle" });
await page.waitForTimeout(1800);

await page.screenshot({ path: `${outDir}00-full.png`, fullPage: true });
console.log("saved 00-full.png");

for (let i = 0; i < sections.length; i++) {
  const id = sections[i];
  const el = await page.$(`#${id}`);
  if (!el) {
    console.log(`skip #${id}`);
    continue;
  }
  await el.scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  const name = `${String(i + 1).padStart(2, "0")}-${id}.png`;
  await el.screenshot({ path: `${outDir}${name}` });
  console.log(`saved ${name}`);
}

// Header (REPLAY|LIVE switch + badges)
const header = await page.$("header");
if (header) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await header.screenshot({ path: `${outDir}09-header.png` });
  console.log("saved 09-header.png");
}

// How-it-works page
await page.goto(ds ? `${origin}/how-it-works?ds=${ds}` : `${origin}/how-it-works`, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${outDir}10-how-it-works.png`, fullPage: true });
console.log("saved 10-how-it-works.png");

// Benchmarks page
await page.goto(ds ? `${origin}/benchmarks?ds=${ds}` : `${origin}/benchmarks`, { waitUntil: "networkidle" });
await page.waitForTimeout(1600);
await page.screenshot({ path: `${outDir}11-benchmarks.png`, fullPage: true });
console.log("saved 11-benchmarks.png");

// Protocol page
await page.goto(ds ? `${origin}/protocol?ds=${ds}` : `${origin}/protocol`, { waitUntil: "networkidle" });
await page.waitForTimeout(2600);
await page.screenshot({ path: `${outDir}12-protocol.png`, fullPage: true });
console.log("saved 12-protocol.png");

await browser.close();
await new Promise((res) => server.httpServer.close(res));
console.log("done");
process.exit(0);
