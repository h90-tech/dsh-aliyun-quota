export class QuotaToolError extends Error {
  constructor(message, details = {}) {
    super(message)
    this.name = 'QuotaToolError'
    this.code = details.code ?? ''
    this.hint = details.hint ?? ''
    this.status = details.status ?? 0
    this.action = details.action ?? ''
    this.requestId = details.requestId ?? ''
  }
}

export function publicError(error) {
  if (error instanceof QuotaToolError) {
    return {
      code: error.code || 'QUOTA_TOOL_ERROR',
      message: error.message,
      hint: error.hint || undefined,
      status: error.status || undefined,
      action: error.action || undefined,
      requestId: error.requestId || undefined,
    }
  }
  return {
    code: 'UNEXPECTED_ERROR',
    message: error instanceof Error ? error.message : String(error),
  }
}

export function errorText(error) {
  const info = publicError(error)
  const code = info.code ? ` [${info.code}]` : ''
  const requestId = info.requestId ? `（RequestId: ${info.requestId}）` : ''
  const lines = [`查询失败${code}：${info.message}${requestId}`]
  if (info.hint) lines.push(`提示：${info.hint}`)
  return lines.join('\n')
}
