import { chmod, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { QuotaToolError } from './errors.mjs'

const OAUTH_SITES = {
  CN: {
    base: 'https://oauth.aliyun.com',
    clientId: '4038181954557748008',
  },
  INTL: {
    base: 'https://oauth.alibabacloud.com',
    clientId: '4103531455503354461',
  },
}

const ENV_CREDENTIALS = [
  {
    id: 'ALIBABA_CLOUD_ACCESS_KEY_ID',
    secret: 'ALIBABA_CLOUD_ACCESS_KEY_SECRET',
    token: 'ALIBABA_CLOUD_SECURITY_TOKEN',
  },
  {
    id: 'ALICLOUD_ACCESS_KEY',
    secret: 'ALICLOUD_SECRET_KEY',
    token: 'ALICLOUD_SECURITY_TOKEN',
  },
  {
    id: 'ALIYUN_ACCESS_KEY_ID',
    secret: 'ALIYUN_ACCESS_KEY_SECRET',
    token: 'ALIYUN_SECURITY_TOKEN',
  },
]

function envValue(env, name) {
  const value = env?.[name]
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

export function credentialsFromEnv(env = process.env) {
  for (const names of ENV_CREDENTIALS) {
    const accessKeyId = envValue(env, names.id)
    const accessKeySecret = envValue(env, names.secret)
    if (!accessKeyId && !accessKeySecret) continue
    if (!accessKeyId || !accessKeySecret) {
      throw new QuotaToolError(
        `环境变量 ${names.id} 和 ${names.secret} 必须同时设置。`,
        { code: 'INCOMPLETE_ENV_CREDENTIALS' },
      )
    }
    const securityToken = envValue(env, names.token) || null
    return {
      accessKeyId,
      accessKeySecret,
      securityToken,
      source: 'environment',
      profileName: null,
      configPath: null,
      expiresAt: null,
      refreshed: false,
      warning: null,
    }
  }
  return null
}

export function defaultConfigPath(env = process.env) {
  return (
    envValue(env, 'ALIYUN_QUOTA_CONFIG_FILE') ||
    envValue(env, 'ALIBABA_CLOUD_CONFIG_FILE') ||
    path.join(os.homedir(), '.aliyun', 'config.json')
  )
}

async function readCliConfig(configPath) {
  let text
  try {
    text = await readFile(configPath, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw new QuotaToolError(`读取阿里云配置文件失败：${configPath}`, {
      code: 'CONFIG_READ_FAILED',
      hint: error instanceof Error ? error.message : String(error),
    })
  }
  try {
    const config = JSON.parse(text.replace(/^\uFEFF/, ''))
    if (!config || typeof config !== 'object') throw new Error('配置文件根节点不是对象')
    return config
  } catch (error) {
    throw new QuotaToolError(`阿里云配置文件不是有效 JSON：${configPath}`, {
      code: 'CONFIG_INVALID',
      hint: error instanceof Error ? error.message : String(error),
    })
  }
}

async function saveCliConfig(configPath, config) {
  let mode
  try {
    mode = (await stat(configPath)).mode & 0o777
  } catch {
    mode = undefined
  }
  const temporary = `${configPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
  const serialized = `${JSON.stringify(config, null, 2)}\n`
  try {
    await writeFile(temporary, serialized, { encoding: 'utf8', mode })
    if (mode !== undefined && process.platform !== 'win32') await chmod(temporary, mode)
    await rename(temporary, configPath)
  } catch (error) {
    await unlink(temporary).catch(() => {})
    throw error
  }
}

function profileField(profile, ...names) {
  for (const name of names) {
    const value = profile?.[name]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

function profileNumber(profile, ...names) {
  for (const name of names) {
    const value = Number(profile?.[name])
    if (Number.isFinite(value) && value > 0) return value
  }
  return 0
}

function readErrorBody(text, fallback) {
  try {
    const body = JSON.parse(text)
    const code = body.error || body.Code || body.code || ''
    const description = body.error_description || body.Message || body.message || ''
    const requestId = body.request_id || body.requestId || body.RequestId || ''
    return {
      message: [code, description].filter(Boolean).join(': ') || fallback,
      code,
      requestId,
    }
  } catch {
    return { message: fallback || text.slice(0, 200), code: '', requestId: '' }
  }
}

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs = 25_000) {
  const signal = AbortSignal.timeout(timeoutMs)
  return fetchImpl(url, { ...options, signal })
}

async function refreshOAuthProfile(profile, context) {
  const { config, configPath, profileName, fetchImpl, nowSec } = context
  const siteType = profileField(profile, 'oauth_site_type') || 'CN'
  const site = OAUTH_SITES[siteType]
  if (!site) {
    throw new QuotaToolError(`不支持的 OAuth 站点类型：${siteType}`, {
      code: 'OAUTH_SITE_INVALID',
      hint: 'oauth_site_type 只能是 CN 或 INTL。',
    })
  }

  let warning = ''
  const persist = async () => {
    if (!config || !configPath) return
    try {
      await saveCliConfig(configPath, config)
      warning = ''
    } catch (error) {
      warning = `刷新了登录令牌，但未能写回 ${configPath}：${error instanceof Error ? error.message : String(error)}`
    }
  }

  let accessToken = profileField(profile, 'oauth_access_token')
  const accessTokenExpire = profileNumber(profile, 'oauth_access_token_expire')
  if (!accessToken || accessTokenExpire <= nowSec + 60) {
    const refreshToken = profileField(profile, 'oauth_refresh_token')
    if (!refreshToken) {
      throw new QuotaToolError('阿里云 OAuth 登录已过期，且没有可用的 refresh token。', {
        code: 'OAUTH_RELOGIN_REQUIRED',
        hint: `重新登录：aliyun configure --mode OAuth --profile ${profileName}`,
      })
    }

    let response
    try {
      response = await fetchWithTimeout(
        fetchImpl,
        `${site.base}/v1/token`,
        {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'aliyun-quota/1.0',
          },
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: refreshToken,
            client_id: site.clientId,
          }).toString(),
        },
      )
    } catch (error) {
      throw new QuotaToolError(
        `刷新阿里云 OAuth 令牌失败：${error instanceof Error ? error.message : String(error)}`,
        { code: 'OAUTH_REFRESH_NETWORK', hint: '检查网络后重试；必要时重新运行 aliyun configure --mode OAuth。' },
      )
    }
    const raw = await response.text()
    let data
    try {
      data = JSON.parse(raw)
    } catch {
      data = null
    }
    if (!response.ok || !data || data.error || !data.access_token) {
      const info = readErrorBody(raw, `HTTP ${response.status}`)
      throw new QuotaToolError(
        `刷新阿里云 OAuth 令牌失败：${info.message || `HTTP ${response.status}`}`,
        {
        code: info.code || `OAUTH_REFRESH_HTTP_${response.status}`,
        status: response.status,
        requestId: info.requestId,
        hint: `请重新登录：aliyun configure --mode OAuth --profile ${profileName}`,
        },
      )
    }

    accessToken = data.access_token
    profile.oauth_access_token = accessToken
    if (typeof data.refresh_token === 'string' && data.refresh_token) {
      profile.oauth_refresh_token = data.refresh_token
    }
    const expiresIn = Number(data.expires_in)
    profile.oauth_access_token_expire = nowSec + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600)
    await persist()
  }

  let response
  try {
    response = await fetchWithTimeout(fetchImpl, `${site.base}/v1/exchange`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'User-Agent': 'aliyun-quota/1.0',
      },
      body: '{}',
    })
  } catch (error) {
    throw new QuotaToolError(
      `用 OAuth 令牌换取 STS 凭据失败：${error instanceof Error ? error.message : String(error)}`,
      { code: 'OAUTH_EXCHANGE_NETWORK', hint: '检查网络后重试；必要时重新运行 aliyun configure --mode OAuth。' },
    )
  }
  const raw = await response.text()
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    data = null
  }
  if (
    !response.ok ||
    !data ||
    !data.accessKeyId ||
    !data.accessKeySecret ||
    !data.securityToken
  ) {
    const info = readErrorBody(raw, `HTTP ${response.status}`)
    throw new QuotaToolError(
      `用 OAuth 令牌换取 STS 凭据失败：${info.message || `HTTP ${response.status}`}`,
      {
      code: info.code || `OAUTH_EXCHANGE_HTTP_${response.status}`,
      status: response.status,
      requestId: info.requestId,
      hint: `请重新登录：aliyun configure --mode OAuth --profile ${profileName}`,
      },
    )
  }

  const expiration = Date.parse(data.expiration)
  const expiresAt = Number.isFinite(expiration)
    ? Math.max(0, Math.floor(expiration / 1000) - 5)
    : nowSec + 3000
  profile.access_key_id = data.accessKeyId
  profile.access_key_secret = data.accessKeySecret
  profile.sts_token = data.securityToken
  profile.sts_expiration = expiresAt
  await persist()

  return {
    accessKeyId: data.accessKeyId,
    accessKeySecret: data.accessKeySecret,
    securityToken: data.securityToken,
    source: `Aliyun CLI OAuth profile "${profileName}"`,
    profileName,
    configPath,
    expiresAt,
    refreshed: true,
    warning: warning || null,
  }
}

async function credentialFromProfile(profile, context) {
  const { profileName, configPath, nowSec } = context
  const mode = profileField(profile, 'mode') || ''
  const accessKeyId = profileField(profile, 'access_key_id', 'accessKeyId', 'accessKey', 'access_key')
  const accessKeySecret = profileField(
    profile,
    'access_key_secret',
    'accessKeySecret',
    'secretKey',
    'secret_key',
  )
  const securityToken = profileField(profile, 'sts_token', 'security_token', 'securityToken')

  if (mode === 'OAuth') {
    const expiresAt = profileNumber(profile, 'sts_expiration')
    if (expiresAt > nowSec + 120 && accessKeyId && accessKeySecret && securityToken) {
      return {
        accessKeyId,
        accessKeySecret,
        securityToken,
        source: `Aliyun CLI OAuth profile "${profileName}"`,
        profileName,
        configPath,
        expiresAt,
        refreshed: false,
        warning: null,
      }
    }
    return await refreshOAuthProfile(profile, context)
  }

  const expectedMode =
    mode || (securityToken ? 'StsToken' : accessKeyId || accessKeySecret ? 'AK' : '')
  if (expectedMode === 'AK' || expectedMode === 'StsToken') {
    if (!accessKeyId || !accessKeySecret) {
      throw new QuotaToolError(`阿里云配置 profile "${profileName}" 缺少 AccessKey。`, {
        code: 'AUTH_FIELDS_MISSING',
        hint: '请重新运行 aliyun configure，或设置 ALIBABA_CLOUD_ACCESS_KEY_ID / ALIBABA_CLOUD_ACCESS_KEY_SECRET。',
      })
    }
    if (expectedMode === 'StsToken' && !securityToken) {
      throw new QuotaToolError(`阿里云配置 profile "${profileName}" 缺少 STS Token。`, {
        code: 'AUTH_FIELDS_MISSING',
        hint: '请重新运行 aliyun configure，或改用 AK / OAuth 登录方式。',
      })
    }
    return {
      accessKeyId,
      accessKeySecret,
      securityToken: securityToken || null,
      source: `Aliyun CLI profile "${profileName}"`,
      profileName,
      configPath,
      expiresAt: profileNumber(profile, 'sts_expiration') || null,
      refreshed: false,
      warning: null,
    }
  }

  if (!accessKeyId && !accessKeySecret && !mode) {
    throw new QuotaToolError(`阿里云配置 profile "${profileName}" 没有可用凭据。`, {
      code: 'AUTH_FIELDS_MISSING',
      hint: `请先登录：aliyun configure --mode OAuth --profile ${profileName}`,
    })
  }
  throw new QuotaToolError(`暂不支持阿里云登录模式：${mode || expectedMode}`, {
    code: 'AUTH_MODE_UNSUPPORTED',
    hint: '当前支持 AK、StsToken、OAuth；也可以改用环境变量提供 AK/STS。',
  })
}

export async function resolveCredential(options = {}) {
  const env = options.env ?? process.env
  const fetchImpl = options.fetchImpl ?? fetch
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000)
  const explicitProfile =
    options.profile || envValue(env, 'ALIYUN_QUOTA_PROFILE') || envValue(env, 'ALIYUN_PROFILE') || ''

  if (!explicitProfile) {
    const fromEnv = credentialsFromEnv(env)
    if (fromEnv) return fromEnv
  }

  const configPath =
    options.configPath ||
    envValue(env, 'ALIYUN_QUOTA_CONFIG_FILE') ||
    envValue(env, 'ALIBABA_CLOUD_CONFIG_FILE') ||
    defaultConfigPath(env)
  const config = await readCliConfig(configPath)
  if (!config) {
    throw new QuotaToolError('未找到阿里云登录配置。', {
      code: 'CONFIG_NOT_FOUND',
      hint:
        '请先运行 aliyun configure --mode OAuth 登录，或设置 ALIBABA_CLOUD_ACCESS_KEY_ID 和 ALIBABA_CLOUD_ACCESS_KEY_SECRET。',
    })
  }
  const profiles = Array.isArray(config.profiles) ? config.profiles : []
  const profileName = explicitProfile || config.current || profiles[0]?.name || 'default'
  const profile = profiles.find((item) => item?.name === profileName)
  if (!profile) {
    const names = profiles.map((item) => item?.name).filter(Boolean).join(', ') || '（无）'
    throw new QuotaToolError(`找不到阿里云配置 profile "${profileName}"。`, {
      code: 'PROFILE_NOT_FOUND',
      hint: `可用 profile：${names}`,
    })
  }
  return await credentialFromProfile(profile, {
    config,
    configPath,
    profileName,
    nowSec,
    fetchImpl,
  })
}

export const authInternals = { readCliConfig, saveCliConfig, OAUTH_SITES }
