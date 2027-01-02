// The record API: how ticks merge, who may read and write them, real removal, and the state before it is switched on.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { MAX_TICKS, onRequest } from '../functions/api/[[path]].js';
import { accounts, credentials } from './api.mjs';
import { bundle, COPIES } from './vendor.mjs';

const ORIGIN = 'https://openlove.test';
const call = (api, method, path, body, { cookie = '', origin = ORIGIN } = {}) => api.handle(new Request(ORIGIN + path, {
  method, headers: { cookie, ...(method === 'POST' ? { origin, 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body),
}));
async function signIn(api, email) {
  assert.equal((await call(api, 'POST', '/api/auth/link', { email })).status, 200);
  const res = await call(api, 'POST', '/api/auth/code', { email, code: credentials(api.mail.at(-1)).code });
  assert.equal(res.status, 200);
  return { cookie: res.headers.get('set-cookie').split(';')[0], header: res.headers.get('set-cookie') };
}
const send = async (api, who, ...ticks) => (await (await call(api, 'POST', '/api/record', { ticks }, who)).json()).ticks;
const DAY = '2026-12-30', NEXT = '2026-12-31';

test('not switched on: the page is told so, and nothing else answers', async () => {
  for (const env of [{}, { ACCOUNTS_DB: {} }, { RESEND_API_KEY: 'x' }]) {
    const ask = (method, path) => onRequest({ env, request: new Request(ORIGIN + path, { method }) });
    assert.deepEqual(await (await ask('GET', '/api/record')).json(), { ready: false, user: null, ticks: [] });
    assert.equal((await ask('POST', '/api/auth/link')).status, 503);
  }
});

test('merge: a union of both devices, the same in any order and any number of times', async () => {
  const phone = [[DAY, 'say', 1], [NEXT, 'deed', 2]], laptop = [[DAY, 'attend', 1], [NEXT, 'deed', 1]];
  const want = [[DAY, 'attend', 1], [DAY, 'say', 1], [NEXT, 'deed', 2]];
  for (const order of [[phone, laptop], [laptop, phone], [phone, laptop, laptop, phone]]) {
    const api = accounts(), me = await signIn(api, 'a@example.com');
    let got;
    for (const ticks of order) got = await send(api, me, ...ticks);
    assert.deepEqual(got, want);
    assert.deepEqual((await (await call(api, 'GET', '/api/record', null, me)).json()).ticks, want);
  }
});

test('an untick does not come back from an old copy, and a new tick counts again', async () => {
  const api = accounts(), me = await signIn(api, 'a@example.com');
  await send(api, me, [DAY, 'say', 1]);
  await send(api, me, [DAY, 'say', 2]);
  assert.deepEqual(await send(api, me, [DAY, 'say', 1]), [[DAY, 'say', 2]]);
  assert.deepEqual(await send(api, me, [DAY, 'say', 3]), [[DAY, 'say', 3]]);
});

test('bad entries are dropped, extra fields are never stored, and a record that is no list is refused', async () => {
  const api = accounts(), me = await signIn(api, 'a@example.com');
  const far = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  const bad = [[DAY, 'nope', 1], ['2026-02-30', 'say', 1], [far, 'say', 1], [5, 'say', 1], [DAY, 'say', 0], [DAY, 'say', 1.5], [DAY, 'say', 1e9], [DAY, 'say', '1'], null, 'x'];
  assert.deepEqual(await send(api, me, ...bad, [DAY, 'deed', 1, 'Ada']), [[DAY, 'deed', 1]]);
  for (const ticks of [undefined, 'x', Array(MAX_TICKS + 1).fill([DAY, 'say', 1])]) {
    assert.equal((await call(api, 'POST', '/api/record', { ticks }, me)).status, 400);
  }
});

test('each account sees its own record; signed out, or from another site, nothing is written', async () => {
  const api = accounts(), a = await signIn(api, 'a@example.com'), b = await signIn(api, 'b@example.com');
  await send(api, a, [DAY, 'say', 1]);
  assert.deepEqual((await (await call(api, 'GET', '/api/record', null, b)).json()).ticks, []);
  for (const path of ['/api/record', '/api/account/delete']) {
    assert.equal((await call(api, 'POST', path, { ticks: [[NEXT, 'say', 1]] })).status, 401);
    assert.equal((await call(api, 'POST', path, { ticks: [[NEXT, 'say', 1]] }, { ...a, origin: 'https://opendo.dawnstudio.app' })).status, 403);
  }
  assert.equal(api.db.prepare('SELECT count(*) AS n FROM ticks').get().n, 1);
});

test('removal is real: nothing of the visitor is left in any table, every device is signed out, others are untouched', async () => {
  const api = accounts(), phone = await signIn(api, 'a@example.com'), laptop = await signIn(api, 'a@example.com'), b = await signIn(api, 'b@example.com');
  await send(api, phone, [DAY, 'say', 1]);
  await send(api, b, [DAY, 'deed', 1]);
  const { id } = api.db.prepare("SELECT id FROM users WHERE email = 'a@example.com'").get();
  const res = await call(api, 'POST', '/api/account/delete', {}, phone);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie'), /Max-Age=0/i);
  const tables = api.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
  assert.ok(tables.length >= 5);
  for (const t of tables) {
    const rows = JSON.stringify(api.db.prepare(`SELECT * FROM ${t}`).all());
    assert.ok(!rows.includes('a@example.com') && !rows.includes(id), t);
  }
  assert.equal((await (await call(api, 'GET', '/api/record', null, laptop)).json()).user, null);
  assert.deepEqual((await (await call(api, 'GET', '/api/record', null, b)).json()).ticks, [[DAY, 'deed', 1]]);
});

test('sign-in: the mail carries the link and the code, each works once, and signing out ends the session', async () => {
  const api = accounts();
  assert.equal((await call(api, 'POST', '/api/auth/link', { email: 'nope' })).status, 400);
  const a = await signIn(api, 'a@example.com');
  assert.match(a.header, /HttpOnly/i);
  assert.ok(!/domain=/i.test(a.header), 'the cookie stays on this host');
  const { code, token } = credentials(api.mail[0]);
  assert.equal((await call(api, 'POST', '/api/auth/verify', { token })).status, 400, 'the code burned the link');
  assert.equal((await call(api, 'POST', '/api/auth/code', { email: 'a@example.com', code })).status, 400);
  await call(api, 'POST', '/api/auth/link', { email: 'a@example.com' });
  assert.equal((await call(api, 'POST', '/api/auth/verify', { token: credentials(api.mail[1]).token })).status, 200);
  await call(api, 'POST', '/api/auth/logout', {}, a);
  assert.equal((await (await call(api, 'GET', '/api/record', null, a)).json()).user, null);
});

test('each vendored copy is the pinned version, unedited', async () => {
  for (const copy of COPIES) assert.equal(await readFile(copy.file, 'utf8'), await bundle(copy), 'run `npm run vendor` in test/');
});
