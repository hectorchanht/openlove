// Real-browser tests for the seams a visitor depends on. BASE_URL=https://… runs them on a live site.
// The local server serves only what deploy.yml stages, so a site file missing from that list is red here too.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { chromium } from 'playwright-core';

const root = new URL('../', import.meta.url);
const TYPES = { css: 'text/css; charset=utf-8', html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml', xml: 'application/xml', png: 'image/png', webmanifest: 'application/manifest+json' };
let base = process.env.BASE_URL?.replace(/\/$/, '');
let server, browser;

before(async () => {
  if (!base) {
    const staged = (await readFile(new URL('.github/workflows/deploy.yml', root), 'utf8')).match(/&& cp (.+) _site\//)[1].split(' ');
    server = http.createServer(async (req, res) => {
      const { pathname } = new URL(req.url, 'http://x');
      const path = pathname === '/' ? 'index.html' : pathname.slice(1);
      const file = staged.includes(path + '.html') ? path + '.html' : path; // as Cloudflare Pages serves it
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
  assert.match(await steps(), /oneself and for enemies.*\(done 2027-01-01\)\n.*One record on your Dawn account.*\(next\)/s);
  assert.equal(await page.getAttribute('#briefLink', 'href'), 'https://github.com/hectorchanht/openlove/blob/main/docs/founding-brief.md');
  await page.click('#langBtn');
  assert.match(await steps(), /自己與敵人.*完成）\n.*Dawn 帳戶.*（下一步）/s);
});

const LESSONS = {
  '/fish-test': { cases: ['fish', 'desire', 'company', 'control', 'seabird', 'packing'], id: 'ask-first', under: 'deed', hidden: /appetite|does not pass/, words: [/What would make today easier/, /今日怎樣可以令你輕鬆一點/], from: [/Fish Test/, /魚之樂試金石/] },
  '/family': { cases: ['kitchen', 'good', 'alone', 'clinic', 'road', 'thursday'], id: 'their-way', under: 'deed', hidden: /less free|not freedom/, words: [/Would you like help, or would you rather/, /你想我幫忙，還是/], from: [/family lesson/, /家人一課/] },
  '/partner': { cases: ['read', 'map', 'fix', 'messages', 'back', 'quiet'], id: 'hear-today', under: 'attend', hidden: /do not know yet|possession/, words: [/What was today like for you/, /你今日過得怎樣/], from: [/partner lesson/, /伴侶一課/] },
  '/friends': { cases: ['friday', 'catch', 'door', 'short', 'place', 'years'], id: 'good-news', under: 'say', hidden: /glad of the door|never got its moment/, words: [/What has gone well for you lately/, /最近有甚麼好事/], from: [/friends lesson/, /朋友一課/] },
  '/strangers': { cases: ['till', 'arm', 'film', 'seat', 'stairs', 'coins'], id: 'easier-minute', under: 'deed', hidden: /cashier was not seen|made harder/, words: [/What would make this minute easier for them/, /怎樣可以令對方這一刻輕鬆一點/], from: [/strangers lesson/, /陌生人一課/] },
  '/oneself': { cases: ['figure', 'episode', 'last', 'run', 'clinic', 'sorry'], id: 'as-beloved', under: 'deed', hidden: /say that to a friend|turn off the light/, words: [/Would I treat someone I love this way/, /對所愛的人，我是否也會這樣做/], from: [/lesson on oneself/, /自己一課/] },
  '/enemies': { cases: ['credit', 'ill', 'return', 'block', 'threat', 'loan'], id: 'wish-and-no', under: 'attend', hidden: /no is missing|good wish is missing/, words: [/wish them free of suffering.*You do not need to contact them/s, /願對方離苦.*你不必聯絡對方/s], from: [/lesson on enemies/, /敵人一課/] },
};
const CASES = LESSONS['/fish-test'].cases;

test('320 px: nothing overflows sideways and every control is a 44 px target, on every page', async (t) => {
  for (const path of ['/', ...Object.keys(LESSONS)]) for (const lang of ['en', 'zh']) {
    const page = await visit(t, `${path}?lang=${lang}`, { store: { 'openlove-carry': '{"id":"ask-first"}' } });
    if (path !== '/') for (const c of LESSONS[path].cases) await page.judge(c, 'no');
    else await page.answer('told', 'x'.repeat(200), false);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 320, path + lang);
    const small = () => page.$$eval('main label, main a, main button, header button', (els) => els.filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 44).map((e) => e.id || e.textContent));
    assert.deepEqual(await small(), [], path + lang);
    if (path !== '/') continue;
    await page.click('#saveAnswer');
    assert.equal(await page.locator('#nextWords').isVisible(), true);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 320, 'one long word wraps');
    assert.deepEqual(await small(), [], 'after the answer, ' + lang);
  }
});

test('lesson: each explanation opens only after that claim is judged, and the act only after all six', async (t) => {
  for (const [path, { cases, hidden }] of Object.entries(LESSONS)) {
  const page = await visit(t, path);
  const open = () => page.$$eval('.case[data-answer]', (els) => els.filter((e) => e.querySelector('.why').checkVisibility()).map((e) => e.id));
  assert.deepEqual(await open(), []);
  assert.doesNotMatch(await page.locator('main').innerText(), hidden);
  for (const [i, c] of cases.entries()) {
    assert.equal(await page.locator('#act').isVisible(), false);
    assert.match(await page.locator('#left').innerText(), i === 5 ? /^One more/ : new RegExp(`^${6 - i} to judge`));
    await page.judge(c, 'no');
    assert.deepEqual(await open(), cases.slice(0, i + 1));
  }
  assert.match(await page.locator('main').innerText(), hidden);
  assert.equal(await page.locator('#act').isVisible(), true);
  assert.equal(await page.locator('#left').isVisible(), false);
  assert.deepEqual(page.errors, []);
  }
});

test('lesson on a slow line: an early tap is never lost, the answers wait for the script', async (t) => {
  const context = await browser.newContext({ viewport: { width: 320, height: 640 } });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.route('**/lesson.js', async (route) => { await new Promise((ok) => setTimeout(ok, 1500)); await route.continue(); });
  await page.goto(base + '/fish-test', { waitUntil: 'commit' });
  await page.click('#fish [data-judge="no"]');
  assert.equal(await page.locator('#fish .why').isVisible(), true);
});

test('lesson: the first answer stands, no score is shown, and the language switch keeps every answer', async (t) => {
  const page = await visit(t, '/fish-test');
  const picked = () => page.$$eval('[aria-pressed="true"]', (els) => els.map((e) => e.dataset.judge));
  await page.focus('#fish [data-judge="yes"]');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.judge), 'yes', 'the keyboard keeps its place');
  await page.click('#fish [data-judge="no"]', { force: true }); // marked disabled, but a finger can still press it
  assert.deepEqual(await picked(), ['yes']);
  await page.click('#langBtn');
  assert.deepEqual(await picked(), ['yes']);
  assert.match(await page.title(), /魚之樂試金石/);
  assert.match(await page.locator('#fish .why').innerText(), /通不過/);
  for (const c of CASES.slice(1)) await page.judge(c, 'no');
  const text = await page.locator('main').innerText();
  assert.doesNotMatch(text, /\d\s*\/\s*6|分數|score/i);
  assert.deepEqual(text.split('\n').filter((l) => l.trim() && !/[\u4e00-\u9fff]/.test(l)), [], 'no English-only line');
});

