import { preview } from "vite";
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const outDir = new URL("../screenshots/checks/", import.meta.url).pathname;
mkdirSync(outDir, { recursive: true });

const server = await preview({ preview: { port: 4188, strictPort: false } });
const url = server.resolvedUrls.local[0].replace(/\/$/, "") + "/?ds=mock";
const browser = await chromium.launch();

// 1) Desktop: tamper toggle must flip verdict to failed
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
await page.goto(url, { waitUntil: "networkidle" });
await page.waitForTimeout(1200);
await page.locator("#verify").scrollIntoViewIfNeeded();
await page.waitForTimeout(500);
await page.locator('#verify input[type=checkbox]').check();
await page.waitForTimeout(2600);
const failed = await page.locator("#verify").getByText("Verification failed").count();
console.log("tamper -> failed verdict visible:", failed > 0);
await page.locator("#verify").screenshot({ path: `${outDir}verify-tampered.png` });

// 2) Run the crypto downgrade scenario; guardian should reach MIGRATING
await page.locator("#attack").scrollIntoViewIfNeeded();
await page.waitForTimeout(400);
const card = page.locator("#attack .card", { hasText: "Crypto downgrade" });
await card.getByRole("button").click();
await page.waitForTimeout(4200);
await page.locator("#guardian").scrollIntoViewIfNeeded();
await page.waitForTimeout(1500);
const migrating = await page.locator("#guardian").getByText("MIGRATING", { exact: true }).first().count();
console.log("after cirg_downgrade -> MIGRATING present:", migrating > 0);
await page.locator("#guardian").screenshot({ path: `${outDir}guardian-migrating.png` });

// 3) Mobile responsiveness
const m = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await m.goto(url, { waitUntil: "networkidle" });
await m.waitForTimeout(1400);
await m.screenshot({ path: `${outDir}mobile-top.png`, fullPage: false });
await m.locator("#swarm").scrollIntoViewIfNeeded();
await m.waitForTimeout(600);
await m.locator("#swarm").screenshot({ path: `${outDir}mobile-swarm.png` });

await browser.close();
await new Promise((res) => server.httpServer.close(res));
console.log("done");
process.exit(0);
