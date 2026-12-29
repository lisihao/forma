import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { Exposure, exposureTarget, meterHeight, meterWidth } from './exposure'
import { defaultCamera, type CameraPreset } from './camera-profile'
import { builtinLensDefinitions } from '../plugins/builtin-lenses'
import type { LensExtension } from '../plugins/types'

export type MeterState = {
  state: 'off' | 'unavailable' | 'metering' | 'adapting' | 'locked'
  ev: number
  target: number
  samples: number
  error?: string
}
type Reading =
  | { kind: 'ready' }
  | { kind: 'reading'; view: string }
  | { kind: 'scheduled'; timer: ReturnType<typeof setTimeout> }
  | { kind: 'failed'; error: string }
  | { kind: 'disposed' }

export function resolveLens(id: string, lens?: LensExtension): LensExtension {
  const value =
    lens ?? builtinLensDefinitions.find((item) => item.id === id) ?? builtinLensDefinitions[0]
  if (
    ![0, 1, 2].includes(value.mode) ||
    !Number.isFinite(value.barrel) ||
    (value.finish !== undefined && !['cinema', 'film', 'natural', 'glamour'].includes(value.finish))
  )
    throw Error(`Invalid lens optics: ${id}`)
  return { ...value }
}

/** This is a 768-byte meter, never another full-size image. The finishing
 * shader is the only pass over the drawable. One GPU read may be outstanding.
 * A later view is coalesced, and a superseded preset cannot restart the lens. */
export function lightMeter(renderer: THREE.WebGLRenderer, beauty: THREE.Texture, wake: () => void) {
  const target = new THREE.WebGLRenderTarget(meterWidth, meterHeight, { depthBuffer: false })
  const material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: { source: { value: beauty } },
    vertexShader: `
      varying vec2 coord;
      void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}
    `,
    fragmentShader: `
      varying vec2 coord;
      uniform sampler2D source;
      void main(){
        vec2 stats=vec2(0.);
        for(int i=0;i<9;i++){
          vec2 offset=vec2(float(i%3)-1.,float(i/3)-1.)/vec2(${meterWidth * 3}.,${meterHeight * 3}.);
          float y=dot(texture2D(source,coord+offset).rgb,vec3(.2126,.7152,.0722));
          stats+=vec2((log2(max(y,1./1024.))+10.)/14.,smoothstep(.55,1.65,y));
        }
        gl_FragColor=vec4(stats/9.,0.,1.);
      }
    `,
  })
  const quad = new FullScreenQuad(material)
  let preset: CameraPreset = defaultCamera
  let optics = resolveLens(defaultCamera)
  let exposure = new Exposure()
  let reading: Reading = { kind: 'ready' }
  let seen = '',
    samples = 0,
    nextSample = 0
  function setCamera(value: CameraPreset, lens?: LensExtension) {
    const next = resolveLens(value, lens)
    if (
      reading.kind === 'disposed' ||
      (value === preset &&
        next.mode === optics.mode &&
        next.barrel === optics.barrel &&
        next.finish === optics.finish)
    )
      return false
    if (reading.kind === 'scheduled') clearTimeout(reading.timer)
    nextSample = 0
    preset = value
    optics = next
    exposure = new Exposure()
    reading = { kind: 'ready' }
    seen = ''
    return true
  }
  function sample(key: string, now = performance.now()) {
    if (reading.kind === 'scheduled' && (key === seen || now >= nextSample)) {
      clearTimeout(reading.timer)
      reading = { kind: 'ready' }
    }
    if (optics.mode === 0 || reading.kind !== 'ready' || key === seen) return false
    // Throttle readbacks, not the scene. A single trailing wake measures
    // the final view even when the user stops between sample instants.
    if (now < nextSample) {
      const timer = setTimeout(
        () => {
          if (reading.kind !== 'scheduled' || reading.timer !== timer) return
          reading = { kind: 'ready' }
          wake()
        },
        Math.ceil(nextSample - now),
      )
      reading = { kind: 'scheduled', timer }
      return false
    }
    nextSample = now + 80
    const ticket = (reading = { kind: 'reading' as const, view: key })
    renderer.setRenderTarget(target)
    quad.render(renderer)
    renderer.setRenderTarget(null)
    const pixels = new Uint8Array(meterWidth * meterHeight * 4)
    renderer
      .readRenderTargetPixelsAsync(target, 0, 0, meterWidth, meterHeight, pixels)
      .then((buffer) => {
        if (reading !== ticket) return
        if (!buffer) throw Error('No pixel data returned by the light meter')
        samples++
        seen = ticket.view
        reading = { kind: 'ready' }
        exposure.read(exposureTarget(pixels), performance.now())
        wake()
      })
      .catch((e: unknown) => {
        if (reading !== ticket) return
        reading = { kind: 'failed', error: e instanceof Error ? e.message : String(e) }
        exposure = new Exposure()
        wake()
      })
    return true
  }
  return {
    setCamera,
    sample,
    get camera() {
      return preset
    },
    get optics() {
      return optics
    },
    get pending() {
      return reading.kind === 'reading' || reading.kind === 'scheduled'
    },
    get exposure() {
      return exposure
    },
    status(): MeterState {
      return {
        state:
          optics.mode === 0
            ? 'off'
            : reading.kind === 'failed'
              ? 'unavailable'
              : reading.kind === 'reading' || reading.kind === 'scheduled'
                ? 'metering'
                : exposure.moving
                  ? 'adapting'
                  : 'locked',
        ev: exposure.ev,
        target: exposure.target,
        samples,
        ...(reading.kind === 'failed' ? { error: reading.error } : {}),
      }
    },
    dispose() {
      if (reading.kind === 'scheduled') clearTimeout(reading.timer)
      reading = { kind: 'disposed' }
      material.dispose()
      quad.dispose()
      target.dispose()
    },
  }
}
