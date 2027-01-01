// One record on every device: real browsers as the devices, the real API, a real SQLite. Local only, it needs the mail.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';
import { ACTS, MAX_TICKS } from '../functions/api/[[path]].js';
import { accounts, credentials } from './api.mjs';
import { serve, visit } from './browser.mjs';

const TODAY = '2026-12-31', ALL = ['say', 'deed', 'attend'];
const note = (page) => page.locator('#accountNote').innerText();
const stored = (page) => page.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
const sent = (page) => page.waitForFunction(() => { const a = JSON.parse(localStorage.getItem('openlove-account')); return a && !Object.keys(a.unsent).length; });
const shows = (page, acts) => page.waitForFunction((want) => [...document.querySelectorAll('[data-act]')].filter((e) => e.checked).map((e) => e.dataset.act).join() === want, acts.join());

/** One site with its own accounts database, and any number of devices on it. */
async function open(t) {
  const api = accounts(), site = await serve(api.handle);
  t.after(site.close);
  const device = (path, options) => visit(t, path, { ...options, site: site.base });
  const askForCode = async (page, email) => {
    await page.fill('#email', email);
    await page.click('#linkBtn');
    await page.locator('#code').waitFor();
    return credentials(api.mail.at(-1));
  };
  const signIn = async (page, email = 'a@example.com') => {
    await page.fill('#code', (await askForCode(page, email)).code);
    await page.click('#codeBtn');
    await page.locator('#signOut:enabled').waitFor();
    await page.locator('#accountNote:not(:empty)').waitFor();
  };
  const signOut = async (page) => { await page.click('#signOut'); await page.locator('#linkForm').waitFor(); };
  const rows = () => api.db.prepare('SELECT u.email, k.day, k.act, k.n FROM ticks k JOIN users u ON u.id = k.user_id ORDER BY 1, 2, 3').all().map((r) => `${r.email[0]} ${r.day} ${r.act} ${r.n}`);
  return { api, device, askForCode, signIn, signOut, rows };
}

