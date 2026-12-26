import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  authInternals,
  credentialsFromEnv,
  resolveCredential,
} from '../lib/auth.mjs'

const testsDir = path.dirname(fileURLToPath(import.meta.url))

async function tempConfig(t, config) {
  const dir = await mkdtemp(path.join(testsDir, '.tmp-auth-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const configPath = path.join(dir, 'config.json')
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  return { dir, configPath }
}

function fakeResponse(status, payload) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(payload) }
}

test('environment credentials are parsed and incomplete pairs fail loudly', () => {
  const credential = credentialsFromEnv({
    ALIBABA_CLOUD_ACCESS_KEY_ID: ' env-ak ',
    ALIBABA_CLOUD_ACCESS_KEY_SECRET: 'env-sk',
    ALIBABA_CLOUD_SECURITY_TOKEN: 'env-token',
  })
  assert.equal(credential.accessKeyId, 'env-ak')
  assert.equal(credential.accessKeySecret, 'env-sk')
  assert.equal(credential.securityToken, 'env-token')
  assert.equal(credential.source, 'environment')

  assert.throws(
    () => credentialsFromEnv({ ALIBABA_CLOUD_ACCESS_KEY_ID: 'only-id' }),
    (error) => error.code === 'INCOMPLETE_ENV_CREDENTIALS',
  )
  assert.equal(credentialsFromEnv({}), null)
})

test('profile resolution uses current, explicit profile, and environment priority', async (t) => {
  const config = {
    current: 'dev',
    profiles: [
      { name: 'dev', mode: 'AK', access_key_id: 'dev-ak', access_key_secret: 'dev-sk' },
      {
        name: 'oa',
        mode: 'OAuth',
        access_key_id: 'sts-ak',
        access_key_secret: 'sts-sk',
        sts_token: 'sts-token',
        sts_expiration: 2000,
        oauth_access_token: 'access',
        oauth_refresh_token: 'refresh',
        oauth_access_token_expire: 2000,
        oauth_site_type: 'CN',
      },
    ],
  }
  const { configPath } = await tempConfig(t, config)

  const current = await resolveCredential({ configPath, env: {}, nowSec: 1000 })
  assert.equal(current.accessKeyId, 'dev-ak')
  assert.match(current.source, /profile "dev"/)
  assert.equal(current.refreshed, false)

  const env = await resolveCredential({
    configPath,
    env: {
      ALIBABA_CLOUD_ACCESS_KEY_ID: 'env-ak',
      ALIBABA_CLOUD_ACCESS_KEY_SECRET: 'env-sk',
    },
    nowSec: 1000,
  })
  assert.equal(env.accessKeyId, 'env-ak')
  assert.equal(env.source, 'environment')

  const explicit = await resolveCredential({
    configPath,
    profile: 'dev',
    env: {
      ALIBABA_CLOUD_ACCESS_KEY_ID: 'env-ak',
      ALIBABA_CLOUD_ACCESS_KEY_SECRET: 'env-sk',
    },
    nowSec: 1000,
    fetchImpl: async () => {
      throw new Error('cached STS must not make a network request')
    },
  })
  assert.equal(explicit.accessKeyId, 'dev-ak')

  const cachedOauth = await resolveCredential({
    configPath,
    profile: 'oa',
    env: {},
    nowSec: 1000,
    fetchImpl: async () => {
      throw new Error('valid cached STS must not make a network request')
    },
  })
  assert.equal(cachedOauth.accessKeyId, 'sts-ak')
  assert.equal(cachedOauth.expiresAt, 2000)
  assert.match(cachedOauth.source, /OAuth profile "oa"/)
})

