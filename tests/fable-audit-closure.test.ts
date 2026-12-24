import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import {
  authorProject,
  SpatialApplication,
  compileFormulaSlot,
  draftScene,
  StudioSession,
  compileLanes,
  compileBlueprint,
} from '../src/composer'
import { authorLivingRoomWorld } from '../src/composer/world-author'
import { importGlb } from '../src/spatial/glb'
import { openScript } from '../src/spatial/script'
import { evaluateCharacterDialogue, listCharacters } from '../src/spatial/characters'
import { findSeat } from '../src/spatial/approach'
import { solids } from '../src/spatial/space-contract'

const root = new URL('..', import.meta.url)

function pngPixels(png: Uint8Array) {
  const data = Buffer.from(png),
    chunks: Buffer[] = []
  assert.equal(data.toString('hex', 0, 8), '89504e470d0a1a0a')
  for (let i = 8; i < data.length;) {
    const length = data.readUInt32BE(i)
    if (data.toString('ascii', i + 4, i + 8) === 'IDAT')
      chunks.push(data.subarray(i + 8, i + 8 + length))
    i += length + 12
  }
  return inflateSync(Buffer.concat(chunks))
}

test('Fable #7: repo hygiene (LICENSE, third-party NOTICES, CI workflow)', () => {
  assert.ok(existsSync(new URL('LICENSE', root)), 'Root LICENSE file must exist')
  assert.ok(
    existsSync(new URL('.github/workflows/ci.yml', root)),
    'CI workflow must exist at .github/workflows/ci.yml',
  )
  const notices = readFileSync(new URL('public/NOTICES.txt', root), 'utf8')
  assert.match(notices, /Poly Haven/i)
  assert.match(notices, /IKEA/i)
  assert.match(notices, /Metropolitan Museum of Art/i)
})

test('Fable #2: structured formula slots compile cleanly without small model writing raw syntax', () => {
  assert.equal(compileFormulaSlot({ aggregation: 'sum' }, 3).formula, 'a+b+c')
  assert.equal(compileFormulaSlot({ aggregation: 'avg' }, 3).formula, '(a+b+c)/3')
  assert.equal(compileFormulaSlot({ aggregation: 'min' }, 3).formula, 'min(min(a,b),c)')
  assert.equal(compileFormulaSlot({ aggregation: 'max' }, 3).formula, 'max(max(a,b),c)')
  assert.equal(
    compileFormulaSlot({ aggregation: 'spread' }, 3).formula,
    'max(max(a,b),c)-min(min(a,b),c)',
  )
  assert.equal(
    compileFormulaSlot({ aggregation: 'linear', weights: [2, 1, 0], constant: 10 }, 3).formula,
    '2*a+b+10',
  )
  assert.equal(
    compileFormulaSlot({ aggregation: 'linear', weights: [0.85, -0.5], constant: -5 }, 2).formula,
    '0.85*a-0.5*b-5',
  )

  // Flat Swift GenerationSchema output works in both draftScene and authorProject
  const prompt = '做一个用电看板：北岸 31 度、南园 43 度、西区 67 度，计算北岸两倍加南园再加 10。'
  const flatModelOutput = {
    title: '园区用电看板',
    style: 'tower',
    layout: 'row',
    metric: '用电量',
    unit: '度',
    items: [
      { name: '北岸', amount: 31 },
      { name: '南园', amount: 43 },
      { name: '西区', amount: 67 },
    ],
    readout: '加权电耗',
    aggregation: 'linear',
    weights: [2, 1, 0],
    constant: 10,
  }
  const drafted = authorProject(prompt, flatModelOutput)
  assert.equal(drafted.project.kind, 'scene')
  assert.equal(drafted.project.plan.formula, '2*a+b+10')
  const app = new SpatialApplication(drafted.project)
  assert.equal(app.reading, 2 * 31 + 43 + 10)
  assert.deepEqual(drafted.pendingConfirm, [])

  // Legacy draftScene also compiles structured slots cleanly
  const viaDraftScene = draftScene('北岸 31 度、南园 43 度、西区 67 度', flatModelOutput)
  assert.equal(viaDraftScene.plan.formula, '2*a+b+10')
})

