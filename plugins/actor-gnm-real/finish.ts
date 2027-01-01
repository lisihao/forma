import { z } from 'zod'
import {
  readAesthetic,
  pinAesthetic,
  readLook,
  writeLook,
  type ActorAppearance,
} from '../../src/composer/appearance'
import { applyPatch, bind, type ActorBinding, type Spec, type Patch } from '../../src/aesthetic/core'

export const lipMenu = z.enum(['gloss', 'satin', 'matte'])
export const hoseMenu = z.enum(['sheer15', 'sheer20', 'silk40', 'opaque80'])
const fibre = z.strictObject({ hosiery: hoseMenu, lustre: z.enum(['natural', 'pearl']) })
export const changeSchema = z
  .strictObject({
    lipFinish: lipMenu.optional(),
    tint: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .optional(),
    ...fibre.partial().shape,
  })
  .refine((x) => Object.values(x).some((v) => v !== undefined), '请选择要调整的部位')
export type FinishChange = z.infer<typeof changeSchema>
export const gnrBinding: ActorBinding = {
  actor: 'gnm-real',
  topology: 'GNR1',
  meshDigest: '85a5b36e62964fc0b7d956fe5f2a5b30b59cfc1cb7d4b1ade578733b2b24f307',
  roles: {
    lips: 'direct',
    clavicle: 'direct',
    scapula: 'proxy',
    palms: 'direct',
    instep: 'direct',
    nailBed: 'absent',
    openBack: 'absent',
    hosiery: 'direct',
    pump: 'direct',
  },
  extensions: { 'gnr.fibre': { version: 1, params: fibre } },
}
const view = (
  id: string,
  target: string,
  frame: string,
  azDeg: number,
  elDeg: number,
  vfovDeg: number,
) => ({ id, target, frame, azDeg, elDeg, vfovDeg, margin: 0.12, when: 'steady' })
const views = [
  view('lip', 'lips', 'head', 0, 4, 24),
  view('neckline', 'clavicle', 'thorax', 18, 10, 30),
  view('dorsal', 'scapula', 'thorax', 164, 12, 32),
  view('hands', 'palms', 'stack', 26, 36, 26),
  view('oblique', 'instep', 'shoe', 45, 28, 28),
]
export const viewsForReview = views
function materialize(
  lipFinish: string,
  hosiery: string,
  lustre: string,
  tint: string,
  revision: number,
) {
  const plan = bind(
    {
      format: 'forma.aesthetic-spec/1',
      id: 'gnr.evening',
      revision,
      landmarks: Object.keys(gnrBinding.roles).map((id) => ({ id, kind: 'patch' })),
      finishes: [{ id: 'rouge', target: 'lips', preset: lipMenu.parse(lipFinish), tint }],
      parts: [{ id: 'vamp', target: 'instep', role: 'pump' }],
      relations: [
        { id: 'opening', op: 'covers', a: 'hosiery', b: 'instep', when: 'steady', level: 'must' },
      ],
      views,
      assertions: [
        {
          id: 'lipWhite',
          target: 'lips',
          metric: 'clippedArea',
          units: 'ratio',
          test: 'lte',
          value: 0.02,
          view: 'lip',
          level: 'prefer',
          when: 'steady',
          minSamples: 64,
        },
      ],
      extensions: { 'gnr.fibre': { version: 1, required: true, params: { hosiery, lustre } } },
    },
    gnrBinding,
  )
  return plan.spec
}
export function finishValues(s: Spec) {
  const f = s.finishes[0]
  return {
    ...fibre.parse(s.extensions['gnr.fibre'].params),
    lipFinish: lipMenu.parse(f.preset),
    tint: f.tint!,
  }
}
const original = materialize('satin', 'sheer20', 'natural', '#a64046', 1)
const resolved = new Map<string, Spec>()
// Only the adapter's finite preset vocabulary + pigment can address this local
// catalogue. Reconstruct on file:// without fetching a URI or consulting storage.
async function pin(s: Spec) {
  const { lipFinish, hosiery, lustre, tint } = finishValues(s)
  const specUri =
    'asset://forma/gnr1-' + [lipFinish, hosiery, lustre, tint.slice(1)].join('-') + '@' + s.revision
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(s)))
  const specSha256 = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
  return { specUri, specSha256 }
}
export async function resolveFinish(a?: ActorAppearance) {
  const ref = readAesthetic(a)
  if (!ref) return
  const m = /^asset:\/\/forma\/gnr1-([a-z]+)-([a-z0-9]+)-([a-z]+)-([0-9a-f]{6})@(\d+)$/.exec(
    ref.specUri,
  )
  if (!m) throw Error('找不到对应造型资产')
  const s = materialize(m[1], m[2], m[3], '#' + m[4], Number(m[5]))
  const expected = await pin(s)
  if (expected.specSha256 !== ref.specSha256 || expected.specUri !== ref.specUri)
    throw Error('造型摘要不匹配')
  resolved.set(ref.specUri + '#' + ref.specSha256, s)
}
export function finishSpec(a?: ActorAppearance) {
  const ref = readAesthetic(a)
  if (!ref) return structuredClone(original)
  const s = resolved.get(ref.specUri + '#' + ref.specSha256)
  if (!s) throw Error('造型尚未校验')
  return structuredClone(s)
}
export async function finishPlan(a: ActorAppearance | undefined, input: unknown) {
  const change = changeSchema.parse(input)
  const previous = finishSpec(a)
  const patch: Patch = {
    format: 'forma.aesthetic-patch/1',
    spec: previous.id,
    baseRevision: previous.revision,
    set: [],
  }
  const look = readLook(a, 'gnm-real')
  if (look.garments?.cut === 'day' && (change.hosiery || change.lustre))
    throw Error('请先换上礼服，再调整袜面。')
  if (change.lipFinish)
    patch.set.push({ section: 'finishes', id: 'rouge', key: 'preset', value: change.lipFinish })
  if (change.tint)
    patch.set.push({ section: 'finishes', id: 'rouge', key: 'tint', value: change.tint.toLowerCase() })
  for (const key of ['hosiery', 'lustre'] as const)
    if (change[key]) patch.set.push({ section: 'extensions', id: 'gnr.fibre', key, value: change[key] })
  const { spec, changed } = applyPatch(previous, patch, gnrBinding)
  const unchanged = !changed && (!change.tint || look.lips === change.tint.toLowerCase())
  const next = change.tint ? writeLook(a, { ...look, lips: change.tint.toLowerCase() }, 'gnm-real') : a
  const ref = await pin(spec)
  const appearance = pinAesthetic(next, ref)
  await resolveFinish(appearance)
  return { appearance, patch, ref, values: finishValues(spec), unchanged }
}
