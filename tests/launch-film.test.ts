import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const asset = (name: string) => new URL('../tools/launch-film/' + name, import.meta.url)
const source = () => JSON.parse(readFileSync(asset('shotlist.json'), 'utf8'))
const { plan, ease, sample, sha, viewport } = await import(asset('record.mjs').href)
const { timeline, summarize } = await import(asset('assemble.mjs').href)
const { validateTracks, readTake } = await import(asset('wireframe-split.mjs').href)

test('launch film covers five acts in 90 seconds with one additional Inspector pass', () => {
  const p = plan(source())
  assert.deepEqual(
    p.acts.map((a: { world: string }) => a.world),
    ['golden-meadow', 'project-island', 'living-mechanics', 'co-built-home', 'co-built-home'],
  )
  assert.deepEqual([p.seconds, p.fps, p.frames, p.captures], [90, 60, 5400, 5760])
  assert.deepEqual(
    timeline(p).map(({ start, end }: { start: number; end: number }) => [start, end]),
    [
      [0, 12],
      [12, 26],
      [26, 37],
      [37, 66],
      [66, 90],
    ],
  )
  assert.deepEqual(p.reserved, [])
  assert.equal(p.acts[3].shots[0].split, 'wireframe')
})

test('shotlist rejects ambiguous ids, unsafe paths, invalid lenses and unreachable actions', () => {
  for (const patch of [
    { id: '../output' },
    { id: 'pour' },
    { seconds: 0 },
    { poster: 4 },
    { hud: 'off' },
    { camera: { mode: 'drone', keys: [[0, [1, 1, 1, 0, 0, 0]]] } },
    {
      camera: {
        mode: 'frame',
        keys: [
          [0, [1, 2, 3, 0, 0.2, 1]],
          [0, [1, 2, 3, 1, 0.2, 1]],
        ],
      },
    },
    {
      sun: [
        [0, 0],
        [1, 1440],
      ],
    },
    { sun: [[1, 45]] },
    {
      sun: [
        [0, 0],
        [5, 720],
      ],
    },
    { cues: [{ at: 4, click: '#lightning' }] },
    {
      cues: [
        { at: 2, click: '#a' },
        { at: 1, click: '#b' },
      ],
    },
    { cues: [{ at: 1, click: '#x', press: 'Escape' }] },
    { cues: [{ at: 1, visible: '#x', value: '' }] },
    { cues: [{ at: 1, visible: '', value: 'text' }] },
    { cues: [{ at: 1, visible: '#x', value: 'text', click: '#x' }] },
    { cues: [{ at: 1, sameObject: 'desk_cup' }] },
    { cues: [{ at: 1, sameObject: 'desk_cup', position: '../cup' }] },
    { cues: [{ at: 0, eval: 'throw()' }] },
    { split: 'clay' },
    { split: 'wireframe' },
    { unrecognised: true },
  ]) {
    const spec = source()
    Object.assign(spec.acts[0].shots[0], patch)
    assert.throws(() => plan(spec), JSON.stringify(patch))
  }
  const spec = source()
  spec.acts[0].id = 'act-2'
  assert.throws(() => plan(spec), /duplicate/)
  assert.throws(() => plan(source(), undefined, NaN))
})

test('easing clamps, is monotonic and joins scalar and camera keys without overshoot', () => {
  assert.deepEqual([-1, 0, 0.25, 0.5, 1, 2].map(ease), [0, 0, 0.103515625, 0.5, 1, 1])
  for (let i = 0; i < 100; i++) assert.ok(ease(i / 100) < ease((i + 1) / 100))
  assert.ok(ease(0.001) < 1e-7)
  assert.ok(1 - ease(0.999) < 1e-7)
  const keys = [
    [0, [2, 5]],
    [2, [4, 1]],
    [6, [0, -5]],
  ]
  assert.deepEqual(
    [-1, 1, 2, 4, 7].map((t) => sample(keys, t)),
    [
      [2, 5],
      [3, 3],
      [4, 1],
      [2, -2],
      [0, -5],
    ],
  )
  assert.equal(
    sample(
      [
        [0, 720],
        [2, 1172],
      ],
      1,
    ),
    946,
  )
})