test('Fable #1: hand-authored model-output fixture enters model-first integration and flags mismatches', () => {
  // Natural phrasing that does NOT match regex lanes/scene templates
  const freeformPrompt = '我想把三件事按进度摆开：调研、原型、发布，目前都在第一步，最后一步最多放一件'
  const modelDraft = {
    kind: 'lanes' as const,
    title: '研发看板',
    lanes: ['准备中', '进行中', '已上线'],
    items: [
      { name: '调研', lane: 0 },
      { name: '原型', lane: 0 },
      { name: '发布', lane: 0 },
    ],
    limit: { lane: 2, max: 1 },
  }
  const res = authorProject(freeformPrompt, modelDraft)
  assert.equal(res.project.kind, 'lanes')
  // Names not verbatim in prompt are flagged for confirmation rather than rejected!
  assert.ok((res.pendingConfirm?.length ?? 0) > 0)
  assert.ok(res.pendingConfirm!.some((p) => p.field.startsWith('lanes[')))

  // Still validates and runs in SpatialApplication
  const app = new SpatialApplication(res.project)
  assert.equal(app.state.layout.objects.length, 3)

  // Hard security boundary still blocks dangerous external actions
  assert.throws(
    () => authorProject('帮我自动下单付款并调用 https://evil.example', modelDraft),
    /不能获取实时资料|外部操作/,
  )
})

test('Fable #3: SceneScript carries appearance bindings and viewport.ts has zero theme hardcoding', () => {
  const viewportSource = readFileSync(new URL('src/studio/viewport.ts', root), 'utf8')
  assert.equal(
    /书\|稿\|册\|教材/.test(viewportSource),
    false,
    'viewport.ts must not branch on book title regex',
  )
  assert.equal(
    /木箱\|木盒/.test(viewportSource),
    false,
    'viewport.ts must not branch on wooden crate regex',
  )
  assert.equal(/纸箱\|纸盒/.test(viewportSource), false, 'viewport.ts must not branch on carton regex')

  const sceneScript = compileBlueprint({
    title: '野餐选购',
    style: 'vessel',
    layout: 'row',
    metric: '价格',
    unit: '元',
    items: [
      { name: '面包', amount: 15 },
      { name: '奶酪', amount: 22 },
    ],
    readout: '选中总价',
    formula: 'a+b',
    mode: 'pick',
  })
  assert.equal(sceneScript.definition.catalogue[0].appearance?.shape, 'vessel')
  assert.equal(sceneScript.definition.catalogue[0].appearance?.activeField, 'chosen')
  // Declarative click->set tool is installed in SceneScript!
  const ws = openScript(sceneScript)
  assert.equal(ws.state.layout.objects[0].fields.chosen, 0)
  ws.apply({ op: 'click', id: 'i1' })
  assert.equal(ws.state.layout.objects[0].fields.chosen, 1)
  assert.equal(ws.state.tools.find((t) => t.def.action === 'show')?.reading, 15)
  ws.undo()
  assert.equal(ws.state.layout.objects[0].fields.chosen, 0)

  const laneScript = compileLanes({
    title: '书目流转',
    lanes: ['待读', '已读'],
    items: [{ name: '史记', lane: 0 }],
    style: 'stack',
  })
  assert.equal(laneScript.definition.catalogue[0].appearance?.shape, 'stack')
})

// Tube tangents on the cushion piping can round to adjacent binary32 values
// across V8 versions. Compare only finite normals this way, never positions,
// UVs, indices, materials or the byte-for-byte same-runtime rebuild below.
function matchingNormals(a: Float32Array, b: Float32Array) {
  if (a.length !== b.length) return false
  const left = new Uint32Array(a.buffer, a.byteOffset, a.length)
  const right = new Uint32Array(b.buffer, b.byteOffset, b.length)
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) return false
    if (a[i] !== b[i] && Math.abs(left[i] - right[i]) > 1) return false
  }
  return true
}

