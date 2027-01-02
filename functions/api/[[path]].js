// The account side of the record. OpenLove owns it: one row per user, day and act, in its own D1 (schema.sql).
//   GET  /api/record         {ready, user, ticks}; `ready: false` until the database and the mail key are bound
//   POST /api/record         {ticks: [[day, act, n]]} merges by the larger n, answers the same shape
//   POST /api/auth/link      {email, lang} sends the sign-in button and the 6-digit code
//   POST /api/auth/code      {email, code}     POST /api/auth/verify {token}     POST /api/auth/logout
//   POST /api/account/delete erases everything kept about the signed-in visitor
//   GET  /api/reminder       {ready, key, failing}: may this page offer a daily reminder? (functions/_lib/reminders.js)
//   POST /api/reminder/on    {endpoint, keys, at, zone, lang} for the signed-in visitor     POST /api/reminder/off {endpoint}
//   POST /api/reminder/check {endpoint} answers {on: {at, zone, lang} | null}               POST /api/reminder/tick the clock
// Bindings: ACCOUNTS_DB (D1), RESEND_API_KEY and VAPID_KEYS (secrets). Preview and production each have their own.
import {
  createD1Store, defineAuth, destroySession, getSession, requestIp, requestMagicLink, sessionCookie, verifyCode, verifyMagicToken,
} from '../_vendor/dawn-auth.js';
import * as reminders from '../_lib/reminders.js';

// The acts in index.html, checked against the page by test/account.test.mjs.
export const ACTS = ['say', 'deed', 'attend'];
export const MAX_TICKS = 500; // per request; record.js sends a longer record in parts
const MAX_N = 9999;

const json = (data, status = 200, cookie) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...(cookie ? { 'set-cookie': cookie } : {}) },
});

const text = (value) => (typeof value === 'string' ? value : '');

/** A real calendar day, not later than tomorrow: the visitor's clock can be a day ahead of UTC. */
function isDay(day) {
  if (!/^20\d\d-\d\d-\d\d$/.test(day)) return false;
  const at = Date.parse(day + 'T00:00:00Z');
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(day) && at <= Date.now() + 864e5;
}
const isTick = (t) => Array.isArray(t) && isDay(text(t[0])) && ACTS.includes(t[1]) && Number.isInteger(t[2]) && t[2] > 0 && t[2] <= MAX_N;

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const route = `${request.method} ${url.pathname}`;
  const db = env.ACCOUNTS_DB;
  if (route === 'GET /api/reminder') return json(await reminders.state(env));
  if (!db || !env.RESEND_API_KEY) {
    return route === 'GET /api/record' ? json({ ready: false, user: null, ticks: [] }) : json({ err: 'not-configured' }, 503);
  }

  // No origin and no key: the clock is not a browser, and a call by anyone else only sends what is due anyway.
  if (route === 'POST /api/reminder/tick') return env.VAPID_KEYS ? json(await reminders.tick(env)) : json({ err: 'not-configured' }, 503);

  const auth = defineAuth({
    appName: 'OpenLove',
    domain: url.hostname,
    from: 'OpenLove <login@dawnstudio.app>',
    resendApiKey: env.RESEND_API_KEY,
    brandColor: '#e86a8a',
    magicPagePath: '/',
    cookie: { domain: '' }, // this host only: every Dawn app has its own accounts database
    ...(env.MAILER ? { mailer: env.MAILER } : {}), // tests only
  });
  const store = createD1Store(db);
  const answer = async (session) => {
    const rows = session ? (await db.prepare('SELECT day, act, n FROM ticks WHERE user_id = ? ORDER BY day, act').bind(session.user.id).all()).results : [];
    return json({ ready: true, user: session?.user ?? null, ticks: rows.map((r) => [r.day, r.act, r.n]) }, 200, session?.setCookie);
  };
  const signedIn = (r) => json({ ok: true }, 200, sessionCookie(r.sessionToken, auth));

  if (route === 'GET /api/record') return answer(await getSession(store, auth, request));
  if (request.method !== 'POST') return json({ err: 'not-found' }, 404);
  // Sibling *.dawnstudio.app pages are same-site, so the cookie alone does not prove the request is ours.
  if (request.headers.get('origin') !== url.origin) return json({ err: 'forbidden' }, 403);
  const body = (await request.json().catch(() => null)) || {};
  const ip = requestIp(request);

  switch (url.pathname) {
    case '/api/record': {
      const session = await getSession(store, auth, request);
      if (!session) return json({ err: 'signed-out' }, 401);
      if (!Array.isArray(body.ticks) || body.ticks.length > MAX_TICKS) return json({ err: 'invalid-record' }, 400);
      const ticks = body.ticks.filter(isTick);
      if (ticks.length) {
        await db.prepare(`INSERT INTO ticks (user_id, day, act, n)
          SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?) WHERE true
          ON CONFLICT (user_id, day, act) DO UPDATE SET n = max(ticks.n, excluded.n)`)
          .bind(session.user.id, JSON.stringify(ticks)).run();
      }
      return answer(session);
    }
    case '/api/reminder/on': {
      const session = await getSession(store, auth, request);
      if (!session) return json({ err: 'signed-out' }, 401);
      const err = await reminders.turnOn(env, session.user.id, body);
      return err ? json({ err }, err === 'not-ready' ? 503 : 400) : json({ ok: true }, 200, session.setCookie);
    }
    case '/api/reminder/off':
      await reminders.turnOff(env, body);
      return json({ ok: true });
    case '/api/reminder/check':
      return json({ on: await reminders.check(env, body) });
    case '/api/account/delete': {
      const session = await getSession(store, auth, request);
      if (!session) return json({ err: 'signed-out' }, 401);
      const { id, email } = session.user;
      // hard-delete: erasure request by the visitor. One batch is one transaction: all of it goes, or none.
      await db.batch([
        db.prepare('DELETE FROM ticks WHERE user_id = ?').bind(id),
        db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
        db.prepare('DELETE FROM magic_tokens WHERE email = ?').bind(email),
        db.prepare('DELETE FROM rate_limits WHERE key IN (?, ?)').bind(`ml:email:${email}`, `vc:email:${email}`),
        db.prepare('DELETE FROM users WHERE id = ?').bind(id), // takes the reminders with it (ON DELETE CASCADE)
      ]);
      return json({ ok: true }, 200, (await destroySession(store, auth, request)).clearCookie);
    }
    case '/api/auth/link': {
      const result = await requestMagicLink(store, auth, { email: text(body.email), origin: url.origin, ip, locale: text(body.lang) || undefined });
      const status = { ok: 200, 'invalid-email': 400, 'rate-limited': 429, 'send-failed': 502 }[result] || 503;
      return json(result === 'ok' ? { ok: true } : { err: result }, status);
    }
    case '/api/auth/code': {
      const r = await verifyCode(store, auth, { email: text(body.email), code: text(body.code), ip });
      return r.ok ? signedIn(r) : json({ err: r.result }, r.result === 'rate-limited' ? 429 : 400);
    }
    case '/api/auth/verify': {
      const r = await verifyMagicToken(store, auth, text(body.token));
      return r.ok ? signedIn(r) : json({ err: r.reason }, 400);
    }
    case '/api/auth/logout':
      return json({ ok: true }, 200, (await destroySession(store, auth, request)).clearCookie);
  }
  return json({ err: 'not-found' }, 404);
}
