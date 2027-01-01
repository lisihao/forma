import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changes, plan, suites, providerWiring, motionWiring, showcaseWiring } from './affected.mjs'
import { taskIds } from './run.mjs'

const tasks = (...paths) => plan(paths).flatMap((l) => l.tasks)
const ids = (...paths) =>
  tasks(...paths)
    .map((t) => t.id)
    .sort()
test('CI edits check this router only; docs cannot start a browser suite', () => {
  assert.deepEqual(ids('AGENTS.md', '.github/workflows/ci.yml', 'tools/ci/run.mjs'), ['routing'])
  assert.deepEqual(ids('docs/development-plan.md'), [])
  assert.deepEqual(ids('src/studio-apps/panel.ts'), ['studio'])
})
test('compute checks stay focused while mixed work retains independent checks', () => {
  const c = ['src/compute/client.ts', 'tools/compute/middleware.ts', 'tools/compute/check.mjs']
  assert.deepEqual(ids(...c), ['compute', 'plugins', 'units'])
  assert.ok(ids(...c, 'tools/star-lantern-hide-check.mjs').includes('lantern'))
  assert.ok(ids('src/habitat/app.ts').includes('studio'))
  const patch = "@@ -1 +1 @@\n+import('../compute/client')"
  assert.ok(providerWiring('src/habitat/app.ts', patch))
  assert.ok(!providerWiring('src/habitat/app.ts', patch + '\n@@ -8 +8 @@\n+refresh()'))
})
test('follow consumers, plugin and own unit tests without waking independent apps', () => {
  const active = tasks('plugins/app-studio-devices/sound.ts')
  assert.deepEqual(active.find((t) => t.id === 'plugins').plugins, ['app-studio-devices'])
  assert.deepEqual(active.map((t) => t.id).sort(), ['plugins', 'studio'])
  const one = tasks('tests/world-planner.test.ts')
  assert.deepEqual(
    one.map((t) => t.tests),
    [['tests/world-planner.test.ts']],
  )
  const changed = tasks('src/world-planner/context.ts')
  assert.ok(changed.some((t) => t.tests?.includes('tests/world-planner.test.ts')))
  assert.ok(changed.some((t) => t.id === 'planner'))
  assert.ok(!changed.some((t) => ['companion', 'lantern', 'customize', 'capabilities'].includes(t.id)))
})
test('merge overlapping routes once, with at most six parallel lanes', () => {
  const p = plan([
    'tools/world-skills-check.mjs',
    'src/world-skills/schema.ts',
    'src/habitat/skills-panel.css',
    'src/world-capabilities/registry.ts',
    'src/world-planner/planner.ts',
    'src/world-query/schema.ts',
    'tools/ci/units.sh',
  ])
  const jobs = p.flatMap((l) => l.tasks.map((t) => t.id))
  assert.equal(jobs.length, new Set(jobs).size)
  assert.ok(p.length <= 6 && p.length >= 4)
  assert.ok(
    jobs.includes('skills') &&
      jobs.includes('query') &&
      jobs.includes('planner') &&
      jobs.includes('capabilities'),
  )
})
test('a manual full plan retains every original suite, plugin and TS file exactly once, without running them', () => {
  const lanes = plan([], true),
    all = lanes.flatMap((l) => l.tasks)
  assert.equal(lanes.length, 6)
  assert.deepEqual(
    all
      .filter((t) => !t.tests && !t.plugins)
      .map((t) => t.id)
      .sort(),
    [...taskIds].sort(),
  )
  assert.equal(new Set(taskIds).size, suites.length)
  assert.deepEqual(
    all.flatMap((t) => t.tests ?? []).sort(),
    readdirSync('tests')
      .filter((t) => t.endsWith('.test.ts'))
      .map((t) => 'tests/' + t)
      .sort(),
  )
  assert.deepEqual(
    all.flatMap((t) => t.plugins ?? []),
    readdirSync('plugins', { withFileTypes: true })
      .filter((x) => x.isDirectory() && readdirSync('plugins/' + x.name).includes('plugin.json'))
      .map((x) => x.name)
      .sort(),
  )
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8')
  assert.ok(ci.includes("github.event_name == 'workflow_dispatch' && inputs.full"))
  assert.ok(!ci.includes('npm test'))
})
test('push, new ref and PR respect the true base; moved and deleted files keep both impacts', () => {
  const original = process.cwd(),
    folder = mkdtempSync(join(tmpdir(), 'forma-routing-'))
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  try {
    process.chdir(folder)
    git('init', '-q', '-b', 'main')
    git('config', 'user.name', 'Local routing test')
    git('config', 'user.email', 'test@example.invalid')
    git('config', 'commit.gpgSign', 'false')
    git('config', 'core.hooksPath', '/dev/null')
    writeFileSync('a', 'a')
    writeFileSync('deleted', 'b')
    git('add', '.')
    git('commit', '-qm', 'base')
    const before = git('rev-parse', 'HEAD')
    git('switch', '-qc', 'feature')
    git('mv', 'a', 'moved')
    git('rm', '-q', 'deleted')
    git('commit', '-qm', 'feature')
    const head = git('rev-parse', 'HEAD')
    git('switch', '-q', 'main')
    writeFileSync('other', 'c')
    git('add', 'other')
    git('commit', '-qm', 'unrelated')
    const base = git('rev-parse', 'HEAD')
    git('update-ref', 'refs/remotes/origin/main', base)
    const event = {
      before,
      repository: { default_branch: 'main' },
      pull_request: { base: { sha: base }, head: { sha: head } },
    }
    const check = (kind) => {
      writeFileSync('event.json', JSON.stringify(event))
      return changes(['--github'], {
        GITHUB_ACTIONS: 'true',
        GITHUB_EVENT_NAME: kind,
        GITHUB_EVENT_PATH: 'event.json',
        GITHUB_SHA: head,
      }).sort()
    }
    const expected = ['a', 'deleted', 'moved']
    assert.deepEqual(check('push'), expected)
    event.before = '0'.repeat(40)
    assert.deepEqual(check('push'), expected)
    assert.deepEqual(check('pull_request'), expected)
    git('update-ref', 'refs/remotes/origin/feature', head)
    git('switch', '-qc', 'next', head)
    writeFileSync('new', 'new')
    git('add', 'new')
    git('commit', '-qm', 'new dev branch')
    const next = git('rev-parse', 'HEAD')
    git('update-ref', 'refs/remotes/origin/next', next)
    writeFileSync('event.json', JSON.stringify({ ...event, ref: 'refs/heads/next' }))
    assert.deepEqual(
      changes(['--github'], {
        GITHUB_ACTIONS: 'true',
        GITHUB_EVENT_NAME: 'push',
        GITHUB_EVENT_PATH: 'event.json',
        GITHUB_SHA: next,
      }),
      ['new'],
    )
  } finally {
    process.chdir(original)
    rmSync(folder, { recursive: true, force: true })
  }
})

