// The daily reminder. One row per device that asked for one: its push address, the time, the time zone and the language.
// The clock (clock/index.js, a Worker with a cron trigger) calls tick() every minute. tick() sends only what is due, and
// claims each row before it sends, so an extra call, a late one or a stranger's sends nothing twice.
import { buildPushPayload, Cron } from '../_vendor/reminder-libs.js';

const MINUTE = 60e3;
const STALE = 10 * MINUTE; // no tick for this long: the clock has stopped, and no new reminder is offered
const TOO_LATE = 60 * MINUTE; // an old reminder is dropped; the next one comes at the chosen time
const PER_TICK = 40; // a Worker may open 50 connections per request on the free plan
const MAX_DEVICES = 10;
const TTL = 3 * 3600; // seconds a push service holds it for a phone that is off

// The push services of Chrome, Firefox, Safari and Edge. This server never calls any other address a visitor sends.
const PUSH_HOST = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;

export const TEXT = {
  en: { title: 'OpenLove', body: 'Three small acts for today.', stop: 'Turn off reminders' },
  zh: { title: 'OpenLove', body: '今日三件小事。', stop: '關閉提醒' },
};

// Made here, not in schema.sql: the deploy has no access to D1, the Function has. Only ever add to this list.
// Deleting the account deletes its reminders, in this version of the code and in any older one.
const TABLES = [
  `CREATE TABLE IF NOT EXISTS reminders (
    endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    p256dh TEXT NOT NULL, auth TEXT NOT NULL,
    at TEXT NOT NULL, zone TEXT NOT NULL, lang TEXT NOT NULL, next_at INTEGER NOT NULL) WITHOUT ROWID`,
  'CREATE INDEX IF NOT EXISTS reminders_next ON reminders (next_at)',
  'CREATE INDEX IF NOT EXISTS reminders_user ON reminders (user_id)',
  'CREATE TABLE IF NOT EXISTS reminder_clock (id INTEGER PRIMARY KEY CHECK (id = 1), at INTEGER NOT NULL, sent_at INTEGER NOT NULL DEFAULT 0, failed_at INTEGER NOT NULL DEFAULT 0)',
];
const tables = (db) => db.batch(TABLES.map((sql) => db.prepare(sql).bind()));

/** The next moment (ms) at which a clock in `zone` shows `at` ("08:30"). Throws on an unknown zone. */
export function nextAt(at, zone, now) {
  const [hour, minute] = at.split(':').map(Number);
  return new Cron(`0 ${minute} ${hour} * * *`, { timezone: zone, paused: true }).nextRun(new Date(now)).getTime();
}

function keys(env) {
  try { const k = JSON.parse(env.VAPID_KEYS); return k.publicKey && k.privateKey ? k : null; } catch { return null; }
}

/** What the page needs before it offers a reminder. `failing`: the newest answer from a push service was a refusal. */
export async function state(env, now = Date.now()) {
  const vapid = env.ACCOUNTS_DB && keys(env);
  if (!vapid) return { ready: false, key: null, failing: false };
  await tables(env.ACCOUNTS_DB);
  const clock = await env.ACCOUNTS_DB.prepare('SELECT at, sent_at, failed_at FROM reminder_clock WHERE id = 1').bind().first();
  return { ready: !!clock && now - clock.at < STALE, key: vapid.publicKey, failing: !!clock && clock.failed_at > clock.sent_at };
}

const text = (value) => (typeof value === 'string' ? value : '');

/** Returns an error name, or '' when this device now has its reminder. */
export async function turnOn(env, userId, body, now = Date.now()) {
  if (!(await state(env, now)).ready) return 'not-ready';
  const endpoint = text(body.endpoint), p256dh = text(body.keys?.p256dh), auth = text(body.keys?.auth);
  const at = text(body.at), zone = text(body.zone), lang = body.lang === 'zh' ? 'zh' : 'en';
  let next;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' || url.port || url.username || !PUSH_HOST.test(url.hostname) || endpoint.length > 1000) return 'invalid-device';
  } catch { return 'invalid-device'; }
  if (!/^B[\w-]{86}$/.test(p256dh) || !/^[\w-]{22}$/.test(auth)) return 'invalid-device';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(at) || !zone || zone.length > 64) return 'invalid-time';
  try { next = nextAt(at, zone, now); } catch { return 'invalid-time'; }
  const row = await env.ACCOUNTS_DB.prepare(`INSERT INTO reminders (endpoint, user_id, p256dh, auth, at, zone, lang, next_at)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 WHERE (SELECT count(*) FROM reminders WHERE user_id = ?2 AND endpoint <> ?1) < ${MAX_DEVICES}
    ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
      at = excluded.at, zone = excluded.zone, lang = excluded.lang, next_at = excluded.next_at
    RETURNING endpoint`).bind(endpoint, userId, p256dh, auth, at, zone, lang, next).first();
  return row ? '' : 'too-many-devices';
}

