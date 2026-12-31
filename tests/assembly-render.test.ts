import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { mountAssembly } from '../plugins/widget-assembly/render'
import { assemblySchema, type AssemblyConfig } from '../src/composer/assembly'
import type { WidgetContext, WidgetState } from '../src/plugins/types'

const initial = () =>
  assemblySchema.parse({
    position: [0.3, -0.1],
    angle: 0,
    scale: 0.1,
    progress: 0,
    values: {},
    design: {
      parameters: [{ key: 'span', label: 'Span', min: 1, max: 3, step: 0.5, unit: 'm', initial: 2 }],
      steps: [
        {
          id: 'base',
          title: 'First',
          pieces: [
            { size: ['span', 1, 0.2], at: [0, 1, 0], finish: 'matte', radius: 0.03 },
            { size: [0.5, 0.2, 0.3], at: [2, 0.5, 0], finish: 'matte' },
          ],
        },
        {
          id: 'details',
          title: 'Second',
          after: ['base'],
          pieces: [
            { shape: 'cylinder', size: [0.4, 0.8, 0.4], at: [-2, 1, 0], finish: 'metal' },
            { shape: 'cone', size: [0.4, 0.5, 0.4], at: [-3, 1, 0], finish: 'matte' },
            { shape: 'ellipsoid', size: [0.6, 0.5, 0.4], at: [-4, 1, 0], finish: 'glow' },
            { size: [0.3, 0.2, 0.1], at: [-5, 1, 0], finish: 'glow' },
          ],
        },
      ],
    },
  })

function mount() {
  const abort = new AbortController()
  const scene = new THREE.Group()
  let dirty = 0,
    paints = 0
  const ctx: WidgetContext = {
    root: scene,
    id: 'shape',
    title: 'Assembly',
    desk: { x: 2, z: 3, top: 1 },
    signal: abort.signal,
    request() {
      paints++
    },
    geometryChanged() {
      dirty++
    },
    dispatch() {},
  }
  const assembly = mountAssembly(ctx)
  const update = (config: AssemblyConfig) =>
    assembly.update({ config, view: {} } as WidgetState<AssemblyConfig>)
  const diagnostics = () =>
    assembly.diagnostics!() as {
      progress: number
      total: number
      parts: string[]
      triangles: number
      meshes: number
      generation: number
      buildMs: number
      totalBuildMs: number
    }
  return { abort, scene, assembly, update, diagnostics, counts: () => ({ dirty, paints }) }
}

test('local emitters follow their stage and preserve relative falloff under scaling', () => {
  const m = mount()
  const c = initial()
  const piece = c.design.steps[1].pieces[2]
  piece.light = { intensity: 10, range: 3 }
  const lamp = () => m.scene.getObjectByProperty('isPointLight', true) as THREE.PointLight | undefined
  m.update({ ...c, progress: 1 })
  assert.equal(lamp(), undefined)
  m.update({ ...c, progress: 2 })
  assert.ok(Math.abs(lamp()!.intensity - 0.1) < 1e-6)
  m.update({ ...c, progress: 2, scale: 0.2 })
  assert.ok(Math.abs(lamp()!.distance - 0.6) < 1e-6)
  m.update({ ...c, progress: 1 })
  assert.equal(lamp(), undefined)
  piece.repeat = 4
  assert.throws(() => assemblySchema.parse(c))
  m.assembly.dispose()
})

