import test from 'node:test'
import assert from 'node:assert/strict'
import {
  draftLanes,
  compileLanes,
  laneAt,
  laneGeometry,
  moveLane,
  type LanePlan,
} from '../src/composer/lanes'
import { openScript } from '../src/spatial/script'

const request = '做一个图书流转台。分区为待整理、上架、借出。物件有山海经、史记、红楼梦。借出最多2件。'
const plan = () => draftLanes(request)
const count = (w: ReturnType<typeof openScript>) =>
  w.state.tools.find((t) => t.def.action === 'show')!.reading

test('extract explicit requests and verify the model draft byte for byte', () => {
  const p = plan()
  assert.deepEqual(p, {
    title: '图书流转台',
    lanes: ['待整理', '上架', '借出'],
    items: [
      { name: '山海经', lane: 0 },
      { name: '史记', lane: 0 },
      { name: '红楼梦', lane: 0 },
    ],
    limit: { lane: 2, max: 2 },
  })
  assert.deepEqual(
    draftLanes(request, {
      title: '图书流转台',
      lanes: ['待整理', '上架', '借出'],
      names: ['山海经', '史记', '红楼梦'],
    }),
    p,
  )
  for (const generated of [
    { title: ' 图书流转台 ', lanes: ['待整理', '上架', '借出'], names: ['山海经', '史记', '红楼梦'] },
    { title: '图书流转台', lanes: ['待整理', '上架', '借出'], names: ['山海经', '史記', '红楼梦'] },
    { title: '图书流转台', lanes: ['待整理', '借出'], names: ['山海经', '史记', '红楼梦'] },
    {
      title: '图书流转台',
      lanes: ['待整理', '上架', '借出'],
      names: ['山海经', '史记', '红楼梦'],
      script: 'attack',
    },
  ])
    assert.throws(() => draftLanes(request, generated), /核对/)
  const varied = draftLanes(
    '建立一个仓储看板。区域有待检、合格、返工、发货。物品包括齿轮、轴承。返工不超过一件。',
  )
  assert.equal(varied.limit?.max, 1)
  assert.equal(varied.lanes.length, 4)
  assert.throws(() => draftLanes('做一个图书台。分区为待整理、借出。物件有史记。借出至少2件。'), /澄清/)
  assert.throws(() => draftLanes('做一个图书台。分区为待整理、借出。物件有史记。其他最多2件。'), /澄清/)
  assert.throws(() => draftLanes(request + '将史记放在借出。'), /澄清/)
  assert.equal(draftLanes('做一个茶台。分区为准备、完成。物件有茶杯。完成最多十件。').limit?.max, 10)
})

test('real workspace replay updates count and prevents over-limit direct move; undo and redo', () => {
  const p = plan(),
    w = openScript(compileLanes(p)),
    [a, b, c] = w.state.layout.objects.map((o) => o.id)
  w.apply(moveLane(p, w, a, 2))
  w.apply(moveLane(p, w, b, 2))
  assert.equal(count(w), 2)
  const before = w.save()
  assert.throws(() => w.apply(moveLane(p, w, c, 2)), /最多2件/)
  assert.throws(
    () =>
      w.apply({
        op: 'move',
        id: c,
        pose: { x: laneGeometry(p)[2].x, z: laneGeometry(p)[2].z, yaw: 0 },
      }),
    /最多2件|重叠/,
  )
  assert.deepEqual(w.save(), before)
  assert.equal(w.undo(), true)
  assert.equal(count(w), 1)
  assert.equal(w.redo(), true)
  assert.equal(count(w), 2)
  assert.equal(laneAt(p, w.state.layout.objects.find((o) => o.id === a)!.pose.x), 2)
})

test('each lane fits all six pieces; noninitial lanes and exact boundaries', () => {
  const p: LanePlan = {
    title: '标本台',
    lanes: ['收集', '整理', '展览', '归档'],
    items: ['甲', '乙', '丙', '丁', '戊', '己'].map((name, i) => ({ name, lane: i % 4 })),
  }
  const geometry = laneGeometry(p),
    w = openScript(compileLanes(p))
  assert.equal(geometry.length, 4)
  assert.equal(count(w), 1)
  assert.equal(laneAt(p, 0), 0)
  assert.equal(laneAt(p, geometry[0].w), 1)
  assert.throws(() => laneAt(p, -0.01))
  assert.throws(() => laneAt(p, geometry[0].w * 4))
  assert.throws(() => laneAt(p, NaN))
  for (let lane = 0; lane < 4; lane++) {
    for (const o of w.state.layout.objects.slice()) w.apply(moveLane(p, w, o.id, lane))
    assert.equal(w.state.layout.objects.filter((o) => laneAt(p, o.pose.x) === lane).length, 6)
    assert.equal(w.project().clear, true)
  }
  assert.equal(count(w), 6)
})