test('reserved Q4E cannot be filmed until supplied with a shot and enabled', () => {
  const spec = source(),
    slot = spec.acts.at(-1)
  Object.assign(slot, { status: 'reserved', enabled: false, shots: [] })
  delete slot.world
  assert.equal(slot.status, 'reserved')
  assert.equal(slot.enabled, false)
  assert.throws(() => plan(spec, 'act-q4e'), /reserved/)
  slot.enabled = true
  assert.throws(() => plan(spec))
  Object.assign(slot, { status: 'ready', world: 'co-built-home' })
  assert.throws(() => plan(spec))
  slot.shots = [
    {
      id: 'query',
      title: '扩展测试',
      seconds: 3,
      poster: 1,
      hud: 'app',
      cues: [
        { at: 0, fill: '#example', value: 'test' },
        { at: 1, press: 'Enter' },
      ],
    },
  ]
  const added = plan(spec, 'act-q4e', 30)
  assert.equal(added.frames, 90)
  assert.equal(timeline(plan(spec)).at(-1).end, 69)
})

test('Q4E schedule uses the real controls and checks the night-reading result', () => {
  const act = plan(source(), 'act-q4e').acts[0]
  assert.equal(act.world, 'co-built-home')
  type Cue = Record<string, unknown>
  type Shot = { id: string; proof: Record<string, unknown>; cues: Cue[] }
  const shots: Shot[] = act.shots
  const shot = (id: string) => {
    const found = shots.find((s) => s.id === id)
    assert.ok(found, 'missing shot ' + id)
    return found
  }
  assert.ok(shots.every((s) => Object.keys(s.proof).length > 0))
  const cues = shots.flatMap((s) => s.cues)
  const index = (kind: string, target: string) => cues.findIndex((cue) => cue[kind] === target)
  const ordered = [
    index('fill', '#morph-eyeShape'),
    index('click', '#garment-cropped-jacket'),
    index('click', '#routine-control'),
    index('click', '#routine-control[data-command="pause"]'),
    index('sameObject', 'desk_cup'),
    index('click', '#wq-move_to_surface'),
    index('click', '#wq-toggle_light'),
    index('fill', '#intent-prompt'),
    index('click', '#intent-plan'),
    index('click', '#intent-accept'),
    index('click', '[data-time=night]'),
    index('click', '#wq-open_book'),
    index('visible', '#skill-trace p'),
  ]
  assert.ok(ordered.every((n, i) => n >= 0 && (i === 0 || n > ordered[i - 1])))
  assert.equal(
    cues.find((cue) => cue.fill === '#intent-prompt')?.value,
    '以后晚上我翻开书，就用这只杯子把灯点亮',
  )
  assert.equal(shot('coat').proof['stage.guide.garments.outerwear'], 'long-coat')
  assert.equal(shot('jacket').proof['spec.character.appearance.garments.outerwear'], 'cropped-jacket')
  assert.equal(shot('routine').proof['home.control'], 'autonomous')
  assert.equal(shot('takeover').proof['home.routine.phase'], 'paused')
  assert.equal(shot('takeover').proof['home.routine.pausedGoal'], 'store_cup')
  assert.equal(shot('cup').proof['spec.widgets.0.config.entities.cupOn'], 'window_shelf')
  assert.equal(shot('cup').proof['stage.outdoor.practical'], 0)
  assert.equal(shot('teach').proof['home.intent.telemetry.source'], 'offline_rule')
  assert.equal(shot('teach').proof['home.intent.telemetry.calls'], 0)
  assert.equal(shot('teach').proof['home.skills.items.0.trigger.actor'], 'userAvatar')
  assert.equal(shot('teach').proof['home.skills.items.0.executor'], 'aiCompanion')
  assert.ok(
    shot('teach').cues.some(
      (cue) => cue.visible === '#intent-result h3' && cue.value === '夜晚，由我触发，书本翻开时',
    ),
  )
  assert.equal(shot('night').proof['home.skills.count'], 0)
  assert.equal(shot('night').proof['stage.outdoor.practical'], 0)
  assert.equal(shot('reading').proof['home.skills.count'], 1)
  assert.equal(shot('reading').proof['home.skills.traces.0.trigger.actor'], 'userAvatar')
  assert.equal(shot('reading').proof['home.skills.traces.0.executor'], 'aiCompanion')
  assert.deepEqual(shot('reading').proof['stage.outdoor.practical'], { gt: 0 })
  assert.equal(shot('trace').proof['home.skills.traces.0.steps.0.target'], 'desk_cup')
  assert.equal(shot('trace').proof['home.skills.traces.0.steps.0.action'], 'approach')
  assert.equal(shot('trace').proof['home.skills.traces.0.steps.1.action'], 'lamp_remote')
  assert.equal(shot('trace').proof['home.skills.traces.0.steps.1.on'], 'window_shelf')
  assert.ok(shot('trace').cues.some((cue) => cue.sameObject === 'desk_cup'))
})

