// Screenshot each dashboard section at 1280x720 for the demo + README.
// Self-contained: starts a Vite preview server, shoots, shuts it down.
// Usage: npm run build && npm run shots   (optionally: npm run shots -- mock|replay)
import { preview } from "vite";
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const ds = process.argv[2] || "mock";
const outDir = new URL("../screenshots/", import.meta.url).pathname;
mkdirSync(outDir, { recursive: true });

const sections = ["hero", "swarm", "guardian", "attack", "verify", "evidence", "numbers", "footer"];

const server = await preview({ preview: { port: 4173, strictPort: false } });
const url = server.resolvedUrls.local[0].replace(/\/$/, "");
const base = `${url}/?ds=${ds}`;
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
    console.log(`skip #${id} (not found)`);
    continue;
  }
  await el.scrollIntoViewIfNeeded();
  await page.waitForTimeout(900);
  const name = `${String(i + 1).padStart(2, "0")}-${id}.png`;
  await el.screenshot({ path: `${outDir}${name}` });
  console.log(`saved ${name}`);
}

await browser.close();
await new Promise((res) => server.httpServer.close(res));
console.log("done");
process.exit(0);
