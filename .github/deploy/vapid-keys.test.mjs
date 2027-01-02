// Run: node --test .github/deploy/vapid-keys.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createECDH } from 'node:crypto'
import { ensureKeys } from './vapid-keys.mjs'

/** Cloudflare's project settings; a PATCH merges, as the real one does. */
function cloudflare(env_vars, { replaces = false } = {}) {
  const calls = [], configs = { production: { env_vars }, preview: { env_vars: { RESEND_API_KEY: {} } } }
  const fetchImpl = async (url, init) => {
    calls.push(init.method ?? 'GET')
    if (init.method === 'PATCH') {
      const [[name, { env_vars: more }]] = Object.entries(JSON.parse(init.body).deployment_configs)
      configs[name] = { env_vars: replaces ? more : { ...configs[name].env_vars, ...more } }
    }
    return Response.json({ result: { deployment_configs: configs } })
  }
  return { calls, configs, run: (environment) => ensureKeys({ project: 'openlove', environment, account: 'a', token: 't', fetchImpl }) }
}

test('a pair is made once, valid, for one environment only', async () => {
  const cf = cloudflare({ RESEND_API_KEY: {} })
  assert.equal(await cf.run('production'), 'made')
  const { type, value } = cf.configs.production.env_vars.VAPID_KEYS, { publicKey, privateKey } = JSON.parse(value)
  assert.equal(type, 'secret_text')
  const pair = createECDH('prime256v1'); pair.setPrivateKey(privateKey, 'base64url')
  assert.equal(pair.getPublicKey('base64url'), publicKey)
  assert.ok(!cf.configs.preview.env_vars.VAPID_KEYS)
  assert.equal(await cf.run('preview'), 'made')
  assert.notEqual(cf.configs.preview.env_vars.VAPID_KEYS.value, value)
})
test('an existing pair is never replaced', async () => {
  const cf = cloudflare({ RESEND_API_KEY: {}, VAPID_KEYS: {} })
  assert.equal(await cf.run('production'), 'kept')
  assert.deepEqual(cf.calls, ['GET'])
})
test('an answer that is not understood writes nothing', async () => {
  for (const answer of [() => Response.json({}), () => Response.json({ result: { deployment_configs: { production: { env_vars: {} } } } }), () => new Response('no', { status: 403 })]) {
    const calls = []
    await assert.rejects(ensureKeys({ project: 'p', environment: 'production', account: 'a', token: 't', fetchImpl: async (u, i) => { calls.push(i.method); return answer() } }))
    assert.deepEqual(calls, [undefined])
  }
})
test('a write that took other settings with it is red', async () => {
  await assert.rejects(cloudflare({ RESEND_API_KEY: {} }, { replaces: true }).run('production'))
})
