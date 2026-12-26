# 阿里云额度查询

[![test](https://github.com/h90-tech/dsh-aliyun-quota/actions/workflows/test.yml/badge.svg)](https://github.com/h90-tech/dsh-aliyun-quota/actions/workflows/test.yml)

输入框底部的「阿里云资产」入口只显示**卡券剩余额度**和**资金账户 → 资产信息**，直接通过阿里云费用与成本 BSS OpenAPI 查询，不需要打开浏览器。另附 `aliyun_quota` 工具和零依赖 CLI `aliyun-quota`，可单独查询阿里云配额中心的资源配额。

> 底部卡片与配额中心查询是两条独立数据路径：底部只查卡券余额与资金账户资产，不显示 ECS/VPC 等资源配额。

## 输入框底部「阿里云资产」

安装后，输入框下方统计条末尾会出现 **「阿里云资产」** 按钮。点开后只显示：

- **卡券剩余额度**：优惠券余额合计；以及代金券张数、面值合计；
- **资金账户 → 资产信息**：可用额度、现金余额、储值卡数量。

数据直接来自阿里云费用与成本 BSS OpenAPI（`business.aliyuncs.com`，版本 2017-12-14），不需要任何浏览器窗口：

- `QueryAccountBalance`：可用额度、现金余额；
- `QueryCashCoupons`（`EffectiveOrNot=true`）：有效代金券的余额合计、张数、面值合计；
- `QueryPrepaidCards`（`EffectiveOrNot=true`）：有效储值卡的余额合计、张数。

**卡券剩余额度 = 有效代金券余额 + 有效储值卡余额**。复用本机 aliyun CLI 登录（AK / StsToken / OAuth）或 `ALIBABA_CLOUD_*` 环境变量；OAuth 过期会在需要时自动刷新。面板打开时和点「刷新」时都会重新查询。浏览器只请求本机同源接口 `/aliyun-quota/api/assets`，不接触 AccessKey、STS 或 OAuth token。该入口只读，不会修改云资源或提交充值、提现等操作。

## 快速开始

DSH 中直接对助手说：

```text
看下我的阿里云卡券余额和资金账户资产
查一下我的 ECS 配额，哪些快用完了
看下杭州地域 EIP 的额度和剩余量
列出阿里云配额中心里网络类产品的代码
生成一下阿里云配额使用率报告，然后看看高风险项
```

工具会调用 `aliyun_quota`。也可以直接用 CLI：

```text
node bin/aliyun-quota.mjs whoami
node bin/aliyun-quota.mjs products --search 网络
node bin/aliyun-quota.mjs quotas ecs --region cn-hangzhou --limit 10
node bin/aliyun-quota.mjs quotas eip --min-usage 80
node bin/aliyun-quota.mjs overview
node bin/aliyun-quota.mjs report --min-status CRITICAL
node bin/aliyun-quota.mjs refresh-report
node bin/aliyun-quota.mjs quotas ecs --json
```

`npm link`（或在已链接的 bin 目录中）后可去掉 `node bin/...` 前缀，直接使用 `aliyun-quota`。

## 登录与凭据

无需在本插件里保存密钥，按以下顺序解析：

1. 显式传入 `--profile NAME` 或设置 `ALIYUN_QUOTA_PROFILE` / `ALIYUN_PROFILE` 时：读取阿里云 CLI 配置文件中的指定 profile。
2. 未指定 profile 且环境中存在 `ALIBABA_CLOUD_ACCESS_KEY_ID` 和 `ALIBABA_CLOUD_ACCESS_KEY_SECRET`（可选 `ALIBABA_CLOUD_SECURITY_TOKEN`）时：使用环境变量。
3. 否则读取 `~/.aliyun/config.json` 的 `current` profile（可用 `--config PATH` 或 `ALIYUN_QUOTA_CONFIG_FILE` 覆盖路径）。

阿里云 CLI 配置里支持的登录模式：AK、StsToken、OAuth。OAuth 模式会优先使用未过期的 STS 临时凭据；过期时按阿里云 CLI v3 的流程刷新 OAuth token、换取 STS，并原子写回配置文件。写回失败仍会在本次查询中使用新凭据，同时返回明确警告。若 refresh token 失效，重新执行：

```text
aliyun configure --mode OAuth --profile <你的 profile>
```

环境变量也兼容 `ALICLOUD_ACCESS_KEY` / `ALICLOUD_SECRET_KEY` 和 `ALIYUN_ACCESS_KEY_ID` / `ALIYUN_ACCESS_KEY_SECRET`。显式指定 profile 时不会混用环境变量里的 AK。若通过 `ALIBABA_CLOUD_*` 指定了 AccessKey 但 Secret 为空，会直接报错，不会悄悄退回其他凭据。

## 动作

| 动作 | 用途 | 常用参数 |
| --- | --- | --- |
| `products` | 查云产品代码和分类，支持按中文/英文名称搜索 | `keyword`、`limit` |
| `quotas` | 查某产品的通用配额、API 速率配额或权益配额 | `product_code`（必填）、`region`、`keyword`、`min_usage`、`category`、`limit`、`scan_limit` |
| `overview` | 读取配额使用率概览（使用中、≥80%、≥95%） | `category`（`CommonQuota` / `FlowControl`） |
| `report` | 读取使用率报告明细，可按产品、地域、关键词和最低风险筛选 | `product_code`、`region`、`keyword`、`min_usage`、`min_status`、`category` |
| `refresh_report` | 请求阿里云重新生成使用率报告 | 无 |
| `whoami` | 确认当前账号和登录来源（STS `GetCallerIdentity`，只读） | 无 |

默认类别是 `CommonQuota`（通用配额）。`min_usage` 为使用率百分比；`min_status` 为 `NORMAL`、`WARN` 或 `CRITICAL`，其中 `WARN` 是默认值，表示 ≥80%，`CRITICAL` 表示 ≥95%。`limit` 默认 20（产品列表默认 30）；`scan_limit` 默认 500，最大 2000。扫描达到上限或只显示前 N 条时，结果里 `truncated` / `scan_truncated` 会明确标出。

`quotas` 按使用率从高到低排序；使用率由本工具按 `已用 / 额度 × 100` 计算，数据字段保留两位小数、文本显示一位小数。`remaining = 额度 − 已用`。`report` 复用配额中心的 `Utilization` 与 `UtilizationStatus`。

## 只读边界

- 除 `refresh_report` / CLI 的 `refresh-report` 外，所有动作只调用只读接口。
- `refresh_report` 仅调用 `StartQuotaUtilizationReport` 请求配额中心异步生成使用率报告；它不会创建、修改或释放任何云资源，也不会申请提升配额。
- 报告生成是异步的；提交后稍后再查询 `overview` 或 `report`。配额中心有刷新频率限制，返回 `refresh_success: false` 时按其给出的 `next_refresh_time` 重试。
- 报告尚未生成时，`overview` 返回 `UNAVAILABLE` 并提示先运行 `refresh-report`；不会把缺失数据当成 0 或旧数据。
- 所有输出都不打印 AccessKey、OAuth token 或 STS token。

## 权限

建议给 RAM 用户 `AliyunQuotaReadOnlyAccess`；若还需要从工具触发报告生成，还要额外允许 `quotas:StartQuotaUtilizationReport`。批量查询/诊断时用到的 RAM 动作：

- `quotas:ListProducts`（部分元数据接口可能无需显式授权）
- `quotas:ListProductQuotas`
- `quotas:GetQuotaUtilizationOverview`
- `quotas:ListQuotaUtilizationReport`
- `quotas:StartQuotaUtilizationReport`（仅刷新报告需要）
- `sts:GetCallerIdentity`（仅 `whoami` 需要）

## DSH 安装与验证

GitHub 仓库：[h90-tech/dsh-aliyun-quota](https://github.com/h90-tech/dsh-aliyun-quota)。

这个 bundle 同时包含 Host 工具/接口和 Web Client 入口，包名 `dsh-aliyun-quota`。它提供输入框下方的「阿里云资产」快捷入口和一个 `aliyun_quota` 配额工具；安装后可在 DSH 插件页看到「阿里云额度查询」；无需额外 npm 依赖或 Python 环境。

```json
{
  "name": "dsh-aliyun-quota",
  "engines": { "dsh": "^0.3.0-rc.5" }
}
```

从 GitHub 获取时，先克隆本仓库，然后在 DSH 的 **Plugins → Add plugin** 里选择这个目录；也可以用 DSH 的本地插件安装入口加载它。仓库不包含任何阿里云密钥、登录 token 或个人账户快照；凭据只从本机的阿里云 CLI 配置或环境变量读取。

同一份代码也提供独立 CLI；可在本目录用 `node bin/aliyun-quota.mjs --help` 查看完整帮助。CLI 的 `--json` 输出适合脚本消费；出错时退出码为 1。

## 开发与测试

```text
npm run check
npm test
```

测试不需要访问阿里云账号：RPC 签名、分页/筛选/排序、输出格式、OAuth 刷新流程以及 BSS 余额/卡券/储值卡响应映射均用本地固定响应覆盖。实际账号联调通过 `whoami`、`quotas`、`overview`、`refresh-report` 以及 `QueryAccountBalance`、`QueryCashCoupons`、`QueryPrepaidCards` 验证。
