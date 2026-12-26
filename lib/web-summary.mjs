import { publicError } from './errors.mjs'
import { executeAction as defaultExecuteAction } from './service.mjs'

export const SUMMARY_PATH = '/aliyun-quota/api/summary'

function sendJson(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

function withoutText(result) {
  const { text: _text, ...rest } = result
  return rest
}

/**
 * Web endpoint used by the composer chip. It reuses the same service methods
 * as the aliyun_quota tool; it never accepts credentials from the browser.
 */
export function createSummaryHandler({
  executeAction = defaultExecuteAction,
  now = () => new Date(),
} = {}) {
  return async function summaryHandler(req, res) {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET')
      return sendJson(res, 405, {
        ok: false,
        error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 GET。' },
      })
    }

    let url
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1')
    } catch {
      return sendJson(res, 400, {
        ok: false,
        error: { code: 'INVALID_URL', message: '请求地址无效。' },
      })
    }

    const product = (url.searchParams.get('product') || 'ecs').trim().toLowerCase()
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(product)) {
      return sendJson(res, 400, {
        ok: false,
        error: { code: 'INVALID_ARGUMENT', message: 'product 参数不是有效的云产品代码。' },
      })
    }

    const rawLimit = url.searchParams.get('limit')
    const limit = rawLimit === null || rawLimit === '' ? 6 : Number(rawLimit)
    if (!Number.isInteger(limit) || limit < 1 || limit > 8) {
      return sendJson(res, 400, {
        ok: false,
        error: { code: 'INVALID_ARGUMENT', message: 'limit 必须是 1 到 8 之间的整数。' },
      })
    }

    const fetchedAt = now().toISOString()
    let overview = null
    let quotas = null
    let overviewError = null
    let quotasError = null

    try {
      overview = withoutText(
        await executeAction({ action: 'overview', category: 'CommonQuota' }),
      )
    } catch (error) {
      overviewError = publicError(error)
    }

    try {
      quotas = withoutText(
        await executeAction({
          action: 'quotas',
          product_code: product,
          category: 'CommonQuota',
          limit,
          scan_limit: 200,
        }),
      )
    } catch (error) {
      quotasError = publicError(error)
    }

    const body = {
      ok: Boolean(overview || quotas),
      product_code: product,
      fetched_at: fetchedAt,
      overview,
      quotas,
    }
    if (overviewError) body.overview_error = overviewError
    if (quotasError) body.quotas_error = quotasError
    if (!body.ok) body.error = quotasError ?? overviewError
    return sendJson(res, 200, body)
  }
}