test('lesson to loop: in both languages the act lands under the act it belongs to, once, and leaves the day after it is done', async (t) => {
  for (const [path, lesson] of Object.entries(LESSONS)) for (const [i, lang] of ['en', 'zh'].entries()) {
    const page = await visit(t, `${path}?lang=${lang}`), { under } = lesson;
    for (const c of lesson.cases) await page.judge(c, 'unsure');
    assert.match(await page.locator('#actText').innerText(), lesson.words[i]);
    await page.click('#carry');
    await page.waitForSelector('#carried:not([hidden])');
    assert.match(await page.locator(`li:has([data-act="${under}"]) #carried`).innerText(), lesson.words[i]);
    assert.match(await page.locator('#fromLesson').innerText(), lesson.from[i]);
    assert.equal(new URL(await page.locator('#fromLesson').evaluate((a) => a.href)).pathname, path);
    assert.equal((await page.carry()).id, lesson.id);
    assert.equal(await page.getAttribute('html', 'lang'), lang === 'zh' ? 'zh-Hant-HK' : 'en');
    assert.equal(new URL(page.url()).searchParams.has('carry'), false, 'a reload cannot hand it over again');
    assert.deepEqual(await page.ticked(), [], 'carrying is not doing');
    await page.reload();
    assert.equal(await page.carried(), true);
    await page.act(under === 'deed' ? 'attend' : 'deed');
    assert.equal((await page.carry()).done, undefined, 'another act does not finish it');
    await page.act(under === 'deed' ? 'attend' : 'deed');
    await page.act(under);
    assert.equal(await page.carried(), true, 'still there on the day it is done');
    await page.clock.setFixedTime(new Date('2027-01-01T09:00:00'));
    await page.reload();
    assert.equal(await page.carried(), false);
    assert.deepEqual(await page.saved(), { '2026-12-31': [under] });
    assert.deepEqual(page.errors, []);
  }
});

