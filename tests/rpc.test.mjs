import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildSignedRpcParams,
  callRpc,
  encodeRpcBody,
  flattenParams,
  percentEncode,
} from '../lib/rpc.mjs'

const credential = {
  accessKeyId: 'test-ak',
  accessKeySecret: 'test-secret',
  securityToken: 'test-token',
}

test('percentEncode follows Alibaba Cloud POP encoding rules', () => {
  assert.equal(percentEncode("a b!'()*"), 'a%20b%21%27%28%29%2A')
  assert.equal(percentEncode('杭州/区域'), '%E6%9D%AD%E5%B7%9E%2F%E5%8C%BA%E5%9F%9F')
})

test('flattenParams handles repeated-list and nested parameters', () => {
  assert.deepEqual(
    flattenParams({
      MaxResults: 5,
      Empty: '',
      Statuses: ['WARN', 'CRITICAL'],
      Dimensions: [{ Key: 'regionId', Value: 'cn-hangzhou' }],
      Nested: { A: 'b' },
      Skip: null,
    }),
    {
      MaxResults: '5',
      'Statuses.1': 'WARN',
      'Statuses.2': 'CRITICAL',
      'Dimensions.1.Key': 'regionId',
      'Dimensions.1.Value': 'cn-hangzhou',
      'Nested.A': 'b',
    },
  )
})

test('RPC signing is deterministic for a fixed request', () => {
  const signed = buildSignedRpcParams({
    action: 'ListProducts',
    version: '2020-05-10',
    params: { MaxResults: 1 },
    credential,
    timestamp: '2020-01-01T00:00:00Z',
    nonce: 'fixed-nonce',
  })
  assert.equal(signed.Signature, 'GscOwZy04a/BUzqSREIv75OMiwc=')
  assert.equal(signed.SecurityToken, 'test-token')
  assert.equal(signed.SignatureMethod, 'HMAC-SHA1')
  assert.equal(signed.MaxResults, '1')
  assert.match(encodeRpcBody(signed), /Signature=GscOwZy04a%2FBUzqSREIv75OMiwc%3D/)

  const withoutToken = buildSignedRpcParams({
    action: 'ListProducts',
    version: '2020-05-10',
    params: { MaxResults: 1 },
    credential: { ...credential, securityToken: null },
    timestamp: '2020-01-01T00:00:00Z',
    nonce: 'fixed-nonce',
  })
  assert.notEqual(withoutToken.Signature, signed.Signature)
  assert.equal(withoutToken.SecurityToken, undefined)
})

test('callRpc posts signed form data and parses JSON', async () => {
  let seen
  const fakeFetch = async (url, init) => {
    seen = { url, init, body: Object.fromEntries(new URLSearchParams(init.body)) }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ProductInfo: [], RequestId: 'req-1' }),
    }
  }
  const result = await callRpc({
    action: 'ListProducts',
    version: '2020-05-10',
    params: { MaxResults: 2 },
    credential,
    endpoint: 'https://quotas.example/',
    fetchImpl: fakeFetch,
    maxRetries: 0,
  })
  assert.equal(result.RequestId, 'req-1')
  assert.equal(seen.url, 'https://quotas.example/')
  assert.equal(seen.init.method, 'POST')
  assert.equal(seen.init.headers['Content-Type'], 'application/x-www-form-urlencoded')
  assert.equal(seen.body.Action, 'ListProducts')
  assert.equal(seen.body.Version, '2020-05-10')
  assert.equal(seen.body.AccessKeyId, 'test-ak')
  assert.ok(seen.body.Signature)
})

test('BSS success responses with Code=Success and Success=true are accepted', async () => {
  const result = await callRpc({
    action: 'QueryCashCoupons',
    version: '2017-12-14',
    params: { EffectiveOrNot: true },
    credential,
    endpoint: 'https://business.example/',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ Success: true, Code: 'Success', Data: { CashCoupon: [] } }),
    }),
    maxRetries: 0,
  })
  assert.equal(result.Success, true)
  assert.match(result.Code, /Success/)
})

test('callRpc exposes structured API errors and permission hints', async () => {
  const fakeFetch = async () => ({
    ok: false,
    status: 403,
    text: async () =>
      JSON.stringify({
        Code: 'Forbidden.RAM',
        Message: 'User is not authorized to perform this operation.',
        RequestId: 'req-denied',
      }),
  })
  await assert.rejects(
    callRpc({
      action: 'ListProductQuotas',
      version: '2020-05-10',
      params: { ProductCode: 'ecs' },
      credential,
      endpoint: 'https://quotas.example/',
      fetchImpl: fakeFetch,
      maxRetries: 0,
    }),
    (error) => {
      assert.equal(error.name, 'QuotaToolError')
      assert.equal(error.code, 'Forbidden.RAM')
      assert.equal(error.status, 403)
      assert.equal(error.requestId, 'req-denied')
      assert.equal(error.action, 'ListProductQuotas')
      assert.match(error.hint, /quotas:ListProductQuotas/)
      assert.match(error.hint, /AliyunQuotaReadOnlyAccess/)
      assert.doesNotMatch(error.hint, /StartQuotaUtilizationReport/)
      return true
    },
  )
})

test('non-JSON 403 responses get an action-specific permission hint', async () => {
  await assert.rejects(
    callRpc({
      action: 'ListProducts',
      version: '2020-05-10',
      params: {},
      credential,
      endpoint: 'https://quotas.example/',
      fetchImpl: async () => ({ ok: false, status: 403, text: async () => '<html>forbidden</html>' }),
      maxRetries: 0,
    }),
    (error) => {
      assert.equal(error.code, 'HTTP_403')
      assert.match(error.hint, /quotas:ListProducts/)
      assert.doesNotMatch(error.hint, /StartQuotaUtilizationReport/)
      return true
    },
  )
})
