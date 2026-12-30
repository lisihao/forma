import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { importGlb, type GlbAsset } from '../../src/spatial/glb'
import { openHabitat } from '../../src/composer/habitat-session'
import { readHabitat, widgetConfig } from '../../src/composer/habitat'
import { schema } from '../../plugins/forge-sculta/artifact'
import { parseWorldIR } from '../../src/world-ir/ir'
import { compareShape, measureShape } from './shape'

// The acceptance owner sets the task before the first operation. An app
// cannot submit a lower grade or a "passed" flag as part of its response.
export const referenceCases = [
  {
    key: 'espresso-pot',
    uri: 'asset://forma/espresso-pot@1',
    count: 14,
    edit: 'brass_lid',
    sha: 'a36ad0f9beaae0e90837d8a7f468c7fd298cc9b42488d7f3b65176ff5cc5dd0b',
  },
  {
    key: 'mini-pavilion',
    uri: 'asset://forma/mini-pavilion@1',
    count: 89,
    edit: 'brass_cap_eb',
    sha: '73eb9387eec9bd29f5287be14b4ee56ca10c9f6407f7ad1714a1fcec49070ea7',
  },
] as const

export type Reference = (typeof referenceCases)[number]
type Origin = 'asset_reuse' | 'real_model' | 'local_rule' | 'fixed_replay' | 'human_supplied'
export type Evidence = {
  route: 'asset' | 'sculta' | 'assembly' | 'photo-solid' | 'standalone'
  origin: Origin
  authored: 'geometry' | 'presentation' | 'none'
  carrier: 'browser' | 'synthetic' | 'emulated' | 'physical'
  calls: number
  input: string
}
export type Goal = {
  output: 'solid' | 'relief'
  purpose: 'reuse' | 'generate'
  device: 'browser' | 'physical'
  inputs: number
}
export const reuseGoal: Goal = { output: 'solid', purpose: 'reuse', device: 'browser', inputs: 2 }

/** Minimum eligibility. A matching route alone is NEVER product acceptance.
 * The artifact and its in-room behaviour must also pass the independent probes. */
export function requireRoute(goal: Goal, observations: Evidence[]) {
  assert.ok(
    ['solid', 'relief'].includes(goal.output) &&
      ['reuse', 'generate'].includes(goal.purpose) &&
      ['browser', 'physical'].includes(goal.device),
    'undefined acceptance goal',
  )
  assert.ok(Number.isSafeInteger(goal.inputs) && goal.inputs >= 2, 'two independent inputs required')
  assert.ok(
    new Set(observations.map((o) => o.input.trim())).size >= goal.inputs,
    'second input missing or repeated',
  )
  for (const e of observations) {
    assert.ok(e.input?.trim(), 'missing input evidence')
    assert.ok(e.carrier === goal.device, 'unverified device')
    assert.ok(Number.isSafeInteger(e.calls) && e.calls >= 0, 'missing call accounting')
    assert.ok(
      ['asset', 'sculta', 'assembly', 'photo-solid'].includes(e.route),
      'outside Forma or unverified path',
    )
    if (goal.output === 'solid')
      assert.notEqual(e.route, 'photo-solid', 'relief cannot satisfy full 3D')
    else assert.equal(e.route, 'photo-solid', 'unverified relief')
    if (goal.purpose === 'reuse') {
      assert.equal(e.route, 'asset', 'verified asset required')
      assert.equal(e.origin, 'asset_reuse', 'reuse provenance required')
      assert.equal(e.authored, 'none', 'mixed authoring evidence')
      assert.equal(e.calls, 0, 'unexpected inference in local retrieval')
    } else {
      assert.ok(
        e.route !== 'asset' && e.origin === 'real_model' && e.calls > 0 && e.authored === 'geometry',
        'reuse, replay, supplied code or presentation inference cannot prove generated geometry',
      )
    }
  }
}

export async function referenceAsset(ref: Reference) {
  const model = await importGlb(await readFile('public/plugins/forge-sculta/' + ref.key + '.glb'), {
    identityMode: 'file-only',
  })
  assert.equal(model.digest, ref.sha, 'reference was replaced')
  assert.equal(model.parts.length, ref.count)
  return model
}
export const soup = (asset: GlbAsset) => asset.parts.flatMap((p) => p.primitives)
export function verifyGeometry(original: GlbAsset, candidate: GlbAsset) {
  const comparison = compareShape(soup(candidate), soup(original))
  assert.ok(Math.abs(comparison.depthRatio - 1) < 1e-4, 'original depth/height ratio lost')
  for (const k of ['front', 'right', 'back', 'top'] as const)
    assert.ok(comparison[k] > 0.999, 'untextured geometry changed: ' + k)
  // This contract promises reuse of a particular editable asset, so keep
  // every named part and all geometry, even geometry hidden in all four views.
  assert.deepEqual(
    candidate.parts.map((p) => p.name),
    original.parts.map((p) => p.name),
    'part identity changed',
  )
  candidate.parts.forEach((p, i) => {
    const ref = original.parts[i]
    assert.equal(p.primitives.length, ref.primitives.length)
    p.primitives.forEach((prim, k) => {
      assert.deepEqual(prim.positions, ref.primitives[k].positions)
      assert.deepEqual(prim.indices, ref.primitives[k].indices)
      assert.deepEqual(prim.normals, ref.primitives[k].normals)
    })
  })
  return { measure: measureShape(soup(candidate)), comparison }
}
export async function inspectExport(ref: Reference, file: Uint8Array, edit = false) {
  const original = await referenceAsset(ref)
  const candidate = await importGlb(file, { identityMode: 'file-only' })
  const scores = verifyGeometry(original, candidate)
  if (!edit) assert.equal(candidate.digest, original.digest, 'untouched export must be the original')
  const changed = candidate.parts.filter((p, i) =>
    p.primitives.some(
      (a, j) => JSON.stringify(a.material) !== JSON.stringify(original.parts[i].primitives[j].material),
    ),
  )
  assert.deepEqual(
    changed.map((p) => p.name),
    edit ? [ref.edit] : [],
    'edit escaped the selected part or did nothing',
  )
  return scores
}

export function inspectArchive(ref: Reference, html: string, edit = false) {
  const raw = html.match(/<script type="application\/json" id="portable">([^<]+)<\/script>/)?.[1]
  assert.ok(raw, 'missing Forma archive')
  const reopened = openHabitat(JSON.parse(raw))
  const ir = parseWorldIR(reopened.worldIR)
  assert.equal(ir.objects.length, 1)
  const o = ir.objects[0]
  assert.ok(o.kind === 'asset' && o.asset === ref.uri, 'unverified source asset')
  const spec = readHabitat(reopened.session.current).spec
  assert.equal(spec.widgets?.length, 1)
  const w = spec.widgets![0]
  assert.ok(w.asset === o.asset && w.type === 'forge' && w.id === o.id, 'preview and archive disagree')
  const config = schema.parse(widgetConfig(w, spec.widgets))
  assert.equal(config.design, ref.key)
  assert.deepEqual(o.partEdits ?? [], config.partEdits ?? [])
  assert.deepEqual(
    (config.partEdits ?? []).map((change) => change.part),
    edit ? [ref.edit] : [],
  )
  return o.kind
}
