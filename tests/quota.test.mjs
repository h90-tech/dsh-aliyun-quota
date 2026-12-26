import assert from 'node:assert/strict'
import test from 'node:test'

import {
  deriveUsageStatus,
  normalizeProduct,
  normalizeQuota,
  QuotaClient,
} from '../lib/quota.mjs'

const credential = {
  accessKeyId: 'ak',
  accessKeySecret: 'sk',
  securityToken: null,
  source: 'unit-test',
}

function response(payload) {
  return { ok: true, status: 200, text: async () => JSON.stringify(payload) }
}

function makeClient(handler, stsHandler = handler) {
  const calls = []
  const fetchImpl = async (url, init) => {
    const body = Object.fromEntries(new URLSearchParams(init.body))
    const call = { url, body }
    calls.push(call)
    return response(url.includes('sts.example') ? await stsHandler(call) : await handler(call))
  }
  return {
    calls,
    client: new QuotaClient({
      credential,
      fetchImpl,
      endpoint: 'https://quotas.example/',
      stsEndpoint: 'https://sts.example/',
    }),
  }
}

test('normalizeQuota computes remaining quota, percentage, and risk', () => {
  const quota = normalizeQuota({
    ProductCode: 'ecs',
    QuotaActionCode: 'q_security-groups',
    QuotaName: '安全组数量',
    QuotaDescription: '每个地域可拥有的安全组数量',
    QuotaUnit: 'AMOUNT',
    TotalQuota: '200',
    TotalUsage: 190,
    Dimensions: { regionId: 'cn-hangzhou' },
    Adjustable: true,
    QuotaCategory: 'CommonQuota',
  })
  assert.equal(quota.usage, 190)
  assert.equal(quota.quota, 200)
  assert.equal(quota.remaining, 10)
  assert.equal(quota.usage_percent, 95)
  assert.equal(quota.status, 'CRITICAL')
  assert.equal(quota.region, 'cn-hangzhou')
  assert.equal(quota.adjustable, true)

  const zero = normalizeQuota({ TotalQuota: 0, TotalUsage: 0 })
  assert.equal(zero.usage_percent, null)
  assert.equal(zero.remaining, 0)
  assert.equal(zero.status, 'UNKNOWN')

  const over = normalizeQuota({ TotalQuota: 10, TotalUsage: 12 })
  assert.equal(over.usage_percent, 120)
  assert.equal(over.remaining, -2)
  assert.equal(over.status, 'CRITICAL')

  const reportRow = normalizeQuota({
    TotalQuota: 100,
    TotalUsage: 90,
    Utilization: 85,
    UtilizationStatus: 'WARN',
  })
  assert.equal(reportRow.usage_percent, 85)
  assert.equal(reportRow.status, 'WARN')
  assert.equal(deriveUsageStatus(79.99), 'NORMAL')
  assert.equal(deriveUsageStatus(80), 'WARN')
  assert.equal(deriveUsageStatus(95), 'CRITICAL')
  assert.equal(deriveUsageStatus(null), 'UNKNOWN')
})

test('normalizeProduct exposes display names and supported quota categories', () => {
  assert.deepEqual(
    normalizeProduct({
      ProductCode: 'ecs',
      ProductName: '云服务器 ECS',
      ProductNameEn: 'Elastic Compute Service',
      SecondCategoryName: '弹性计算',
      SecondCategoryNameEn: 'Elastic Compute',
      CommonQuotaSupport: 'support',
      FlowControlSupport: 'support',
      WhiteListLabelQuotaSupport: 'unsupport',
    }),
    {
      product_code: 'ecs',
      product_name: '云服务器 ECS',
      product_name_en: 'Elastic Compute Service',
      category: '弹性计算',
      category_en: 'Elastic Compute',
      supports_common: true,
      supports_flow_control: true,
      supports_whitelist: false,
    },
  )
})

