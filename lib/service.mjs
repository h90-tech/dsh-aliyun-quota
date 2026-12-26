import { resolveCredential } from './auth.mjs'
import { QuotaToolError } from './errors.mjs'
import { formatResult } from './format.mjs'
import {
  QUOTA_CATEGORIES,
  QuotaClient,
  UTILIZATION_CATEGORIES,
} from './quota.mjs'

export const VERSION = '1.0.0'

export const ACTIONS = new Set([
  'products',
  'quotas',
  'overview',
  'report',
  'refresh_report',
  'whoami',
])

function textValue(value) {
  if (value === undefined || value === null) return ''
  return String(value).trim()
}

function integerValue(value, { name, defaultValue, min, max }) {
  if (value === undefined || value === null || value === '') return defaultValue
  const number = Number(value)
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new QuotaToolError(`${name} 必须是 ${min} 到 ${max} 之间的整数。`, {
      code: 'INVALID_ARGUMENT',
    })
  }
  return number
}

function optionalNumber(value, { name, min, max }) {
  if (value === undefined || value === null || value === '') return null
  const number = Number(value)
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new QuotaToolError(`${name} 必须是 ${min} 到 ${max} 之间的数字。`, {
      code: 'INVALID_ARGUMENT',
    })
  }
  return number
}

function categoryValue(value, { utilizationOnly = false } = {}) {
  const category = textValue(value) || 'CommonQuota'
  if (!QUOTA_CATEGORIES.includes(category)) {
    throw new QuotaToolError(
      `category 必须是以下之一：${QUOTA_CATEGORIES.join('、')}。`,
      { code: 'INVALID_ARGUMENT' },
    )
  }
  if (utilizationOnly && !UTILIZATION_CATEGORIES.includes(category)) {
    throw new QuotaToolError(
      `使用率报表仅支持 ${UTILIZATION_CATEGORIES.join('、')}。`,
      { code: 'INVALID_ARGUMENT' },
    )
  }
  return category
}

function scanOptions(args, defaultLimit = 20) {
  const limit = integerValue(args.limit, {
    name: 'limit',
    defaultValue: defaultLimit,
    min: 1,
    max: 100,
  })
  const scanLimit = integerValue(args.scan_limit, {
    name: 'scan_limit',
    defaultValue: 500,
    min: 1,
    max: 2000,
  })
  if (scanLimit < limit) {
    throw new QuotaToolError('scan_limit 不能小于 limit。', { code: 'INVALID_ARGUMENT' })
  }
  return { limit, scanLimit }
}

function minStatusValue(value) {
  const minStatus = textValue(value).toUpperCase() || 'WARN'
  if (!['NORMAL', 'WARN', 'CRITICAL'].includes(minStatus)) {
    throw new QuotaToolError('min_status 必须是 NORMAL、WARN 或 CRITICAL。', {
      code: 'INVALID_ARGUMENT',
    })
  }
  return minStatus
}

export function statusesForMinStatus(minStatus) {
  if (minStatus === 'NORMAL') return []
  if (minStatus === 'WARN') return ['WARN', 'CRITICAL']
  return ['CRITICAL']
}

/**
 * Run one quota-center action and return a JSON-serializable result with a
 * human-readable `text` field. All actions are read-only except
 * `refresh_report`, which only asks Alibaba Cloud to regenerate a report.
 */
