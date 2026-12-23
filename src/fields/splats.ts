import { basis } from '../places/camera'
import type { Eye } from '../places/camera'
import type { Cloud } from './surface'

const BACKGROUND = [239, 239, 235] as const
const NEAR = 0.02
const MAX_SIZE = 128

type Renderer = {
  kind: 'cpu' | 'gpu'
  draw: (cloud: Cloud, eye: Eye, width: number, height: number) => void
  dispose: () => void
}

function validate(cloud: Cloud, eye: Eye, width: number, height: number) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 2 ||
    height < 2 ||
    width > 4096 ||
    height > 4096
  )
    throw Error('Invalid render dimensions')
  if (
    !eye ||
    !Array.isArray(eye.at) ||
    eye.at.length !== 3 ||
    ![...eye.at, eye.yaw, eye.pitch, eye.fov].every(Number.isFinite) ||
    eye.fov < 6 ||
    eye.fov > 110
  )
    throw Error('Invalid camera')
  if (
    !cloud ||
    !(cloud.positions instanceof Float32Array) ||
    !(cloud.colors instanceof Uint8Array) ||
    !(cloud.radii instanceof Float32Array) ||
    cloud.positions.length !== cloud.radii.length * 3 ||
    cloud.colors.length !== cloud.positions.length ||
    cloud.radii.length > 512 * 512
  )
    throw Error('Invalid splat cloud')
  for (const v of cloud.positions) if (!Number.isFinite(v)) throw Error('Invalid splat position')
  for (const v of cloud.radii) if (!Number.isFinite(v) || v <= 0) throw Error('Invalid splat radius')
}

function cpu(canvas: HTMLCanvasElement): Renderer {
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('Canvas 2D unavailable')
  let disposed = false
  return {
    kind: 'cpu',
    draw(cloud, eye, width, height) {
      if (disposed) throw Error('Renderer disposed')
      validate(cloud, eye, width, height)
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      const image = ctx.createImageData(width, height),
        pixels = image.data
      const depth = new Float32Array(width * height)
      depth.fill(Infinity)
      for (let p = 0; p < pixels.length; p += 4) {
        pixels[p] = BACKGROUND[0]
        pixels[p + 1] = BACKGROUND[1]
        pixels[p + 2] = BACKGROUND[2]
        pixels[p + 3] = 255
      }
      const { forward, right, up, tan } = basis(eye)
      for (let i = 0; i < cloud.radii.length; i++) {
        const k = i * 3,
          x = cloud.positions[k] - eye.at[0],
          y = cloud.positions[k + 1] - eye.at[1],
          z = cloud.positions[k + 2] - eye.at[2]
        const d = x * forward[0] + y * forward[1] + z * forward[2]
        if (d < NEAR) continue
        const sx = width / 2 + ((x * right[0] + y * right[1] + z * right[2]) * height) / (2 * tan * d)
        const sy = height / 2 - ((x * up[0] + y * up[1] + z * up[2]) * height) / (2 * tan * d)
        const size = Math.max(1, Math.min(MAX_SIZE, (cloud.radii[i] * height) / (tan * d))),
          radius = size / 2
        const x0 = Math.max(0, Math.ceil(sx - radius - 0.5)),
          x1 = Math.min(width - 1, Math.floor(sx + radius - 0.5))
        const y0 = Math.max(0, Math.ceil(sy - radius - 0.5)),
          y1 = Math.min(height - 1, Math.floor(sy + radius - 0.5))
        for (let py = y0; py <= y1; py++)
          for (let px = x0; px <= x1; px++) {
            const ux = (px + 0.5 - sx) / radius,
              uy = (py + 0.5 - sy) / radius,
              r2 = ux * ux + uy * uy
            const at = py * width + px
            if (r2 > 1 || d >= depth[at]) continue
            depth[at] = d
            const glow = 0.88 + 0.12 * Math.exp(-3 * r2),
              p = at * 4
            pixels[p] = cloud.colors[k] * glow
            pixels[p + 1] = cloud.colors[k + 1] * glow
            pixels[p + 2] = cloud.colors[k + 2] * glow
          }
      }
      ctx.putImageData(image, 0, 0)
    },
    dispose() {
      disposed = true
    },
  }
}

const vertex = `#version 300 es
in vec3 position; in vec3 color; in float radius;
uniform vec3 camera; uniform vec3 forward; uniform vec3 right; uniform vec3 up;
uniform float tangent; uniform float aspect; uniform float viewportHeight; uniform float maxSize;
out vec3 tint;
void main() {
  vec3 d = position - camera; float z = dot(d, forward);
  gl_Position = vec4(dot(d,right)/(tangent*aspect), dot(d,up)/tangent, z - 0.04, z);
  gl_PointSize = clamp(radius * viewportHeight / (tangent * max(z, 0.02)), 1.0, maxSize);
  tint = color;
}`
const fragment = `#version 300 es
precision highp float;
in vec3 tint; out vec4 outColor;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0; float r2 = dot(p,p);
  if (r2 > 1.0) discard;
  outColor = vec4(tint * (0.88 + 0.12 * exp(-3.0*r2)), 1.0);
}`

