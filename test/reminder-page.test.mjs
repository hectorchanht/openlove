// The reminder box in a real Chrome, with the real API. Only the browser's own push address is a stand-in: a test browser
// has no push service. Local only, it needs the mail.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import vm from 'node:vm';
import { accounts, credentials } from './api.mjs';
import { serve, visit } from './browser.mjs';
import { pushService, vapidKeys } from './push.mjs';

async function open(t, { keys = true } = {}) {
  const api = accounts(), vapid = vapidKeys(), newPhone = pushService(t, vapid), site = await serve(api.handle);
  if (keys) api.env.VAPID_KEYS = JSON.stringify(vapid);
  t.after(site.close);
  const tick = async () => (await api.handle(new Request(site.base + '/api/reminder/tick', { method: 'POST' }))).json();
  if (keys) await tick();
  const device = async ({ answer = 'granted', able = true, zone = 'Asia/Hong_Kong' } = {}) => {
    const phone = newPhone();
    const page = await visit(t, '/?lang=en', { site: site.base, now: Date.now(), init: `(() => {
      if (!${able}) { delete window.PushManager; return; }
      const real = Intl.DateTimeFormat.prototype.resolvedOptions;
      Intl.DateTimeFormat.prototype.resolvedOptions = function () { return { ...real.call(this), timeZone: localStorage.getItem('test-zone') || '${zone}' }; };
      Notification.requestPermission = async () => '${answer}';
      const make = () => ({ endpoint: '${phone.subscription.endpoint}', toJSON: () => (${JSON.stringify(phone.subscription)}), unsubscribe: async () => { localStorage.removeItem('test-sub'); return true; } });
      PushManager.prototype.getSubscription = async () => (localStorage.getItem('test-sub') ? make() : null);
      PushManager.prototype.subscribe = async (o) => { if (!o.userVisibleOnly || o.applicationServerKey.length !== 65) throw new Error('bad key'); localStorage.setItem('test-sub', '1'); return make(); };
    })()` });
    return Object.assign(page, { phone, note: () => page.locator('#remNote:not(:empty)').innerText(), subscribed: () => page.evaluate(() => !!localStorage.getItem('test-sub')) });
  };
  const signIn = async (page, email = 'a@example.com') => {
    await page.fill('#email', email);
    await page.click('#linkBtn');
    await page.locator('#code').waitFor();
    await page.fill('#code', credentials(api.mail.at(-1)).code);
    await page.click('#codeBtn');
    await page.locator('#signOut:enabled').waitFor();
  };
  const turnOn = async (page, time = '21:15') => {
    await page.fill('#remTime', time);
    await page.click('#remStart');
    await page.locator('#remStop:visible').waitFor();
  };
  const rows = () => api.db.prepare('SELECT at, zone, lang, next_at FROM reminders').all().map((r) => ({ ...r }));
  const due = () => api.db.exec(`UPDATE reminders SET next_at = ${Date.now() - 1000}`);
  return { api, tick, device, signIn, turnOn, rows, due };
}

