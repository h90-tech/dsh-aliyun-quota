import assert from 'node:assert/strict'
import test from 'node:test'

import { formatResult } from '../lib/format.mjs'
import { normalizeQuota } from '../lib/quota.mjs'
import { executeAction, statusesForMinStatus } from '../lib/service.mjs'

function response(payload) {
  return { ok: true, status: 200, text: async () => JSON.stringify(payload) }
}

function rpcFetch(handler) {
  const calls = []
  const fetchImpl = async (url, init) => {
    const body = Object.fromEntries(new URLSearchParams(init.body))
    calls.push({ url, body })
    return response(await handler({ url, body }))
  }
  return { calls, fetchImpl }
}

const env = {
  ALIBABA_CLOUD_ACCESS_KEY_ID: 'ak',
  ALIBABA_CLOUD_ACCESS_KEY_SECRET: 'sk',
}

test('quota text output shows risk, usage, remaining quota, and warnings once', () => {
  const quota = normalizeQuota({
    ProductCode: 'ecs',
    QuotaActionCode: 'q_security-groups',
    QuotaName: '安全组数量',
    QuotaDescription: '每个地域可拥有的安全组数量',
    TotalQuota: 200,
    TotalUsage: 190,
    Dimensions: { regionId: 'cn-hangzhou' },
  })
  const text = formatResult({
    ok: true,
    action: 'quotas',
    product_code: 'ecs',
    quota_category: 'CommonQuota',
    scanned: 1,
    matched: 1,
    items: [quota],
    truncated: false,
    scan_truncated: false,
    scan_limit: 500,
    filters: { region: 'cn-hangzhou', keyword: null, min_usage: null },
    warnings: ['令牌已刷新，但未能写回配置文件。'],
  })
  assert.match(text, /阿里云配额 · ecs · 通用配额/)
  assert.match(text, /\[使用率危险\] 95\.0% · 安全组数量/)
  assert.match(text, /已用 190 \/ 额度 200/)
  assert.match(text, /剩余 10/)
  assert.match(text, /注意：令牌已刷新/)
  assert.equal((text.match(/注意：/g) ?? []).length, 1)
})

test('unavailable overview tells the user how to generate a report', () => {
  const text = formatResult({
    ok: true,
    action: 'overview',
    quota_category: 'CommonQuota',
    status: 'UNAVAILABLE',
    available: false,
    generated_at: null,
    message: null,
    in_use: { total: null, adjustable: null, adjustable_ratio: null },
    over_80_percent: { total: null, adjustable: null, adjustable_ratio: null },
    over_95_percent: { total: null, adjustable: null, adjustable_ratio: null },
  })
  assert.match(text, /报告状态：UNAVAILABLE/)
  assert.match(text, /refresh-report/)
  assert.doesNotMatch(text, /使用中配额：0/)
})

test('generating reports with old data are clearly labelled as historical', () => {
  const overviewText = formatResult({
    ok: true,
    action: 'overview',
    quota_category: 'CommonQuota',
    status: 'GENERATING',
    available: true,
    generated_at: '2026-12-26T03:15:03Z',
    message: 'The latest report is being generated.',
    in_use: { total: 1, adjustable: 1, adjustable_ratio: 100 },
    over_80_percent: { total: 0, adjustable: 0, adjustable_ratio: 0 },
    over_95_percent: { total: 0, adjustable: 0, adjustable_ratio: 0 },
  })
  assert.match(overviewText, /最近一次可用报告/)

  const reportText = formatResult({
    ok: true,
    action: 'report',
    quota_category: 'CommonQuota',
    status: 'GENERATING',
    available: true,
    generated_at: '2026-12-26T03:15:03Z',
    message: 'The latest report is being generated.',
    total_count: 1,
    scanned: 1,
    matched: 1,
    items: [
      normalizeQuota({
        ProductCode: 'entconsole',
        QuotaActionCode: 'q_erz0hf',
        QuotaName: '资源组数量',
        TotalQuota: 30,
        TotalUsage: 1,
        Utilization: 3.33,
        UtilizationStatus: 'NORMAL',
      }),
    ],
    truncated: false,
    scan_truncated: false,
    scan_limit: 500,
    scan_truncated_reason: null,
    filters: { min_status: 'NORMAL' },
  })
  assert.match(reportText, /最近一次可用报告/)
  assert.match(reportText, /\[使用率正常\] 3\.3%/)

  const emptyText = formatResult({
    ok: true,
    action: 'report',
    quota_category: 'CommonQuota',
    status: 'GENERATING',
    available: false,
    generated_at: null,
    message: 'Generating.',
  })
  assert.match(emptyText, /目前没有可展示的明细；稍后再查/)
})