function gpu(canvas: HTMLCanvasElement): Renderer {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: true })
  if (!gl) throw Error('WebGL2 unavailable')
  const shader = (type: number, source: string) => {
    const s = gl.createShader(type)
    if (!s) throw Error('WebGL shader allocation failed')
    gl.shaderSource(s, source)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const reason = gl.getShaderInfoLog(s)
      gl.deleteShader(s)
      throw Error(`WebGL shader compilation failed: ${reason}`)
    }
    return s
  }
  const vs = shader(gl.VERTEX_SHADER, vertex),
    fs = shader(gl.FRAGMENT_SHADER, fragment)
  const program = gl.createProgram()
  if (!program) throw Error('WebGL program allocation failed')
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const reason = gl.getProgramInfoLog(program)
    gl.deleteProgram(program)
    throw Error(`WebGL program link failed: ${reason}`)
  }
  const vao = gl.createVertexArray(),
    buffers = [gl.createBuffer(), gl.createBuffer(), gl.createBuffer()]
  if (!vao || buffers.some((b) => !b)) throw Error('WebGL buffer allocation failed')
  gl.bindVertexArray(vao)
  for (const [i, name, size, type, normalized] of [
    [0, 'position', 3, gl.FLOAT, false],
    [1, 'color', 3, gl.UNSIGNED_BYTE, true],
    [2, 'radius', 1, gl.FLOAT, false],
  ] as const) {
    const location = gl.getAttribLocation(program, name)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers[i])
    gl.enableVertexAttribArray(location)
    gl.vertexAttribPointer(location, size, type, normalized, 0, 0)
  }
  const uniform = (name: string) => gl.getUniformLocation(program, name)
  const locations = {
    camera: uniform('camera'),
    forward: uniform('forward'),
    right: uniform('right'),
    up: uniform('up'),
    tangent: uniform('tangent'),
    aspect: uniform('aspect'),
    height: uniform('viewportHeight'),
    maxSize: uniform('maxSize'),
  }
  const maxSize = Math.min(MAX_SIZE, (gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array)[1])
  let cached: Cloud | undefined,
    disposed = false
  return {
    kind: 'gpu',
    draw(cloud, eye, width, height) {
      if (disposed) throw Error('Renderer disposed')
      if (gl.isContextLost()) throw Error('WebGL context lost')
      validate(cloud, eye, width, height)
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      gl.viewport(0, 0, width, height)
      gl.clearColor(...(BACKGROUND.map((c) => c / 255) as [number, number, number]), 1)
      gl.clearDepth(1)
      gl.enable(gl.DEPTH_TEST)
      gl.depthFunc(gl.LESS)
      gl.disable(gl.BLEND)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.useProgram(program)
      gl.bindVertexArray(vao)
      if (cached !== cloud) {
        for (const [i, data] of [cloud.positions, cloud.colors, cloud.radii].entries()) {
          gl.bindBuffer(gl.ARRAY_BUFFER, buffers[i])
          gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
        }
        cached = cloud
      }
      const b = basis(eye)
      gl.uniform3fv(locations.camera, eye.at)
      gl.uniform3fv(locations.forward, b.forward)
      gl.uniform3fv(locations.right, b.right)
      gl.uniform3fv(locations.up, b.up)
      gl.uniform1f(locations.tangent, b.tan)
      gl.uniform1f(locations.aspect, width / height)
      gl.uniform1f(locations.height, height)
      gl.uniform1f(locations.maxSize, maxSize)
      gl.drawArrays(gl.POINTS, 0, cloud.radii.length)
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const buffer of buffers) gl.deleteBuffer(buffer)
      gl.deleteVertexArray(vao)
      gl.deleteProgram(program)
    },
  }
}

/** Clouds are immutable after first draw; replace the cloud to upload changed attributes. */
export function createSplats(canvas: HTMLCanvasElement, mode: 'cpu' | 'gpu' | 'auto'): Renderer {
  if (mode === 'cpu') return cpu(canvas)
  if (mode === 'gpu') return gpu(canvas)
  if (mode !== 'auto') throw Error('Invalid renderer mode')
  // Probe a disposable canvas: a failed WebGL attempt must not lock the caller's canvas.
  const probe = canvas.ownerDocument.createElement('canvas')
  try {
    const renderer = gpu(probe)
    renderer.dispose()
  } catch {
    return cpu(canvas)
  }
  // If startup on the real canvas fails it may already be locked; report the error.
  return gpu(canvas)
}