test('listQuotas paginates, sorts by usage, and reports truncation', async () => {
  const pages = {
    '': {
      Quotas: [
        {
          ProductCode: 'ecs',
          QuotaActionCode: 'q_low',
          QuotaName: '低用量',
          TotalQuota: 100,
          TotalUsage: 10,
          Dimensions: { regionId: 'cn-hangzhou' },
        },
        {
          ProductCode: 'ecs',
          QuotaActionCode: 'q_high',
          QuotaName: '高用量',
          TotalQuota: 100,
          TotalUsage: 90,
          Dimensions: { regionId: 'cn-hangzhou' },
        },
      ],
      NextToken: 'next-page',
      TotalCount: 3,
    },
    'next-page': {
      Quotas: [
        {
          ProductCode: 'ecs',
          QuotaActionCode: 'q_mid',
          QuotaName: '中用量',
          TotalQuota: 100,
          TotalUsage: 50,
          Dimensions: { regionId: 'cn-beijing' },
        },
      ],
      TotalCount: 3,
    },
  }
  const { client, calls } = makeClient(({ body }) => pages[body.NextToken ?? ''])
  const result = await client.listQuotas({ productCode: 'ecs', limit: 2, scanLimit: 10 })
  assert.equal(result.total_count, 3)
  assert.equal(result.scanned, 3)
  assert.equal(result.matched, 3)
  assert.equal(result.pages, 2)
  assert.equal(result.items.length, 2)
  assert.deepEqual(
    result.items.map((item) => item.quota_action_code),
    ['q_high', 'q_mid'],
  )
  assert.equal(result.items[0].usage_percent, 90)
  assert.equal(result.truncated, true)
  assert.equal(result.scan_truncated, false)
  assert.deepEqual(result.status_counts, { NORMAL: 2, WARN: 1, CRITICAL: 0, UNKNOWN: 0 })
  assert.equal(calls[0].body.Action, 'ListProductQuotas')
  assert.equal(calls[0].body.QuotaCategory, 'CommonQuota')
  assert.equal(calls[1].body.NextToken, 'next-page')

  const limited = await client.listQuotas({ productCode: 'ecs', limit: 2, scanLimit: 2 })
  assert.equal(limited.scanned, 2)
  assert.equal(limited.scan_truncated, true)
  assert.equal(limited.scan_truncated_reason, 'scan_limit')
  assert.equal(limited.truncated, true)
})

test('listQuotas filters by region, keyword, and minimum usage', async () => {
  const { client } = makeClient(() => ({
    Quotas: [
      {
        ProductCode: 'vpc',
        QuotaActionCode: 'q_vswitch',
        QuotaName: '交换机数量',
        QuotaDescription: '单个 VPC 下的交换机数量',
        TotalQuota: 20,
        TotalUsage: 19,
        Dimensions: { regionId: 'cn-hangzhou' },
      },
      {
        ProductCode: 'vpc',
        QuotaActionCode: 'q_nat',
        QuotaName: 'NAT 网关数量',
        TotalQuota: 10,
        TotalUsage: 2,
        Dimensions: { regionId: 'cn-hangzhou' },
      },
      {
        ProductCode: 'vpc',
        QuotaActionCode: 'q_vswitch',
        QuotaName: '交换机数量',
        TotalQuota: 20,
        TotalUsage: 19,
        Dimensions: { regionId: 'cn-beijing' },
      },
    ],
    TotalCount: 3,
  }))
  const result = await client.listQuotas({
    productCode: 'vpc',
    region: 'cn-hangzhou',
    keyword: '交换机',
    minUsage: 80,
    limit: 10,
    scanLimit: 50,
  })
  assert.equal(result.matched, 1)
  assert.equal(result.items[0].quota_action_code, 'q_vswitch')
  assert.equal(result.items[0].usage_percent, 95)
  assert.equal(result.truncated, false)
  assert.equal(result.filters.region, 'cn-hangzhou')
  assert.equal(result.filters.keyword, '交换机')
  assert.equal(result.filters.min_usage, 80)

  const keyNameOnly = await client.listQuotas({
    productCode: 'vpc',
    keyword: 'name',
    limit: 10,
    scanLimit: 50,
  })
  assert.equal(keyNameOnly.matched, 0)
})

test('listProducts fetches all pages and searches localized names', async () => {
  const pages = {
    '': {
      ProductInfo: [
        {
          ProductCode: 'ecs',
          ProductName: '云服务器 ECS',
          SecondCategoryName: '弹性计算',
          CommonQuotaSupport: 'support',
        },
      ],
      NextToken: 'p2',
      TotalCount: 2,
    },
    p2: {
      ProductInfo: [
        {
          ProductCode: 'vpc',
          ProductName: '专有网络VPC',
          SecondCategoryName: '网络',
          CommonQuotaSupport: 'support',
        },
      ],
      TotalCount: 2,
    },
  }
  const { client, calls } = makeClient(({ body }) => pages[body.NextToken ?? ''])
  const result = await client.listProducts({ search: '网络', limit: 5 })
  assert.equal(result.total, 2)
  assert.equal(result.matched, 1)
  assert.equal(result.items[0].product_code, 'vpc')
  assert.equal(result.items[0].supports_common, true)
  assert.equal(calls.length, 2)

  const keyNameOnly = await client.listProducts({ search: 'product', limit: 5 })
  assert.equal(keyNameOnly.matched, 0)
})