test('motion touches the seat runtime and its browser pass, without hiding mixed edits', () => {
  const paths = ['src/motion/contracts.ts', 'plugins/motion-poise/index.ts']
  const selected = tasks(...paths)
  assert.deepEqual(selected.flatMap((t) => t.tests ?? []).sort(), [
    'tests/motion-community.test.ts',
    'tests/motion-fullbody-pilot-room.test.ts',
    'tests/motion-fullbody-room.test.ts',
    'tests/motion-fullbody.test.ts',
    'tests/motion-room.test.ts',
    'tests/motion.test.ts',
  ])
  assert.ok(!selected.some((t) => ['lantern', 'home', 'customize'].includes(t.id)))
  assert.ok(ids(...paths, 'tools/world-skills-check.mjs').includes('skills'))
  const patch = '@@ -1 +1 @@\n+const director = await motionRoom()'
  assert.ok(motionWiring('src/habitat/stage.ts', patch))
  assert.ok(!motionWiring('src/habitat/stage.ts', patch + '\n@@ -9 +9 @@\n+handleClick()'))
})

test('a fitted role runs its motion evidence and keeps the shader and unrelated actors out', () => {
  const selected = tasks('plugins/actor-gnm-real/poise.ts', 'src/motion/pose/player.ts')
  const tests = selected.flatMap((t) => t.tests ?? [])
  assert.ok(
    tests.includes('tests/motion-gnm-room.test.ts') && tests.includes('tests/motion-room.test.ts'),
  )
  assert.deepEqual(
    selected.flatMap((t) => t.plugins ?? []),
    ['actor-gnm-real'],
  )
  assert.ok(!selected.some((t) => ['customize', 'home', 'skills'].includes(t.id)))
})

test('a community VRMA alone validates the pack and both room adapters', () => {
  const selected = tasks('public/plugins/motion-packs/new-clip/move.vrma')
  const tests = selected.flatMap((t) => t.tests ?? [])
  for (const name of [
    'community',
    'room',
    'gnm-room',
    'fullbody',
    'fullbody-room',
    'fullbody-pilot-room',
  ]) {
    assert.ok(tests.includes(`tests/motion-${name}.test.ts`))
  }
  assert.ok(!selected.some((t) => ['home', 'skills', 'customize'].includes(t.id)))
})

