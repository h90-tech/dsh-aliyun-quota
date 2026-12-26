import { errorText, publicError } from './lib/errors.mjs'
import { ASSETS_PATH, createAssetsHandler } from './lib/billing-assets.mjs'
import { executeAction } from './lib/service.mjs'
import { createSummaryHandler, SUMMARY_PATH } from './lib/web-summary.mjs'

export const name = 'dsh-aliyun-quota'
export const inject = ['tools']

const parameters = {
  type: 'object',
  additionalProperties: false,
  properties: {
    action: {
      type: 'string',
      enum: ['products', 'quotas', 'overview', 'report', 'refresh_report', 'whoami'],
      description:
        'products=查云产品代码；quotas=查某产品的配额额度/用量/剩余；overview=使用率概览；report=高风险/使用率报告；refresh_report=触发配额中心重新生成报表；whoami=查当前账号身份。',
    },
    product_code: {
      type: 'string',
      description: '云产品代码，如 ecs、vpc、eip、slb、oss、disk；quotas 动作必填，report 可选。先用 products 搜代码。',
    },
    region: {
      type: 'string',
      description: '地域 ID，如 cn-hangzhou、cn-beijing；不传则不限地域。',
    },
    keyword: {
      type: 'string',
      description: '按配额名称、ID、说明或地域搜索；products 动作按产品代码/名称搜索。',
    },
    min_usage: {
      type: 'number',
      minimum: 0,
      maximum: 1000,
      description: '只返回使用率不低于此百分比的配额，如 80；不传则不过滤。',
    },
    min_status: {
      type: 'string',
      enum: ['NORMAL', 'WARN', 'CRITICAL'],
      description: 'report 动作的最低风险级别：NORMAL=全部，WARN=≥80%（默认），CRITICAL=≥95%。',
    },
    category: {
      type: 'string',
      enum: ['CommonQuota', 'FlowControl', 'WhiteListLabel'],
      description: '配额类别：CommonQuota=通用配额（默认），FlowControl=API 速率配额，WhiteListLabel=权益配额；概览和报告仅支持前两类。',
    },
    limit: {
      type: 'integer',
      minimum: 1,
      maximum: 200,
      description: '最多显示的条数；quotas/report 默认 20（最多 100），products 默认 30（最多 200）。',
    },
    scan_limit: {
      type: 'integer',
      minimum: 1,
      maximum: 2000,
      description: '最多向阿里云拉取的配额记录数，默认 500；结果可能被截断时会明确提示。不能小于 limit。',
    },
    profile: {
      type: 'string',
      description: '可选：使用本机 ~/.aliyun/config.json 中的指定 profile；默认按环境变量、再按当前 profile 解析凭据。',
    },
  },
  required: ['action'],
}

const output = {
  schema: {
    type: 'object',
    additionalProperties: true,
    properties: {
      ok: { type: 'boolean' },
      action: { type: 'string' },
      text: { type: 'string' },
      warnings: { type: 'array', items: { type: 'string' } },
    },
    required: ['ok', 'text'],
  },
  render: (_args, value) => [
    { type: 'text', text: typeof value?.text === 'string' ? value.text : JSON.stringify(value) },
  ],
}

const TOOL_DESCRIPTION = [
  '查询阿里云配额中心的资源配额：列出产品和配额，查看额度、已用量、剩余量、使用率与风险，并读取配额使用率概览或报告。',
  '所有查询只读；refresh_report 只触发阿里云重新生成使用率报表，不修改任何云资源配额。',
  '不查询账户余额、账单或免费 Token 额度。通常先 products 找 product_code，再 quotas；需要判断整体风险用 overview/report。',
  '使用本机阿里云 CLI 登录（AK、StsToken 或 OAuth）或 ALIBABA_CLOUD_* 环境变量；OAuth 过期会在需要时自动刷新。',
].join('')

export function apply(ctx) {
  ctx.effect(() =>
    ctx.tools.register({
      name: 'aliyun_quota',
      description: TOOL_DESCRIPTION,
      parameters,
      output,
      async execute(args) {
        try {
          const result = await executeAction(args)
          return JSON.parse(JSON.stringify(result))
        } catch (error) {
          return {
            ok: false,
            action: typeof args?.action === 'string' ? args.action : null,
            error: publicError(error),
            text: errorText(error),
          }
        }
      },
    }),
  )
  ctx.inject(['webServer'], (webCtx) => {
    const webServer = webCtx.get('webServer')
    if (!webServer) return
    webCtx.effect(() =>
      webServer.register({
        kind: 'exact',
        path: SUMMARY_PATH,
        auth: 'required',
        handler: createSummaryHandler(),
      }),
    )
    webCtx.effect(() =>
      webServer.register({
        kind: 'exact',
        path: ASSETS_PATH,
        auth: 'required',
        handler: createAssetsHandler(),
      }),
    )
  })
}
