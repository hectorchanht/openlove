// Rebuilds a lesson's media card from the lesson page itself: its drawing, heading and colours.
// Run from test/: node og-card.mjs fish-test   ->   ../og-fish-test.png (1200 x 630)
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const name = process.argv[2];
const root = new URL('../', import.meta.url);
const html = await readFile(new URL(`${name}.html`, root), 'utf8');
const css = await readFile(new URL('site.css', root), 'utf8');
const art = html.match(/<svg class="plate"[\s\S]*?<\/svg>/)[0];
const [, en, zh] = html.match(/<h1 data-en="([^"]+)" data-zh="([^"]+)"/);
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(`<html data-theme="dark"><style>${css}
body{width:1200px;height:630px;border-top:15px solid var(--ink-pink);padding:52px 70px 0;position:relative}
.plate{max-width:560px;margin:0}h1{font-size:${en.length > 30 ? 58 : 76}px;margin:26px 0 6px}p{max-width:none;margin:0;font-size:42px;color:var(--ink-pink)}
b{position:absolute;left:70px;bottom:44px;font-size:26px;color:var(--muted)}</style>${art}<h1>${en}</h1><p>${zh}</p><b>OPENLOVE · DAWN STUDIO</b></html>`);
await page.screenshot({ path: fileURLToPath(new URL(`og-${name}.png`, root)) });
await browser.close();