test('steps generate on demand, are selectable, release when hidden and rebuild by identity', () => {
  const m = mount()
  const c = initial()
  m.update(c)
  const root = m.scene.getObjectByName('assembly-shape') as THREE.Group
  assert.deepEqual(root.position.toArray(), [2.3, 1, 2.9])
  assert.equal(root.scale.x, 0.1)
  assert.deepEqual(m.assembly.parts?.(), [])
  assert.equal(m.diagnostics().total, 2)
  assert.equal(m.diagnostics().generation, 0)
  assert.equal(m.diagnostics().triangles, 0)

  m.update({ ...c, progress: 1 })
  assert.deepEqual(m.assembly.parts?.(), ['base'])
  assert.equal(m.diagnostics().generation, 1)
  assert.equal(m.diagnostics().meshes, 1)
  assert.ok(m.diagnostics().triangles > 12)
  const part = root.getObjectByName('base') as THREE.Group
  const original = part.children[0] as THREE.Mesh
  const originalGeometry = original.geometry
  root.updateWorldMatrix(true, true)
  const origin = root.localToWorld(new THREE.Vector3(0, 1, 5))
  assert.equal(
    m.assembly.pickPart?.(new THREE.Raycaster(origin, new THREE.Vector3(0, 0, -1)))?.name,
    'base',
  )

  m.assembly.inspectParts?.(false, 'base')
  assert.ok(original.children.some((child) => child.userData.assemblyHighlight))
  m.assembly.inspectParts?.(false)
  assert.ok(!original.children.some((child) => child.userData.assemblyHighlight))
  m.update({ ...c, progress: 2 })
  assert.deepEqual(m.assembly.parts?.(), ['base', 'details'])
  assert.equal(m.diagnostics().generation, 2)
  const detail = root.getObjectByName('details') as THREE.Group
  assert.equal(detail.children.length, 3, 'three distinct finishes are batched by step')
  assert.equal((root.getObjectByName('base') as THREE.Group).children[0], original)

  let retired = 0
  originalGeometry.addEventListener('dispose', () => retired++)
  m.assembly.inspectParts?.(false, 'base')
  const highlight = original.children.find(
    (child) => child.userData.assemblyHighlight,
  ) as THREE.LineSegments
  let highlightDisposed = 0
  highlight.geometry.addEventListener('dispose', () => highlightDisposed++)
  m.update({ ...c, progress: 0 })
  assert.deepEqual(m.assembly.parts?.(), [])
  assert.equal(retired, 1)
  assert.equal(highlightDisposed, 1)
  assert.equal(root.getObjectByName('base'), undefined)
  assert.equal(root.getObjectByName('details'), undefined)
  assert.equal(
    m.assembly.pickPart?.(new THREE.Raycaster(origin, new THREE.Vector3(0, 0, -1))),
    undefined,
  )
  m.update({ ...c, progress: 2 })
  assert.equal(m.diagnostics().generation, 4, 'returning to a removed stage rebuilds it')
  const rebuilt = (root.getObjectByName('base') as THREE.Group).children[0] as THREE.Mesh
  const rebuiltDetail = root.getObjectByName('details') as THREE.Group
  const detailGeometry = (rebuiltDetail.children[0] as THREE.Mesh).geometry
  assert.notEqual(rebuilt, original)

  let rebuiltRetired = 0
  rebuilt.geometry.addEventListener('dispose', () => rebuiltRetired++)
  m.update({ ...c, progress: 2, values: { span: 2.5 } })
  assert.equal(rebuiltRetired, 1)
  assert.equal(m.diagnostics().generation, 5)
  assert.notEqual((root.getObjectByName('base') as THREE.Group).children[0], rebuilt)
  assert.equal((root.getObjectByName('details') as THREE.Group).children[0], rebuiltDetail.children[0])
  assert.equal((rebuiltDetail.children[0] as THREE.Mesh).geometry, detailGeometry)
  assert.ok(m.counts().dirty >= 5)
  assert.ok(m.counts().paints >= 5)
  assert.ok(m.diagnostics().totalBuildMs >= m.diagnostics().buildMs)

  m.abort.abort()
  assert.equal(m.scene.children.length, 0)
  assert.deepEqual(m.assembly.parts?.(), [])
  m.assembly.dispose()
})