test('the carried act can be removed, waits while undone, and comes back when a tick is undone', async (t) => {
  const page = await visit(t, '/?carry=ask-first');
  await page.act('deed'); await page.act('deed');
  await page.clock.setFixedTime(new Date('2027-01-02T09:00:00'));
  await page.reload();
  assert.equal(await page.carried(), true, 'an undone act waits');
  await page.click('#dropCarried');
  await page.reload();
  assert.equal(await page.carried(), false);
});

test('a newer lesson takes the place of the carried act, and the place on the page follows it back', async (t) => {
  const page = await visit(t, '/?carry=their-way');
  const place = () => page.locator('li:has(#carried) [data-act]').getAttribute('data-act');
  assert.equal(await place(), 'deed');
  await page.goto(base + '/?carry=hear-today');
  assert.equal(await place(), 'attend');
  await page.answer('told', 'rest');
  await page.opened('2027-01-04');
  assert.equal(await place(), 'deed', 'the answer of last week waits under the deed');
  assert.equal(await page.locator('#fromLesson').isVisible(), false);
  await page.goto(base + '/?carry=hear-today');
  await page.click('#dropCarried');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.act), 'attend', 'the keyboard stays at the act');
});

test('every lesson is linked from the home page and leads on, and ends with the help section in both languages', async (t) => {
  const page = await visit(t);
  assert.deepEqual(await page.$$eval('#lessons a', (els) => els.map((a) => a.getAttribute('href'))), Object.keys(LESSONS));
  for (const path of Object.keys(LESSONS)) for (const lang of ['en', 'zh']) {
    await page.goto(`${base}${path}?lang=${lang}`);
    const help = page.locator('main > :last-child');
    assert.equal(await help.getAttribute('id'), 'help');
    assert.match(await help.innerText(), lang === 'en' ? /You do not have to stay/ : /你不必留下/);
    assert.equal(await help.locator('a[href="https://findahelpline.com/"], a[href="tel:+85223432255"], a[href="tel:18111"]').count(), 3);
    assert.match(await help.innerText(), lang === 'en' ? /If you think of hurting yourself[\s\S]*tell someone now/ : /若你想傷害自己[\s\S]*現在就告訴別人/);
    const lines = (await page.locator('main').innerText()).split('\n').filter((l) => l.trim());
    if (lang === 'zh') assert.deepEqual(lines.filter((l) => !/[\u4e00-\u9fff]/.test(l)), [], path);
  }
});

test('oneself and enemies: help is one tap away before the first claim, and nobody is asked to meet or forgive', async (t) => {
  for (const [path, to] of [['/oneself', '#help-self'], ['/enemies', '#help']]) for (const lang of ['en', 'zh']) {
    const page = await visit(t, `${path}?lang=${lang}`);
    assert.equal(await page.evaluate(() => !!(document.querySelector('main > p > a[href^="#help"]').compareDocumentPosition(document.querySelector('.case')) & Node.DOCUMENT_POSITION_FOLLOWING)), true);
    await page.click(`main > p > a[href="${to}"]`);
    assert.equal(await page.locator(path === '/oneself' ? '#help-self' : '#help h3').first().evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), true, 'the help is on screen');
    if (path === '/enemies') assert.match(await page.locator('main').innerText(), lang === 'en' ? /do not have to meet, answer or forgive anyone/ : /不必與任何人見面，不必回覆，也不必原諒/);
  }
});