// The push address is a secret that only the device and this server know, so it is enough to ask about or stop its own
// reminder: stopping must work after the sign-in has ended.
export async function turnOff(env, body) {
  await tables(env.ACCOUNTS_DB);
  await env.ACCOUNTS_DB.prepare('DELETE FROM reminders WHERE endpoint = ?').bind(text(body.endpoint)).run();
}
export async function check(env, body) {
  await tables(env.ACCOUNTS_DB);
  return env.ACCOUNTS_DB.prepare('SELECT at, zone, lang FROM reminders WHERE endpoint = ?').bind(text(body.endpoint)).first();
}

/** RFC 8030: only 404 and 410 mean that the device is gone. Any other refusal keeps the row for the next day. */
async function push(vapid, row) {
  try {
    const request = await buildPushPayload(
      { data: { ...TEXT[row.lang], lang: row.lang === 'zh' ? 'zh-Hant-HK' : 'en' }, options: { ttl: TTL, urgency: 'normal', topic: 'daily' } },
      { endpoint: row.endpoint, expirationTime: null, keys: { p256dh: row.p256dh, auth: row.auth } },
      { subject: 'https://openlove.dawnstudio.app', ...vapid },
    );
    const res = await fetch(row.endpoint, { ...request, method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10e3) });
    if (res.ok) return 'sent';
    if (res.status === 404 || res.status === 410) return 'gone';
    console.error(`reminder: ${new URL(row.endpoint).host} answered ${res.status}`); // the address itself is a secret
  } catch (e) {
    console.error(`reminder: ${new URL(row.endpoint).host} did not answer: ${e.name}`);
  }
  return 'failed';
}

/** Sends every reminder that is due. `more`: call again, this was not all of it. */
export async function tick(env, now = Date.now()) {
  const db = env.ACCOUNTS_DB, vapid = keys(env), count = { sent: 0, gone: 0, failed: 0, late: 0 };
  await tables(db);
  const due = (await db.prepare(`SELECT endpoint, at, zone, next_at FROM reminders WHERE next_at <= ? ORDER BY next_at LIMIT ${PER_TICK}`).bind(now).all()).results;
  if (due.length) {
    const moves = due.map((r) => [r.endpoint, r.next_at, nextAt(r.at, r.zone, now)]);
    // Claimed in one statement: a row that was turned off, changed or already claimed since it was read does not come back.
    const mine = (await db.prepare(`UPDATE reminders SET next_at = json_extract(j.value, '$[2]') FROM json_each(?) AS j
      WHERE reminders.endpoint = json_extract(j.value, '$[0]') AND reminders.next_at = json_extract(j.value, '$[1]')
      RETURNING endpoint, p256dh, auth, lang`).bind(JSON.stringify(moves)).all()).results;
    const late = new Set(due.filter((r) => now - r.next_at > TOO_LATE).map((r) => r.endpoint));
    const gone = [];
    await Promise.all(mine.map(async (row) => {
      const result = late.has(row.endpoint) ? 'late' : await push(vapid, row);
      count[result]++;
      if (result === 'gone') gone.push(row.endpoint);
    }));
    if (gone.length) await db.prepare('DELETE FROM reminders WHERE endpoint IN (SELECT value FROM json_each(?))').bind(JSON.stringify(gone)).run();
  }
  // The heartbeat comes last: a tick that broke does not count. Calls in quick succession write once.
  const sentAt = count.sent ? now : 0, failedAt = count.failed && !count.sent ? now : 0;
  await db.prepare(`INSERT INTO reminder_clock (id, at, sent_at, failed_at) VALUES (1, ?1, ?2, ?3)
    ON CONFLICT (id) DO UPDATE SET at = ?1, sent_at = max(sent_at, ?2), failed_at = max(failed_at, ?3)
    WHERE ?1 - at > 30000 OR ?2 > 0 OR ?3 > 0`).bind(now, sentAt, failedAt).run();
  return { ok: true, more: due.length === PER_TICK, ...count };
}