test('only visible changed steps rebuild, while a move preserves geometry', () => {
  const m = mount()
  const c = initial()
  m.update({ ...c, progress: 2 })
  const root = m.scene.getObjectByName('assembly-shape') as THREE.Group
  const base = root.getObjectByName('base') as THREE.Group
  const old = (base.children[0] as THREE.Mesh).geometry
  let retired = 0
  old.addEventListener('dispose', () => retired++)
  m.update({ ...c, progress: 0, values: { span: 2.5 } })
  assert.equal(m.diagnostics().generation, 2)
  assert.equal(retired, 1)
  assert.equal(root.getObjectByName('base'), undefined)
  m.update({ ...c, progress: 1, values: { span: 2.5 } })
  assert.equal(m.diagnostics().generation, 3)
  const replacement = (root.getObjectByName('base')!.children[0] as THREE.Mesh).geometry
  assert.notEqual(replacement, old)
  m.update({ ...c, progress: 1, values: { span: 2.5 }, position: [0, 0], angle: 45 })
  assert.equal(m.diagnostics().generation, 3)
  assert.equal((root.getObjectByName('base')!.children[0] as THREE.Mesh).geometry, replacement)
  assert.equal(root.rotation.y, Math.PI / 4)
  m.assembly.dispose()
  assert.equal(m.scene.children.length, 0)
})

test('thin transparent panels render once per side and are selectable from both directions', () => {
  const m = mount()
  const c = initial()
  c.progress = 1
  c.design.steps[0].pieces = [
    { size: [2, 1.5, 0.035], at: [0, 1, 0], finish: 'glass' },
    { size: [0.025, 1.5, 1.5], at: [2, 1, 0], finish: 'glass' },
  ]
  m.update(c)
  const root = m.scene.getObjectByName('assembly-shape') as THREE.Group
  const mesh = root.getObjectByName('base')!.children[0] as THREE.Mesh
  const material = mesh.material as THREE.MeshStandardMaterial
  assert.equal(mesh.geometry.getAttribute('position').count, 12)
  // The former flat 9% overlay is now a refracting 91% transmission layer.
  assert.ok(material instanceof THREE.MeshPhysicalMaterial)
  assert.equal(material.opacity, 1)
  assert.equal(material.transmission, 0.91)
  assert.ok(material.thickness > 0)
  assert.equal(material.transparent, true)
  assert.equal(material.depthWrite, false)
  assert.equal(mesh.castShadow, false)
  root.updateWorldMatrix(true, true)
  for (const [position, direction] of [
    [
      [0, 1, 5],
      [0, 0, -1],
    ],
    [
      [0, 1, -5],
      [0, 0, 1],
    ],
    [
      [5, 1, 0],
      [-1, 0, 0],
    ],
    [
      [1, 1, 0],
      [1, 0, 0],
    ],
  ] as const) {
    const origin = root.localToWorld(new THREE.Vector3(...position))
    const ray = new THREE.Raycaster(origin, new THREE.Vector3(...direction))
    assert.equal(m.assembly.pickPart?.(ray)?.name, 'base')
  }
  m.assembly.dispose()
})

test('stages preserve meter UV scale and dispose geometry and shared finishes once', () => {
  const m = mount()
  const c = initial()
  const next = structuredClone(c)
  next.progress = 2
  next.design.steps[1].pieces[1].finish = 'matte'
  m.update(next)
  const root = m.scene.getObjectByName('assembly-shape') as THREE.Group
  const base = root.getObjectByName('base') as THREE.Group
  const details = root.getObjectByName('details') as THREE.Group
  const baseMesh = base.children[0] as THREE.Mesh
  const nextMatte = details.children.find((node) => node.name === 'matte/') as THREE.Mesh
  assert.equal(baseMesh.material, nextMatte.material)
  const uv = baseMesh.geometry.getAttribute('uv')
  assert.ok([...uv.array].some((value) => Math.abs(value) >= 0.9))
  let geometryDisposals = 0,
    materialDisposals = 0
  baseMesh.geometry.addEventListener('dispose', () => geometryDisposals++)
  ;(baseMesh.material as THREE.Material).addEventListener('dispose', () => materialDisposals++)
  m.assembly.dispose()
  assert.equal(geometryDisposals, 1)
  assert.equal(materialDisposals, 1)
  m.abort.abort()
  assert.equal(materialDisposals, 1)
})
