// A device on Mozilla's real push service, without a browser: it registers, receives and decrypts what arrives.
// A push service's 201 is not delivery, and a test browser may get no pushes at all; this shows what a device gets.
import { createECDH, randomBytes } from 'node:crypto';
import * as ece from 'http_ece';

/** `key`: the site's public VAPID key. Returns {subscription, got, close}; `got` fills as messages arrive. */
export async function device(key) {
  const pair = createECDH('prime256v1'), auth = randomBytes(16), p256dh = pair.generateKeys('base64url'), got = [];
  const ws = new WebSocket('wss://push.services.mozilla.com/');
  const say = (m) => ws.send(JSON.stringify(m));
  const endpoint = await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error('the push service did not answer')), 20e3);
    ws.onopen = () => say({ messageType: 'hello', use_webpush: true, uaid: '' });
    ws.onerror = () => fail(new Error('no connection to the push service'));
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.messageType === 'hello') say({ messageType: 'register', channelID: crypto.randomUUID(), key });
      else if (m.messageType === 'register') { clearTimeout(timer); m.status === 200 ? ok(m.pushEndpoint) : fail(new Error('register ' + m.status)); }
      else if (m.messageType === 'notification') {
        say({ messageType: 'ack', updates: [{ channelID: m.channelID, version: m.version, code: 100 }] });
        got.push({ at: new Date().toISOString(), ...JSON.parse(ece.decrypt(Buffer.from(m.data, 'base64url'), { version: 'aes128gcm', privateKey: pair, authSecret: auth })) });
      }
    };
  });
  return { subscription: { endpoint, keys: { p256dh, auth: auth.toString('base64url') } }, got, close: () => ws.close() };
}