test('normal comparison admits only adjacent finite floats across runtimes', () => {
  const view = (word: number) => new Float32Array(new Uint32Array([0, word]).buffer, 4, 1)
  for (const start of [0x3f000000, 0xb8400000]) {
    assert.ok(matchingNormals(view(start), view(start + 1)))
    assert.ok(!matchingNormals(view(start), view(start + 2)))
    assert.ok(!matchingNormals(view(start), view(start ^ 0x80000000)))
  }
  assert.ok(matchingNormals(view(0), view(0x80000000)))
  assert.ok(!matchingNormals(view(0), new Float32Array(0)))
  for (const invalid of [NaN, Infinity, -Infinity]) {
    const bad = Float32Array.of(invalid)
    assert.ok(!matchingNormals(bad, bad))
  }
})

test('Fable #6: PBR sofa artifact matches local generation and loads with embedded textures', async () => {
  const sofaPath = new URL('public/objects/forma-sofa-pbr.glb', root)
  const after = new Uint8Array(readFileSync(sofaPath))
  const temp = mkdtempSync(join(tmpdir(), 'forma-sofa-'))
  let generatedBytes: Uint8Array
  try {
    const generated = join(temp, 'sofa.glb')
    const second = join(temp, 'sofa-again.glb')
    execFileSync(process.execPath, ['tools/make-sofa-asset.mjs', '--output', generated], { cwd: root })
    execFileSync(process.execPath, ['tools/make-sofa-asset.mjs', '--output', second], { cwd: root })
    generatedBytes = new Uint8Array(readFileSync(generated))
    assert.ok(
      Buffer.from(generatedBytes).equals(readFileSync(second)),
      'generation must be deterministic within one runtime',
    )
    assert.throws(() =>
      execFileSync(process.execPath, ['tools/make-sofa-asset.mjs'], { cwd: root, stdio: 'pipe' }),
    )
    assert.throws(() =>
      execFileSync(process.execPath, ['tools/make-sofa-asset.mjs', '--output', generated], {
        cwd: root,
        stdio: 'pipe',
      }),
    )
    assert.ok(
      Buffer.from(generatedBytes).equals(readFileSync(generated)),
      'existing output must not be overwritten',
    )
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }

  const asset = await importGlb(after)
  const generatedAsset = await importGlb(generatedBytes!)
  assert.deepEqual(generatedAsset.source.bounds, asset.source.bounds)
  assert.equal(generatedAsset.parts.length, asset.parts.length)
  for (let i = 0; i < asset.parts.length; i++) {
    const original = asset.parts[i],
      generated = generatedAsset.parts[i]
    assert.equal(generated.key, original.key)
    assert.deepEqual(generated.proxy, original.proxy)
    assert.equal(generated.primitives.length, original.primitives.length)
    for (let j = 0; j < original.primitives.length; j++) {
      const a = original.primitives[j],
        b = generated.primitives[j]
      assert.deepEqual(b.material?.baseColorFactor, a.material?.baseColorFactor)
      assert.equal(b.material?.metallicFactor, a.material?.metallicFactor)
      assert.equal(b.material?.roughnessFactor, a.material?.roughnessFactor)
      assert.ok(
        matchingNormals(a.normals, b.normals),
        `${original.key} normals differ by more than one ULP`,
      )
      for (const field of ['positions', 'uvs', 'indices'] as const) {
        assert.equal(Boolean(a[field]), Boolean(b[field]), `${original.key} ${field}`)
        if (a[field] && b[field])
          assert.ok(
            Buffer.from(a[field]!.buffer, a[field]!.byteOffset, a[field]!.byteLength).equals(
              Buffer.from(b[field]!.buffer, b[field]!.byteOffset, b[field]!.byteLength),
            ),
            `${original.key} ${field}`,
          )
      }
      for (const field of ['baseColorTexture', 'normalTexture', 'metallicRoughnessTexture'] as const) {
        const x = a.material?.[field],
          y = b.material?.[field]
        assert.equal(Boolean(x), Boolean(y), `${original.key} ${field}`)
        if (x && y) {
          assert.equal(x.colorSpace, y.colorSpace)
          assert.ok(
            Buffer.from(x.bytes).subarray(16, 29).equals(Buffer.from(y.bytes).subarray(16, 29)),
            `${original.key} ${field} PNG dimensions and format`,
          )
          assert.ok(pngPixels(x.bytes).equals(pngPixels(y.bytes)), `${original.key} ${field} pixels`)
        }
      }
    }
  }
  assert.equal(asset.parts.length, 13)
  const roles = new Set(asset.parts.map((p) => p.proxy.role))
  for (const expected of ['frame', 'base', 'arm', 'leg', 'seat', 'back', 'pillow']) {
    assert.ok(roles.has(expected as any), `Sofa must include ${expected} part`)
  }
  assert.equal(asset.parts.find((p) => p.key === 'sofa-frame')?.proxy.role, 'frame')
  assert.equal(asset.parts.find((p) => p.key === 'sofa-base')?.proxy.role, 'base')
  const model = solids(asset.parts.map((p) => p.proxy))
  const actor = { owner: 1, alert: false, pose: { x: 3.5, z: 3.5, yaw: 0 }, model }
  const from = { x: 3.5, z: 1 }
  const target = findSeat({ w: 7, d: 7, obstacles: [], route: [], clearance: 0 }, [actor], from, 1)
  assert.ok(target, 'Imported sofa must have a reachable seat')
  assert.equal(model.pieces[target.piece].role, 'seat')
  assert.deepEqual(target.approach[0], from)
  const seat = asset.parts.find((p) => p.key === 'sofa-seat-center')!
  const prim = seat.primitives[0]
  assert.ok(prim.uvs && prim.uvs.length > 0, 'Textured sofa cushion must carry TEXCOORD_0 UVs')
  assert.ok(prim.material, 'GLB primitive must carry linear-space PbrMaterial')
  assert.equal(prim.material!.baseColorTexture?.colorSpace, 'srgb')
  assert.equal(prim.material!.normalTexture?.colorSpace, 'linear')
  assert.equal(prim.material!.metallicRoughnessTexture?.colorSpace, 'linear')
  // PNG header signature check (89 50 4E 47)
  assert.deepEqual(Array.from(prim.material!.baseColorTexture!.bytes.slice(0, 4)), [137, 80, 78, 71])

  // Embedded PNGs have no filenames: verify each material's texture binding and
  // measured color rather than inferring colors from a filename or label.
  const glb = Buffer.from(after)
  const jsonLength = glb.readUInt32LE(12)
  const doc = JSON.parse(glb.subarray(20, 20 + jsonLength).toString())
  const binStart = 28 + jsonLength
  const expected = [
    ['oatmeal-linen', 0, 1, 2, [209, 199, 183]],
    ['natural-oak', 3, undefined, 4, [163, 126, 88]],
    ['sage-pillow', 5, 6, undefined, [133, 152, 140]],
    ['clay-pillow', 7, 8, undefined, [179, 123, 98]],
  ] as const
  for (const [name, colorIndex, normalIndex, mrIndex, rgb] of expected) {
    const material = doc.materials.find((m: { name: string }) => m.name === name)
    assert.ok(material, `Missing ${name} material`)
    assert.equal(material.pbrMetallicRoughness.baseColorTexture.index, colorIndex)
    assert.equal(material.normalTexture?.index, normalIndex)
    assert.equal(material.pbrMetallicRoughness.metallicRoughnessTexture?.index, mrIndex)
    const image = doc.images[doc.textures[colorIndex].source]
    assert.equal(image.mimeType, 'image/png')
    const view = doc.bufferViews[image.bufferView]
    const png = glb.subarray(binStart + view.byteOffset, binStart + view.byteOffset + view.byteLength)
    const width = png.readUInt32BE(16),
      height = png.readUInt32BE(20)
    const chunks: Buffer[] = []
    for (let i = 8; i < png.length;) {
      const length = png.readUInt32BE(i)
      if (png.toString('ascii', i + 4, i + 8) === 'IDAT')
        chunks.push(png.subarray(i + 8, i + 8 + length))
      i += length + 12
    }
    const raw = inflateSync(Buffer.concat(chunks)),
      sums = [0, 0, 0]
    for (let y = 0; y < height; y++) {
      assert.equal(raw[y * (width * 3 + 1)], 0, 'expected unfiltered RGB PNG')
      for (let x = 0; x < width; x++)
        for (let c = 0; c < 3; c++) sums[c] += raw[y * (width * 3 + 1) + 1 + x * 3 + c]
    }
    assert.deepEqual(
      sums.map((v) => Math.round(v / width / height)),
      [...rgb],
      `${name} RGB`,
    )
  }
})