test('overview normalizes counts and keeps a generating historical report', async () => {
  const { client } = makeClient(({ body }) => {
    assert.equal(body.Action, 'GetQuotaUtilizationOverview')
    return {
      Success: true,
      Status: 'GENERATING',
      GeneratedAt: '2026-12-26T03:15:03Z',
      Message: 'The latest report is being generated.',
      QuotaOverview: {
        InUse: { Total: 2, Adjustable: 1, AdjustableRatio: 50 },
        Over80Percent: { Total: 1, Adjustable: 0, AdjustableRatio: 0 },
        Over95Percent: { Total: 0, Adjustable: 0, AdjustableRatio: 0 },
      },
    }
  })
  const result = await client.overview({ category: 'CommonQuota' })
  assert.equal(result.available, true)
  assert.equal(result.status, 'GENERATING')
  assert.equal(result.in_use.total, 2)
  assert.equal(result.over_80_percent.total, 1)
  assert.equal(result.over_95_percent.total, 0)
  assert.equal(result.generated_at, '2026-12-26T03:15:03Z')
  assert.equal(result.is_historical, true)
})

test('overview reports unavailable without inventing zero counts', async () => {
  const { client } = makeClient(() => ({
    Success: true,
    Status: 'UNAVAILABLE',
    Message: 'No quota utilization data is available.',
  }))
  const result = await client.overview()
  assert.equal(result.available, false)
  assert.equal(result.status, 'UNAVAILABLE')
})

test('report sends repeated status filters and normalizes rows', async () => {
  const { client, calls } = makeClient(({ body }) => {
    assert.equal(body.Action, 'ListQuotaUtilizationReport')
    assert.equal(body['UtilizationStatuses.1'], 'WARN')
    assert.equal(body['UtilizationStatuses.2'], 'CRITICAL')
    return {
      Success: true,
      Status: 'AVAILABLE',
      GeneratedAt: '2026-12-26T03:15:03Z',
      TotalCount: 1,
      Quotas: [
        {
          ProductCode: 'eip',
          QuotaActionCode: 'q_eip',
          QuotaName: 'EIP 数量',
          TotalQuota: 10,
          TotalUsage: 9,
          Utilization: 90,
          UtilizationStatus: 'WARN',
          Dimensions: { regionId: 'cn-hangzhou' },
        },
      ],
    }
  })
  const result = await client.report({
    category: 'CommonQuota',
    statuses: ['WARN', 'CRITICAL'],
    limit: 5,
    scanLimit: 100,
  })
  assert.equal(result.available, true)
  assert.equal(result.status, 'AVAILABLE')
  assert.equal(result.matched, 1)
  assert.equal(result.items[0].usage_percent, 90)
  assert.equal(result.items[0].status, 'WARN')
  assert.equal(calls[0].body.QuotaCategory, 'CommonQuota')
})

test('startReport and whoAmI use the expected actions and endpoints', async () => {
  const { client, calls } = makeClient(
    ({ body }) => {
      assert.equal(body.Action, 'StartQuotaUtilizationReport')
      return {
        Success: true,
        RefreshSuccess: true,
        Message: 'Report generation started.',
      }
    },
    ({ body, url }) => {
      assert.match(url, /sts\.example/)
      assert.equal(body.Action, 'GetCallerIdentity')
      assert.equal(body.Version, '2015-04-01')
      return {
        AccountId: '1234567890',
        IdentityType: 'RAMUser',
        PrincipalId: 'p-1',
        UserId: 'u-1',
        Arn: 'acs:ram::1234567890:user/demo',
      }
    },
  )
  const started = await client.startReport()
  assert.equal(started.action, 'refresh_report')
  assert.equal(started.refresh_success, true)
  const identity = await client.whoAmI()
  assert.equal(identity.account_id, '1234567890')
  assert.equal(identity.identity_type, 'RAMUser')
  assert.equal(identity.credential_source, 'unit-test')
  assert.equal(calls.length, 2)
})
