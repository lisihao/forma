import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { z } from 'zod'
import base from '../examples/habitat/hello-world.json'
import { openHabitat } from '../src/composer/habitat-session'
import { readHabitat } from '../src/composer/habitat'
import { widgetSurface } from '../src/habitat/widget-surface'
import { plugins } from '../src/plugins/catalog'
import { PluginRegistry } from '../src/plugins/registry'
import { submitWorld } from '../src/spatial/demand-view'
import type { FormaPlugin, WorldInstance, WorldFrame } from '../src/plugins/types'

test('actual widget surface detaches failed roots and rejects stale dispatch after a session switch', () => {
  const events: string[] = []
  let dispatch!: () => void
  const plugin: FormaPlugin = {
    id: 'faulty-siblings',
    title: 'Siblings',
    apiVersion: 1,
    version: '1.0.0',
    description: 'A failing neighbour and a working widget',
    register(host) {
      for (const id of ['badmount', 'badupdate', 'good']) {
        host.widgets.register({
          id,
          title: id,
          schema: z.strictObject({}),
          mount(ctx) {
            ctx.root.add(new THREE.Group())
            if (id === 'badmount') throw Error('bad mount')
            if (id === 'good') dispatch = () => ctx.dispatch('tap')
            return {
              update({ view }) {
                if (id === 'badupdate') {
                  view.spec.meta.title = 'Attempted mutation'
                  throw Error('bad update')
                }
                assert.equal(view.spec.meta.title, base.meta.title)
                events.push('updated')
              },
              dispose() {
                if (id === 'badupdate') throw Error('bad cleanup')
              },
            }
          },
        })
      }
    },
  }
  assert.ok(plugins.install(plugin))
  const scene = new THREE.Scene()
  const surface = widgetSurface({ scene, request() {}, watchCasters() {} }, (id, a) => {
    events.push(id + ' ' + a)
  })
  try {
    const { session } = openHabitat({
      ...base,
      widgets: ['badmount', 'badupdate', 'good'].map((id) => ({ type: id, id })),
    })
    const view = readHabitat(session.current)
    surface.sync(view, session)
    assert.equal(view.spec.meta.title, base.meta.title)
    assert.equal(scene.children.length, 1)
    assert.deepEqual(
      plugins.errors.filter((e) => e.pluginId === plugin.id).map((e) => e.phase),
      ['mount', 'update', 'dispose'],
    )
    const stale = dispatch
    const ownsPress = surface.capture('good')
    assert.ok(ownsPress())
    dispatch()
    surface.sync(view, session.fork())
    assert.equal(ownsPress(), false)
    const ownsReplacement = surface.capture('good')
    assert.ok(ownsReplacement())
    stale()
    dispatch()
    assert.ok(plugins.disable(plugin.id))
    assert.equal(ownsReplacement(), false)
    dispatch()
    assert.equal(scene.children.length, 0)
    assert.deepEqual(events, ['updated', 'good tap', 'updated', 'good tap'])
  } finally {
    surface.clear()
    plugins.uninstall(plugin.id)
  }
})

test('a world may own scene submission; a backend failure restores the lens target and the default renderer', () => {
  const registry = new PluginRegistry()
  const calls: string[] = []
  const target = new THREE.WebGLRenderTarget(1, 1)
  let active: THREE.WebGLRenderTarget | null = target
  const frame: WorldFrame = {
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    now: 1,
    renderer: {
      autoClear: true,
      getRenderTarget: () => active,
      setRenderTarget: (value: typeof active) => {
        active = value
      },
      render: () => calls.push('default'),
    } as unknown as THREE.WebGLRenderer,
  }
  assert.ok(
    registry.install({
      id: 'new-world',
      apiVersion: 1,
      version: '1.0.0',
      title: 'World render',
      description: 'Custom backend',
      register(host) {
        host.worlds.register({
          id: 'new',
          title: 'New',
          scale: 'world',
          mount: () => ({
            update() {},
            dispose() {
              calls.push('disposed')
            },
            render({ renderer, now }) {
              if (now === 1) {
                calls.push('custom')
                return
              }
              renderer.setRenderTarget(null)
              renderer.autoClear = false
              throw Error('failed backend')
            },
          }),
        })
      },
    }),
  )
  const instance = registry.worlds.mount<WorldInstance>('new', (def) => def.mount({} as never))
  submitWorld(instance, frame)
  submitWorld(instance, { ...frame, now: 2 })
  submitWorld(instance, { ...frame, now: 3 })
  assert.deepEqual(calls, ['custom', 'disposed', 'default', 'default'])
  assert.equal(active, target)
  assert.equal(frame.renderer.autoClear, true)
  assert.equal(registry.errors[0].phase, 'render')
  registry.dispose()
  target.dispose()
})
