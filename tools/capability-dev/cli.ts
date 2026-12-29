import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { parseArgs } from 'node:util'
import { developmentTaskSchema } from './contract'
import { demoProjection, demoReplay, demoTask, totalSource } from './fixtures'
import { capabilityDevMiddleware } from './middleware'
import { createCapabilityDevService, type Generator } from './service'
import { reverifyPackage } from './verifier'

const usage = `node --import tsx tools/capability-dev/cli.ts
  example projection|task|source
  demo [--out package.json]
  run projection.json [--task brief.json --source run.json] [--out package.json]
  run projection.json --task brief.json --provider ID --model NAME --allow-real-model
  verify package.json [--task brief.json]
  serve [--port 0] [--task brief.json --source run.json]`

async function json(path: string) {
  const text = await readFile(path, 'utf8')
  try {
    return JSON.parse(text)
  } catch {
    throw Error('Invalid JSON file')
  }
}

async function main() {
  const {
    positionals: [cmd, file, extra],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: {
      task: { type: 'string' },
      source: { type: 'string' },
      out: { type: 'string' },
      port: { type: 'string' },
      provider: { type: 'string' },
      model: { type: 'string' },
      'allow-real-model': { type: 'boolean' },
    },
  })
  if (extra || !cmd) throw Error(usage)
  if (cmd === 'example') {
    if (file === 'projection') return console.log(JSON.stringify(demoProjection(), null, 2))
    if (file === 'task') return console.log(JSON.stringify(demoTask(), null, 2))
    if (file === 'source') return console.log(totalSource())
    throw Error(usage)
  }
  const task = values.task ? developmentTaskSchema.parse(await json(values.task)) : undefined
  if (cmd === 'verify' && file) {
    const checked = await reverifyPackage(await json(file), (task ?? demoTask()).cases)
    return console.log(
      JSON.stringify({ passed: true, id: checked.definition.id, digest: checked.definition.digest }),
    )
  }
  if (!['run', 'demo', 'serve'].includes(cmd) || (cmd === 'run') !== !!file) throw Error(usage)
  let generator: Generator | undefined
  if (values.provider || values.model || values['allow-real-model']) {
    if (
      cmd !== 'run' ||
      !task ||
      !values.provider ||
      !values.model ||
      !values['allow-real-model'] ||
      values.source
    )
      throw Error(usage)
    generator = {
      source: 'real_model',
      authorized: true,
      provider: values.provider,
      model: values.model,
    }
  } else if (cmd === 'demo') {
    if (task || values.source) throw Error(usage)
    generator = demoReplay()
  } else if (values.source) {
    generator = { source: 'human_supplied', sourceText: await readFile(values.source, 'utf8') }
  }
  const service = createCapabilityDevService({ generator, task })
  if (cmd === 'serve') {
    const port = Number(values.port ?? 0)
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error(usage)
    const handler = capabilityDevMiddleware(service)
    const server = createServer((req, res) => handler(req, res, () => res.writeHead(404).end()))
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address()
      if (addr && typeof addr !== 'string')
        console.log('http://127.0.0.1:' + addr.port + '/api/capability-dev/jobs')
    })
    return
  }
  const { jobId } = service.submit(file ? await json(file) : demoProjection())
  process.once('SIGINT', () => service.cancel(jobId))
  const job = await service.wait(jobId)
  console.error(JSON.stringify({ ...job, workspace: service.workspace(jobId) }))
  const candidate = service.candidate(jobId)
  if (!candidate) {
    process.exitCode = 1
    return
  }
  const output = JSON.stringify(candidate.package, null, 2) + '\n'
  if (values.out) await writeFile(values.out, output, { flag: 'wx', mode: 0o600 })
  else process.stdout.write(output)
}

main().catch((error) => {
  console.error(error?.name === 'ZodError' ? 'Invalid task or package' : error.message)
  process.exitCode = 1
})
