import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ASSETS_PATH,
  createAssetsHandler,
  fetchBillingAssets,
} from '../lib/billing-assets.mjs'

const credential = { accessKeyId: 'ak', accessKeySecret: 'sk', securityToken: null }

function fakeResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(payload),
  }
}

test('headless asset lookup maps balance, coupon, and prepaid card APIS', async () => {
  const actions = []
  const fetchImpl = async (url, init) => {
    const body = Object.fromEntries(new URLSearchParams(init.body))
    actions.push(body.Action)
    if (body.Action === 'QueryAccountBalance') {
      return fakeResponse(200, {
        Success: true,
        Code: '200',
        Data: {
          AvailableAmount: '12.34',
          AvailableCashAmount: '10.00',
          CreditAmount: '0.50',
          Currency: 'CNY',
        },
      })
    }
    if (body.Action === 'QueryCashCoupons') {
      return fakeResponse(200, {
        Success: true,
        Code: 'Success',
        Data: {
          CashCoupon: [
            { Balance: '100.50', NominalValue: '100', Status: 'Available' },
            { Balance: '2.25', NominalValue: '5', Status: 'Available' },
          ],
        },
      })
    }
    if (body.Action === 'QueryPrepaidCards') {
      return fakeResponse(200, {
        Success: true,
        Code: 'Success',
        Data: { PrepaidCard: [{ Balance: '50.00', NominalValue: '100' }] },
      })
    }
    throw new Error(`unexpected action ${body.Action}`)
  }

  const result = await fetchBillingAssets({
    credential,
    fetchImpl,
    endpoint: 'https://business.example/',
    now: () => new Date('2026-12-26T04:30:00.000Z'),
  })
  assert.equal(result.ok, true)
  assert.equal(result.fetched_at, '2026-12-26T04:30:00.000Z')
  assert.equal(result.assets.cards.total_balance, 152.75)
  assert.equal(result.assets.cards.coupon_balance, 102.75)
  assert.equal(result.assets.cards.coupon_face_total, 105)
  assert.equal(result.assets.cards.coupon_count, 2)
  assert.equal(result.assets.cards.prepaid_balance, 50)
  assert.equal(result.assets.cards.prepaid_count, 1)
  assert.equal(result.assets.funds.available_limit, 12.34)
  assert.equal(result.assets.funds.cash_balance, 10)
  assert.equal(result.assets.funds.stored_card_count, 1)
  assert.equal(result.assets.funds.currency, 'CNY')
  assert.deepEqual(actions.sort(), [
    'QueryAccountBalance',
    'QueryCashCoupons',
    'QueryPrepaidCards',
  ])
})

test('headless asset lookup surfaces BSS permission errors', async () => {
  const fetchImpl = async () =>
    fakeResponse(200, {
      Success: false,
      Code: 'NotAuthorized',
      Message: 'no permission',
      RequestId: 'req-1',
    })
  await assert.rejects(
    fetchBillingAssets({
      credential,
      fetchImpl,
      endpoint: 'https://business.example/',
    }),
    (error) => {
      assert.equal(error.code, 'NotAuthorized')
      assert.match(error.message, /no permission/)
      assert.equal(error.requestId, 'req-1')
      return true
    },
  )
})

test('assets endpoint returns API data and rejects non-GET methods', async () => {
  const payload = {
    ok: true,
    action: 'assets',
    fetched_at: '2026-12-26T04:30:00.000Z',
    assets: { cards: { total_balance: 1 }, funds: { cash_balance: 0 } },
  }
  const handler = createAssetsHandler({ fetchAssets: async () => payload })
  function res() {
    let body = ''
    return {
      statusCode: 0,
      headers: {},
      setHeader(k, v) {
        this.headers[k.toLowerCase()] = v
      },
      end(chunk = '') {
        body += chunk
      },
      json() {
        return JSON.parse(body)
      },
    }
  }
  let response = res()
  await handler({ method: 'POST', url: ASSETS_PATH }, response)
  assert.equal(response.statusCode, 405)

  response = res()
  await handler({ method: 'GET', url: ASSETS_PATH }, response)
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), payload)
  assert.equal(response.headers['cache-control'], 'no-store')
})