test('the handover survives blocked storage, and ignores an unknown or damaged act', async (t) => {
  const blocked = await visit(t, '/?carry=ask-first', { init: () => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });
  } });
  assert.equal(await blocked.carried(), true);
  assert.match(await blocked.now(), /did not save/);
  await blocked.act('deed'); await blocked.click('#dropCarried');
  assert.equal(await blocked.carried(), false);
  assert.deepEqual(blocked.errors, []);
  for (const bad of ['constructor', '<b>x</b>', '']) {
    const page = await visit(t, '/?carry=' + encodeURIComponent(bad), { store: { 'openlove-carry': '{oops' } });
    assert.equal(await page.carried(), false, bad);
    assert.deepEqual(page.errors, []);
  }
});

// 2026-12-31 is a Thursday: its week runs from Monday 2026-12-28 to Sunday 2027-01-03.
test('weekly question: the answer becomes the act on Monday, in both languages, and its words go once it is done', async (t) => {
  for (const [lang, act] of [['en', /one small thing from what they told you/], ['zh', /從對方說過的話中/]]) {
    const page = await visit(t, `/?lang=${lang}`);
    const asked = await page.locator('#question').innerText();
    await page.answer('told', 'Call before\n coming home <b>');
    assert.match(await page.locator('#answered').innerText(), act);
    assert.equal(await page.locator('#nextWords').innerText(), lang === 'zh' ? '「Call before coming home <b>」' : '“Call before coming home <b>”');
    assert.deepEqual(await page.carry(), { next: { id: 'told', week: '2026-12-28', text: 'Call before coming home <b>' } });
    assert.equal(page.url(), `${base}/?lang=${lang}`, 'the answer never enters the URL');
    await page.opened('2027-01-03');
    assert.equal(await page.carried(), false, 'Sunday is still this week');
    assert.equal(await page.locator('#question').innerText(), asked);
    assert.equal(await page.locator('#answer').isVisible(), false, 'one answer a week');
    await page.opened('2027-01-04');
    assert.match(await page.locator('li:has([data-act="deed"]) #carried').innerText(), act);
    assert.match(await page.locator('#carriedWords').innerText(), /Call before coming home/);
    assert.equal(await page.locator('#fromLesson').isVisible(), false);
    assert.notEqual(await page.locator('#question').innerText(), asked, 'a new week, a new question');
    assert.equal(await page.locator('#answer').isVisible(), true);
    assert.equal(await page.inputValue('#words'), '');
    await page.act('deed');
    assert.equal(await page.carried(), true);
    await page.opened('2027-01-05');
    assert.equal(await page.carried(), false);
    assert.equal(await page.carry(), null, 'nothing about the other person is left');
    assert.deepEqual(page.errors, []);
  }
});

test('weekly question: each kind of answer sets its own act, and only real words are kept', async (t) => {
  const acts = new Set();
  for (const kind of ['told', 'unsure', 'room', 'uneasy']) {
    const page = await visit(t);
    assert.equal(await page.locator('#saveAnswer').isDisabled(), true);
    await page.answer('told', 'typed first', false);
    await page.answer(kind);
    assert.equal((await page.carry()).next.text, kind === 'told' ? 'typed first' : undefined, kind);
    const act = await page.locator('#nextAct').innerText();
    await page.opened('2027-01-04');
    assert.equal(await page.locator('#carriedAct').innerText(), act);
    acts.add(act);
    if (kind === 'uneasy') assert.match(act, /Do not count that yes/);
  }
  assert.equal(acts.size, 4);
});