describe('account', { concurrency: 2, skip: !!process.env.BASE_URL }, () => {

test('a day ticked on one device shows on a second after sign-in, and later ticks follow both ways', async (t) => {
  const { device, signIn } = await open(t);
  const phone = await device('/', { log: { '2026-12-30': ALL } });
  for (const a of ALL) await phone.act(a);
  await signIn(phone);
  assert.equal(await phone.run(), '2 days in a row', 'nothing changes on the first device');

  const laptop = await device('/', { log: { '2026-12-29': ALL } });
  assert.deepEqual(await laptop.ticked(), []);
  await signIn(laptop);
  assert.deepEqual(await laptop.ticked(), ALL);
  assert.equal(await laptop.run(), '3 days in a row', 'the union of both devices');
  assert.equal(await laptop.locator('#onAccount').isVisible(), true);
  assert.equal(await laptop.locator('#deviceOnly').isVisible(), false);

  await laptop.act('deed');
  await sent(laptop);
  await phone.reload();
  await shows(phone, ['say', 'attend']);
  await phone.act('deed');
  await sent(phone);
  await laptop.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // back to a tab left open
  await shows(laptop, ALL);
  assert.deepEqual([...phone.errors, ...laptop.errors], []);
});

test('an untick does not come back from a device that still holds the tick', async (t) => {
  const { device, signIn, rows } = await open(t);
  const phone = await device(), laptop = await device();
  await phone.act('say');
  await signIn(phone);
  await signIn(laptop);
  await laptop.act('say');
  await sent(laptop);
  await phone.act('deed'); // the phone has not seen the untick yet
  await sent(phone);
  await shows(phone, ['deed']);
  assert.deepEqual(rows(), [`a ${TODAY} deed 1`, `a ${TODAY} say 2`]);
});

test('without a network the signed-in page shows the record, keeps new ticks, says so, and sends them later', async (t) => {
  const { device, signIn, rows } = await open(t);
  const page = await device('/', { log: { '2026-12-30': ALL } });
  await signIn(page);
  await page.route('**/api/**', (r) => r.abort());
  await page.reload();
  await page.act('say');
  assert.equal(await page.total(), '1 complete day in all');
  await page.waitForFunction(() => /not reached your account/.test(document.getElementById('accountNote').textContent));
  await page.click('#signOut');
  await page.waitForFunction(() => /could not reach/.test(document.getElementById('accountNote').textContent));
  assert.equal(await page.locator('#signOut').isVisible(), true, 'a sign-out that did not happen is not claimed');
  assert.equal(rows().length, 3);
  await page.unroute('**/api/**');
  await page.reload();
  await sent(page);
  assert.ok(rows().includes(`a ${TODAY} say 1`));
  assert.deepEqual(await page.ticked(), ['say']);
});

test('sign-out is real: no tick and no address is left, and the next person gets nothing', async (t) => {
  const { device, signIn, signOut, rows } = await open(t);
  const page = await device('/', { log: { '2026-12-30': ALL } });
  await page.act('say');
  await signIn(page);
  await page.act('deed');
  await signOut(page);
  const left = await stored(page);
  assert.equal(left['openlove-account'] ?? left['openlove-log'], undefined);
  assert.ok(!JSON.stringify(left).includes('a@example.com'));
  assert.deepEqual(await page.ticked(), []);
  assert.ok(rows().includes(`a ${TODAY} deed 1`), 'the last tick went first');
  const before = rows();
  await signIn(page, 'b@example.com');
  assert.deepEqual(await page.ticked(), []);
  assert.deepEqual(rows(), before);
});

test('signing out in one tab clears the other', async (t) => {
  const { device, signIn, signOut } = await open(t);
  const a = await device();
  await a.act('say');
  await signIn(a);
  const b = await a.context().newPage();
  await b.clock.setFixedTime(new Date(TODAY + 'T12:00:00'));
  await b.goto(a.url());
  await shows(b, ['say']);
  await signOut(a);
  await shows(b, []);
  assert.equal(await b.locator('#signedIn').isVisible(), false);
});

test('a session ended by the server: the copy goes, an unsent untick waits for the same person only', async (t) => {
  const { api, device, signIn, rows } = await open(t);
  const page = await device();
  await page.act('say');
  await signIn(page);
  await page.route('**/api/record', (r) => r.abort());
  await page.act('say');
  await page.waitForFunction(() => document.getElementById('accountNote').textContent);
  api.db.exec('DELETE FROM sessions');
  await page.unroute('**/api/record');
  await page.reload();
  await page.locator('#linkForm').waitFor();
  assert.ok(!JSON.stringify(await stored(page)).includes('a@example.com'));
  await signIn(page);
  await sent(page);
  assert.deepEqual(await page.ticked(), []);
  assert.deepEqual(rows(), [`a ${TODAY} say 2`]);
});

test('deleting the account asks first, then leaves nothing on the server, this device or the other one', async (t) => {
  const { api, device, signIn } = await open(t);
  const page = await device(), other = await device();
  await page.act('say');
  await signIn(page);
  await signIn(other);
  await page.click('#eraseBtn');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'eraseNo', 'the safe answer has the focus');
  await page.click('#eraseNo');
  assert.equal(await page.locator('#eraseYes').isVisible(), false);
  await page.click('#eraseBtn');
  await page.click('#eraseYes');
  await page.locator('#linkForm').waitFor();
  assert.match(await note(page), /^Your account is deleted/);
  for (const table of ['ticks', 'users', 'sessions', 'magic_tokens']) assert.equal(api.db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, 0, table);
  assert.equal((await stored(page))['openlove-account'], undefined);
  await other.reload();
  await other.locator('#linkForm').waitFor();
  assert.deepEqual(await other.ticked(), []);
  assert.equal((await stored(other))['openlove-account'], undefined);
});

test('the weekly answer and the carried act stay on the device through sign-in, ticks, sign-out and deletion', async (t) => {
  const { api, device, signIn, signOut } = await open(t);
  const page = await device('/?carry=ask-first'), posts = [];
  page.on('request', (r) => posts.push(r.url() + (r.postData() || '')));
  await page.answer('told', 'SECRETWORDS');
  const carry = await page.carry();
  await signIn(page);
  await page.act('say');
  await sent(page);
  await signOut(page);
  await signIn(page);
  await page.click('#eraseBtn');
  await page.click('#eraseYes');
  await page.locator('#linkForm').waitFor();
  assert.deepEqual(await page.carry(), carry);
  assert.ok(posts.some((p) => p.includes('/api/record{')));
  assert.deepEqual(posts.filter((p) => /SECRETWORDS|told|ask-first/.test(p)), []);
  assert.ok(!JSON.stringify(api.db.prepare('SELECT * FROM ticks').all()).includes('SECRET'));
});

test('the emailed link signs in once, after a press, and its token leaves the address bar', async (t) => {
  const { device, askForCode } = await open(t);
  const { token } = await askForCode(await device(), 'a@example.com');
  for (const says of [/^You are signed in/, /expired or was used/]) {
    const opened = await device(`/?token=${token}`);
    await opened.click('#linkBtn2');
    await opened.locator('#accountNote:not(:empty)').waitFor();
    assert.match(await note(opened), says);
    assert.equal(new URL(opened.url()).search, '');
    assert.equal(await opened.locator('#linkOpened').isVisible(), false);
  }
});

// Anyone can send their own sign-in link to someone else. Opening it must not hand them the record.
test('an opened link moves nothing until the visitor presses, and "Not now" keeps the record here', async (t) => {
  const { api, device, askForCode, rows } = await open(t);
  const { token } = await askForCode(await device(), 'stranger@example.com');
  const log = { '2026-12-30': ALL }, page = await device(`/?token=${token}`, { log });
  await page.waitForLoadState('networkidle');
  assert.deepEqual(rows(), []);
  assert.equal(api.db.prepare('SELECT count(*) AS n FROM sessions').get().n, 0);
  assert.deepEqual(await page.saved(), log);
  assert.equal(await page.locator('#linkForm').isVisible(), false, 'one choice at a time');
  await page.click('#linkNo');
  await page.locator('#linkForm').waitFor();
  assert.equal(await page.locator('#linkOpened').isVisible(), false);
  assert.deepEqual(await page.saved(), log);
  assert.deepEqual(rows(), []);
});

test('a link for another account does not replace the one signed in here', async (t) => {
  const { device, askForCode, signIn, rows } = await open(t);
  const { token } = await askForCode(await device(), 'b@example.com');
  const page = await device();
  await page.act('say');
  await signIn(page);
  await page.goto(new URL(`/?token=${token}`, page.url()).href);
  await page.waitForLoadState('networkidle');
  assert.match(await page.locator('#signedInAs').innerText(), /a@example\.com/);
  assert.equal(await page.locator('#linkOpened').isVisible(), false);
  assert.deepEqual(rows(), [`a ${TODAY} say 1`]);
});

test('signed out: ticking sends nothing and works as before, and a wrong code says so', async (t) => {
  const { device, askForCode, rows } = await open(t);
  const page = await device(), posts = [];
  page.on('request', (r) => { if (r.url().includes('/api/') && r.method() === 'POST') posts.push(r.url()); });
  await page.locator('#linkForm').waitFor();
  await page.act('say');
  await page.reload();
  assert.deepEqual(await page.ticked(), ['say']);
  assert.deepEqual(await page.saved(), { [TODAY]: ['say'] });
  assert.deepEqual(posts, []);
  const { code } = await askForCode(page, 'a@example.com');
  await page.fill('#code', code === '111111' ? '222222' : '111111');
  await page.click('#codeBtn');
  await page.locator('#accountNote:not(:empty)').waitFor();
  assert.match(await note(page), /did not work/);
  assert.deepEqual(rows(), []);
  assert.deepEqual(await page.saved(), { [TODAY]: ['say'] }, 'a failed sign-in moves nothing');
});

test('a long record goes in parts, and nothing is lost on the way', async (t) => {
  const { device, signIn, rows } = await open(t);
  const log = {};
  for (let i = 1; i <= 200; i++) log[new Date(Date.parse(TODAY) - i * 864e5).toISOString().slice(0, 10)] = ALL;
  assert.ok(200 * 3 > MAX_TICKS);
  const page = await device('/', { log });
  await signIn(page);
  await sent(page);
  assert.equal(rows().length, 600);
  assert.equal(await page.total(), '200 complete days in all');
});

test('the sign-in box: fits 320 px, 44 px targets, all in 繁中; a waiting button is off and spins', async (t) => {
  const { device, askForCode } = await open(t);
  const page = await device('/?lang=zh');
  const check = async (what) => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 320, what);
    assert.deepEqual(await page.$$eval('#account :is(button,input,label)', (els) => els.filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 44).map((e) => e.id || e.textContent)), [], what);
    const lines = (await page.locator('#account').innerText()).split('\n').filter((l) => l.trim());
    assert.deepEqual(lines.filter((l) => !/[\u4e00-\u9fff]/.test(l)), [], 'no English-only line');
  };
  const slow = async (r) => { await new Promise((ok) => setTimeout(ok, 600)); await r.continue(); };
  await page.route('**/api/auth/link', slow);
  const button = page.locator('#linkBtn');
  await button.waitFor();
  await check('address');
  const width = await button.evaluate((e) => e.offsetWidth);
  await page.fill('#email', 'a@example.com');
  await button.click();
  assert.equal(await button.isDisabled(), true);
  assert.deepEqual(await button.evaluate((e) => [getComputedStyle(e, '::before').animationName, getComputedStyle(e, '::after').animationName, e.offsetWidth]), ['spin', 'run', width]);
  await page.locator('#codeForm').waitFor();
  await check('code');
  await page.click('#otherEmail');
  await page.fill('#code', (await askForCode(page, `${'long'.repeat(12)}@example.com`)).code);
  await page.click('#codeBtn');
  await page.locator('#eraseBtn').waitFor();
  await check('signed in');
  await page.click('#eraseBtn');
  await check('deletion');
});

test('the page, its script and the API name the same acts and the same part size', async () => {
  const [html, js] = await Promise.all(['index.html', 'record.js'].map((f) => readFile(new URL('../' + f, import.meta.url), 'utf8')));
  assert.deepEqual([...html.matchAll(/data-act="(\w+)"/g)].map((m) => m[1]), ACTS);
  assert.deepEqual(js.match(/ACTS = \[([^\]]+)\]/)[1].match(/\w+/g), ACTS);
  assert.equal(Number(js.match(/PART = (\d+)/)[1]), MAX_TICKS);
});

});
