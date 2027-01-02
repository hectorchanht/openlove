#!/usr/bin/env node
// Gives a Pages environment its own key pair for the daily reminder (secret VAPID_KEYS), once. Never printed.
// A new pair cuts off every device that already has a reminder, so an existing one is never replaced, and any answer
// that is not understood stops the deploy. Usage: node .github/deploy/vapid-keys.mjs <project> <preview|production>
import { createECDH } from 'node:crypto'
import { pathToFileURL } from 'node:url'

export async function ensureKeys({ project, environment, account, token, fetchImpl = fetch }) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/${project}`
  const ask = async (init = {}) => {
    const r = await fetchImpl(url, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } })
    const names = r.ok && (await r.json()).result?.deployment_configs?.[environment]?.env_vars
    // The mail key has been there since accounts were switched on: without it this is not the settings we expect.
    if (!names || !('RESEND_API_KEY' in names)) throw new Error(`Cloudflare did not show the ${environment} settings of ${project} (HTTP ${r.status})`)
    return Object.keys(names).sort()
  }
  const before = await ask()
  if (before.includes('VAPID_KEYS')) return 'kept'
  const pair = createECDH('prime256v1')
  const value = JSON.stringify({ publicKey: pair.generateKeys('base64url'), privateKey: pair.getPrivateKey().toString('base64url') })
  const body = JSON.stringify({ deployment_configs: { [environment]: { env_vars: { VAPID_KEYS: { type: 'secret_text', value } } } } })
  await ask({ method: 'PATCH', body })
  const after = await ask()
  if (String(after) !== String([...before, 'VAPID_KEYS'].sort())) throw new Error(`the ${environment} settings are now: ${after}`)
  return 'made'
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [project, environment] = process.argv.slice(2)
  if (!project || !['preview', 'production'].includes(environment)) { console.log('usage: vapid-keys.mjs <project> <preview|production>'); process.exit(2) }
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = process.env
  console.log(`reminder keys, ${environment}: ${await ensureKeys({ project, environment, account, token })}`)
}