test('weekly question: the answer can be changed or removed, and removal leaves nothing on the device', async (t) => {
  const page = await visit(t);
  await page.answer('told', 'less noise');
  await page.click('#changeAnswer');
  assert.equal(await page.inputValue('#words'), 'less noise');
  await page.fill('#words', 'a quiet hour');
  await page.click('#saveAnswer');
  assert.equal((await page.carry()).next.text, 'a quiet hour');
  await page.click('#dropAnswer');
  assert.equal(await page.evaluate(() => localStorage.getItem('openlove-carry')), null);
  assert.equal(await page.inputValue('#words'), '');
  await page.opened('2027-01-04');
  assert.equal(await page.carried(), false);
  await page.answer('told', 'again');
  await page.opened('2027-01-11');
  await page.click('#dropCarried');
  assert.equal(await page.evaluate(() => localStorage.getItem('openlove-carry')), null, 'removing the act removes its words');
});

test('weekly question: this week’s act and next week’s answer do not disturb each other', async (t) => {
  const page = await visit(t, '/?carry=ask-first');
  await page.answer('room');
  assert.match(await page.locator('#carried').innerText(), /What would make today easier/);
  await page.act('deed');
  assert.deepEqual(await page.carry(), { id: 'ask-first', done: '2026-12-31', next: { id: 'room', week: '2026-12-28' } });
  await page.click('#dropCarried');
  assert.deepEqual(await page.carry(), { next: { id: 'room', week: '2026-12-28' } });
  await page.goto(base + '/?carry=ask-first');
  await page.waitForSelector('#carried:not([hidden])');
  await page.click('#dropAnswer');
  assert.deepEqual(await page.carry(), { id: 'ask-first' });
  await page.goto(base + '/?carry=told');
  assert.deepEqual(await page.carry(), { id: 'ask-first' }, 'a link cannot hand over an answer');
});

test('weekly question: a page left open into Monday does not finish an act nobody has seen', async (t) => {
  const page = await visit(t);
  await page.answer('unsure');
  await page.clock.setFixedTime(new Date('2027-01-04T00:05:00'));
  await page.act('deed');
  assert.equal(await page.carried(), true);
  assert.equal((await page.carry()).done, undefined);
});

test('weekly question: blocked or full storage is said, and the answer can still be used and removed', async (t) => {
  const blocked = await visit(t, '/', { init: () => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });
  } });
  await blocked.answer('told', 'rest');
  assert.match(await blocked.locator('#nextWords').innerText(), /rest/);
  assert.match(await blocked.locator('#askUnsaved').innerText(), /did not save/);
  await blocked.click('#dropAnswer');
  assert.equal(await blocked.locator('#answer').isVisible(), true);
  assert.equal(await blocked.locator('#askUnsaved').innerText(), '');
  assert.deepEqual(blocked.errors, []);
});

test('weekly question: removal works while storage is full, and a damaged answer is dropped', async (t) => {
  const page = await visit(t, '/', { store: { 'openlove-carry': '{"next":{"id":"told","week":"2026-12-28","text":"old"}}' } });
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; });
  await page.click('#dropAnswer');
  assert.equal(await page.evaluate(() => localStorage.getItem('openlove-carry')), null);
  for (const next of ['7', '{"id":"told"}', '{"id":"constructor","week":"2026-12-28"}', '{"id":"told","week":"2026-12-28","text":{"a":1}}']) {
    const bad = await visit(t, '/', { store: { 'openlove-carry': `{"next":${next}}` } });
    assert.equal(await bad.locator('#nextWords').isVisible(), false, next);
    assert.deepEqual(bad.errors, []);
  }
});

test('weekly question: nothing the visitor types is sent anywhere', async (t) => {
  const page = await visit(t);
  const sent = [];
  page.on('request', (r) => sent.push(r.url() + (r.postData() || '')));
  await page.answer('told', 'SECRETWORDS', false);
  await page.focus('[data-answer="told"]');
  await page.keyboard.press('Enter');
  await page.click('#saveAnswer');
  await page.reload();
  assert.ok(sent.length > 0);
  assert.deepEqual(sent.filter((u) => /SECRETWORDS|answer=/.test(u)), []);
});

test('without JavaScript the whole lesson can still be read', async (t) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  t.after(() => context.close());
  const page = await context.newPage();
  for (const path of Object.keys(LESSONS)) {
    await page.goto(base + path);
    assert.equal(await page.locator('.why:visible').count(), 6);
    assert.equal(await page.locator('#act').isVisible(), true);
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
