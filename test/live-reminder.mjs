// The daily reminder on a live site, end to end: a throwaway account, a real push service and the site's own clock.
// It arrives at the chosen time, and none arrives after it is turned off. Takes about five minutes.
// Usage: node live-reminder.mjs https://preview.openlove.pages.dev     Exit 0 = both held. It deletes its account at the end.
import { device } from './push-live.mjs';

const site = (process.argv[2] || '').replace(/\/$/, '');
if (!/^https:\/\//.test(site)) { console.log('usage: live-reminder.mjs <site>'); process.exit(2); }
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const mail = async (q) => (await fetch('https://api.guerrillamail.com/ajax.php?' + q)).json();
let cookie = '';
async function call(path, body) {
  const res = await fetch(site + path, { method: body ? 'POST' : 'GET', headers: { cookie, origin: site, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const data = await res.json();
  if (!res.ok) throw new Error(`${path} answered ${res.status} ${data.err}`);
  return data;
}
async function signIn() {
  const box = await mail('f=get_email_address');
  await call('/api/auth/link', { email: box.email_addr });
  for (let i = 0; i < 25; i++) {
    await wait(3000);
    const found = (await mail(`f=check_email&seq=0&sid_token=${box.sid_token}`)).list?.find((m) => /dawnstudio|openlove/i.test(m.mail_from + m.mail_subject));
    const code = found && (await mail(`f=fetch_email&email_id=${found.mail_id}&sid_token=${box.sid_token}`)).mail_body.replace(/<[^>]+>/g, ' ').match(/\b\d{6}\b/)?.[0];
    if (code) return call('/api/auth/code', { email: box.email_addr, code });
  }
  throw new Error('the sign-in mail did not arrive');
}
const inMinutes = (n) => { const d = new Date(Math.ceil(Date.now() / 60e3) * 60e3 + (n - 1) * 60e3); return { at: d.toISOString().slice(11, 16), ms: +d }; };

const { ready, key } = await call('/api/reminder');
if (!ready) throw new Error('the site does not offer reminders');
await signIn(); log('signed in with a throwaway address');
let good = false, phone;
try {
  phone = await device(key);
  const { endpoint } = phone.subscription;
  const on = (at) => call('/api/reminder/on', { ...phone.subscription, at, zone: 'UTC', lang: 'zh' });
  const first = inMinutes(2);
  await on(first.at); log(`asked for ${first.at} UTC`);
  while (!phone.got.length && Date.now() < first.ms + 90e3) await wait(500);
  log('received', JSON.stringify(phone.got));
  const second = inMinutes(2);
  await on(second.at); await wait(1000);
  await call('/api/reminder/off', { endpoint }); log(`asked for ${second.at} UTC, then turned off`);
  await wait(second.ms + 75e3 - Date.now());
  log('received after turning off:', phone.got.length - 1);
  good = phone.got.length === 1 && Date.parse(phone.got[0].at) >= first.ms;
} finally {
  await call('/api/account/delete', {}); phone?.close(); log('account deleted');
}
log(good ? 'PASS' : 'FAIL');
process.exit(good ? 0 : 1);
