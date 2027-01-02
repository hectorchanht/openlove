// The daily reminder: it arrives at the chosen time, never after it is turned off, never twice, and a stopped clock shows.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import clock from '../clock/index.js';
import { nextAt, TEXT } from '../functions/_lib/reminders.js';
import { accounts, credentials } from './api.mjs';
import { pushService, vapidKeys } from './push.mjs';

const ORIGIN = 'https://openlove.test';
const iso = (ms) => new Date(ms).toISOString().slice(0, 16);

/** A site at 2026-12-31 12:00 UTC (20:00 in Hong Kong) whose clock has just run. */
async function open(t) {
  const api = accounts(), vapid = vapidKeys(), phone = pushService(t, vapid);
  api.env.VAPID_KEYS = JSON.stringify(vapid);
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T12:00:00Z') });
  t.after(() => mock.timers.reset());
  const call = async (path, body, { cookie = '', origin = ORIGIN } = {}) => {
    const res = await api.handle(new Request(ORIGIN + path, { method: body ? 'POST' : 'GET', headers: { cookie, origin }, body: body && JSON.stringify(body) }));
    return { status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0], ...(await res.json()) };
  };
  const signIn = async (email) => {
    await call('/api/auth/link', { email });
    return { cookie: (await call('/api/auth/code', { email, code: credentials(api.mail.at(-1)).code })).cookie };
  };
  const tick = () => call('/api/reminder/tick', {}, { origin: '' });
  const at = (when) => mock.timers.setTime(Date.parse(when + ':05Z'));
  await tick();
  const on = (who, device, more = {}) => call('/api/reminder/on', { ...device.subscription, at: '08:30', zone: 'Asia/Hong_Kong', lang: 'en', ...more }, who);
  const rows = () => api.db.prepare('SELECT * FROM reminders').all();
  return { api, call, signIn, tick, at, on, rows, phone };
}

test('it arrives at the chosen time in the visitor’s own time zone, once a day, in their language', async (t) => {
  const { signIn, tick, at, on, phone } = await open(t);
  const me = await signIn('a@example.com'), hk = phone(), ny = phone('web.push.apple.com');
  assert.equal((await on(me, hk, { lang: 'zh' })).status, 200);
  assert.equal((await on(me, ny, { zone: 'America/New_York' })).status, 200);
  await at('2027-01-01T00:29'); await tick();
  assert.equal(hk.calls + ny.calls, 0, 'not a minute early');
  await at('2027-01-01T00:30'); // 08:30 in Hong Kong
  assert.equal((await tick()).sent, 1);
  await tick(); await Promise.all([tick(), tick()]); // extra calls send nothing twice
  assert.deepEqual([hk.got.length, ny.calls], [1, 0]);
  assert.equal(hk.got[0].body, TEXT.zh.body);
  await at('2027-01-01T13:30'); await tick(); // 08:30 in New York
  assert.deepEqual(ny.got.map((m) => m.body), [TEXT.en.body]);
  await at('2027-01-02T00:30'); await tick();
  assert.deepEqual([hk.calls, ny.calls], [2, 1]);
});

test('two clocks at the same moment send one reminder', async (t) => {
  const { signIn, tick, at, on, phone } = await open(t);
  const me = await signIn('a@example.com'), device = phone();
  await on(me, device);
  await at('2027-01-01T00:30');
  await Promise.all([tick(), tick(), tick()]);
  assert.equal(device.calls, 1);
});

test('a clock that overlaps another, or a stop that lands between reading and sending, sends nothing more', async (t) => {
  const { api, call, signIn, tick, at, on, phone } = await open(t);
  const me = await signIn('a@example.com'), twice = phone(), stopped = phone();
  await on(me, twice); await on(me, stopped);
  await at('2027-01-01T00:30');
  const db = api.env.ACCOUNTS_DB, prepare = db.prepare;
  let meanwhile = async () => { await call('/api/reminder/off', { endpoint: stopped.subscription.endpoint }); await tick(); };
  db.prepare = (sql) => {
    const made = prepare(sql);
    if (!sql.startsWith('UPDATE reminders') || !meanwhile) return made;
    const first = meanwhile; meanwhile = null;
    return { bind: (...args) => ({ all: async () => { await first(); return made.bind(...args).all(); } }) };
  };
  await tick();
  assert.deepEqual([meanwhile, twice.calls, stopped.calls], [null, 1, 0]);
});

