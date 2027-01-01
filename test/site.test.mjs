// Real-browser tests for the seams a visitor depends on. BASE_URL=https://… runs them on a live site.
// The local server serves only what deploy.yml stages, so a site file missing from that list is red here too.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { chromium } from 'playwright-core';

const root = new URL('../', import.meta.url);
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml', xml: 'application/xml', png: 'image/png' };
let base = process.env.BASE_URL?.replace(/\/$/, '');
let server, browser;

before(async () => {
  if (!base) {
    const staged = (await readFile(new URL('.github/workflows/deploy.yml', root), 'utf8')).match(/&& cp (.+) _site\//)[1].split(' ');
    server = http.createServer(async (req, res) => {
      const { pathname } = new URL(req.url, 'http://x');
      const file = pathname === '/' ? 'index.html' : pathname.slice(1);
      const found = staged.includes(file);
      const name = found ? file : '404.html';
      const body = staged.includes(name) ? await readFile(new URL(name, root)) : '';
      res.writeHead(found ? 200 : 404, { 'content-type': TYPES[name.split('.').pop()] || 'text/plain' }).end(body);
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${server.address().port}`;
  }
  browser = await chromium.launch({ channel: 'chrome' });
});
after(async () => { await browser?.close(); server?.close(); });

const NOW = '2026-12-31T12:00:00';
const ALL = ['say', 'deed', 'attend'];

/** A fresh visitor on a 320 px phone, at noon on 2026-12-31. */
async function visit(t, path = '/', { log, store = {}, init, now = NOW } = {}) {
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
  await page.goto(base + path);
  return Object.assign(page, {
    errors,
    act: (id) => page.click(`label:has([data-act="${id}"])`),
    ticked: () => page.$$eval('[data-act]', (els) => els.filter((e) => e.checked).map((e) => e.dataset.act)),
    now: () => page.locator('#dailyNow').innerText(),
    run: () => page.locator('#runDays').innerText(),
    total: () => page.locator('#allDays').innerText(),
    saved: () => page.evaluate(() => JSON.parse(localStorage.getItem('openlove-log') || '{}')),
  });
}

describe('site', { concurrency: 2 }, () => {

test('the three acts are ticked, saved for the day, and survive a reload', async (t) => {
  const page = await visit(t);
  assert.deepEqual(await page.ticked(), []);
  assert.equal(await page.run(), '');
  await page.act('say');
  assert.match(await page.now(), /^1 of 3/);
  await page.act('attend');
  await page.reload();
  assert.deepEqual(await page.ticked(), ['say', 'attend']);
  assert.equal(await page.total(), '', 'two of three is not a complete day');
  await page.act('deed');
  assert.match(await page.now(), /^Complete for today/);
  assert.equal(await page.run(), '1 day in a row');
  assert.equal(await page.total(), '1 complete day in all');
  assert.deepEqual(await page.saved(), { '2026-12-31': ALL });
  assert.equal(page.url(), base + '/', 'the record never enters the URL');
  assert.deepEqual(page.errors, []);
});

test('a tick can be taken back', async (t) => {
  const page = await visit(t, '/', { log: { '2026-12-31': ALL } });
  await page.act('deed');
  assert.match(await page.now(), /^2 of 3/);
  assert.equal(await page.run(), '');
  await page.act('say'); await page.act('attend');
  assert.deepEqual(await page.saved(), {});
});

test('the run stands on yesterday until today is complete, then grows', async (t) => {
  const page = await visit(t, '/', { log: { '2026-12-30': ALL, '2026-12-29': ALL } });
  assert.equal(await page.run(), '2 days in a row');
  for (const a of ALL) await page.act(a);
  assert.equal(await page.run(), '3 days in a row');
});

test('a missed or partial day ends the run but never the total', async (t) => {
  const page = await visit(t, '/', { log: { '2026-12-30': ALL, '2026-12-29': ['say'], '2026-12-28': ALL, '2026-11-01': ALL } });
  assert.equal(await page.run(), '1 day in a row');
  assert.equal(await page.total(), '3 complete days in all');
  assert.equal(await (await visit(t, '/', { log: { '2026-12-29': ALL } })).run(), '');
});

test('the run crosses a month, a year and a clock change', async (t) => {
  const year = await visit(t, '/', { now: '2027-01-01T00:05:00', log: { '2027-01-01': ALL, '2026-12-31': ALL } });
  assert.equal(await year.run(), '2 days in a row');
  const dst = await visit(t, '/', { now: '2026-03-09T00:30:00', log: { '2026-03-09': ALL, '2026-03-08': ALL, '2026-03-07': ALL } });
  assert.equal(await dst.run(), '3 days in a row');
});

test('seven days are shown, today last, each with the acts that were done', async (t) => {
  const page = await visit(t, '/', { log: { '2026-12-31': ['deed'], '2026-12-25': ALL, '2026-12-24': ALL } });
  const days = await page.$$eval('#week li', (els) => els.map((e) => [e.querySelector('span').textContent, [...e.querySelectorAll('i')].map((i) => i.className === 'on')]));
  assert.equal(days.length, 7);
  assert.match(days[0][0], /Dec 25: 3 of 3$/);
  assert.match(days[6][0], /Dec 31: 1 of 3$/);
  assert.deepEqual(days[6][1], [false, true, false]);
});

test('a page left open past midnight: the next tick counts for the new day', async (t) => {
  const page = await visit(t, '/', { log: { '2026-12-31': ALL } });
  await page.clock.setFixedTime(new Date('2027-01-01T00:05:00'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.deepEqual(await page.ticked(), []);
  await page.act('say');
  assert.deepEqual(await page.saved(), { '2026-12-31': ALL, '2027-01-01': ['say'] });
});

test('two open tabs share one record', async (t) => {
  const a = await visit(t);
  const b = await a.context().newPage();
  await b.clock.setFixedTime(new Date(NOW));
  await b.goto(base + '/');
  await b.click('label:has([data-act="deed"])');
  await a.waitForFunction(() => document.querySelector('[data-act="deed"]').checked);
  await a.act('say');
  assert.deepEqual(await a.saved(), { '2026-12-31': ['say', 'deed'] });
});

test('a damaged record loses only its damaged days', async (t) => {
  for (const bad of ['{oops', 'null', '7', '[]']) {
    const page = await visit(t, '/', { store: { 'openlove-log': bad } });
    await page.act('say');
    assert.deepEqual(await page.saved(), { '2026-12-31': ['say'] }, bad);
    assert.deepEqual(page.errors, []);
  }
  const page = await visit(t, '/', { log: { '2026-12-30': ALL, '2026-12-29': 'x', junk: ALL, '2026-12-28': ['nope'] } });
  assert.equal(await page.total(), '1 complete day in all');
});

test('blocked storage: ticks still work and the page says they are not kept', async (t) => {
  const page = await visit(t, '/', { init: () => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });
  } });
  await page.act('say'); await page.act('deed');
  assert.deepEqual(await page.ticked(), ['say', 'deed']);
  assert.match(await page.now(), /^2 of 3.*did not save/);
  assert.deepEqual(page.errors, []);
});

test('the deed act links to a prepared deed on OpenDo, in the same language, without ticking', async (t) => {
  const page = await visit(t);
  const href = () => page.getAttribute('#deedLink', 'href');
  assert.equal(await href(), 'https://opendo.dawnstudio.app/?deed=share&lang=en#today');
  await page.click('#langBtn');
  assert.equal(await href(), 'https://opendo.dawnstudio.app/?deed=share&lang=zh#today');
  assert.equal(await page.locator('label #deedLink').count(), 0);
});

test('繁中 translates the whole page, is in the URL, and is remembered', async (t) => {
  const page = await visit(t);
  await page.act('say');
  await page.click('#langBtn');
  assert.equal(new URL(page.url()).searchParams.get('lang'), 'zh');
  for (let pass = 0; pass < 2; pass++) {
    assert.equal(await page.getAttribute('html', 'lang'), 'zh-Hant-HK');
    const lines = (await page.locator('main').innerText()).split('\n').filter((l) => l.trim());
    assert.deepEqual(lines.filter((l) => !/[\u4e00-\u9fff]/.test(l) && l !== 'OPENLOVE'), [], 'no English-only line');
    assert.deepEqual(await page.ticked(), ['say']);
    await page.goto(base + '/');
  }
  await page.click('#langBtn');
  assert.equal(await page.getAttribute('html', 'lang'), 'en');
  assert.match(await page.now(), /^1 of 3/);
  assert.equal(await (await visit(t, '/?lang=zh')).getAttribute('html', 'lang'), 'zh-Hant-HK', 'a shared link opens in its language');
});

test('the roadmap shows real next steps in both languages and links the founding brief', async (t) => {
  const page = await visit(t);
  const steps = () => page.locator('h2:has-text("ROADMAP") + ol, h2:has-text("路線圖") + ol').innerText();
  assert.match(await steps(), /The Fish Test.*\(next\)/);
  assert.equal(await page.getAttribute('#briefLink', 'href'), 'https://github.com/hectorchanht/openlove/blob/main/docs/founding-brief.md');
  await page.click('#langBtn');
  assert.match(await steps(), /魚之樂試金石.*（下一步）/);
});

test('320 px: nothing overflows sideways and every control is a 44 px target', async (t) => {
  for (const lang of ['en', 'zh']) {
    const page = await visit(t, `/?lang=${lang}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 320, lang);
    const small = await page.$$eval('main label, main a, header button', (els) => els.filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.id || e.textContent));
    assert.deepEqual(small, [], lang);
  }
});

test('an unknown path answers 404 with a way home', async () => {
  const res = await fetch(base + '/nope-xyz');
  assert.equal(res.status, 404);
  assert.match(await res.text(), /Back to OpenLove/);
});

test('sitemap and robots.txt are served', async () => {
  const map = await fetch(base + '/sitemap.xml');
  assert.equal(map.status, 200);
  assert.match(await map.text(), /<loc>https:\/\/openlove\.dawnstudio\.app\/<\/loc>/);
  assert.match(await (await fetch(base + '/robots.txt')).text(), /Sitemap: https:\/\/openlove\.dawnstudio\.app\/sitemap\.xml/);
});

});