test('assembly fails closed on a missing, mismatched or duplicated Inspector pass', () => {
  const shot = { id: 'chair', split: 'wireframe', frames: 10 }
  const a = {
    mode: 'final',
    frames: 10,
    dropped: 0,
    repeats: 0,
    webgl: { frames: 10, ticksWithoutDraw: 0, pendingTicks: 10, pendingWithoutDraw: 0 },
    wallSeconds: 1,
    sha256: 'a'.repeat(64),
    cameraSha256: '0'.repeat(64),
  }
  const b = { ...a, mode: 'wireframe', sha256: 'b'.repeat(64) }
  assert.doesNotThrow(() => validateTracks(shot, [a, b]))
  assert.throws(() => validateTracks(shot, [a]))
  for (const change of [
    { frames: 9 },
    { dropped: 1 },
    { webgl: { ...b.webgl, frames: -1 } },
    { mode: 'ao' },
    { sha256: a.sha256 },
    { cameraSha256: b.sha256 },
  ]) {
    assert.throws(() => validateTracks(shot, [a, { ...b, ...change }]))
  }
})

test('capture metrics distinguish static ticks, elapsed time and incompatible inputs', () => {
  const take = {
    runtime: sha('runtime'),
    recorder: sha('recorder'),
    shots: [
      {
        tracks: [
          {
            frames: 20,
            repeats: 5,
            wallSeconds: 2,
            webgl: { frames: 15, ticksWithoutDraw: 5, pendingTicks: 15, pendingWithoutDraw: 0 },
          },
        ],
      },
    ],
  }
  const second = structuredClone(take)
  second.shots[0].tracks[0].wallSeconds = 3
  const report = summarize([take, second], 40)
  assert.equal(report.fps, 8)
  assert.equal(report.dropped, 0)
  assert.equal(report.consecutiveIdentical, 10)
  assert.equal(report.webgl.ticksWithoutDraw, 10)
  assert.equal(report.webgl.pendingWithoutDraw, 0)
  assert.throws(() => summarize([take, second], 41))
  for (const key of ['runtime', 'recorder'])
    assert.throws(() => summarize([take, { ...second, [key]: sha('other') }], 40), /Mixed/)
})

test('assembling rejects a changed schedule, missing frame or changed frame before encoding', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'forma-film-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const shot = { id: 'test', frames: 1, proof: { 'facts.completed': 6 } }
  const act = { id: 'unit', shots: [shot] }
  const folder = join(dir, act.id)
  mkdirSync(join(folder, shot.id, 'final'), { recursive: true })
  const file = join(folder, shot.id, 'final', '00000.jpg')
  const track = {
    mode: 'final',
    frames: 1,
    dropped: 0,
    wallSeconds: 0.1,
    repeats: 0,
    sha256: sha('bytes'),
    webgl: { frames: 1, ticksWithoutDraw: 0, pendingTicks: 1, pendingWithoutDraw: 0 },
    cameraSha256: sha('camera'),
    seen: { 'facts.completed': { frame: 0, value: 6 } },
  }
  const receipt = {
    actHash: sha(JSON.stringify(act)),
    viewport,
    fps: 1,
    shots: [{ id: shot.id, tracks: [track] }],
  }
  writeFileSync(join(folder, 'capture.json'), JSON.stringify(receipt))
  const p = { dir, fps: 1 }
  assert.throws(() => readTake(act, p), /ENOENT/)
  writeFileSync(file, 'bytes')
  assert.deepEqual(readTake(act, p), receipt)
  assert.throws(() => readTake({ ...act, title: 'new' }, p), /shotlist changed/)
  assert.throws(() => validateTracks(shot, [{ ...track, seen: {} }]), /missing facts.completed/)
  writeFileSync(file, 'replacement')
  assert.throws(() => readTake(act, p), /replaced source frames/)
})

test('dry runs use the same validated schedule, without Chrome, ffmpeg or recorded media', () => {
  const run = (file: string, ...args: string[]) =>
    spawnSync(process.execPath, [fileURLToPath(asset(file)), '--dry-run', ...args], {
      encoding: 'utf8',
      env: { ...process.env, PATH: '' },
    })
  for (const file of ['record.mjs', 'assemble.mjs']) {
    const ok = run(file, '--act', 'act-3', '--fps', '30')
    assert.equal(ok.status, 0, ok.stderr)
    assert.equal(JSON.parse(ok.stdout).frames, 330)
  }
  for (const args of [['--act', 'missing'], ['--fps', '0'], ['--bogus']]) {
    const failed = run('record.mjs', ...args)
    assert.notEqual(failed.status, 0)
    assert.match(failed.stderr, /reserved|fps|Unknown option/)
  }
})