test('none arrives after it is turned off, even when the sign-in has ended', async (t) => {
  const { call, signIn, tick, at, on, rows, phone } = await open(t);
  const me = await signIn('a@example.com'), device = phone(), other = phone();
  await on(me, device); await on(me, other);
  await at('2027-01-01T00:30'); await tick();
  await call('/api/auth/logout', {}, me);
  assert.equal((await call('/api/reminder/off', { endpoint: device.subscription.endpoint })).status, 200);
  assert.equal((await call('/api/reminder/check', { endpoint: device.subscription.endpoint })).on, null);
  for (const day of ['02', '03']) { await at(`2027-01-${day}T00:30`); await tick(); }
  assert.deepEqual([device.calls, other.calls, rows().length], [1, 3, 1]);
});

test('deleting the account deletes its reminders on every device, and nobody else’s', async (t) => {
  const { call, signIn, tick, at, on, rows, phone } = await open(t);
  const a = await signIn('a@example.com'), b = await signIn('b@example.com'), mine = [phone(), phone()], theirs = phone();
  for (const d of mine) await on(a, d);
  await on(b, theirs);
  assert.equal((await call('/api/account/delete', {}, a)).status, 200);
  assert.equal(rows().length, 1);
  await at('2027-01-01T00:30'); await tick();
  assert.deepEqual([...mine, theirs].map((d) => d.calls), [0, 0, 1]);
});

test('a new time replaces the old one', async (t) => {
  const { call, signIn, tick, at, on, phone } = await open(t);
  const me = await signIn('a@example.com'), device = phone();
  await on(me, device);
  await on(me, device, { at: '21:15' });
  assert.deepEqual((await call('/api/reminder/check', { endpoint: device.subscription.endpoint })).on, { at: '21:15', zone: 'Asia/Hong_Kong', lang: 'en' });
  await at('2026-12-31T13:15'); await tick();
  await at('2027-01-01T00:30'); await tick();
  assert.equal(device.calls, 1);
});

test('after a stop of the clock an old reminder is dropped, a slightly late one still goes, and the next day is on time', async (t) => {
  const { signIn, tick, at, on, phone } = await open(t);
  const me = await signIn('a@example.com'), early = phone(), near = phone();
  await on(me, early, { at: '08:30' }); await on(me, near, { at: '12:00' });
  await at('2027-01-01T04:30'); // 12:30 in Hong Kong
  const { sent, late } = await tick();
  assert.deepEqual([sent, late, early.calls, near.calls], [1, 1, 0, 1]);
  await at('2027-01-02T00:30'); await tick();
  assert.equal(early.calls, 1);
});

test('only 404 and 410 forget a device; any other refusal waits for the next day and shows as failing until one gets through', async (t) => {
  const { call, signIn, tick, at, on, rows, phone } = await open(t);
  const me = await signIn('a@example.com'), devices = [404, 410, 503, 403].map((status) => Object.assign(phone(), { status }));
  for (const d of devices) await on(me, d);
  await at('2027-01-01T00:30');
  const { gone, failed } = await tick();
  assert.deepEqual([gone, failed, rows().length], [2, 2, 2]);
  assert.equal((await call('/api/reminder')).failing, true);
  await tick();
  assert.equal(devices[2].calls, 1, 'not again on the same day');
  devices[2].status = devices[3].status = 201;
  await at('2027-01-02T00:30'); await tick();
  assert.equal((await call('/api/reminder')).failing, false);
});

