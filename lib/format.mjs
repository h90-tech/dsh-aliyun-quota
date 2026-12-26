const numberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

const STATUS_LABELS = {
  NORMAL: '使用率正常',
  WARN: '使用率偏高',
  CRITICAL: '使用率危险',
  UNKNOWN: '使用率未知',
}

const CATEGORY_LABELS = {
  CommonQuota: '通用配额',
  FlowControl: 'API 速率配额',
  WhiteListLabel: '权益配额',
}

function fmtNumber(value) {
  const number = Number(value)
  return Number.isFinite(number) ? numberFormat.format(number) : '—'
}

function fmtPercent(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—'
  return `${Number(value).toFixed(1)}%`
}

function oneLine(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

function clip(text, max) {
  const value = oneLine(text)
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

function categoryLabel(category) {
  return CATEGORY_LABELS[category] ?? category ?? '未知'
}

function statusLabel(status) {
  return STATUS_LABELS[status] ?? status ?? '未知'
}

function usageUnit(unit) {
  if (!unit) return ''
  return /^(amount|count)$/i.test(unit) ? '' : ` ${unit}`
}

function usagePair(quota) {
  if (quota.usage === null || quota.usage === undefined || quota.quota === null || quota.quota === undefined) {
    return `额度 ${quota.quota === null || quota.quota === undefined ? '—' : fmtNumber(quota.quota)}，用量未提供`
  }
  return `已用 ${fmtNumber(quota.usage)} / 额度 ${fmtNumber(quota.quota)}${usageUnit(quota.quota_unit)}`
}

function formatQuotaRow(quota, index, { showProduct = false } = {}) {
  const name = oneLine(quota.quota_name) || oneLine(quota.quota_action_code) || '未命名配额'
  const percent = quota.usage_percent === null ? '使用率未知' : fmtPercent(quota.usage_percent)
  const lines = [`${index + 1}. [${statusLabel(quota.status)}] ${percent} · ${name}`]
  const meta = []
  if (showProduct && quota.product_code) meta.push(`产品 ${quota.product_code}`)
  meta.push(quota.region ? `地域 ${quota.region}` : '地域：全局/未标注')
  meta.push(usagePair(quota))
  if (quota.remaining !== null && quota.remaining !== undefined) {
    meta.push(`剩余 ${fmtNumber(quota.remaining)}`)
  }
  if (quota.quota_action_code) meta.push(`ID ${quota.quota_action_code}`)
  lines.push(`   ${meta.join(' · ')}`)
  if (quota.quota_description) {
    lines.push(`   ${clip(quota.quota_description, 180)}`)
  }
  return lines.join('\n')
}

function withWarnings(text, warnings) {
  if (!Array.isArray(warnings) || warnings.length === 0) return text
  return `${text}\n\n注意：${warnings.join(' ')}`
}

function scanTruncationText(result, hint) {
  switch (result.scan_truncated_reason) {
    case 'page_limit':
      return '达到分页查询上限，结果可能不完整；请加筛选条件或指定地域。'
    case 'repeated_token':
      return '阿里云返回了重复的分页令牌，已停止继续拉取，结果可能不完整。'
    case 'empty_page':
      return '阿里云返回了空分页但仍带有下一页令牌，已停止继续拉取，结果可能不完整。'
    default:
      return `达到扫描上限 ${fmtNumber(result.scan_limit)} 项，结果可能不完整；${hint}`
  }
}

function formatProducts(result) {
  const search = result.search ? `，搜索“${result.search}”匹配 ${fmtNumber(result.matched)} 个` : ''
  const lines = [
    `阿里云配额中心 · 云产品（共 ${fmtNumber(result.total)} 个${search}，显示 ${fmtNumber(result.items.length)} 个）`,
  ]
  if (result.items.length === 0) {
    lines.push('没有匹配的云产品。')
  } else {
    result.items.forEach((product, index) => {
      const supported = [
        product.supports_common ? '通用配额' : '',
        product.supports_flow_control ? 'API 速率配额' : '',
        product.supports_whitelist ? '权益配额' : '',
      ].filter(Boolean)
      const name = oneLine(product.product_name || product.product_name_en)
      const category = oneLine(product.category || product.category_en)
      const detail = [name, category ? `分类 ${category}` : '', `支持 ${supported.join(' / ') || '—'}`]
        .filter(Boolean)
        .join(' · ')
      lines.push(`${index + 1}. ${product.product_code} — ${detail}`)
    })
  }
  if (result.truncated) lines.push(`仅显示前 ${result.items.length} 个；可加搜索词或调大 limit。`)
  return lines.join('\n')
}

function formatQuotas(result) {
  const lines = [`阿里云配额 · ${result.product_code} · ${categoryLabel(result.quota_category)}`]
  lines.push(
    `扫描 ${fmtNumber(result.scanned)} 项，匹配 ${fmtNumber(result.matched)} 项，显示 ${fmtNumber(result.items.length)} 项；按使用率从高到低。`,
  )
  const filters = []
  if (result.filters?.region) filters.push(`地域=${result.filters.region}`)
  if (result.filters?.keyword) filters.push(`关键词=${result.filters.keyword}`)
  if (result.filters?.min_usage !== null && result.filters?.min_usage !== undefined) {
    filters.push(`使用率≥${result.filters.min_usage}%`)
  }
  if (filters.length > 0) lines.push(`筛选：${filters.join('；')}`)

  if (result.items.length === 0) {
    lines.push('没有匹配的配额。')
  } else {
    result.items.forEach((quota, index) => lines.push(formatQuotaRow(quota, index)))
  }
  if (result.scan_truncated) {
    lines.push(scanTruncationText(result, '请加产品关键词、指定地域或调大 scan_limit。'))
  } else if (result.truncated) {
    lines.push(`仅显示前 ${fmtNumber(result.items.length)} 项；调大 limit 可查看更多。`)
  }
  lines.push('说明：使用率 ≥80% 标为偏高，≥95% 标为危险；剩余 = 额度 − 已用。')
  return lines.join('\n')
}

function overviewPartLine(label, part) {
  const total = part?.total
  let text = `- ${label}：${total === null || total === undefined ? '—' : `${fmtNumber(total)} 项`}`
  if (part?.adjustable !== null && part?.adjustable !== undefined) {
    text += `（可调整 ${fmtNumber(part.adjustable)} 项`
    if (part.adjustable_ratio !== null && part.adjustable_ratio !== undefined) {
      text += `，${Number(part.adjustable_ratio).toFixed(1)}%`
    }
    text += '）'
  }
  return text
}

function formatOverview(result) {
  const lines = [`阿里云配额使用率总览 · ${categoryLabel(result.quota_category)}`]
  const when = result.generated_at ? ` · 生成时间 ${result.generated_at}` : ''
  lines.push(`报告状态：${result.status}${when}`)
  if (result.message) lines.push(result.message)
  if (!result.available) {
    if (result.status === 'UNAVAILABLE') {
      lines.push(
        '当前没有可用的使用率报表。可运行 `aliyun-quota refresh-report`（或工具动作 refresh_report）触发阿里云生成，稍后再查。',
      )
    } else if (result.status === 'GENERATING') {
      lines.push('报表正在生成，目前没有可展示的概览；稍后再查。')
    }
    return lines.join('\n')
  }
  if (result.status === 'GENERATING') {
    lines.push('注意：阿里云正在生成新报告，下面展示的是最近一次可用报告，可能不是最新。')
  }
  lines.push(overviewPartLine('使用中配额', result.in_use))
  lines.push(overviewPartLine('使用率 ≥80%', result.over_80_percent))
  lines.push(overviewPartLine('使用率 ≥95%', result.over_95_percent))
  lines.push('说明：概览来自配额中心生成的使用率报告，不是实时计费余额。')
  return lines.join('\n')
}

function formatReport(result) {
  const lines = [`阿里云配额使用率报告 · ${categoryLabel(result.quota_category)}`]
  const when = result.generated_at ? ` · 生成时间 ${result.generated_at}` : ''
  lines.push(`报告状态：${result.status}${when}`)
  if (result.message) lines.push(result.message)
  if (!result.available) {
    if (result.status === 'UNAVAILABLE') {
      lines.push(
        '当前没有可用的使用率报表。可运行 `aliyun-quota refresh-report`（或工具动作 refresh_report）触发阿里云生成，稍后再查。',
      )
    } else if (result.status === 'GENERATING') {
      lines.push('报表正在生成，目前没有可展示的明细；稍后再查。')
    }
    return lines.join('\n')
  }
  if (result.status === 'GENERATING') {
    lines.push('注意：阿里云正在生成新报告，下面展示的是最近一次可用报告，可能不是最新。')
  }
  const filters = []
  if (result.filters?.product_code) filters.push(`产品=${result.filters.product_code}`)
  if (result.filters?.region) filters.push(`地域=${result.filters.region}`)
  if (result.filters?.keyword) filters.push(`关键词=${result.filters.keyword}`)
  if (result.filters?.min_status) filters.push(`最低风险=${result.filters.min_status}`)
  if (result.filters?.min_usage !== null && result.filters?.min_usage !== undefined) {
    filters.push(`使用率≥${result.filters.min_usage}%`)
  }
  if (filters.length > 0) lines.push(`筛选：${filters.join('；')}`)
  lines.push(
    `扫描 ${fmtNumber(result.scanned)} 项，匹配 ${fmtNumber(result.matched)} 项，显示 ${fmtNumber(result.items.length)} 项；按使用率从高到低。`,
  )
  if (result.items.length === 0) {
    lines.push('没有符合当前筛选条件的配额。')
  } else {
    result.items.forEach((quota, index) =>
      lines.push(formatQuotaRow(quota, index, { showProduct: true })),
    )
  }
  if (result.scan_truncated) {
    lines.push(scanTruncationText(result, '请加筛选条件或调大 scan_limit。'))
  } else if (result.truncated) {
    lines.push(`仅显示前 ${fmtNumber(result.items.length)} 项；调大 limit 可查看更多。`)
  }
  return lines.join('\n')
}

function formatRefreshReport(result) {
  const lines = ['阿里云配额使用率报告刷新']
  if (result.refresh_success === true) {
    lines.push('已向配额中心提交生成任务（异步执行，不代表报告已生成）。')
  } else if (result.refresh_success === false) {
    lines.push('本次未提交新的生成任务，可能仍处于刷新限制期。')
  } else {
    lines.push(`提交结果：${result.success ? '成功' : '未确认'}`)
  }
  if (result.message) lines.push(result.message)
  if (result.next_refresh_time) lines.push(`下次可刷新时间：${result.next_refresh_time}`)
  lines.push('稍等片刻后，用 overview 或 report 动作查看结果。该操作只触发报表生成，不修改云资源配额。')
  return lines.join('\n')
}

function formatWhoami(result) {
  const lines = ['阿里云当前登录身份（只读）']
  const identityLabels = {
    Account: '阿里云账号（主账号）',
    RAMUser: 'RAM 用户',
    AssumedRoleUser: 'RAM 角色',
  }
  if (result.account_id) lines.push(`账号 ID：${result.account_id}`)
  if (result.identity_type) {
    lines.push(`身份类型：${identityLabels[result.identity_type] ?? result.identity_type}`)
  }
  if (result.arn) lines.push(`ARN：${result.arn}`)
  if (result.principal_id) lines.push(`PrincipalId：${result.principal_id}`)
  if (result.credential_source) lines.push(`凭据来源：${result.credential_source}`)
  if (result.credential_expires_at) {
    lines.push(`凭据到期时间：${new Date(result.credential_expires_at * 1000).toISOString()}`)
  }
  if (!result.account_id) lines.push('没有获取到账号信息。')
  return lines.join('\n')
}

export function formatResult(result) {
  let text
  switch (result.action) {
    case 'products':
      text = formatProducts(result)
      break
    case 'quotas':
      text = formatQuotas(result)
      break
    case 'overview':
      text = formatOverview(result)
      break
    case 'report':
      text = formatReport(result)
      break
    case 'refresh_report':
      text = formatRefreshReport(result)
      break
    case 'whoami':
      text = formatWhoami(result)
      break
    default:
      text = JSON.stringify(result, null, 2)
  }
  return withWarnings(text, result.warnings)
}
