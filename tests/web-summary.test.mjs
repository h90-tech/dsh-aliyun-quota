import assert from 'node:assert/strict'
import test from 'node:test'

import { createSummaryHandler, SUMMARY_PATH } from '../lib/web-summary.mjs'

function fakeResponse() {
  let body = ''
  return {
    statusCode: 0,
    headers: {},
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value
    },
    end(chunk = '') {
      body += String(chunk)
    },
    json() {
      return JSON.parse(body)
    },
  }
}

function request(method, url) {
  return { method, url }
}

test('summary handler exposes the composer data route path', () => {
  assert.equal(SUMMARY_PATH, '/aliyun-quota/api/summary')
})

test('summary handler validates method, product, and limit before querying', async () => {
  let called = false
  const handler = createSummaryHandler({
    executeAction: async () => {
      called = true
      throw new Error('should not query')
    },
  })

  let res = fakeResponse()
  await handler(request('POST', SUMMARY_PATH), res)
  assert.equal(res.statusCode, 405)
  assert.equal(res.headers.allow, 'GET')

  res = fakeResponse()
  await handler(request('GET', `${SUMMARY_PATH}?product=../bad`), res)
  assert.equal(res.statusCode, 400)

  res = fakeResponse()
  await handler(request('GET', `${SUMMARY_PATH}?limit=50`), res)
  assert.equal(res.statusCode, 400)
  assert.equal(called, false)
})

test('summary handler combines overview and quota data without text fields', async () => {
  const calls = []
  const handler = createSummaryHandler({
    now: () => new Date('2026-12-26T03:15:03.000Z'),
    executeAction: async (args) => {
      calls.push(args)
      if (args.action === 'overview') {
        return {
          ok: true,
          action: 'overview',
          available: true,
          text: 'overview text',
          in_use: { total: 1, adjustable: 1, adjustable_ratio: 100 },
        }
      }
      return {
        ok: true,
        action: 'quotas',
        product_code: args.product_code,
        text: 'quotas text',
        matched: 2,
        status_counts: { NORMAL: 1, WARN: 1, CRITICAL: 0, UNKNOWN: 0 },
        items: [{ quota_name: '交换机数量', status: 'WARN' }],
      }
    },
  })
  const res = fakeResponse()
  await handler(request('GET', `${SUMMARY_PATH}?product=VPC&limit=4`), res)
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(res.headers['cache-control'], 'no-store')
  const body = res.json()
  assert.equal(body.ok, true)
  assert.equal(body.product_code, 'vpc')
  assert.equal(body.fetched_at, '2026-12-26T03:15:03.000Z')
  assert.equal(body.overview.text, undefined)
  assert.equal(body.quotas.text, undefined)
  assert.equal(body.quotas.status_counts.WARN, 1)
  assert.deepEqual(calls, [
    { action: 'overview', category: 'CommonQuota' },
    { action: 'quotas', product_code: 'vpc', category: 'CommonQuota', limit: 4, scan_limit: 200 },
  ])
})

test('summary handler keeps quotas when only the overview fails', async () => {
  const handler = createSummaryHandler({
    executeAction: async (args) => {
      if (args.action === 'overview') {
        const error = new Error('overview denied')
        error.code = 'Forbidden.RAM'
        error.hint = 'grant read access'
        throw error
      }
      return { ok: true, action: 'quotas', text: 'x', matched: 0, items: [] }
    },
  })
  const res = fakeResponse()
  await handler(request('GET', SUMMARY_PATH), res)
  const body = res.json()
  assert.equal(body.ok, true)
  assert.equal(body.overview, null)
  assert.equal(body.overview_error.message, 'overview denied')
  assert.equal(body.overview_error.code, 'UNEXPECTED_ERROR')
  assert.equal(body.quotas.matched, 0)
  assert.equal(body.error, undefined)
})

test('summary handler reports an error only when both sources fail', async () => {
  const handler = createSummaryHandler({
    executeAction: async (args) => {
      const error = new Error(`${args.action} unavailable`)
      error.code = 'NETWORK_ERROR'
      throw error
    },
  })
  const res = fakeResponse()
  await handler(request('GET', `${SUMMARY_PATH}?product=ecs&limit=6`), res)
  const body = res.json()
  assert.equal(res.statusCode, 200)
  assert.equal(body.ok, false)
  assert.equal(body.overview, null)
  assert.equal(body.quotas, null)
  assert.match(body.error.message, /unavailable/)
})
