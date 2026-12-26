#!/usr/bin/env node

import { errorText, publicError, QuotaToolError } from '../lib/errors.mjs'
import { executeAction, HELP_TEXT, VERSION } from '../lib/service.mjs'

const OPTION_NAMES = {
  profile: 'profile',
  config: 'configPath',
  search: 'keyword',
  keyword: 'keyword',
  region: 'region',
  'min-usage': 'min_usage',
  'usage-min': 'min_usage',
  'min-status': 'min_status',
  category: 'category',
  limit: 'limit',
  'scan-limit': 'scan_limit',
  product: 'product_code',
  'product-code': 'product_code',
  product_code: 'product_code',
}

function parseArgv(argv) {
  let command = ''
  const positionals = []
  const raw = {}
  let help = false
  let version = false

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (token === '-h' || token === '--help') {
      help = true
      continue
    }
    if (token === '--version' || token === '-v') {
      version = true
      continue
    }
    if (token === '--json') {
      raw.json = true
      continue
    }
    if (token.startsWith('--')) {
      const equals = token.indexOf('=')
      const name = token.slice(2, equals === -1 ? undefined : equals)
      const mapped = OPTION_NAMES[name]
      if (!mapped) {
        throw new QuotaToolError(`未知选项 --${name}。`, {
          code: 'INVALID_ARGUMENT',
          hint: '运行 aliyun-quota --help 查看可用选项。',
        })
      }
      let value
      if (equals !== -1) {
        value = token.slice(equals + 1)
      } else {
        value = argv[index + 1]
        if (value === undefined || value.startsWith('--')) {
          throw new QuotaToolError(`选项 --${name} 需要一个值。`, { code: 'INVALID_ARGUMENT' })
        }
        index += 1
      }
      raw[mapped] = value
      continue
    }
    if (token.startsWith('-')) {
      throw new QuotaToolError(`未知选项 ${token}。`, {
        code: 'INVALID_ARGUMENT',
        hint: '运行 aliyun-quota --help 查看可用选项。',
      })
    }
    if (!command) command = token.toLowerCase()
    else positionals.push(token)
  }

  return { command, positionals, options: raw, help, version }
}

function unexpectedPositionals(command, positionals) {
  if (positionals.length > 0) {
    throw new QuotaToolError(`命令 ${command} 不接受多余参数：${positionals.join(' ')}`, {
      code: 'INVALID_ARGUMENT',
    })
  }
}

async function main() {
  let parsed
  try {
    parsed = parseArgv(process.argv.slice(2))
  } catch (error) {
    if (process.argv.includes('--json')) {
      process.stdout.write(`${JSON.stringify({ ok: false, error: publicError(error) }, null, 2)}\n`)
    } else {
      process.stderr.write(`${errorText(error)}\n`)
    }
    process.exitCode = 1
    return
  }

  if (parsed.version && !parsed.command) {
    process.stdout.write(`aliyun-quota ${VERSION}\n`)
    return
  }
  if (parsed.help || !parsed.command || parsed.command === 'help') {
    process.stdout.write(HELP_TEXT)
    return
  }

  const options = parsed.options
  const positional = parsed.positionals
  let args
  switch (parsed.command) {
    case 'products':
      unexpectedPositionals(parsed.command, positional)
      args = {
        action: 'products',
        keyword: options.keyword,
        limit: options.limit,
      }
      break
    case 'quotas':
    case 'quota': {
      const product = options.product_code || positional.shift()
      unexpectedPositionals(parsed.command, positional)
      args = {
        action: 'quotas',
        product_code: product,
        region: options.region,
        keyword: options.keyword,
        min_usage: options.min_usage,
        category: options.category,
        limit: options.limit,
        scan_limit: options.scan_limit,
      }
      break
    }
    case 'overview':
      unexpectedPositionals(parsed.command, positional)
      args = { action: 'overview', category: options.category }
      break
    case 'report':
      unexpectedPositionals(parsed.command, positional)
      args = {
        action: 'report',
        product_code: options.product_code,
        region: options.region,
        keyword: options.keyword,
        min_usage: options.min_usage,
        min_status: options.min_status,
        category: options.category,
        limit: options.limit,
        scan_limit: options.scan_limit,
      }
      break
    case 'refresh-report':
    case 'refresh':
    case 'refresh_report':
      unexpectedPositionals(parsed.command, positional)
      args = { action: 'refresh_report' }
      break
    case 'whoami':
      unexpectedPositionals(parsed.command, positional)
      args = { action: 'whoami' }
      break
    default:
      throw new QuotaToolError(`未知命令：${parsed.command}。`, {
        code: 'INVALID_COMMAND',
        hint: '运行 aliyun-quota --help 查看可用命令。',
      })
  }

  const result = await executeAction(args, {
    profile: options.profile,
    configPath: options.configPath,
  })
  if (options.json) {
    const { text: _text, ...data } = result
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`)
  } else {
    process.stdout.write(`${result.text}\n`)
  }
}

main().catch((error) => {
  const wantsJson = process.argv.includes('--json')
  if (wantsJson) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: publicError(error) }, null, 2)}\n`)
  } else {
    process.stderr.write(`${errorText(error)}\n`)
  }
  process.exitCode = 1
})
