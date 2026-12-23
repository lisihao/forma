/** Capability probe against the four feature gates and workgroup size of
 * 3merillon/mote@874911a. No remote code, shaders or terrain allocations. */
import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { once } from 'node:events'
const browser = await chromium.launch({ channel: 'chrome' })
const server = createServer((_, res) => {
  res.setHeader('Content-Type', 'text/html')
  res.end('<title>Device test</title>')
})
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const page = await browser.newPage()
  await page.goto('http://127.0.0.1:' + server.address().port)
  const result = await page.evaluate(async () => {
    const adapter = await navigator.gpu?.requestAdapter()
    if (!adapter) return { available: false, reason: 'No WebGPU adapter' }
    const requiredFeatures = [
      'atomic-vec2u-min-max',
      'subgroups',
      'texture-formats-tier1',
      'float32-filterable',
    ]
    const missing = requiredFeatures.filter((f) => !adapter.features.has(f))
    const { maxBufferSize, maxStorageBufferBindingSize, maxComputeWorkgroupStorageSize } =
      adapter.limits
    const info = {
      vendor: adapter.info.vendor,
      architecture: adapter.info.architecture,
      fallback: adapter.info.isFallbackAdapter,
      missing,
      maxBufferSize,
      maxStorageBufferBindingSize,
      maxComputeWorkgroupStorageSize,
    }
    if (missing.length || maxComputeWorkgroupStorageSize < 25600) return { ...info, available: false }
    if (adapter.features.has('timestamp-query')) requiredFeatures.push('timestamp-query')
    const gpu = await adapter.requestDevice({
      requiredFeatures,
      requiredLimits: {
        maxBufferSize,
        maxStorageBufferBindingSize,
        maxComputeWorkgroupStorageSize: 25600,
      },
    })
    const available = !!gpu
    gpu.destroy()
    return { ...info, available, requiredFeatures }
  })
  console.log(JSON.stringify({ browser: browser.version(), ...result }, null, 2))
} finally {
  server.close()
  await browser.close()
}
