import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listProviders, resolveProvider } from '../tools/ai-providers.mjs'

test('providers bind stored keys to their configured endpoint and reject reflected keys', async () => {
  const home = await mkdtemp(join(tmpdir(), 'forma-provider-test-'))
  const previous = process.env.HOME
  const envKeys = Object.keys(process.env).filter(
    (key) =>
      key.startsWith('FORMA_') ||
      ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'DEEPSEEK_API_KEY'].includes(key),
  )
  const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]))
  for (const key of envKeys) delete process.env[key]
  process.env.HOME = home
  const seen: { auth?: string; body: any }[] = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    seen.push({ auth: req.headers.authorization, body: JSON.parse(body) })
    const reply = seen.length === 3 ? { title: 'private-key' } : { title: 'room' }
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(reply) } }],
        usage: { prompt_tokens: 12, completion_tokens: 9 },
      }),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = `http://127.0.0.1:${address.port}`
  try {
    const presets = await listProviders()
    for (const [id, baseUrl, model] of [
      ['codex', 'https://api.openai.com/v1', 'gpt-6-sol'],
      ['neon', 'https://generativelanguage.googleapis.com/v1beta/openai', 'gemini-2.5-pro'],
      ['ds', 'https://api.deepseek.com/v1', 'deepseek-chat'],
      ['local', 'http://127.0.0.1:11434/v1', 'qwen4:35b'],
    ]) {
      const preset = presets.find((p) => p.id === id)
      assert.equal(preset?.baseUrl, baseUrl)
      assert.equal(preset?.model, model)
      assert.equal((await resolveProvider(id)).model, model)
    }
    await mkdir(join(home, '.forma'))
    await writeFile(
      join(home, '.forma/models.json'),
      JSON.stringify({ providers: { codex: { baseUrl: `${base}/v1`, apiKey: 'private-key' } } }),
    )
    const providers = await listProviders()
    assert.equal(providers.find((p) => p.id === 'codex')?.hasKey, true)
    assert.ok(!JSON.stringify(providers).includes('private-key'))
    const usage: unknown[] = []
    const provider = await resolveProvider('codex')
    assert.deepEqual(
      await provider.plan('room', {
        instruction: 'JSON',
        maxTokens: 12000,
        usage: (u) => usage.push(u),
      }),
      { title: 'room' },
    )
    assert.equal(seen[0].auth, 'Bearer private-key')
    assert.equal(seen[0].body.max_completion_tokens, 12000)
    assert.equal(seen[0].body.temperature, undefined)
    assert.deepEqual(usage, [{ input: 12, output: 9 }])
    const moved = await resolveProvider('codex', { baseUrl: `${base}/other` })
    await moved.plan('room')
    assert.equal(seen[1].auth, undefined)
    await assert.rejects(provider.plan('room'), /密钥/)
    await assert.rejects(resolveProvider('codex', { model: 'private-key' }), /模型名称/)
    process.env.FORMA_CODEX_BASE_URL = `${base}/env`
    const envMoved = await resolveProvider('codex')
    await envMoved.plan('room')
    assert.equal(seen[3].auth, undefined)
    delete process.env.FORMA_CODEX_BASE_URL
    process.env.OPENAI_API_KEY = 'official-secret'
    await writeFile(
      join(home, '.forma/models.json'),
      JSON.stringify({ providers: { codex: { baseUrl: `${base}/custom` } } }),
    )
    const custom = await resolveProvider('codex')
    await custom.plan('room')
    assert.equal(seen[4].auth, undefined)
    await assert.rejects(resolveProvider('codex', { baseUrl: 'http://example.com/v1' }), /HTTPS/)
    await assert.rejects(resolveProvider('codex', { command: 'bad' } as never), /配置/)
    const apple = await resolveProvider('apple')
    await assert.rejects(apple.plan('room'), /不支持/)
  } finally {
    if (previous === undefined) delete process.env.HOME
    else process.env.HOME = previous
    for (const key of Object.keys(process.env)) {
      if (
        key.startsWith('FORMA_') ||
        ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'DEEPSEEK_API_KEY'].includes(key)
      )
        delete process.env[key]
    }
    Object.assign(process.env, savedEnv)
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(home, { recursive: true, force: true })
  }
})

test('Codex CLI uses isolated stdin, ephemeral mode and supports cancellation', async () => {
  const home = await mkdtemp(join(tmpdir(), 'forma-cli-test-'))
  const previous = process.env.HOME
  process.env.HOME = home
  try {
    await mkdir(join(home, '.local/bin'), { recursive: true })
    await writeFile(
      join(home, '.local/bin/codex'),
      `#!/usr/bin/env node\nlet input='';process.stdin.on('data',c=>input+=c);process.stdin.on('end',()=>{if(input.includes('WAIT'))return setTimeout(()=>{},10000);let b=Buffer.from(JSON.stringify({args:process.argv.slice(2),cwd:process.cwd(),input, label:'中文'})); let i=b.indexOf(Buffer.from('中文'))+1; process.stdout.write(b.subarray(0,i));setTimeout(()=>process.stdout.end(b.subarray(i)),10)})\n`,
      { mode: 0o755 },
    )
    const provider = await resolveProvider('codex', { mode: 'cli', timeoutMs: 3000 })
    const result = (await provider.plan('hello', { instruction: 'JSON' })) as {
      args: string[]
      cwd: string
      input: string
      label: string
    }
    assert.ok(result.args.includes('--ephemeral'))
    assert.ok(result.args.includes('--ignore-user-config'))
    assert.ok(result.args.includes('read-only'))
    assert.notEqual(result.cwd, process.cwd())
    assert.ok(result.input.includes('hello'))
    assert.equal(result.label, '中文')
    const short = await resolveProvider('codex', { mode: 'cli', timeoutMs: 100 })
    await assert.rejects(short.plan('WAIT'), /超时/)
  } finally {
    if (previous === undefined) delete process.env.HOME
    else process.env.HOME = previous
    await rm(home, { recursive: true, force: true })
  }
})