test('invalid plans, unknown identity and stale occupied slot do not change world', () => {
  const p = plan(),
    w = openScript(compileLanes(p)),
    [a, b] = w.state.layout.objects.map((o) => o.id)
  assert.throws(() => compileLanes({ ...p, lanes: ['A', 'A'] }), /唯一/)
  assert.throws(() => compileLanes({ ...p, items: [{ name: 'A', lane: 9 }] }))
  assert.throws(() => compileLanes({ ...p, items: p.items.map((i) => ({ ...i, lane: 2 })) }), /初始/)
  assert.throws(() => compileLanes({ ...p, title: '<script>' }))
  assert.throws(() => moveLane(p, w, 'i999', 1))
  const stale = moveLane(p, w, a, 1)
  w.apply(moveLane(p, w, b, 1))
  const before = w.save()
  assert.throws(() => w.apply(stale), /重叠|空处/)
  assert.deepEqual(w.save(), before)
  const guard = w.state.tools.find((t) => t.def.title === '分区数量限制')!
  w.apply({ op: 'forget', tool: guard.id })
  assert.throws(() => moveLane(p, w, a, 1), /规则|限制/)
})

test('colloquial partition descriptions preserve assigned initial groups and capacity', () => {
  const p = draftLanes(
    '做一个木作流程台，分为待刻、打磨、入库。木尺和凿刀起初在待刻，油石起初在打磨；打磨最多放1件。',
  )
  assert.deepEqual(p, {
    title: '木作流程台',
    lanes: ['待刻', '打磨', '入库'],
    items: [
      { name: '木尺', lane: 0 },
      { name: '凿刀', lane: 0 },
      { name: '油石', lane: 1 },
    ],
    limit: { lane: 1, max: 1 },
  })
  const w = openScript(compileLanes(p)),
    [a, , c] = w.state.layout.objects.map((o) => o.id)
  const before = w.save()
  assert.throws(() => w.apply(moveLane(p, w, a, 1)), /最多1件/)
  assert.deepEqual(w.save(), before)
  w.apply(moveLane(p, w, c, 2))
  w.apply(moveLane(p, w, a, 1))
  assert.equal(laneAt(p, w.state.layout.objects.find((o) => o.id === a)!.pose.x), 1)
  assert.equal(w.undo(), true)
  assert.equal(laneAt(p, w.state.layout.objects.find((o) => o.id === a)!.pose.x), 0)
})

test('two-lane oral lists, compound names and exact model confirmation', () => {
  const input =
    '建立一个实验材料台，分为准备和已用。中和剂、试管、「盐和糖」开始都在准备区，已用区最多放1件。'
  const p = draftLanes(input)
  assert.deepEqual(p.items, [
    { name: '中和剂', lane: 0 },
    { name: '试管', lane: 0 },
    { name: '盐和糖', lane: 0 },
  ])
  assert.deepEqual(p.lanes, ['准备', '已用'])
  assert.deepEqual(
    draftLanes(input, {
      title: '实验材料台',
      lanes: ['准备', '已用'],
      names: ['中和剂', '试管', '盐和糖'],
    }),
    p,
  )
  assert.throws(
    () =>
      draftLanes(input, {
        title: '实验材料台',
        lanes: ['已用', '准备'],
        names: ['中和剂', '试管', '盐和糖'],
      }),
    /分区.*顺序/,
  )
  assert.throws(
    () =>
      draftLanes(input, {
        title: '实验材料台',
        lanes: ['准备', '已用'],
        names: ['试管', '中和剂', '盐和糖'],
      }),
    /物件.*顺序/,
  )
  assert.throws(
    () =>
      draftLanes(input, {
        title: '实验材料台',
        lanes: ['准备', '已用'],
        names: ['中和剂', '试管', '盐和糖', '未授权'],
      }),
    /物件/,
  )
  assert.throws(() => draftLanes('做一个试验台，分为准备和完成。中和液起初在准备。'), /澄清/)
  assert.deepEqual(draftLanes('做一个试验台，分为准备和完成。「中和液」起初在准备。').items, [
    { name: '中和液', lane: 0 },
  ])
})

test('explicit item declarations require every unique assignment and reject ambiguity', () => {
  const prefix = '做一个器材台。分为待检、完成。'
  const good = prefix + '物件有镜头、灯架。灯架起初在完成，镜头起初在待检；完成最多放1件。'
  assert.deepEqual(draftLanes(good).items, [
    { name: '镜头', lane: 0 },
    { name: '灯架', lane: 1 },
  ])
  for (const request of [
    prefix + '镜头起初在未知；完成最多放1件。',
    prefix + '镜头起初在待检，镜头起初在完成。',
    prefix + '物件有镜头、灯架。镜头起初在待检。',
    prefix + '镜头起初在待检；完成最多放。',
    prefix + '镜头不在待检。',
    prefix + '镜头起初在待检；如果天气好则完成最多放1件。',
    '做一个器材台，分为待检、待检区。镜头起初在待检区。',
    prefix + '「盐和糖起初在待检。',
  ])
    assert.throws(() => draftLanes(request), /澄清|明确/)
})
