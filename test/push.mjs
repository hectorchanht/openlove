// A phone and its push service, without the network: real keys, and the message is decrypted as the phone would (RFC 8291).
import { createECDH, randomBytes, webcrypto } from 'node:crypto';
import * as ece from 'http_ece';

const b64 = (bytes) => Buffer.from(bytes).toString('base64url');

export function vapidKeys() {
  const pair = createECDH('prime256v1');
  return { publicKey: b64(pair.generateKeys()), privateKey: b64(pair.getPrivateKey()) };
}

/** Takes over fetch for the push addresses it handed out; every other request still goes out. */
export function pushService(t, vapid) {
  const phones = new Map(), real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, init) => {
    const phone = phones.get(String(url));
    if (!phone) return real(url, init);
    const [, jwt, k] = new Headers(init.headers).get('authorization').match(/^vapid t=(.+), k=(.+)$/);
    const [head, claims, signature] = jwt.split('.');
    const key = await webcrypto.subtle.importKey('raw', Buffer.from(vapid.publicKey, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const signed = k === vapid.publicKey && await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(signature, 'base64url'), Buffer.from(`${head}.${claims}`));
    if (!signed || JSON.parse(Buffer.from(claims, 'base64url')).aud !== new URL(url).origin) return new Response('', { status: 403 });
    phone.calls++;
    if (phone.status === 201) phone.got.push(JSON.parse(ece.decrypt(Buffer.from(init.body), { version: 'aes128gcm', privateKey: phone.pair, authSecret: phone.auth })));
    return new Response('', { status: phone.status });
  };
  return function phone(host = 'fcm.googleapis.com') {
    const pair = createECDH('prime256v1'), auth = randomBytes(16);
    const p256dh = b64(pair.generateKeys()), endpoint = `https://${host}/send/${b64(randomBytes(12))}`;
    const me = { pair, auth, got: [], calls: 0, status: 201, subscription: { endpoint, keys: { p256dh, auth: b64(auth) } } };
    phones.set(endpoint, me);
    return me;
  };
}
