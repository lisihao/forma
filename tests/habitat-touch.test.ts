import { test } from 'node:test'
import assert from 'node:assert/strict'
import { installGestures } from '../src/habitat/touch'

test('touch focus follows the completed tap and survives touch pointerleave', async () => {
  const previous = globalThis.window
  const windowTarget = new EventTarget()
  Object.assign(globalThis, { window: windowTarget })
  const canvas = Object.assign(new EventTarget(), {
    style: { cursor: '' },
    setPointerCapture() {},
  })
  const calls: string[] = []
  const dispose = installGestures(canvas as unknown as HTMLCanvasElement, {
    pick: (x) => (x > 22 ? 'task/edit' : 'entry/camera'),
    hover: (key, mode) => calls.push(`hover:${key ?? ''}:${mode ?? ''}`),
    canEdit: () => true,
    orbit: () => calls.push('orbit'),
    zoom: () => {},
    drag: () => calls.push('drag'),
    end: (_key, _x, _y, moved) => calls.push(`end:${moved}`),
  })
  const pointer = (type: string, x: number, pointerType = 'touch') => {
    const event = new Event(type)
    Object.assign(event, { pointerId: 1, pointerType, clientX: x, clientY: 0, button: 0 })
    canvas.dispatchEvent(event)
  }
  try {
    pointer('pointerdown', 0)
    pointer('pointerup', 0)
    pointer('pointerleave', 0)
    assert.deepEqual(calls, ['hover::', 'end:false', 'hover:entry/camera:focus'])
    calls.length = 0
    pointer('pointerdown', 0)
    pointer('pointermove', 10)
    pointer('pointerup', 10)
    assert.deepEqual(calls, ['hover::', 'drag', 'end:true', 'hover::'])
    calls.length = 0
    pointer('pointerdown', 0)
    await new Promise((resolve) => setTimeout(resolve, 425))
    pointer('pointermove', 30)
    pointer('pointerup', 30)
    assert.deepEqual(calls, [
      'hover::',
      'hover:entry/camera:peek',
      'hover:task/edit:peek',
      'hover:task/edit:focus',
    ])
    calls.length = 0
    pointer('pointerdown', 0, 'mouse')
    pointer('pointerup', 0, 'mouse')
    assert.deepEqual(calls, ['hover::', 'hover:entry/camera:', 'end:false', 'hover::'])
  } finally {
    dispose()
    Object.assign(globalThis, { window: previous })
  }
})

test('a press discarded by a branch change cannot commit into the next session', () => {
  const previous = globalThis.window
  Object.assign(globalThis, { window: new EventTarget() })
  const canvas = Object.assign(new EventTarget(), { style: { cursor: '' }, setPointerCapture() {} })
  let revision = 0
  const drops: (string | undefined)[] = []
  const dispose = installGestures(canvas as unknown as HTMLCanvasElement, {
    gestureOwner() {
      const captured = revision
      return () => revision === captured
    },
    pick: () => 'entry/camera',
    hover() {},
    zoom() {},
    orbit() {},
    drag() {},
    canEdit: () => true,
    end: (key) => drops.push(key),
  })
  function send(type: string, x = 0) {
    canvas.dispatchEvent(
      Object.assign(new Event(type), {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: x,
        clientY: 0,
        button: 0,
      }),
    )
  }
  try {
    send('pointerdown')
    revision++
    send('pointerup')
    assert.deepEqual(drops, [])
    send('pointerdown')
    send('pointermove', 36)
    revision++
    send('pointerup', 36)
    assert.deepEqual(drops, [undefined])
    send('pointerdown')
    send('pointerup')
    assert.deepEqual(drops, [undefined, 'entry/camera'])
  } finally {
    dispose()
    Object.assign(globalThis, { window: previous })
  }
})