test('full-body browser checks isolate Pilot from GNM export and offline replay', () => {
  const lanes = plan(['tools/motion/ajian-to-vrma.mjs'])
  const clips = lanes.find((l) => l.name === 'motion-fullbody')
  assert.deepEqual(clips?.tasks[0].tests, ['tests/motion-fullbody-room.test.ts'])
  assert.ok(clips?.needsDist)
  const pilot = lanes.find((l) => l.name === 'motion-fullbody-pilot')
  assert.deepEqual(pilot?.tasks[0].tests, ['tests/motion-fullbody-pilot-room.test.ts'])
  assert.ok(pilot?.needsDist)
  assert.ok(!lanes.some((l) => l.name === 'customize' || l.name === 'home'))
})
test('SwiftShader rooms get separate runners and single-file invocations even at the six-lane cap', () => {
  const pilot = 'tests/motion-room.test.ts'
  const gnm = 'tests/motion-gnm-room.test.ts'
  for (const lanes of [plan(['tools/motion/check.mjs']), plan([], true)]) {
    assert.ok(lanes.length <= 6)
    assert.equal(new Set(lanes.map((l) => l.name)).size, lanes.length)
    const owners = [pilot, gnm].map((file) => {
      const hits = lanes.flatMap((l) =>
        l.tasks.filter((t) => t.tests?.includes(file)).map((t) => [l, t]),
      )
      assert.equal(hits.length, 1)
      const [[lane, task]] = hits
      assert.ok(lane.needsDist)
      assert.equal(task.id, 'browser-units')
      assert.deepEqual(task.tests, [file])
      return lane.name
    })
    assert.notEqual(owners[0], owners[1])
  }
  const onlyPilot = plan([pilot]).flatMap((l) => l.tasks.flatMap((t) => t.tests ?? []))
  assert.ok(onlyPilot.includes(pilot) && !onlyPilot.includes(gnm))
})

test('an aesthetic recipe reaches the schema and room without running motion or home suites', () => {
  const p = 'public/plugins/aesthetic-packs/berry/recipe.json'
  assert.deepEqual(
    tasks(p)
      .flatMap((item) => item.tests ?? [])
      .sort(),
    ['tests/aesthetic-room.test.ts', 'tests/aesthetic.test.ts'],
  )
  assert.ok(ids(p, 'tools/world-skills-check.mjs').includes('skills'))
})

test('a declared skill replays the portable showcase; mixed host changes still use their own routes', () => {
  const folder = 'public/plugins/showcase-packs/new-pack/skill.json'
  const selected = tasks(folder)
  assert.deepEqual(selected.flatMap((t) => t.tests ?? []).sort(), [
    'tests/showcase-room.test.ts',
    'tests/showcase.test.ts',
  ])
  const patch = '@@ -1 +1 @@\n+showcase?.dispose()'
  assert.ok(showcaseWiring('src/habitat/app.ts', patch))
  assert.ok(!showcaseWiring('src/habitat/app.ts', patch + '\n@@ -9 +9 @@\n+changeLibrary()'))
  assert.ok(ids(folder, 'src/studio-apps/panel.ts').includes('studio'))
})

test('a garment folder alone runs fitting and room replay; mixed changes keep the studio checks', () => {
  const folder = 'public/plugins/garment-packs/guest/garment.json'
  assert.deepEqual(
    tasks(folder)
      .flatMap((t) => t.tests ?? [])
      .sort(),
    ['tests/garment-room.test.ts', 'tests/garment.test.ts'],
  )
  assert.ok(ids(folder, 'src/studio-apps/panel.ts').includes('studio'))
})

test('walking splits routing and offline replay across two independent WebGL lanes', () => {
  const port = 'plugins/nav-raysynapse/provider.ts'
  const lanes = plan([port, 'src/navigation/room.ts'])
  for (const [name, file] of [
    ['navigation-room', 'tests/navigation-room.test.ts'],
    ['navigation-offline', 'tests/navigation-offline-room.test.ts'],
  ]) {
    const lane = lanes.find((l) => l.name === name)
    assert.ok(lane?.needsDist)
    assert.deepEqual(
      lane.tasks.map((t) => t.tests),
      [[file]],
    )
  }
  assert.deepEqual(lanes.flatMap((l) => l.tasks.flatMap((t) => t.tests ?? [])).sort(), [
    'tests/navigation-offline-room.test.ts',
    'tests/navigation-room.test.ts',
    'tests/navigation.test.ts',
  ])
  assert.deepEqual(
    lanes.flatMap((l) => l.tasks.flatMap((t) => t.plugins ?? [])),
    ['nav-raysynapse'],
  )
  assert.ok(ids(port, 'tools/world-skills-check.mjs').includes('skills'))
  assert.ok(ids(port, 'src/habitat/stage.ts').includes('studio'))
})
