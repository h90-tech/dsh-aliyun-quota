import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('bundle declares the web client beside the host plugin', async () => {
  const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
  assert.equal(manifest.exports['./client'], './client.js')
  assert.ok(manifest.files.includes('client.js'))
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.equal(manifest.dsh.client.immediately, true)
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-conversation'))
})

test('client registers the composer dock entry and uses only the theme-aware UI surface', async () => {
  const client = await readFile(path.join(root, 'client.js'), 'utf8')
  assert.match(client, /id:\s*'dsh-aliyun-quota'/)
  assert.match(client, /conversation\.composer\.dock/)
  assert.match(client, /\/aliyun-quota\/api\/assets/)
  assert.match(client, /卡券剩余额度/)
  assert.match(client, /资金账户/)
  assert.match(client, /createPortal\(panel, document\.body\)/)
  assert.doesNotMatch(client, /require\(['"]@deepseek-ai\//)
  assert.doesNotMatch(client, /document\.body\.append/)
})
