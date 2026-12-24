/** Third task. Validate an independent frozen submission or package a new
 * declaration through the public SDK. Never modify the submitted application. */
import { strict as assert } from 'node:assert'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { studioBrowser } from './studio-browser.mjs'
const frozen = process.argv[2]
const out = resolve(process.env.FORMA_OUT ?? 'test-results/transfer-product')
await mkdir(out, { recursive: true })
const path = frozen ? resolve(frozen) : join(out, 'product.html')
if (!frozen) {
  const kit = JSON.parse(await readFile('examples/spatial-trial/Z.json', 'utf8'))
  const { compileRoomKit, StudioSession, discoverModel } = await import('../dist/composer.mjs')
  const { project } = compileRoomKit(kit)
  const session = new StudioSession(project)
  const draft = discoverModel(project.model, session.current)
  assert.equal(kit.model.program, undefined)
  const token = session.installModel(session.begin(), draft.program)
  assert.equal(session.status, 'preview')
  assert.equal(session.current.project.model.program, undefined)
  session.adopt(token)
  const packed = execFileSync(process.execPath, ['tools/pack-app.mjs', '-'], {
    input: JSON.stringify(session.save()),
    maxBuffer: 60000000,
  })
  await writeFile(path, packed)
}
const url = pathToFileURL(path)
url.search = '?diagnostics'
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
const p = await browser.newPage({
  offline: true,
  acceptDownloads: true,
  viewport: { width: 1440, height: 900 },
  locale: 'zh-CN',
})
const { snapshot, settle, adopt, fire, drag, changeState } = studioBrowser(p)
p.setDefaultTimeout(12500)
const errors = [],
  checks = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('request', (r) => {
  if (/^https?:/.test(r.url())) errors.push('network request')
})
async function check(expected, automatic = false) {
  const s = await snapshot()
  const [anchor, moving] = s.state.layout.objects.map((o) => o.pose)
  const distance = Math.hypot(anchor.x - moving.x, anchor.z - moving.z)
  assert.ok(Math.abs(s.frame.inputs.d.value - distance) < 1e-8)
  let feasible = 0,
    score = null
  for (let n = 1; n <= 10; n++)
    for (let k = 1; k <= 10; k++)
      if (n * k * distance <= s.frame.inputs.t.value) {
        feasible++
        score = Math.max(n * k, score ?? 0)
      }
  assert.equal(score, expected)
  const auto = (await p.locator('#modelEstimate').count())
    ? await p.locator('#modelEstimate').innerText()
    : null
  if (!frozen) assert.ok(auto?.includes(score === null ? '无解' : String(score)))
  if (automatic) return
  await fire('#modelSolve')
  const draft = await snapshot()
  checks.push({
    distance,
    limit: s.frame.inputs.t.value,
    feasible,
    score,
    auto,
    status: draft.status,
    shown: draft.frame.current.score,
  })
  assert.equal(draft.receipts[0].evidence.result.feasible, feasible)
  assert.equal(draft.receipts[0].checks, 100)
  assert.equal(draft.revision, s.revision)
  if (score === null) {
    assert.equal(draft.status, 'idle')
    assert.deepEqual(draft.state, s.state)
  } else {
    assert.equal(draft.status, 'preview')
    assert.equal(draft.frame.current.score, score)
    assert.ok(draft.frame.current.feasible)
  }
}
const shot = (name) => p.screenshot({ path: join(out, name + '.jpg'), quality: 93 })
let complete = false
try {
  await p.goto(url.href)
  const before = await snapshot()
  assert.equal(before.backend, 'gpu')
  const table = before.frame.controls.a.id
  await shot('initial')
  await check(12)
  await fire('#discard')
  assert.deepEqual((await snapshot()).state, before.state)
  await check(12)
  await adopt()
  const applied = await snapshot()
  for (const k of ['a', 'b']) assert.notEqual(applied.frame.values[k], before.frame.values[k])
  await fire('#undo')
  assert.deepEqual((await snapshot()).state, before.state)
  await drag(table, 4.99, 3)
  const moved = await snapshot()
  assert.ok(Math.abs(moved.frame.inputs.d.value - 2.99) < 0.01)
  await shot('moved')
  await check(8)
  await fire('#discard')
  await fire('#undo')
  assert.deepEqual((await snapshot()).state, before.state)
  await fire('#redo')
  assert.deepEqual((await snapshot()).state, moved.state)
  await changeState('t', 0)
  await check(null)
  await shot('infeasible')
  await fire('#undo')
  assert.deepEqual((await snapshot()).state, moved.state)
  await drag(table, 2.86, 3)
  assert.deepEqual((await snapshot()).state, moved.state, '下限应阻止移入 1 米以内')
  await drag('i1', 1.6, 3)
  assert.deepEqual((await snapshot()).state, moved.state, '固定物件不可移动')
  await check(8)
  await adopt()
  const final = await snapshot()
  await fire('#file')
  const download = p.waitForEvent('download')
  await fire(p.getByRole('button', { name: /保存当前操作/ }))
  const save = join(out, 'result-app.json')
  await (await download).saveAs(save)
  await p.reload()
  await settle()
  await fire('#file')
  const picker = p.waitForEvent('filechooser')
  await fire(p.getByRole('button', { name: /打开已保存的操作/ }))
  await (await picker).setFiles(save)
  await adopt()
  assert.deepEqual((await snapshot()).state, final.state)
  assert.deepEqual(errors, [])
  complete = true
} finally {
  if (!complete) await shot('failed').catch(() => {})
  const data = { complete, frozen: !!frozen, checks, errors }
  console.log(JSON.stringify(data))
  await writeFile(join(out, 'report.json'), JSON.stringify(data, null, 2) + '\n')
  await browser.close()
}