test('expired OAuth credentials refresh, exchange, and persist atomically', async (t) => {
  const nowSec = 1_800_000_000
  const config = {
    current: 'oa',
    profiles: [
      {
        name: 'oa',
        mode: 'OAuth',
        access_key_id: 'stale-ak',
        access_key_secret: 'stale-sk',
        sts_token: 'stale-token',
        sts_expiration: nowSec - 20,
        oauth_access_token: 'old-access',
        oauth_refresh_token: 'old-refresh',
        oauth_access_token_expire: nowSec - 20,
        oauth_site_type: 'CN',
      },
      { name: 'keep', mode: 'AK', access_key_id: 'keep-ak', access_key_secret: 'keep-sk' },
    ],
  }
  const { dir, configPath } = await tempConfig(t, config)
  const calls = []
  const fetchImpl = async (url, options) => {
    calls.push({ url, options })
    if (url === 'https://oauth.aliyun.com/v1/token') {
      const form = new URLSearchParams(options.body)
      assert.equal(form.get('grant_type'), 'refresh_token')
      assert.equal(form.get('refresh_token'), 'old-refresh')
      assert.equal(form.get('client_id'), '4038181954557748008')
      return fakeResponse(200, {
        access_token: 'new-access',
        refresh_token: 'new-refresh',
        expires_in: 3600,
        token_type: 'Bearer',
      })
    }
    if (url === 'https://oauth.aliyun.com/v1/exchange') {
      assert.equal(options.headers.Authorization, 'Bearer new-access')
      return fakeResponse(200, {
        accessKeyId: 'new-ak',
        accessKeySecret: 'new-sk',
        securityToken: 'new-token',
        expiration: new Date((nowSec + 3000) * 1000).toISOString(),
      })
    }
    throw new Error(`unexpected URL ${url}`)
  }

  const credential = await resolveCredential({ configPath, env: {}, nowSec, fetchImpl })
  assert.equal(credential.accessKeyId, 'new-ak')
  assert.equal(credential.accessKeySecret, 'new-sk')
  assert.equal(credential.securityToken, 'new-token')
  assert.equal(credential.refreshed, true)
  assert.equal(credential.warning, null)
  assert.equal(calls.length, 2)

  const saved = JSON.parse(await readFile(configPath, 'utf8'))
  const refreshed = saved.profiles.find((profile) => profile.name === 'oa')
  assert.equal(refreshed.access_key_id, 'new-ak')
  assert.equal(refreshed.access_key_secret, 'new-sk')
  assert.equal(refreshed.sts_token, 'new-token')
  assert.equal(refreshed.oauth_access_token, 'new-access')
  assert.equal(refreshed.oauth_refresh_token, 'new-refresh')
  assert.equal(refreshed.oauth_access_token_expire, nowSec + 3600)
  assert.equal(refreshed.sts_expiration, nowSec + 3000 - 5)
  assert.deepEqual(
    saved.profiles.find((profile) => profile.name === 'keep'),
    { name: 'keep', mode: 'AK', access_key_id: 'keep-ak', access_key_secret: 'keep-sk' },
  )
  assert.deepEqual(await readdir(dir), ['config.json'])
})

test('a failed OAuth refresh returns a re-login hint and leaves config intact', async (t) => {
  const nowSec = 1_800_000_000
  const config = {
    current: 'oa',
    profiles: [
      {
        name: 'oa',
        mode: 'OAuth',
        oauth_access_token: 'old-access',
        oauth_refresh_token: 'old-refresh',
        oauth_access_token_expire: nowSec - 20,
        oauth_site_type: 'CN',
      },
    ],
  }
  const { configPath } = await tempConfig(t, config)
  const before = await readFile(configPath, 'utf8')
  await assert.rejects(
    resolveCredential({
      configPath,
      env: {},
      nowSec,
      fetchImpl: async () =>
        fakeResponse(400, { error: 'invalid_grant', error_description: 'refresh token expired' }),
    }),
    (error) => {
      assert.equal(error.code, 'invalid_grant')
      assert.match(error.message, /refresh token expired/)
      assert.match(error.hint, /aliyun configure --mode OAuth --profile oa/)
      return true
    },
  )
  assert.equal(await readFile(configPath, 'utf8'), before)
})

test('unsupported auth modes and missing config produce actionable errors', async (t) => {
  await assert.rejects(
    resolveCredential({ configPath: path.join(testsDir, 'missing-config.json'), env: {} }),
    (error) => error.code === 'CONFIG_NOT_FOUND',
  )
  const { configPath } = await tempConfig(t, {
    current: 'role',
    profiles: [{ name: 'role', mode: 'RamRoleArn', ram_role_arn: 'acs:ram::1:role/test' }],
  })
  await assert.rejects(
    resolveCredential({ configPath, env: {} }),
    (error) => error.code === 'AUTH_MODE_UNSUPPORTED',
  )
})

test('auth internals expose OAuth sites used by the refresh flow', () => {
  assert.equal(authInternals.OAUTH_SITES.CN.clientId, '4038181954557748008')
  assert.equal(authInternals.OAUTH_SITES.INTL.base, 'https://oauth.alibabacloud.com')
})
