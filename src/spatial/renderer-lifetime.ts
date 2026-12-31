import * as THREE from 'three'

/** Three's renderer owns a small set of GL objects created while its context
 * is initialized. Some versions do not delete those objects in dispose().
 * Capture only synchronous construction, then restore the original context
 * methods so normal rendering pays no tracking cost. The caller must dispose
 * scene-owned objects before calling release(). */
export function captureRenderer(
  canvas: HTMLCanvasElement,
  create: () => THREE.WebGLRenderer,
  contextAttributes: WebGLContextAttributes = { antialias: true, alpha: false },
) {
  const gl = canvas.getContext('webgl2', contextAttributes)
  if (!gl) throw Error('WebGL2 不可用')
  const textures: WebGLTexture[] = []
  const framebuffers: WebGLFramebuffer[] = []
  const originalTexture = Object.getOwnPropertyDescriptor(gl, 'createTexture')
  const originalFramebuffer = Object.getOwnPropertyDescriptor(gl, 'createFramebuffer')
  const createTexture = gl.createTexture
  const createFramebuffer = gl.createFramebuffer
  Object.defineProperty(gl, 'createTexture', {
    configurable: true,
    value() {
      const resource = createTexture.call(gl)
      if (resource) textures.push(resource)
      return resource
    },
  })
  Object.defineProperty(gl, 'createFramebuffer', {
    configurable: true,
    value() {
      const resource = createFramebuffer.call(gl)
      if (resource) framebuffers.push(resource)
      return resource
    },
  })
  let renderer: THREE.WebGLRenderer
  try {
    renderer = create()
  } catch (error) {
    for (const texture of textures) gl.deleteTexture(texture)
    for (const framebuffer of framebuffers) gl.deleteFramebuffer(framebuffer)
    throw error
  } finally {
    if (originalTexture) Object.defineProperty(gl, 'createTexture', originalTexture)
    else delete (gl as unknown as Record<string, unknown>).createTexture
    if (originalFramebuffer) Object.defineProperty(gl, 'createFramebuffer', originalFramebuffer)
    else delete (gl as unknown as Record<string, unknown>).createFramebuffer
  }
  let released = false
  return {
    renderer,
    release() {
      if (released) return
      released = true
      // All caller-owned materials were disposed before this function. Remaining
      // programs belong exclusively to this renderer and are no longer in use.
      for (const program of renderer.info.programs?.slice() ?? []) {
        if (program.program && gl.isProgram(program.program as WebGLProgram)) program.destroy()
      }
      renderer.dispose()
      for (const texture of textures) if (gl.isTexture(texture)) gl.deleteTexture(texture)
      // WebGL reports false for a newly created framebuffer until first bind;
      // delete even unbound handles, which are still owned by this renderer.
      for (const framebuffer of framebuffers) gl.deleteFramebuffer(framebuffer)
    },
  }
}