test('Fable #4 & #5: manually specified living-room fixture integrates on one SceneScript backbone', async () => {
  const fixture = JSON.parse(
    readFileSync(new URL('examples/studio-trial/living-room-world.json', root), 'utf8'),
  )
  const sofaBytes = new Uint8Array(readFileSync(new URL('public/objects/forma-sofa-pbr.glb', root)))
  const sofaAsset = await importGlb(sofaBytes)

  // 1. Integrate a hand-written spec; this does not test natural-language generation.
  const drafted = authorLivingRoomWorld(fixture.prompt, fixture.spec, sofaAsset)
  assert.equal(drafted.project.kind, 'script')
  assert.deepEqual(drafted.pendingConfirm, [])

  // 2. Open the compiled fixture in StudioSession.
  const session = new StudioSession(drafted.project)
  assert.equal(session.current.definition.room.enclosure?.height, 2.9)
  assert.equal(
    session.current.definition.catalogue[0].appearance?.assetUrl,
    '/objects/forma-sofa-pbr.glb',
  )

  // 3. Click furniture toggles chosen via declarative click->set tool
  session.apply({ op: 'click', id: 'i1' })
  assert.equal(session.current.state.layout.objects[0].fields.chosen, 1)

  // 4. Detach a sofa seat cushion (A2/A5 physical interaction inside generated world!)
  const seatIndex = sofaAsset.parts.findIndex((p) => p.key === 'sofa-seat-center')
  session.apply({
    op: 'drop',
    id: 'i1',
    index: seatIndex,
    x: 2.2,
    z: 2.3,
    yaw: 0,
    flat: 'auto',
    host: null,
  })
  assert.equal(session.current.state.layout.parts.length, 1)

  // 5. Add sofa to basket (6800 <= 8000 passes), adding table (6800+1800=8600 > 8000) is denied by budget tool!
  session.apply({ op: 'basket', id: 'i1', include: true })
  assert.equal(session.current.reading, 6800)
  assert.throws(() => session.apply({ op: 'basket', id: 'i2', include: true }), /预算/)

  // 6. Move sofa into the aisle -> character dialogue reacts to live Workspace facts!
  const ws = openScript(drafted.project.script)
  ws.apply({ op: 'drop', id: 'i1', index: seatIndex, x: 2.2, z: 2.3, yaw: 0, flat: 'auto', host: null })
  ws.apply({ op: 'move', id: 'i1', pose: { x: 4.5, z: 1.5, yaw: 0 } })
  assert.equal(ws.project().clear, false)
  const warned = evaluateCharacterDialogue(ws, 'linlan')
  assert.match(warned.line, /挡住了/)

  // 7. Execute declarative custom action `clearAisle` atomically -> restores clear aisle & updates named state!
  const beforeAction = structuredClone(ws.state)
  ws.apply({ op: 'action', name: 'clearAisle' })
  assert.equal(ws.state.states?.clearChecks, 0)
  assert.equal(ws.project().clear, true)
  assert.equal(ws.state.layout.parts.length, 0)
  const cleared = evaluateCharacterDialogue(ws, 'linlan')
  assert.match(cleared.line, /通畅/)
  const afterAction = structuredClone(ws.state)
  assert.ok(ws.undo())
  assert.deepEqual(ws.state, beforeAction)
  assert.ok(ws.redo())
  assert.deepEqual(ws.state, afterAction)

  // 8. Deterministic timer tick advances named state when clear
  ws.apply({ op: 'tick', elapsedSec: 10 })
  assert.equal(ws.state.states?.clearChecks, 2)

  // 9. Character walks and sits on sofa (all inside single Workspace undo/redo!)
  ws.apply({
    op: 'moveCharacter',
    characterId: 'linlan',
    pose: { x: 2.46, z: 1.15, yaw: 0 },
    sittingOn: 'i1',
  })
  assert.equal(listCharacters(ws)[0].sittingOn, 'i1')

  // 10. Full undo/redo + archive round-trip
  assert.ok(ws.undo())
  assert.equal(listCharacters(ws)[0].sittingOn, null)
  const saved = session.save()
  const reopened = StudioSession.reopen(saved)
  assert.equal(reopened.current.reading, 6800)
  assert.equal(reopened.current.state.layout.parts.length, 1)
})
