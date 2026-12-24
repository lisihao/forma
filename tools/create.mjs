#!/usr/bin/env node
/** Offline JSON/GLB input only. No model, network, or file writes. */
import { createReadStream } from 'node:fs'

const JSON_LIMIT = 2 * 1024 * 1024,
  GLB_LIMIT = 16 * 1024 * 1024
const usage =
  'Usage: node tools/create.mjs describe | describe-world | describe-kit | room <kit.json|-> | discover <kit|project|archive|-> | model <kit|project|archive|-> <program.json|-> | optimum <kit|project|archive|-> | app <request> <draft.json|-> | compile <blueprint.json|-> | draft <request> [model.json|-] | solve <plan.json|-> [examples.json|-] | check-intent <request> <experiment.json|-> | inspect <asset.glb|-> | compile-glb <asset.glb|-> | scenario <request> [draft.json|-]'
class Rejected extends Error {
  constructor(message, details) {
    super(message)
    this.details = details
  }
}
async function bytes(file, limit, label) {
  const chunks = []
  let size = 0
  try {
    for await (const chunk of file === '-' ? process.stdin : createReadStream(file)) {
      size += chunk.length
      if (size > limit) throw new Rejected(`${label} 超过大小上限`)
      chunks.push(chunk)
    }
  } catch (error) {
    if (error instanceof Rejected) throw error
    throw Error(`无法读取本地${label}输入`)
  }
  return Buffer.concat(chunks)
}
function finite(value, depth = 0) {
  if (depth > 128) throw Error('JSON 嵌套过深')
  if (typeof value === 'number' && !Number.isFinite(value)) throw Error('输入或输出包含非有限数字')
  if (value && typeof value === 'object') for (const v of Object.values(value)) finite(v, depth + 1)
}
async function json(file) {
  const data = await bytes(file, JSON_LIMIT, 'JSON')
  let value
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data))
  } catch {
    throw Error('输入必须是有效的 UTF-8 JSON')
  }
  finite(value)
  return value
}
async function api(name, methods) {
  let mod
  try {
    mod = await import(`../dist/${name}.mjs`)
  } catch {
    throw Error(`${name} 运行库不可用；请先构建 dist/${name}.mjs`)
  }
  if (methods.some((method) => typeof mod[method] !== 'function'))
    throw Error(`${name} 运行库缺少接口：${methods.join(', ')}`)
  return mod
}
function inspection(asset) {
  return {
    digest: asset.digest,
    source: asset.source,
    diagnostics: asset.diagnostics,
    binding: { digest: asset.digest, parts: asset.parts.map(({ key, proxy }) => ({ key, proxy })) },
    parts: asset.parts.map(({ key, name, nodeIndex, source, proxy, primitives }) => ({
      key,
      name,
      nodeIndex,
      source,
      proxy,
      primitives: primitives.map((p) => ({
        geometryKey: p.geometryKey,
        vertices: p.positions.length / 3,
        triangles: p.indices.length / 3,
        color: p.color,
      })),
    })),
  }
}
async function main(args) {
  const [op, ...rest] = args
  const sizes = {
    describe: [0],
    'describe-world': [0],
    'describe-kit': [0],
    room: [1],
    discover: [1],
    model: [2],
    optimum: [1],
    app: [2],
    compile: [1],
    draft: [1, 2],
    solve: [1, 2],
    'check-intent': [2],
    inspect: [1],
    'compile-glb': [1],
    scenario: [1, 2],
  }
  if (
    !Object.hasOwn(sizes, op) ||
    !sizes[op].includes(rest.length) ||
    rest.filter((x) => x === '-').length > 1
  )
    throw Error(usage)
  if (op === 'describe-world') return (await api('composer', ['describeWorld'])).describeWorld()
  if (op === 'describe-kit') return (await api('composer', ['describeRoomKit'])).describeRoomKit()
  if (op === 'room')
    return (await api('composer', ['compileRoomKit'])).compileRoomKit(await json(rest[0]))
  if (op === 'discover' || op === 'model' || op === 'optimum') {
    const composer = await api('composer', [
      'compileRoomKit',
      'StudioSession',
      'SpatialApplication',
      'discoverModel',
      'readModelFrame',
    ])
    const raw = await json(rest[0])
    let session
    if (raw?.format === 'forma.room-kit/1') {
      session = new composer.StudioSession(composer.compileRoomKit(raw).project)
    } else if (raw?.format === 'forma.app/1' || raw?.format === 'forma.app/2') {
      session = composer.StudioSession.reopen(raw)
    } else if (raw?.kind === 'script') {
      session = new composer.StudioSession(raw)
    } else {
      throw Error('请输入房间声明、空间应用或有效的应用存档')
    }
    const current = session.current
    if (current.project.kind !== 'script' || !current.project.model)
      throw Error('当前空间没有声明可建模的变量')
    if (op === 'optimum') {
      const { report, approval } = session.solveModel(session.begin())
      return {
        report,
        requiresConfirmation: true,
        ...(approval && report.result.best
          ? { proposal: { op: 'tune', values: report.result.best.values } }
          : {}),
      }
    }
    const found = op === 'discover' ? composer.discoverModel(current.project.model, current) : undefined
    const program = found?.program ?? (await json(rest[1]))
    session.installModel(session.begin(), program)
    const preview = session.shown
    if (preview.project.kind !== 'script' || !preview.project.model) throw Error('模型预览无效')
    const frame = composer.readModelFrame(preview.project.model, preview)
    const reviewCount = preview.project.model.examples.length
    const calibrationCount = preview.project.model.calibration?.length
    const verification = {
      independentExamples: { passed: reviewCount, total: reviewCount },
      ...(calibrationCount !== undefined
        ? { calibrationExamples: { passed: calibrationCount, total: calibrationCount } }
        : {}),
      scope: '量纲与给定样例，不能证明现实假设',
    }
    const archive = { ...session.save(), project: preview.project }
    // Reopen the proposal against the original action history without adopting it.
    composer.SpatialApplication.open(archive)
    return op === 'discover'
      ? { ...found, requiresConfirmation: true, verification, current: frame }
      : { project: preview.project, archive, requiresConfirmation: true, verification, current: frame }
  }
  if (op === 'app') {
    const composer = await api('composer', ['authorModelFirst', 'SpatialApplication'])
    const raw = await json(rest[1])
    const draft = composer.authorModelFirst(rest[0], raw.app ?? raw)
    const preview = new composer.SpatialApplication(draft.project)
    return {
      ...draft,
      preview: {
        title: preview.project.plan.title,
        objects: preview.state.layout.objects.length,
        characters: preview.characters.length,
        tools: preview.state.tools.length,
        clear: preview.view().clear,
      },
    }
  }
  if (op === 'describe' || op === 'compile' || op === 'draft' || op === 'scenario') {
    const methods =
      op === 'describe'
        ? ['describeBlueprint']
        : op === 'compile'
          ? ['compileBlueprint']
          : op === 'draft'
            ? ['draftScene']
            : ['draftLanes', 'compileLanes']
    const composer = await api('composer', methods)
    if (op === 'describe') return composer.describeBlueprint()
    if (op === 'compile') return composer.compileBlueprint(await json(rest[0]))
    const generated = rest[1] === undefined ? undefined : await json(rest[1])
    if (op === 'draft') return composer.draftScene(rest[0], generated)
    const plan = composer.draftLanes(rest[0], generated)
    return { plan, script: composer.compileLanes(plan) }
  }
  if (op === 'solve' || op === 'check-intent') {
    const models = await api(
      'models',
      op === 'solve'
        ? ['solveExperiment', 'verifyExperiment', ...(rest[1] === undefined ? [] : ['checkExperiment'])]
        : ['readExperimentIntent'],
    )
    if (op === 'check-intent') return models.readExperimentIntent(rest[0], await json(rest[1]))
    const plan = await json(rest[0]),
      examples = rest[1] === undefined ? undefined : await json(rest[1])
    const result = models.solveExperiment(plan),
      verification = models.verifyExperiment(plan, result)
    const evidence = examples === undefined ? null : models.checkExperiment(plan, examples)
    if (!verification.ok)
      throw new Rejected('网格复核未通过', { result, verification, examples: evidence })
    if (evidence && !evidence.ok)
      throw new Rejected('独立验例未通过', { result, verification, examples: evidence })
    return {
      ok: true,
      result,
      verification,
      examples: evidence,
      eligibleForReview: result.status === 'optimal' && evidence?.ok === true,
      scope: '有限网格和给定验例；物理假设未经证明',
    }
  }
  const spatial = await api('spatial', op === 'inspect' ? ['importGlb'] : ['importGlb', 'openScript'])
  const asset = await spatial.importGlb(await bytes(rest[0], GLB_LIMIT, 'GLB'))
  if (op === 'inspect') return inspection(asset)
  const script = {
    version: 1,
    definition: {
      space: 'Imported asset proxy',
      room: { w: 24, d: 24, clearance: 0, obstacles: [], route: [] },
      budgetFen: 0,
      uncertainty: 0,
      catalogue: [{ key: 'asset', name: 'Imported asset', parts: asset.parts.map((p) => p.proxy) }],
    },
    changes: [{ op: 'add', key: 'asset', pose: { x: 12, z: 12, yaw: 0 } }],
  }
  spatial.openScript(script)
  return script
}
try {
  const result = await main(process.argv.slice(2))
  finite(result)
  process.stdout.write(JSON.stringify(result) + '\n')
} catch (error) {
  const message = error instanceof Error ? error.message : '未知错误'
  process.stderr.write(
    JSON.stringify({
      ok: false,
      error: message,
      ...(error instanceof Rejected && error.details ? { details: error.details } : {}),
      next: usage,
    }) + '\n',
  )
  process.exitCode = 1
}
