import crypto from 'node:crypto'

import { QuotaToolError } from './errors.mjs'

export function percentEncode(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, (character) => {
    return `%${character.charCodeAt(0).toString(16).toUpperCase()}`
  })
}

export function flattenParams(params, prefix = '', target = {}) {
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value === undefined || value === null || value === '') continue
    const name = prefix ? `${prefix}.${key}` : key
    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        if (item === undefined || item === null) return
        const itemName = `${name}.${index + 1}`
        if (typeof item === 'object') flattenParams(item, itemName, target)
        else target[itemName] = String(item)
      })
    } else if (value && typeof value === 'object') {
      flattenParams(value, name, target)
    } else {
      target[name] = String(value)
    }
  }
  return target
}

export function buildSignedRpcParams({
  action,
  version,
  params = {},
  credential,
  method = 'POST',
  timestamp,
  nonce,
}) {
  const all = {
    Format: 'JSON',
    Version: version,
    AccessKeyId: credential.accessKeyId,
    SignatureMethod: 'HMAC-SHA1',
    Timestamp: timestamp ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    SignatureVersion: '1.0',
    SignatureNonce: nonce ?? crypto.randomUUID(),
    Action: action,
    ...flattenParams(params),
  }
  if (credential.securityToken) all.SecurityToken = credential.securityToken

  const canonical = Object.keys(all)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(all[key])}`)
    .join('&')
  const stringToSign = `${method.toUpperCase()}&${percentEncode('/')}&${percentEncode(canonical)}`
  all.Signature = crypto
    .createHmac('sha1', `${credential.accessKeySecret}&`)
    .update(stringToSign)
    .digest('base64')
  return all
}

export function encodeRpcBody(params) {
  return Object.keys(params)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(params[key])}`)
    .join('&')
}

const ACTION_PERMISSIONS = {
  ListProducts: 'quotas:ListProducts',
  ListProductQuotas: 'quotas:ListProductQuotas',
  GetQuotaUtilizationOverview: 'quotas:GetQuotaUtilizationOverview',
  ListQuotaUtilizationReport: 'quotas:ListQuotaUtilizationReport',
}

function permissionHint(code, status, action) {
  if(code === 'UnsupportedHTTPMethod') return ''
  if(status === 401 || status === 403 || /Forbidden|NoPermission|AccessDenied|NotAuthorized/i.test(code)) {
    if (action === 'StartQuotaUtilizationReport') {
      return '请授予 quotas:StartQuotaUtilizationReport；该动作只触发使用率报告生成。'
    }
    if (action === 'GetCallerIdentity') return '请授予 sts:GetCallerIdentity。'
    if (ACTION_PERMISSIONS[action]) {
      return `当前动作需要 ${ACTION_PERMISSIONS[action]}；也可授予 AliyunQuotaReadOnlyAccess。`
    }
    return '请检查当前账号的 RAM 权限。'
  }
  if (/InvalidAccessKey|SecurityToken|InvalidAccessKeyId/i.test(code)) {
    return '当前登录凭据可能已失效，请重新运行 aliyun configure --mode OAuth，或更新环境变量里的 AK/STS。'
  }
  if (/Throttl|FlowControl|ACQUIRE\.LOCK\.FAIL/i.test(code)) {
    return '请求过快，稍后重试。'
  }
  return ''
}

function retryable(status, code) {
  return (
    status === 429 ||
    status >= 500 ||
    /Throttl|ServiceUnavailable|InternalError|UnknownError|ACQUIRE\.LOCK\.FAIL/i.test(code)
  )
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function parsePayload(text) {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export async function callRpc({
  action,
  version,
  params = {},
  credential,
  endpoint,
  fetchImpl = fetch,
  timeoutMs = 30_000,
  maxRetries = 2,
}) {
  let lastError
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const signed = buildSignedRpcParams({ action, version, params, credential })
    let response
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'aliyun-quota/1.0',
        },
        body: encodeRpcBody(signed),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      lastError = new QuotaToolError(
        `请求阿里云 ${action} 失败：${error instanceof Error ? error.message : String(error)}`,
        {
          code: 'NETWORK_ERROR',
          action,
          hint: '检查网络连接或代理设置后重试。',
        },
      )
      if (attempt < maxRetries) {
        await sleep(300 * 2 ** attempt)
        continue
      }
      throw lastError
    }

    const raw = await response.text()
    const payload = parsePayload(raw)
    if (response.ok && payload && (payload.Success === true || !payload.Code)) return payload

    const code = payload?.Code || payload?.error || `HTTP_${response.status}`
    const message = payload?.Message || payload?.message || `HTTP ${response.status}`
    const requestId = payload?.RequestId || payload?.requestId || ''
    lastError = new QuotaToolError(`阿里云 ${action} 请求失败：${message}`, {
      code,
      status: response.status,
      action,
      requestId,
      hint: permissionHint(code, response.status, action),
    })
    if (attempt < maxRetries && retryable(response.status, code)) {
      await sleep(400 * 2 ** attempt)
      continue
    }
    throw lastError
  }
  throw lastError
}