test('truncation text follows the actual stop reason', () => {
  const text = formatResult({
    ok: true,
    action: 'quotas',
    product_code: 'ecs',
    quota_category: 'CommonQuota',
    scanned: 500,
    matched: 2,
    items: [],
    truncated: true,
    scan_truncated: true,
    scan_truncated_reason: 'page_limit',
    scan_limit: 500,
    filters: {},
  })
  assert.match(text, /分页查询上限/)
  assert.doesNotMatch(text, /达到扫描上限/)
})

test('min status maps to the report filter sent to Alibaba Cloud', async () => {
  assert.deepEqual(statusesForMinStatus('NORMAL'), [])
  assert.deepEqual(statusesForMinStatus('WARN'), ['WARN', 'CRITICAL'])
  assert.deepEqual(statusesForMinStatus('CRITICAL'), ['CRITICAL'])

  const { fetchImpl, calls } = rpcFetch(({ body }) => {
    assert.equal(body.Action, 'ListQuotaUtilizationReport')
    assert.equal(body['UtilizationStatuses.1'], 'CRITICAL')
    assert.equal(body['UtilizationStatuses.2'], undefined)
    return {
      Success: true,
      Status: 'AVAILABLE',
      TotalCount: 0,
      Quotas: [],
      GeneratedAt: '2026-12-26T03:15:03Z',
    }
  })
  const result = await executeAction(
    { action: 'report', min_status: 'CRITICAL', limit: 5, scan_limit: 50 },
    { env, fetchImpl, endpoint: 'https://quotas.example/', stsEndpoint: 'https://sts.example/' },
  )
  assert.equal(result.ok, true)
  assert.equal(result.action, 'report')
  assert.equal(result.filters.min_status, 'CRITICAL')
  assert.match(result.text, /最低风险=CRITICAL/)
  assert.equal(calls.length, 1)
})

test('executeAction runs a quota query through the shared service layer', async () => {
  const { fetchImpl, calls } = rpcFetch(({ body }) => {
    assert.equal(body.Action, 'ListProductQuotas')
    assert.equal(body.ProductCode, 'eip')
    return {
      TotalCount: 1,
      Quotas: [
        {
          ProductCode: 'eip',
          QuotaActionCode: 'q_eip',
          QuotaName: 'EIP 数量',
          QuotaDescription: '弹性公网 IP 数量上限',
          TotalQuota: 10,
          TotalUsage: 9,
          Dimensions: { regionId: 'cn-hangzhou' },
        },
      ],
    }
  })
  const result = await executeAction(
    { action: 'quotas', product_code: 'EIP', region: 'cn-hangzhou', limit: 3 },
    { env, fetchImpl, endpoint: 'https://quotas.example/', stsEndpoint: 'https://sts.example/' },
  )
  assert.equal(result.ok, true)
  assert.equal(result.product_code, 'eip')
  assert.equal(result.items[0].usage_percent, 90)
  assert.equal(result.items[0].status, 'WARN')
  assert.match(result.text, /阿里云配额 · eip · 通用配额/)
  assert.equal(result.warnings, undefined)
  assert.equal(calls.length, 1)
})

test('executeAction validates missing product codes and invalid limits', async () => {
  await assert.rejects(
    executeAction(
      { action: 'quotas', limit: 5 },
      { env, fetchImpl: async () => response({}), endpoint: 'https://quotas.example/' },
    ),
    (error) => error.code === 'INVALID_ARGUMENT' && /product_code/.test(error.message),
  )
  await assert.rejects(
    executeAction(
      { action: 'products', limit: 500 },
      { env, fetchImpl: async () => response({}), endpoint: 'https://quotas.example/' },
    ),
    (error) => error.code === 'INVALID_ARGUMENT',
  )
  await assert.rejects(
    executeAction(
      { action: 'report', min_status: 'SEVERE' },
      { env, fetchImpl: async () => response({}), endpoint: 'https://quotas.example/' },
    ),
    (error) => error.code === 'INVALID_ARGUMENT',
  )
})
