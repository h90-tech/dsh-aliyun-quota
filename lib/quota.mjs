import { QuotaToolError } from './errors.mjs'
import { callRpc } from './rpc.mjs'

export const QUOTAS_ENDPOINT = 'https://quotas.aliyuncs.com/'
export const STS_ENDPOINT = 'https://sts.aliyuncs.com/'
export const QUOTAS_API_VERSION = '2020-05-10'
export const STS_API_VERSION = '2015-04-01'
export const QUOTA_CATEGORIES = ['CommonQuota', 'FlowControl', 'WhiteListLabel']
export const UTILIZATION_CATEGORIES = ['CommonQuota', 'FlowControl']

function finiteNumber(value) {
  if (value === undefined || value === null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function round2(value) {
  return Math.round(value * 100) / 100
}

export function deriveUsageStatus(percent) {
  if (percent === null) return 'UNKNOWN'
  if (percent >= 95) return 'CRITICAL'
  if (percent >= 80) return 'WARN'
  return 'NORMAL'
}

export function normalizeQuota(raw) {
  const usage = finiteNumber(raw.TotalUsage)
  const quota = finiteNumber(raw.TotalQuota)
  let percent = finiteNumber(raw.Utilization)
  if (percent === null && quota !== null && quota > 0 && usage !== null) {
    percent = (usage / quota) * 100
  }
  if (percent !== null) percent = round2(percent)
  const remaining = quota !== null && usage !== null ? round2(quota - usage) : null
  const dimensions =
    raw.Dimensions && typeof raw.Dimensions === 'object' && !Array.isArray(raw.Dimensions)
      ? raw.Dimensions
      : {}
  const region =
    dimensions.regionId ?? dimensions.RegionId ?? dimensions.region_id ?? dimensions.region ?? null
  const status = ['NORMAL', 'WARN', 'CRITICAL'].includes(raw.UtilizationStatus)
    ? raw.UtilizationStatus
    : deriveUsageStatus(percent)
  return {
    product_code: raw.ProductCode ?? null,
    quota_action_code: raw.QuotaActionCode ?? null,
    quota_name: raw.QuotaName ?? null,
    quota_description: raw.QuotaDescription ?? null,
    quota_category: raw.QuotaCategory ?? null,
    quota_unit: raw.QuotaUnit ?? null,
    usage,
    quota,
    remaining,
    usage_percent: percent,
    status,
    region,
    dimensions,
    global_quota: raw.GlobalQuota ?? null,
    adjustable: raw.Adjustable ?? null,
    consumable: raw.Consumable ?? null,
    unadjustable_detail: raw.UnadjustableDetail ?? null,
    effective_time: raw.EffectiveTime ?? null,
    expire_time: raw.ExpireTime ?? null,
    quota_items: Array.isArray(raw.QuotaItems) ? raw.QuotaItems : [],
  }
}

export function normalizeProduct(raw) {
  return {
    product_code: raw.ProductCode ?? null,
    product_name: raw.ProductName ?? null,
    product_name_en: raw.ProductNameEn ?? null,
    category: raw.SecondCategoryName ?? null,
    category_en: raw.SecondCategoryNameEn ?? null,
    supports_common: raw.CommonQuotaSupport === 'support',
    supports_flow_control: raw.FlowControlSupport === 'support',
    supports_whitelist: raw.WhiteListLabelQuotaSupport === 'support',
  }
}

function quotaMatches(quota, keyword) {
  if (!keyword) return true
  const needle = keyword.toLowerCase()
  const dimensionValues = Object.values(quota.dimensions ?? {})
  const haystack = [
    quota.quota_name,
    quota.quota_description,
    quota.quota_action_code,
    quota.product_code,
    quota.region,
    ...dimensionValues,
  ]
    .filter((value) => value !== null && value !== undefined)
    .join(' ')
    .toLowerCase()
  return haystack.includes(needle)
}

function sortByUsage(a, b) {
  const aPercent = a.usage_percent ?? -1
  const bPercent = b.usage_percent ?? -1
  if (bPercent !== aPercent) return bPercent - aPercent
  const aUsage = a.usage ?? -1
  const bUsage = b.usage ?? -1
  if (bUsage !== aUsage) return bUsage - aUsage
  return String(a.quota_action_code ?? '').localeCompare(String(b.quota_action_code ?? ''))
}

function assertSuccess(payload, action) {
  if (payload?.Success === false) {
    throw new QuotaToolError(payload.ErrorMsg || payload.Message || `阿里云 ${action} 未成功`, {
      code: payload.ErrorCode || 'QUOTA_API_UNSUCCESSFUL',
      action,
      requestId: payload.RequestId || '',
      hint: '可稍后重试；若持续失败，请查看阿里云配额中心控制台或 RAM 权限。',
    })
  }
}

function overviewPart(part) {
  return {
    total: finiteNumber(part?.Total),
    adjustable: finiteNumber(part?.Adjustable),
    adjustable_ratio: finiteNumber(part?.AdjustableRatio),
  }
}

export class QuotaClient {
  constructor({ credential, fetchImpl = fetch, endpoint = QUOTAS_ENDPOINT, stsEndpoint = STS_ENDPOINT }) {
    this.credential = credential
    this.fetchImpl = fetchImpl
    this.endpoint = endpoint
    this.stsEndpoint = stsEndpoint
  }

  async #callQuotas(action, params = {}) {
    return await callRpc({
      action,
      version: QUOTAS_API_VERSION,
      params,
      credential: this.credential,
      endpoint: this.endpoint,
      fetchImpl: this.fetchImpl,
    })
  }

  async listProducts({ search = '', limit = 30 } = {}) {
    const rows = []
    const seenTokens = new Set()
    let token = ''
    for (let page = 0; page < 20; page += 1) {
      const response = await this.#callQuotas('ListProducts', {
        MaxResults: 200,
        ...(token ? { NextToken: token } : {}),
      })
      rows.push(...(Array.isArray(response.ProductInfo) ? response.ProductInfo : []))
      token = response.NextToken || ''
      if (!token || seenTokens.has(token)) break
      seenTokens.add(token)
    }
    const products = rows.map(normalizeProduct)
    const needle = search.trim().toLowerCase()
    const matched = needle
      ? products.filter((product) => {
          const haystack = [
            product.product_code,
            product.product_name,
            product.product_name_en,
            product.category,
            product.category_en,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
          return haystack.includes(needle)
        })
      : products
    return {
      action: 'products',
      total: products.length,
      matched: matched.length,
      items: matched.slice(0, limit),
      truncated: matched.length > limit,
      search: search.trim() || null,
    }
  }

  async listQuotas({
    productCode,
    region = '',
    keyword = '',
    minUsage = null,
    category = 'CommonQuota',
    limit = 20,
    scanLimit = 500,
  } = {}) {
    const rows = []
    const seenTokens = new Set()
    let token = ''
    let scanned = 0
    let totalCount = null
    let pages = 0
    let scanStopReason = null
    for (let page = 0; page < 30 && scanned < scanLimit; page += 1) {
      const remaining = scanLimit - scanned
      const response = await this.#callQuotas('ListProductQuotas', {
        ProductCode: productCode,
        QuotaCategory: category,
        MaxResults: Math.min(100, remaining),
        ...(token ? { NextToken: token } : {}),
      })
      pages += 1
      const pageRows = Array.isArray(response.Quotas) ? response.Quotas : []
      rows.push(...pageRows)
      scanned += pageRows.length
      totalCount = finiteNumber(response.TotalCount) ?? totalCount
      token = response.NextToken || ''
      if (!token) break
      if (seenTokens.has(token)) {
        scanStopReason = 'repeated_token'
        break
      }
      if (pageRows.length === 0) {
        scanStopReason = 'empty_page'
        break
      }
      seenTokens.add(token)
      if (scanned >= scanLimit) {
        scanStopReason = 'scan_limit'
        break
      }
      if (page === 29) {
        scanStopReason = 'page_limit'
        break
      }
    }

    const normalized = rows.map(normalizeQuota)
    const wantedRegion = region.trim().toLowerCase()
    let matched = normalized
    if (wantedRegion) {
      matched = matched.filter((quota) => String(quota.region ?? '').toLowerCase() === wantedRegion)
    }
    if (keyword.trim()) matched = matched.filter((quota) => quotaMatches(quota, keyword.trim()))
    if (minUsage !== null && minUsage !== undefined) {
      matched = matched.filter(
        (quota) => quota.usage_percent !== null && quota.usage_percent >= minUsage,
      )
    }
    const sorted = [...matched].sort(sortByUsage)
    const statusCounts = { NORMAL: 0, WARN: 0, CRITICAL: 0, UNKNOWN: 0 }
    for (const quota of sorted) {
      statusCounts[quota.status] = (statusCounts[quota.status] ?? 0) + 1
    }
    return {
      action: 'quotas',
      product_code: productCode,
      quota_category: category,
      total_count: totalCount,
      scanned,
      matched: sorted.length,
      status_counts: statusCounts,
      items: sorted.slice(0, limit),
      truncated: sorted.length > limit || Boolean(scanStopReason),
      scan_truncated: Boolean(scanStopReason),
      scan_truncated_reason: scanStopReason,
      scan_limit: scanLimit,
      pages,
      filters: {
        region: region.trim() || null,
        keyword: keyword.trim() || null,
        min_usage: minUsage ?? null,
      },
      sort: 'usage_percent_desc',
    }
  }

  async overview({ category = 'CommonQuota' } = {}) {
    const response = await this.#callQuotas('GetQuotaUtilizationOverview', {
      QuotaCategory: category,
    })
    assertSuccess(response, 'GetQuotaUtilizationOverview')
    const overview = response.QuotaOverview ?? {}
    const hasData = ['InUse', 'Over80Percent', 'Over95Percent'].some(
      (key) => finiteNumber(overview[key]?.Total) !== null,
    )
    return {
      action: 'overview',
      quota_category: category,
      available: response.Status === 'AVAILABLE' || hasData,
      is_historical: response.Status === 'GENERATING' && hasData,
      status: response.Status ?? 'UNKNOWN',
      generated_at: response.GeneratedAt ?? null,
      message: response.Message ?? null,
      in_use: overviewPart(overview.InUse),
      over_80_percent: overviewPart(overview.Over80Percent),
      over_95_percent: overviewPart(overview.Over95Percent),
    }
  }

  async report({
    productCode = '',
    region = '',
    keyword = '',
    minUsage = null,
    category = 'CommonQuota',
    statuses = ['WARN', 'CRITICAL'],
    limit = 20,
    scanLimit = 500,
  } = {}) {
    const rows = []
    const seenTokens = new Set()
    let token = ''
    let scanned = 0
    let totalCount = null
    let status = null
    let generatedAt = null
    let message = null
    let pages = 0
    let scanStopReason = null
    for (let page = 0; page < 30 && scanned < scanLimit; page += 1) {
      const remaining = scanLimit - scanned
      const response = await this.#callQuotas('ListQuotaUtilizationReport', {
        QuotaCategory: category,
        MaxResults: Math.min(100, remaining),
        ...(productCode ? { ProductCode: productCode } : {}),
        ...(region ? { QuotaRegionId: region } : {}),
        ...(statuses.length > 0 ? { UtilizationStatuses: statuses } : {}),
        ...(token ? { NextToken: token } : {}),
      })
      pages += 1
      assertSuccess(response, 'ListQuotaUtilizationReport')
      status = response.Status ?? status
      generatedAt = response.GeneratedAt ?? generatedAt
      message = response.Message ?? message
      totalCount = finiteNumber(response.TotalCount) ?? totalCount
      const pageRows = Array.isArray(response.Quotas) ? response.Quotas : []
      rows.push(...pageRows)
      scanned += pageRows.length
      token = response.NextToken || ''
      if (!token) break
      if (seenTokens.has(token)) {
        scanStopReason = 'repeated_token'
        break
      }
      if (pageRows.length === 0) {
        scanStopReason = 'empty_page'
        break
      }
      seenTokens.add(token)
      if (scanned >= scanLimit) {
        scanStopReason = 'scan_limit'
        break
      }
      if (page === 29) {
        scanStopReason = 'page_limit'
        break
      }
    }

    let normalized = rows.map(normalizeQuota)
    if (keyword.trim()) normalized = normalized.filter((quota) => quotaMatches(quota, keyword.trim()))
    if (minUsage !== null && minUsage !== undefined) {
      normalized = normalized.filter(
        (quota) => quota.usage_percent !== null && quota.usage_percent >= minUsage,
      )
    }
    const sorted = [...normalized].sort(sortByUsage)
    const isHistorical = status === 'GENERATING' && rows.length > 0
    return {
      action: 'report',
      quota_category: category,
      available: status === 'AVAILABLE' || isHistorical,
      is_historical: isHistorical,
      status: status ?? 'UNKNOWN',
      generated_at: generatedAt,
      message,
      total_count: totalCount,
      scanned,
      matched: sorted.length,
      items: sorted.slice(0, limit),
      truncated: sorted.length > limit || Boolean(scanStopReason),
      scan_truncated: Boolean(scanStopReason),
      scan_truncated_reason: scanStopReason,
      scan_limit: scanLimit,
      pages,
      filters: {
        product_code: productCode || null,
        region: region || null,
        keyword: keyword || null,
        min_usage: minUsage ?? null,
        min_status: statuses.length === 0 ? null : statuses[0] ?? null,
      },
    }
  }

  async startReport() {
    const response = await this.#callQuotas('StartQuotaUtilizationReport', {})
    assertSuccess(response, 'StartQuotaUtilizationReport')
    return {
      action: 'refresh_report',
      success: response.Success !== false,
      refresh_success: response.RefreshSuccess ?? null,
      message: response.Message ?? null,
      next_refresh_time: response.NextRefreshTime ?? null,
    }
  }

  async whoAmI() {
    const response = await callRpc({
      action: 'GetCallerIdentity',
      version: STS_API_VERSION,
      params: {},
      credential: this.credential,
      endpoint: this.stsEndpoint,
      fetchImpl: this.fetchImpl,
    })
    return {
      action: 'whoami',
      identity_type: response.IdentityType ?? null,
      account_id: response.AccountId ?? null,
      principal_id: response.PrincipalId ?? null,
      user_id: response.UserId ?? null,
      role_id: response.RoleId ?? null,
      arn: response.Arn ?? null,
      credential_source: this.credential.source ?? null,
      profile_name: this.credential.profileName ?? null,
      credential_expires_at: this.credential.expiresAt ?? null,
      config_path: this.credential.configPath ?? null,
    }
  }
}
