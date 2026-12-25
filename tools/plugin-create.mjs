import { mkdir, writeFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'

const templates = {
  widget: {
    imports: "import * as THREE from 'three'\nimport { z } from 'zod'\n",
    port: 'widgets',
    definition: `schema: z.object({ on: z.boolean().default(false) }).strict(),
      hint: 'Click the block to change its color',
      actions: { toggle: (config) => ({ ...config, on: !config.on }) },
      mount(ctx) {
        const geometry = new THREE.BoxGeometry(0.18, 0.18, 0.18)
        const material = new THREE.MeshStandardMaterial({ color: 0x527a91 })
        const block = new THREE.Mesh(geometry, material)
        block.position.set(ctx.desk.x, ctx.desk.top + 0.09, ctx.desk.z)
        ctx.root.add(block)
        return {
          update({ config }) { material.color.setHex(config.on ? 0xe5a84b : 0x527a91); ctx.request() },
          pick(ray) {
            block.updateWorldMatrix(true, false)
            return ray.intersectObject(block).length ? 'toggle' : undefined
          },
          dispose() { block.removeFromParent(); geometry.dispose(); material.dispose() },
        }
      },`,
    testImports:
      "import * as THREE from 'three'\nimport type { WidgetContext } from '../../src/plugins/types'\n",
    exercise: `const root = new THREE.Group()
  const instance = extension.mount({ root, desk: { x: 0, top: 0, z: 0 }, request() {} } as unknown as WidgetContext)
  const config = extension.schema.parse({})
  const next = extension.actions!.toggle(config, 0) as { on: boolean }
  assert.equal(next.on, true)
  instance.update({ config: next } as Parameters<typeof instance.update>[0])
  const mesh = root.children[0] as THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>
  assert.equal(mesh.material.color.getHex(), 0xe5a84b)
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0.09, 1), new THREE.Vector3(0, 0, -1))
  assert.equal(instance.pick!(ray), 'toggle')
  instance.dispose()
  assert.equal(root.children.length, 0)`,
  },
  world: {
    imports: "import * as THREE from 'three'\n",
    port: 'worlds',
    definition: `scale: 'desk',
      mount(ctx) {
        ctx.furnish({ modern: true })
        const geometry = new THREE.SphereGeometry(0.08, 12, 8)
        const material = new THREE.MeshStandardMaterial({ color: 0xe3aa58, emissive: 0x553000 })
        const lamp = new THREE.Mesh(geometry, material)
        lamp.position.set(ctx.desk.x, ctx.desk.top + 0.12, ctx.desk.z)
        ctx.root.add(lamp)
        return {
          update() {},
          dispose() { lamp.removeFromParent(); geometry.dispose(); material.dispose() },
        }
      },`,
    testImports:
      "import * as THREE from 'three'\nimport type { WorldContext } from '../../src/plugins/types'\n",
    exercise: `const root = new THREE.Group()
  let furnished = false
  const instance = extension.mount({ root, desk: { x: 0, top: 0, z: 0 }, furnish(options: { modern: boolean }) { furnished = options.modern; return {} } } as unknown as WorldContext)
  assert.equal(furnished, true)
  assert.equal(root.children.length, 1)
  instance.dispose()
  assert.equal(root.children.length, 0)`,
  },
  importer: {
    imports: '',
    port: 'importers',
    definition: `accept: ({ name, text }) => !!text.trim() && !!name && (/\\.txt$/i.test(name)),
      infer({ text }) {
        const lines = text.split(/\\r?\\n/).map((line) => line.replace(/^\\s*[-*]\\s*/, '').trim()).filter(Boolean)
        if (!lines.length || lines.length > 12 || lines.some((line) => line.length > 32 || /[\\x00-\\x1f\\x7f]/.test(line)))
          throw Error('Enter 1–12 task lines, each at most 32 characters')
        return lines
      },
      shape(base, lines) {
        if (base.ledger.length + lines.length > 16) throw Error('Too many desk items')
        return { ...base, tasks: lines.map((name, index) => ({ id: 'task_' + (index + 1), name, urgency: 2 as const, done: false, tags: [] })) }
      },`,
    testImports:
      "import base from '../../examples/habitat/hello-world.json'\nimport type { HabitatSpec } from '../../src/composer/habitat'\n",
    exercise: `assert.equal(extension.accept({ text: 'Read', name: 'tasks.txt' }), true)
  const lines = extension.infer({ text: '- Read\\n- Write', name: 'tasks.txt' }) as string[]
  const shaped = extension.shape(base as HabitatSpec, lines) as HabitatSpec
  assert.deepEqual(shaped.tasks.map((task) => task.name), ['Read', 'Write'])`,
  },
  model: {
    imports: "import { parseEnvironmentPrompt } from '../../src/composer/environment-law'\n",
    port: 'models',
    definition: `mode: 'offline',
      plan(prompt, context) {
        context.signal.throwIfAborted()
        return parseEnvironmentPrompt(prompt)
      },`,
    testImports: '',
    exercise: `const draft = extension.plan('当待办大于2时下雨', { signal: new AbortController().signal })
  assert.deepEqual(draft, { metric: 'pending', op: '>', threshold: 2, weather: 'rain', fruitDelta: 0, fog: false, blockNewTasks: false })`,
  },
  lens: {
    imports: '',
    port: 'lenses',
    definition: `mode: 1, barrel: 0.005,`,
    testImports: '',
    exercise: `assert.equal(extension.mode, 1)
  assert.ok(extension.barrel > 0 && extension.barrel <= 0.25)`,
  },
  actor: {
    imports: "import * as THREE from 'three'\n",
    port: 'actors',
    definition: `mount(ctx) {
        const geometry = new THREE.SphereGeometry(0.1, 16, 12)
        const material = new THREE.MeshStandardMaterial({ color: 0xf2bf80 })
        const figure = new THREE.Mesh(geometry, material)
        figure.position.set(ctx.desk.x + 0.4, ctx.desk.top + 0.1, ctx.desk.z)
        ctx.root.add(figure)
        return {
          update() {},
          head: () => figure.getWorldPosition(new THREE.Vector3()),
          pick(ray) { figure.updateWorldMatrix(true, false); return ray.intersectObject(figure).length > 0 },
          dispose() { figure.removeFromParent(); geometry.dispose(); material.dispose() },
        }
      },`,
    testImports:
      "import * as THREE from 'three'\nimport type { ActorContext } from '../../src/plugins/types'\n",
    exercise: `const root = new THREE.Group()
  const instance = extension.mount({ root, desk: { x: 0, top: 0, z: 0 } } as ActorContext)
  assert.equal(root.children.length, 1)
  assert.ok(instance.head!())
  const ray = new THREE.Raycaster(new THREE.Vector3(0.4, 0.1, 1), new THREE.Vector3(0, 0, -1))
  assert.equal(instance.pick!(ray), true)
  instance.dispose()
  assert.equal(root.children.length, 0)`,
  },
}
export async function createPlugin(kind, name) {
  if (!Object.hasOwn(templates, kind)) throw Error('未知插件类型')
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name) || name.length > 64)
    throw Error('插件名称须为小写字母、数字和连字符')
  const dir = resolve(process.cwd(), 'plugins', name)
  await mkdir(resolve(process.cwd(), 'plugins'), { recursive: true })
  await mkdir(dir)
  try {
    const template = templates[kind]
    const manifest = {
      id: name,
      apiVersion: 1,
      version: '0.1.0',
      title: name,
      description: `A Forma ${kind} plugin.`,
    }
    await writeFile(resolve(dir, 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n')
    await writeFile(
      resolve(dir, 'index.ts'),
      `${template.imports}import type { FormaPlugin } from '../../src/plugins/types'
import manifest from './plugin.json'

const plugin: FormaPlugin = {
  ...manifest, apiVersion: 1,
  register(host) {
    host.${template.port}.register({
      id: ${JSON.stringify(name)},
      title: ${JSON.stringify(name)},
      ${template.definition}
    })
  },
}
export default plugin
`,
    )
    await writeFile(
      resolve(dir, 'selftest.test.ts'),
      `import assert from 'node:assert/strict'
import { test } from 'node:test'
${template.testImports}import { PluginRegistry } from '../../src/plugins/registry'
import plugin from './index'

test('${kind} works and cleans up', () => {
  const registry = new PluginRegistry()
  assert.equal(registry.install(plugin), true)
  const extension = registry.${template.port}.get(${JSON.stringify(name)})!
  assert.ok(extension)
  ${template.exercise}
  assert.equal(registry.uninstall(plugin.id), true)
  assert.equal(registry.${template.port}.get(${JSON.stringify(name)}), undefined)
  assert.equal(registry.errors.length, 0)
})
`,
    )
  } catch (e) {
    await rm(dir, { recursive: true, force: true })
    throw e
  }
  return {
    ok: true,
    directory: `plugins/${name}`,
    check: `node tools/habitat.mjs check-plugin plugins/${name}`,
    entry: 'plugins/index.ts',
  }
}
