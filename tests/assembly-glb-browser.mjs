/** Run with a local Vite server on 5568. Downloads and reopens two independent GLBs. */
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const base = new URL(process.env.FORMA_URL || 'http://127.0.0.1:5568/').href
if (!['127.0.0.1', 'localhost'].includes(new URL(base).hostname))
  throw Error('Expected a local preview')
const output = 'test-results/assembly-glb'
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const errors = []
async function pageFor(id) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  page.on('pageerror', (error) => errors.push(error.message))
  page.__localRequests = []
  page.on('request', (request) => page.__localRequests.push(request.url()))
  await page.route('**/*', (route) => {
    const url = route.request().url()
    if (/^https?:/.test(url) && !url.startsWith(base)) return route.abort()
    return route.continue()
  })
  await page.goto(base + 'habitat.html?diagnostics#' + id)
  await page.waitForFunction(
    (id) => window.__habitat?.spec?.meta.id === id && window.__habitat?.stage?.metrics?.frames,
    id,
    { timeout: 60000 },
  )
  return page
}
function inspect(bytes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'glTF')
  assert.equal(bytes.readUInt32LE(4), 2)
  assert.equal(bytes.readUInt32LE(8), bytes.length)
  return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString())
}
async function download(page, filename) {
  const [item] = await Promise.all([
    page.waitForEvent('download', { timeout: 60000 }),
    page.click('.atelier-export-glb'),
  ])
  const path = `${output}/${filename}.glb`
  await item.saveAs(path)
  const bytes = await readFile(path)
  return { bytes, gltf: inspect(bytes) }
}
function componentBounds(gltf, id) {
  const node = gltf.nodes.findIndex((item) => item.extras?.formaComponentId === id)
  assert.ok(node >= 0)
  const boxes = []
  function walk(index) {
    const item = gltf.nodes[index]
    if (item.mesh !== undefined)
      for (const primitive of gltf.meshes[item.mesh].primitives) {
        const accessor = gltf.accessors[primitive.attributes.POSITION]
        boxes.push([accessor.min, accessor.max])
      }
    for (const child of item.children ?? []) walk(child)
  }
  walk(node)
  return boxes
}
async function view(page, name, bytes) {
  const info = await page.evaluate(async (base64) => {
    const THREE = await import('/node_modules/three/build/three.module.js')
    const { GLTFLoader } = await import('/node_modules/three/examples/jsm/loaders/GLTFLoader.js')
    const raw = atob(base64),
      data = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i)
    const loaded = await new GLTFLoader().parseAsync(data.buffer, '')
    const canvas = document.createElement('canvas')
    canvas.id = 'glb-verification'
    document.body.append(canvas)
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
    renderer.setSize(900, 650, false)
    renderer.setClearColor(0xe8e6df)
    const scene = new THREE.Scene(),
      box = new THREE.Box3().setFromObject(loaded.scene)
    const center = box.getCenter(new THREE.Vector3()),
      size = box.getSize(new THREE.Vector3())
    const extent = Math.max(size.x, size.y, size.z)
    if (!(extent > 0)) throw Error('empty GLB')
    const camera = new THREE.PerspectiveCamera(35, 900 / 650, extent / 1000, extent * 100)
    camera.position.copy(center).add(new THREE.Vector3(extent * 1.5, extent * 1.15, extent * 2.1))
    camera.lookAt(center)
    scene.add(loaded.scene, new THREE.HemisphereLight(0xffffff, 0x777777, 2))
    const light = new THREE.DirectionalLight(0xffffff, 3)
    light.position.set(3, 8, 5)
    scene.add(light)
    renderer.render(scene, camera)
    let meshes = 0
    loaded.scene.traverse((node) => {
      if (node.isMesh) meshes++
    })
    return { meshes, size: size.toArray() }
  }, bytes.toString('base64'))
  assert.ok(info.meshes > 0)
  await page.locator('#glb-verification').screenshot({ path: `${output}/${name}-viewer.png` })
  return info
}
try {
  const villa = await pageFor('seaside-residence')
  await villa.click('#atelier-open')
  assert.equal(
    villa.__localRequests.some((url) => /widget-assembly\/export|GLTFExporter/.test(url)),
    false,
  )
  const closed = await download(villa, 'residence-closed')
  assert.ok(villa.__localRequests.some((url) => /widget-assembly\/export/.test(url)))
  assert.ok(villa.__localRequests.some((url) => /GLTFExporter/.test(url)))
  await villa.locator('#atelier-door_angle').press('End')
  await villa.waitForFunction(() => window.__habitat.spec.widgets[0].config.values.door_angle === 90)
  await villa.locator('#atelier-window_width').press('Home')
  await villa.waitForFunction(() => window.__habitat.spec.widgets[0].config.values.window_width === 6)
  const house = await download(villa, 'residence-open-edited')
  const houseNodes = house.gltf.nodes ?? []
  assert.ok(houseNodes.some((node) => node.extras?.formaComponentId === 'villa--door'))
  assert.ok(houseNodes.some((node) => node.extras?.formaComponentId === 'villa--window'))
  assert.ok(houseNodes.some((node) => node.extras?.formaStepId === 'roof'))
  assert.ok(house.gltf.materials.length > 2)
  const lights = house.gltf.extensions?.KHR_lights_punctual?.lights ?? []
  assert.ok(
    lights.some(
      (light) =>
        Math.abs(light.intensity - 7.5 * 0.087 ** 2) < 1e-8 &&
        Math.abs(light.range - 4.4 * 0.087) < 1e-8,
    ),
  )
  assert.notDeepEqual(
    componentBounds(house.gltf, 'villa--door'),
    componentBounds(closed.gltf, 'villa--door'),
  )
  const root = houseNodes.find((node) => node.extras?.formaId === 'villa')
  assert.ok(
    root &&
      Math.abs(root.scale[0] - 0.087) < 1e-8 &&
      Math.abs(root.rotation[1] - Math.sin((-12 * Math.PI) / 360)) < 1e-8,
  )
  const transformed = await villa.evaluate(async () => {
    const { exportAssemblyGLB } = await import('/plugins/widget-assembly/export.ts')
    const config = structuredClone(window.__habitat.spec.widgets[0].config)
    config.position = [0.2, -0.1]
    config.angle = 32
    config.scale = 0.1
    const bytes = await exportAssemblyGLB(config, { id: 'villa', title: 'House' })
    const view = new DataView(bytes),
      length = view.getUint32(12, true)
    const data = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, length)))
    const node = data.nodes.find((n) => n.extras?.formaId === 'villa')
    config.progress = 0
    const empty = await exportAssemblyGLB(config, { id: 'villa', title: 'House' })
    const ev = new DataView(empty),
      ej = JSON.parse(new TextDecoder().decode(new Uint8Array(empty, 20, ev.getUint32(12, true))))
    const roof = {
      scale: 1,
      design: {
        parameters: [],
        steps: [
          {
            id: 'roof',
            title: 'Roof',
            pieces: [
              { shape: 'pyramid', size: [4, 2, 6], at: [0, 0, 0], finish: 'matte' },
              { shape: 'prism', size: [2, 1, 3], at: [4, 0, 0], finish: 'matte' },
            ],
          },
        ],
      },
    }
    const roofBytes = await exportAssemblyGLB(roof, { id: 'example', title: 'Example' })
    const rv = new DataView(roofBytes),
      rj = JSON.parse(new TextDecoder().decode(new Uint8Array(roofBytes, 20, rv.getUint32(12, true))))
    return { node, emptyMeshes: ej.meshes?.length ?? 0, roofPrimitives: rj.meshes?.length ?? 0 }
  })
  assert.deepEqual(transformed.node.translation, [0.2, 0, -0.1])
  assert.deepEqual(transformed.node.scale, [0.1, 0.1, 0.1])
  assert.ok(Math.abs(transformed.node.rotation[1] - Math.sin((32 * Math.PI) / 360)) < 1e-8)
  assert.equal(transformed.emptyMeshes, 0)
  assert.ok(transformed.roofPrimitives > 0)
  const houseView = await view(villa, 'residence', house.bytes)
  await villa.close()
  const speaker = await pageFor('seaside-speaker')
  await speaker.click('#atelier-open')
  await speaker.locator('#atelier-cabinet_width').press('Home')
  const other = await download(speaker, 'speaker-edited')
  assert.ok(other.gltf.nodes.some((node) => node.extras?.formaStepId === 'woofer'))
  const speakerView = await view(speaker, 'speaker', other.bytes)
  await speaker.close()
  const partial = await pageFor('seaside-residence')
  await partial.selectOption('#assembly-step', '4')
  await partial.click('#atelier-open')
  const four = await download(partial, 'residence-step4')
  assert.ok(four.gltf.nodes.some((node) => node.extras?.formaStepId === 'ground_glass'))
  assert.ok(!four.gltf.nodes.some((node) => node.extras?.formaStepId === 'roof'))
  await partial.close()
  const customer = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await customer.route('**/habitat.html?*', async (route) => {
    const response = await route.fetch(),
      html = await response.text()
    await route.fulfill({
      response,
      body: html.replace('</head>', '<meta name="forma-delivery" content="viewer/1"></head>'),
    })
  })
  await customer.goto(base + 'habitat.html?diagnostics#seaside-residence')
  await customer.waitForFunction(
    () => window.__habitat?.spec?.meta.id === 'seaside-residence',
    undefined,
    { timeout: 60000 },
  )
  assert.equal(await customer.locator('.atelier-export-glb').isVisible(), false)
  const readOnly = await customer.evaluate(() => {
    const before = window.__habitat.spec.widgets[0].config.progress ?? 10
    const step = document.querySelector('#assembly-step')
    step.value = '1'
    step.dispatchEvent(new Event('change', { bubbles: true }))
    return (window.__habitat.spec.widgets[0].config.progress ?? 10) === before
  })
  assert.equal(readOnly, true)
  const denied = await customer.evaluate(async () => {
    try {
      const { exportAssemblyGLB } = await import('/plugins/widget-assembly/export.ts')
      await exportAssemblyGLB({}, { id: 'x', title: 'x' })
      return false
    } catch (e) {
      return String(e).includes('客户查看版不能导出')
    }
  })
  assert.equal(denied, true)
  await customer.close()
  assert.deepEqual(errors, [])
  const report = {
    house: { bytes: house.bytes.length, ...houseView },
    speaker: { bytes: other.bytes.length, ...speakerView },
    step4Bytes: four.bytes.length,
    customerDenied: denied,
    customerReadOnly: readOnly,
    lazyLoaded: true,
    errors,
  }
  await writeFile(`${output}/verification.json`, JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report))
} finally {
  await browser.close()
}