test('a crowd at one time all get theirs: the clock calls until nothing is left', async (t) => {
  const { api, signIn, at, on, phone } = await open(t), devices = [];
  for (let i = 0; i < 9; i++) {
    const me = await signIn(`p${i}@example.com`);
    for (let k = 0; k < 10; k++) { const d = phone(); devices.push(d); assert.equal((await on(me, d)).status, 200); }
    if (!i) assert.equal((await on(me, phone())).err, 'too-many-devices');
  }
  await at('2027-01-01T00:30');
  const push = globalThis.fetch;
  globalThis.fetch = (url, init) => (String(url).startsWith(ORIGIN) ? api.handle(new Request(url, init)) : push(url, init));
  await clock.scheduled({}, { SITE: ORIGIN });
  assert.ok(devices.every((d) => d.calls === 1));
});

test('the clock fails loudly when the site does not answer', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 500 }));
  await assert.rejects(clock.scheduled({}, { SITE: ORIGIN }), /answered 500/);
});

test('when the clock stops, no new reminder is offered; without keys neither', async (t) => {
  const { api, call, signIn, at, on, tick, phone } = await open(t);
  const me = await signIn('a@example.com');
  assert.equal((await call('/api/reminder')).ready, true);
  await at('2026-12-31T12:11');
  assert.equal((await call('/api/reminder')).ready, false);
  assert.equal((await on(me, phone())).err, 'not-ready');
  await tick();
  assert.equal((await call('/api/reminder')).ready, true);
  delete api.env.VAPID_KEYS;
  assert.deepEqual([(await call('/api/reminder')).ready, (await tick()).status], [false, 503]);
});

test('turning on needs a sign-in on this site, a real push service and a real time', async (t) => {
  const { call, signIn, on, rows, phone } = await open(t);
  const me = await signIn('a@example.com'), device = phone(), { endpoint, keys } = device.subscription;
  assert.equal((await on({}, device)).status, 401);
  assert.equal((await on({ ...me, origin: 'https://evil.dawnstudio.app' }, device)).status, 403);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.com/x', 'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/x', '', 5]) {
    assert.equal((await on(me, device, { endpoint: bad })).err, 'invalid-device', String(bad));
  }
  assert.equal((await on(me, device, { keys: { ...keys, auth: 'x' } })).err, 'invalid-device');
  for (const bad of [{ at: '24:00' }, { at: '8:30' }, { at: null }, { zone: 'Mars/Base' }, { zone: '' }]) assert.equal((await on(me, device, bad)).err, 'invalid-time', JSON.stringify(bad));
  assert.equal(rows().length, 0);
  assert.equal((await on(me, device, { endpoint, name: 'Ada' })).status, 200);
  assert.ok(!JSON.stringify(rows()).includes('Ada'));
});

test('a clock change moves nothing: one reminder on each day', () => {
  let now = Date.parse('2027-03-13T12:00Z');
  const days = [];
  for (let i = 0; i < 3; i++) { now = nextAt('08:30', 'America/New_York', now); days.push(iso(now)); }
  assert.deepEqual(days, ['2027-03-13T13:30', '2027-03-14T12:30', '2027-03-15T12:30']);
  for (const [zone, from] of [['America/New_York', '2027-03-13T12:00Z'], ['America/New_York', '2027-11-06T12:00Z'], ['Europe/London', '2027-03-27T12:00Z']]) {
    for (const at of ['01:30', '02:30']) {
      const local = [];
      for (let n = Date.parse(from), i = 0; i < 4; i++) { n = nextAt(at, zone, n); local.push(new Date(n).toLocaleDateString('en-CA', { timeZone: zone })); }
      assert.equal(new Set(local).size, 4, `${zone} ${at}: ${local}`);
    }
  }
});

test('the words name nobody, count nothing and scold nobody', () => {
  for (const { title, body } of Object.values(TEXT)) assert.doesNotMatch(title + body, /miss|forgot|yesterday|streak|days? in a row|partner|mother|漏|忘|昨|連續|伴侶|家人|第/i);
});
