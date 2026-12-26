import { resolveCredential } from './auth.mjs'
import { publicError, QuotaToolError } from './errors.mjs'
import { callRpc } from './rpc.mjs'

export const ASSETS_PATH = '/aliyun-quota/api/assets'
export const BSS_API_VERSION = '2017-12-14'
export const BSS_ENDPOINT = 'https://business.aliyuncs.com/'

function asArray(value) {
  if (Array.isArray(value)) return value
  return value === undefined || value === null ? [] : [value]
}

function number(value) {
  if (value === undefined || value === null || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function sum(rows, field) {
  return rows.reduce((total, row) => total + (number(row?.[field]) ?? 0), 0)
}

function assertBssSuccess(payload, action) {
  if (payload?.Success === false) {
    throw new QuotaToolError(payload.Message || `阿里云 ${action} 未成功`, {
      code: payload.Code || 'BSS_API_FAILED',
      action,
      requestId: payload.RequestId || '',
    })
  }
}

/**
 * Headless asset lookup: no browser window or browser session is involved.
 * Uses the same Aliyun CLI / environment credential chain as the quota tool.
 */
export async function fetchBillingAssets({
  credential,
  fetchImpl = fetch,
  endpoint = BSS_ENDPOINT,
  now = () => new Date(),
  env,
} = {}) {
  const cred = credential ?? (await resolveCredential({ fetchImpl, env }))
  const call = (action, params = {}) =>
    callRpc({
      action,
      version: BSS_API_VERSION,
      params,
      credential: cred,
      endpoint,
      fetchImpl,
    })

  const [balance, coupons, prepaid] = await Promise.all([
    call('QueryAccountBalance'),
    call('QueryCashCoupons', { EffectiveOrNot: true }),
    call('QueryPrepaidCards', { EffectiveOrNot: true }),
  ])
  assertBssSuccess(balance, 'QueryAccountBalance')
  assertBssSuccess(coupons, 'QueryCashCoupons')
  assertBssSuccess(prepaid, 'QueryPrepaidCards')

  const couponRows = asArray(coupons.Data?.CashCoupon)
  const prepaidRows = asArray(prepaid.Data?.PrepaidCard)
  const couponBalance = sum(couponRows, 'Balance')
  const prepaidBalance = sum(prepaidRows, 'Balance')
  const fetchedAt = now().toISOString()
  const cards = {
    total_balance: couponBalance + prepaidBalance,
    coupon_balance: couponBalance,
    coupon_face_total: sum(couponRows, 'NominalValue'),
    coupon_count: couponRows.length,
    prepaid_balance: prepaidBalance,
    prepaid_count: prepaidRows.length,
    updated_at: fetchedAt,
  }
  if (couponRows.length > 0 && couponRows.some((row) => row?.Status && row.Status !== 'Available')) {
    cards.coupon_non_available = true
  }

  return {
    ok: true,
    action: 'assets',
    fetched_at: fetchedAt,
    assets: {
      source: 'bss-openapi',
      updated_at: fetchedAt,
      cards,
      funds: {
        available_limit: number(balance.Data?.AvailableAmount),
        cash_balance: number(balance.Data?.AvailableCashAmount),
        stored_card_count: prepaidRows.length,
        credit_amount: number(balance.Data?.CreditAmount),
        currency: balance.Data?.Currency ?? null,
        updated_at: fetchedAt,
      },
    },
  }
}

function sendJson(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

export function createAssetsHandler({ fetchAssets = fetchBillingAssets } = {}) {
  return async function assetsHandler(req, res) {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET')
      return sendJson(res, 405, {
        ok: false,
        error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 GET。' },
      })
    }
    try {
      const result = await fetchAssets()
      return sendJson(res, 200, result)
    } catch (error) {
      return sendJson(res, 200, {
        ok: false,
        error: publicError(error),
      })
    }
  }
}