describe('reminder box', { concurrency: 2, skip: !!process.env.BASE_URL }, () => {

test('off until asked for; turned on it arrives; the page shows it after a reload; turned off, none arrives', async (t) => {
  const { tick, device, signIn, turnOn, rows, due } = await open(t);
  const page = await device();
  await page.locator('#remSignIn:visible').waitFor();
  assert.equal(await page.locator('#remForm').isVisible(), false);
  await signIn(page);
  assert.deepEqual([await page.subscribed(), rows().length], [false, 0], 'signing in turns nothing on');
  await turnOn(page);
  assert.equal(await page.note(), 'The reminder is on.');
  assert.deepEqual(rows().map(({ at, zone, lang }) => [at, zone, lang]), [['21:15', 'Asia/Hong_Kong', 'en']]);
  due(); await tick();
  assert.equal(page.phone.got.length, 1);

  await page.reload();
  await page.locator('#remOn:visible').waitFor();
  assert.equal(await page.locator('#remOn').innerText(), 'On. Every day at 21:15, on this device.');
  assert.equal(await page.inputValue('#remTime'), '21:15');
  await page.fill('#remTime', '07:05');
  await page.click('#remSave');
  assert.equal(await page.note(), 'The new time is saved.');
  assert.equal(rows()[0].at, '07:05');

  await page.click('#remStop');
  assert.equal(await page.note(), 'The reminder is off. Nothing more will be sent.');
  assert.deepEqual([await page.subscribed(), rows().length], [false, 0]);
  await tick();
  assert.equal(page.phone.calls, 1);
  assert.equal(await page.locator('#remStart').isVisible(), true);
  assert.deepEqual(page.errors, []);
});

test('signing out and deleting the account both end the reminder on this device', async (t) => {
  const { api, device, signIn, turnOn, rows } = await open(t);
  const page = await device();
  await signIn(page); await turnOn(page);
  await page.click('#signOut');
  await page.locator('#linkForm:visible').waitFor();
  await page.locator('#remSignIn:visible').waitFor();
  assert.deepEqual([await page.subscribed(), rows().length], [false, 0]);
  api.db.exec('DELETE FROM rate_limits');
  await signIn(page); await turnOn(page);
  await page.click('#eraseBtn'); await page.click('#eraseYes');
  await page.locator('#linkForm:visible').waitFor();
  await page.locator('#remSignIn:visible').waitFor();
  assert.deepEqual([await page.subscribed(), rows().length], [false, 0]);
});

test('it can be stopped after the sign-in has ended, and without a network', async (t) => {
  const { api, device, signIn, turnOn, rows } = await open(t);
  const page = await device();
  await signIn(page); await turnOn(page);
  api.db.exec('DELETE FROM sessions');
  await page.reload();
  await page.locator('#linkForm:visible').waitFor();
  await page.locator('#remStop:visible').waitFor();
  await page.route('**/api/**', (r) => r.abort());
  await page.click('#remStop');
  assert.match(await page.note(), /is off/);
  assert.equal(await page.subscribed(), false);
  assert.equal(rows().length, 1, 'the server finds the address gone at the next reminder');
});

test('the reminder follows the visitor to another time zone and language, at the same local time', async (t) => {
  const { device, signIn, turnOn, rows } = await open(t);
  const page = await device();
  await signIn(page); await turnOn(page);
  await page.evaluate(() => localStorage.setItem('test-zone', 'Europe/London'));
  await page.reload();
  await page.locator('#remStop:visible').waitFor();
  await page.click('#langBtn');
  for (let i = 0; i < 50 && rows()[0].lang !== 'zh'; i++) await page.waitForTimeout(50);
  assert.deepEqual(rows().map(({ at, zone, lang }) => [at, zone, lang]), [['21:15', 'Europe/London', 'zh']]);
  assert.equal(await page.locator('#remOn').innerText(), '已開啟。每日 21:15，送到此裝置。');
});

test('a refused permission says what to do and turns nothing on', async (t) => {
  const { device, signIn, rows } = await open(t);
  for (const [answer, says] of [['denied', /blocked/], ['default', /still off/]]) {
    const page = await device({ answer });
    await signIn(page, answer + '@example.com');
    await page.click('#remStart');
    assert.match(await page.note(), says);
    assert.equal(await page.locator('#remStart').isEnabled(), true);
  }
  assert.equal(rows().length, 0);
});

test('a browser without push says how, and a site that cannot send offers nothing', async (t) => {
  const page = await (await open(t)).device({ able: false });
  await page.locator('#remHow:visible').waitFor();
  assert.equal(await page.locator('#remSignIn').isVisible(), false);
  const other = await (await open(t, { keys: false })).device();
  await other.locator('#account:visible').waitFor();
  await other.waitForTimeout(300);
  assert.equal(await other.locator('#reminder').isVisible(), false);
});

test('320 px, both languages: nothing overflows, every control is a 44 px target', async (t) => {
  const { device, signIn, turnOn } = await open(t);
  const page = await device();
  const fits = async (what) => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 320, what);
    assert.deepEqual(await page.$$eval('#reminder :is(button,input,label)', (els) => els.filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 44).map((e) => e.id || e.textContent)), [], what);
    if (process.env.SHOTS) for (const theme of ['dark', 'light']) {
      await page.evaluate((x) => document.documentElement.setAttribute('data-theme', x), theme);
      await page.locator('#reminder').screenshot({ path: `${process.env.SHOTS}/${what}-${theme}.png` });
    }
  };
  await page.locator('#remSignIn:visible').waitFor(); await fits('signed-out');
  await signIn(page); await fits('off-en');
  await page.click('#langBtn'); await fits('off-zh');
  await turnOn(page); await page.note(); await fits('on-zh');
  await page.click('#langBtn'); await fits('on-en');
  assert.deepEqual((await page.locator('#reminder').innerText()).match(/[\u4e00-\u9fff]/g), null);
});
});

test('the notification: shown with what was sent; a press opens the page; its button stops the reminder for good', async (t) => {
  const handlers = {}, shown = [], opened = [], told = [];
  let sub = { endpoint: 'https://push.test/x', unsubscribe: async () => { sub = null; return true; } };
  const self = {
    addEventListener: (k, f) => { handlers[k] = f; },
    registration: { showNotification: async (title, o) => shown.push({ title, ...o }), pushManager: { getSubscription: async () => sub } },
    clients: { matchAll: async () => [], openWindow: async (u) => opened.push(u) },
  };
  vm.runInNewContext(readFileSync(new URL('../reminder-sw.js', import.meta.url), 'utf8'), { self, URL, Promise, JSON, fetch: async (u, o) => told.push([u, o.body]) });
  const fire = async (kind, event) => { let work; handlers[kind]({ ...event, waitUntil: (p) => { work = p; } }); await work; };
  const press = (action) => fire('notificationclick', { action, notification: { close() {} } });
  await fire('push', { data: { json: () => ({ title: 'OpenLove', body: 'x', stop: 'Turn off reminders', lang: 'en' }) } });
  await fire('push', { data: null }); // every push must show something, or the browser takes the permission away
  assert.deepEqual(shown.map((n) => [n.title, n.body, n.tag, n.actions.length]), [['OpenLove', 'x', 'daily', 1], ['OpenLove', '', 'daily', 0]]);
  // Android draws the badge from its see-through parts alone: an opaque picture is a white square in the status bar.
  const page = await visit(t, '/');
  const clear = await page.evaluate(async (src) => {
    const img = Object.assign(new Image(), { src }), canvas = document.createElement('canvas'), g = canvas.getContext('2d');
    await img.decode();
    canvas.width = img.width; canvas.height = img.height; g.drawImage(img, 0, 0);
    const a = g.getImageData(0, 0, img.width, img.height).data.filter((_, i) => i % 4 === 3);
    return a.filter((v) => v === 0).length / a.length;
  }, shown[0].badge);
  assert.ok(clear > 0.4 && clear < 0.95, `${clear} of the badge is see-through`);
  await press('');
  assert.deepEqual([opened, !!sub], [['/#daily'], true]);
  await press('stop');
  assert.deepEqual([opened.length, sub, told], [1, null, [['/api/reminder/off', '{"endpoint":"https://push.test/x"}']]]);
});
