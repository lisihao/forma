import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene } from 'three'
import { polyline } from '../src/motion/route'
import { MotionDirector } from '../src/habitat/motion-director'
import { plugins } from '../src/plugins/runtime'
import { publishObstacles } from '../src/navigation/room'
import type { Point, Obstacle, NavigationProfile } from '../src/navigation/types'
import { seating } from '../plugins/world-coastal-valley/seats'

test('arc length drives the feet through corners, with continuous heading and no corner cutting', () => {
  const track = polyline([
    [0, 0, 0],
    [0, 0, 2],
    [3, 0, 2],
  ])
  assert.equal(track.length, 5)
  assert.deepEqual(track.point(2).toArray(), [0, 0, 2])
  assert.deepEqual(track.remaining(2), [[3, 0, 2]])
  assert.ok(Math.abs(track.heading(2) - Math.PI / 4) < 1e-6)
  assert.ok(Math.abs(track.heading(2.001) - track.heading(1.999)) < 0.01)
  assert.deepEqual(track.point(3).toArray(), [1, 0, 2])
})

test('an invalidated walk restarts at the last frame, keeps gait, and stops on a sealed corridor', async (t) => {
  const scene = new Scene()
  const provider = 'test-floor'
  const room: NavigationProfile = {
    floor: [-4, 4, -4, 4],
    body: { radius: 0.27, height: 1.78 },
    provider,
    obstacles: [],
  }
  const piece = {}
  let revisions = 0,
    disposed = false,
    boxes: readonly Obstacle[] = []
  const calls: Point[] = []
  const id = 'fixture-nav'
  assert.ok(
    plugins.install({
      id,
      apiVersion: 1,
      title: 'Test floor',
      version: '1.0.0',
      description: 'A controlled navigation surface',
      register(host) {
        host.navigation.register({
          id: provider,
          title: 'Floor',
          async create(floor, body, signal) {
            assert.equal(floor.indices.length, 6)
            assert.deepEqual(body, room.body)
            signal.addEventListener('abort', () => (disposed = true))
            return {
              get revision() {
                return revisions
              },
              get disposed() {
                return disposed
              },
              dispose() {
                disposed = true
              },
              setObstacles(next) {
                if (JSON.stringify(boxes) !== JSON.stringify(next)) revisions++
                boxes = next
              },
              path(a, b) {
                calls.push([...a])
                if (boxes.some((box) => box.id === 'wall'))
                  return { reachable: false, lengthM: 0, waypoints: [] }
                const points: Point[] = boxes.some((box) => box.id === 'urn')
                  ? [a, [1, 0, 1], b]
                  : [a, b]
                return { reachable: true, waypoints: points, lengthM: polyline(points).length }
              },
              isPathValid(points) {
                assert.ok(points.length >= 2)
                return !boxes.some((b) => ['urn', 'wall'].includes(b.id))
              },
            }
          },
        })
      },
    }),
  )
  const actor = { motionCaps: () => ({ vrma: true }), prepareMotion: async () => undefined }
  const director = new MotionDirector(
    {
      scene,
      navigation: () => room,
      actor: {
        active: true,
        call: (_: string, fn: (a: typeof actor) => unknown) => fn(actor),
      } as unknown as ConstructorParameters<typeof MotionDirector>[0]['actor'],
      reduced: false,
      position: () => ({ at: [0, 0, 2], yaw: 0 }),
      busy: () => false,
      request() {},
      clear() {},
      cue() {},
    },
    seating,
  )
  t.after(() => {
    director.dispose()
    plugins.uninstall(id)
  })
  const start = (id: string) =>
    director.submit({
      v: 1,
      id,
      actorId: 'aiCompanion',
      op: 'sit',
      seat: seating[1].ref,
      style: 'composed',
    })
  const put = (id: string) =>
    publishObstacles(scene, piece, [{ id, center: [2, 0.4, -1], size: [0.8, 0.8, 0.8] }])
  assert.equal((await start('moving')).event, 'started')
  const time = performance.now() / 1000 + 1.5
  scene.getObjectByName(seating[0].ref.objectId)!.position.x += 0.35
  const a = director.step(time).frame!
  assert.equal(a.phase, 'approach')
  assert.equal(a.base?.id, 'accad-walk-cycle')
  assert.equal(calls.length, 1, 'an unrelated obstacle did not require a new route')
  assert.equal(
    boxes.find((b) => b.id === 'seat:' + seating[0].ref.objectId)?.center[0],
    seating[0].origin[0] + 0.35,
  )
  put('urn')
  const b = director.step(time + 0.02).frame!
  assert.deepEqual(calls[1], a.root)
  assert.deepEqual(b.root, a.root)
  assert.equal(b.yaw, a.yaw)
  assert.equal(b.travel, a.travel)
  assert.equal(b.stride, a.stride)
  assert.equal(director.route?.replans, 1)
  const c = director.step(time + 0.6).frame!
  put('wall')
  const stop = director.step(time + 0.62).frame!
  assert.deepEqual(stop.root, c.root)
  assert.equal(director.events.at(-1)?.event, 'blocked')
  assert.equal(director.events.at(-1)?.reason, 'unreachable')
  assert.ok(!director.pending && !director.seated)
  assert.deepEqual(room.obstacles, [])
  plugins.disable(id)
  assert.ok(disposed)
  assert.equal((await start('fallback')).event, 'started')
  assert.equal(director.route?.provider, 'direct')
  assert.equal(director.route?.waypoints.length, 2)
})