export async function executeAction(args, context = {}) {
  if (!args || typeof args !== 'object') {
    throw new QuotaToolError('缺少查询动作。', { code: 'INVALID_ARGUMENT' })
  }
  const action = textValue(args.action).replaceAll('-', '_')
  if (!ACTIONS.has(action)) {
    throw new QuotaToolError(`未知动作：${action || '（空）'}。`, {
      code: 'INVALID_ACTION',
      hint: `可用动作：${[...ACTIONS].join('、')}`,
    })
  }

  const credential = await resolveCredential({
    profile: context.profile ?? args.profile,
    configPath: context.configPath ?? args.configPath ?? args.config_path,
    env: context.env,
    fetchImpl: context.fetchImpl,
    nowSec: context.nowSec,
  })
  const client = new QuotaClient({
    credential,
    fetchImpl: context.fetchImpl,
    endpoint: context.endpoint,
    stsEndpoint: context.stsEndpoint,
  })

  let result
  if (action === 'products') {
    const limit = integerValue(args.limit, {
      name: 'limit',
      defaultValue: 30,
      min: 1,
      max: 200,
    })
    result = await client.listProducts({
      search: textValue(args.keyword ?? args.search),
      limit,
    })
  } else if (action === 'quotas') {
    const productCode = textValue(args.product_code ?? args.productCode ?? args.product).toLowerCase()
    if (!productCode) {
      throw new QuotaToolError('查询配额时必须提供 product_code，例如 ecs。', {
        code: 'INVALID_ARGUMENT',
        hint: '先用 products 动作查产品代码；常见值：ecs、vpc、eip、slb、oss、disk。',
      })
    }
    const { limit, scanLimit } = scanOptions(args)
    result = await client.listQuotas({
      productCode,
      region: textValue(args.region),
      keyword: textValue(args.keyword ?? args.search),
      minUsage: optionalNumber(args.min_usage ?? args.usage_min, {
        name: 'min_usage',
        min: 0,
        max: 1000,
      }),
      category: categoryValue(args.category),
      limit,
      scanLimit,
    })
  } else if (action === 'overview') {
    result = await client.overview({
      category: categoryValue(args.category, { utilizationOnly: true }),
    })
  } else if (action === 'report') {
    const { limit, scanLimit } = scanOptions(args)
    const minStatus = minStatusValue(args.min_status)
    result = await client.report({
      productCode: textValue(args.product_code ?? args.productCode ?? args.product).toLowerCase(),
      region: textValue(args.region),
      keyword: textValue(args.keyword ?? args.search),
      minUsage: optionalNumber(args.min_usage ?? args.usage_min, {
        name: 'min_usage',
        min: 0,
        max: 1000,
      }),
      category: categoryValue(args.category, { utilizationOnly: true }),
      statuses: statusesForMinStatus(minStatus),
      limit,
      scanLimit,
    })
    result.filters.min_status = minStatus
  } else if (action === 'refresh_report') {
    result = await client.startReport()
  } else if (action === 'whoami') {
    result = await client.whoAmI()
  }

  result.ok = true
  if (credential.warning) {
    result.warnings = [credential.warning]
  }
  result.text = formatResult(result)
  return result
}

export const HELP_TEXT = `阿里云配额查询 CLI ${VERSION}

用法：
  aliyun-quota products [--search TEXT] [--limit N]
  aliyun-quota quotas <PRODUCT_CODE> [--region REGION] [--search TEXT] [--min-usage PCT] [--category CATEGORY] [--limit N] [--scan-limit N]
  aliyun-quota overview [--category CATEGORY]
  aliyun-quota report [--product CODE] [--region REGION] [--search TEXT] [--min-usage PCT] [--min-status NORMAL|WARN|CRITICAL] [--limit N] [--scan-limit N]
  aliyun-quota refresh-report
  aliyun-quota whoami

通用选项：
  --profile NAME   选择 ~/.aliyun/config.json 中的 profile（默认使用 current）
  --config PATH    指定阿里云 CLI 配置文件
  --json           输出完整 JSON
  -h, --help       显示帮助
  --version        显示版本

凭据来源：
  1) 环境变量 ALIBABA_CLOUD_ACCESS_KEY_ID / ALIBABA_CLOUD_ACCESS_KEY_SECRET（可选 ALIBABA_CLOUD_SECURITY_TOKEN）
  2) 阿里云 CLI 配置：支持 AK、StsToken、OAuth；OAuth 过期时自动刷新并写回配置
  显式传入 --profile 时，不使用环境变量里的 AccessKey

常见产品代码：ecs、vpc、eip、slb、oss、disk、rds/mysql、fc、ram
类别：CommonQuota（通用配额，默认）、FlowControl（API 速率配额）、WhiteListLabel（权益配额）
风险阈值：使用率 ≥80% 标为偏高，≥95% 标为危险

示例：
  aliyun-quota quotas ecs --region cn-hangzhou --limit 10
  aliyun-quota quotas eip --min-usage 80
  aliyun-quota products --search 网络
  aliyun-quota report --min-status CRITICAL
  aliyun-quota overview
  aliyun-quota refresh-report
  aliyun-quota quotas ecs --json

范围：查询阿里云配额中心的资源配额，不查询账户余额、账单或免费 Token 额度。
只有 refresh-report 会请求配额中心重新生成使用率报表；它不修改云资源配额。
`
