import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright-core'

const port = 5539
const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { stdio: 'ignore' },
)
let browser
try {
  const url = `http://127.0.0.1:${port}/`
  let ready = false
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) throw new Error('Vite exited before startup')
    try {
      if ((await fetch(url)).ok) {
        ready = true
        break
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  if (!ready) throw new Error('Vite startup timed out')
  browser = await chromium.launch({ headless: true, channel: 'chrome' })
  const page = await browser.newPage()
  await page.goto(url)
  const result = await page.evaluate(async () => {
    const { exportPhotoGLB } = await import('/plugins/widget-photo-solid/export.ts')
    const { GLTFLoader } = await import('/node_modules/three/examples/jsm/loaders/GLTFLoader.js')
    const THREE = await import('/node_modules/three/build/three.module.js')
    const texture = 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'
    const input = {
      position: [9, 7],
      angle: 37,
      height: 28,
      depth: 20,
      stand: 'oval',
      finish: 'stone',
      tone: 'ivory',
      width: 16,
      rows: 16,
      field: btoa(String.fromCharCode(...new Uint8Array(256).fill(128))),
      texture,
      progress: 3,
    }
    const croppedField = Uint8Array.from({ length: 256 }, (_, index) =>
      index >= 32 && index < 224 ? 128 : 0,
    )
    const croppedBytes = await exportPhotoGLB({
      ...input,
      field: btoa(String.fromCharCode(...croppedField)),
      stand: 'none',
      height: 41,
    })
    const cropped = await new Promise((resolve, reject) =>
      new GLTFLoader().parse(croppedBytes, '', resolve, reject),
    )
    let croppedFront
    cropped.scene.traverse((object) => {
      if (object.isMesh && object.material.map) croppedFront = object
    })
    if (!croppedFront) throw new Error('Cropped GLB contains no textured front')
    const croppedBox = new THREE.Box3().setFromObject(croppedFront)
    const bytes = await exportPhotoGLB(input)
    const view = new DataView(bytes)
    const json = JSON.parse(
      new TextDecoder().decode(new Uint8Array(bytes, 20, view.getUint32(12, true))).trim(),
    )
    const scene = await new Promise((resolve, reject) =>
      new GLTFLoader().parse(bytes, '', resolve, reject),
    )
    let textured
    scene.scene.traverse((object) => {
      if (object.isMesh && object.material.map) textured = object
    })
    if (!textured) throw new Error('GLB contains no textured front')
    const bounds = new THREE.Box3().setFromObject(textured)
    return {
      magic: view.getUint32(0, true),
      version: view.getUint32(4, true),
      size: bytes.byteLength,
      height: bounds.max.y - bounds.min.y,
      croppedHeight: croppedBox.max.y - croppedBox.min.y,
      embeddedImages: json.images?.filter((image) => image.bufferView !== undefined).length ?? 0,
      materialCount: json.materials?.length ?? 0,
      meshCount: json.meshes?.length ?? 0,
      rotation: textured.getWorldQuaternion(new THREE.Quaternion()).y,
      external: json.buffers?.some((buffer) => buffer.uri) || json.images?.some((image) => image.uri),
      text: JSON.stringify(json),
    }
  })
  assert.equal(result.magic, 0x46546c67)
  assert.equal(result.version, 2)
  assert.ok(Math.abs(result.height - 0.28) < 1e-5, `actual body height ${result.height}`)
  assert.ok(
    Math.abs(result.croppedHeight - 0.41) < 1e-5,
    `actual cropped body height ${result.croppedHeight}`,
  )
  assert.ok(result.embeddedImages >= 1)
  assert.ok(result.materialCount >= 2 && result.meshCount >= 2, 'body materials and stand expected')
  assert.ok(
    Math.abs(result.rotation - Math.sin((37 * Math.PI) / 360)) < 1e-5,
    'object rotation expected',
  )
  assert.ok(!result.external, 'GLB must not refer to external images or buffers')
  assert.ok(!result.text.includes('assemblyPart'))
  console.log(JSON.stringify(result, (key, value) => (key === 'text' ? undefined : value), 2))
} finally {
  await browser?.close()
  server.kill('SIGTERM')
}
