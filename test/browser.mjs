// A visitor in a real Chrome, and the site on localhost. BASE_URL=https://… points the site tests at a live site.
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { after } from 'node:test';
import { chromium } from 'playwright-core';
import { onRequest } from '../functions/api/[[path]].js';

const root = new URL('../', import.meta.url);
const TYPES = { css: 'text/css; charset=utf-8', html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml', xml: 'application/xml', png: 'image/png', webmanifest: 'application/manifest+json' };

/** Only what deploy.yml stages, so a site file missing from that list is red here too; /api/ runs the real function. */
export async function serve(handle) {
  const staged = (await readFile(new URL('.github/workflows/deploy.yml', root), 'utf8')).match(/&& cp (.+) _site\//)[1].split(' ');
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`), { pathname } = url;
    if (pathname.startsWith('/api/')) {
      const body = [];
      for await (const part of req) body.push(part);
      const answer = await handle(new Request(url, { method: req.method, headers: req.headers, body: body.length ? Buffer.concat(body) : undefined }));
      return res.writeHead(answer.status, Object.fromEntries(answer.headers)).end(await answer.text());
    }
    const path = pathname === '/' ? 'index.html' : pathname.slice(1);
    const file = staged.includes(path + '.html') ? path + '.html' : path; // as Cloudflare Pages serves it
    const found = staged.includes(file);
    const name = found ? file : '404.html';
    const body = staged.includes(name) ? await readFile(new URL(name, root)) : '';
    res.writeHead(found ? 200 : 404, { 'content-type': TYPES[name.split('.').pop()] || 'text/plain' }).end(body);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { base: `http://localhost:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

// The default local site has sign-in not switched on.
const local = process.env.BASE_URL ? null : await serve((request) => onRequest({ request, env: {} }));
export const base = local?.base ?? process.env.BASE_URL.replace(/\/$/, '');
export const browser = await chromium.launch({ channel: 'chrome' });
after(async () => { await browser.close(); local?.close(); });

export const NOW = '2026-12-31T12:00:00';

/** A fresh visitor on a 320 px phone, at noon on 2026-12-31. */
export async function visit(t, path = '/', { log, store = {}, init, now = NOW, site = base } = {}) {
  const context = await browser.newContext({ viewport: { width: 320, height: 640 } });
  t.after(() => context.close());
  await context.addInitScript((s) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    for (const k in s) localStorage.setItem(k, s[k]);
  }, log ? { ...store, 'openlove-log': JSON.stringify(log) } : store);
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(new Date(now));
  await page.goto(site + path);
  return Object.assign(page, {
    errors,
    act: (id) => page.click(`label:has([data-act="${id}"])`),
    ticked: () => page.$$eval('[data-act]', (els) => els.filter((e) => e.checked).map((e) => e.dataset.act)),
    now: () => page.locator('#dailyNow').innerText(),
    run: () => page.locator('#runDays').innerText(),
    total: () => page.locator('#allDays').innerText(),
    carried: () => page.locator('#carried').isVisible(),
    judge: (id, answer) => page.click(`#${id} [data-judge="${answer}"]`),
    /** Notes how the beloved answered; `save: false` stops before the button. */
    answer: async (kind, words, save = true) => {
      await page.click(`label:has([data-answer="${kind}"])`);
      if (words) await page.fill('#words', words);
      if (save) await page.click('#saveAnswer');
    },
    opened: async (day) => { await page.clock.setFixedTime(new Date(day + 'T09:00:00')); await page.reload(); },
    carry: () => page.evaluate(() => JSON.parse(localStorage.getItem('openlove-carry'))),
    saved: () => page.evaluate(() => JSON.parse(localStorage.getItem('openlove-log') || '{}')),
  });
}
