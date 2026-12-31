import * as THREE from 'three'

// Rasterize the bottom envelope into a small height field once. The first
// three taps hug the feet, the remaining widths integrate soft sky occlusion.
// No GPU readback and no screen-facing blob or per-frame shadow pass.
function envelope(root: THREE.Object3D, center: THREE.Vector3, span: number, side: number) {
  const heights = new Float32Array(side * side).fill(1)
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3()
  root.updateWorldMatrix(true, true)
  root.traverseVisible((mesh) => {
    if (!(mesh instanceof THREE.Mesh) || !mesh.castShadow) return
    const geometry = mesh.geometry as THREE.BufferGeometry
    const position = geometry.getAttribute('position'),
      index = geometry.index
    const point = (p: THREE.Vector3, i: number) => {
      p.fromBufferAttribute(position, index ? index.getX(i) : i)
        .applyMatrix4(mesh.matrixWorld)
        .sub(center)
        .divideScalar(span)
      p.x = (p.x + 0.5) * side - 0.5
      p.z = (0.5 - p.z) * side - 0.5
    }
    for (let i = 0; i < (index?.count ?? position.count); i += 3) {
      point(a, i)
      point(b, i + 1)
      point(c, i + 2)
      if (Math.min(a.y, b.y, c.y) > 0.32) continue
      const bx = b.x - a.x,
        bz = b.z - a.z,
        cx = c.x - a.x,
        cz = c.z - a.z
      const det = bx * cz - bz * cx
      if (Math.abs(det) < 1e-6) continue
      const left = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x)))
      const right = Math.min(side - 1, Math.max(a.x, b.x, c.x))
      const top = Math.max(0, Math.ceil(Math.min(a.z, b.z, c.z)))
      const bottom = Math.min(side - 1, Math.max(a.z, b.z, c.z))
      for (let y = top; y <= bottom; y++)
        for (let x = left; x <= right; x++) {
          const u = ((x - a.x) * cz - (y - a.z) * cx) / det,
            v = ((y - a.z) * bx - (x - a.x) * bz) / det
          if (u < -1e-5 || v < -1e-5 || u + v > 1.00001) continue
          const k = y * side + x
          heights[k] = Math.min(heights[k], a.y + u * (b.y - a.y) + v * (c.y - a.y))
        }
    }
  })
  return heights
}

function blur(src: Float32Array, dst: Float32Array, side: number, r: number) {
  // Transpose on write. A second pass filters the other axis.
  for (let y = 0; y < side; y++) {
    let s = 0
    for (let i = 0; i < r; i++) s += src[y * side + i]
    for (let x = 0; x < side; x++) {
      if (x + r < side) s += src[y * side + x + r]
      if (x > r) s -= src[y * side + x - r - 1]
      dst[x * side + y] = s / (2 * r + 1)
    }
  }
}

export function floorContact(root: THREE.Object3D, center: THREE.Vector3, span: number, side = 384) {
  const heights = envelope(root, center, span, side)
  const field = new Float32Array(side * side),
    temp = new Float32Array(field.length)
  const ao = new Float32Array(field.length)
  for (const [width, strength] of [
    [0.004, 0.62],
    [0.021, 0.5],
    [0.071, 0.34],
  ]) {
    const r = Math.max(1, Math.round(width * side * 0.78))
    for (let i = 0; i < field.length; i++) field[i] = Math.exp(-Math.max(0, heights[i]) / width)
    for (let j = 0; j < 2; j++) {
      blur(field, temp, side, r)
      blur(temp, field, side, r)
    }
    for (let i = 0; i < field.length; i++) ao[i] += field[i] * strength
  }
  const texture = new THREE.DataTexture(
    Uint8Array.from(ao, (v) => Math.round(255 * Math.max(0.04, 1 - v))),
    side,
    side,
    THREE.RedFormat,
  )
  texture.minFilter = texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

/** A real horizontal receiver, with a large soft pool of key light falling
 * away to the neutral sweep colour. The horizon is continuous at low angles. */
export function studioGround(root: THREE.Object3D, center: THREE.Vector3, radius: number) {
  const span = 3.25 * radius
  const contact = floorContact(root, center, span)
  const horizon = new THREE.Color(0x252a2f)
  const floor = new THREE.MeshStandardMaterial({ color: 0x69696a, roughness: 0.83 })
  floor.onBeforeCompile = (shader) => {
    shader.uniforms.footprint = { value: contact }
    shader.uniforms.horizon = { value: horizon }
    shader.vertexShader =
      'varying vec2 ground;\n' +
      shader.vertexShader.replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
      ground = (uv - 0.5)*32.0;`,
      )
    shader.fragmentShader =
      'uniform sampler2D footprint; uniform vec3 horizon; varying vec2 ground;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
        float occ=texture2D(footprint,ground+0.5).r;
        vec2 pool=(ground+vec2(.28,-.13))*vec2(1.05,1.23);
        float fade=exp(-dot(pool,pool)*2.6);
        float sunwash = smoothstep(-.35,.23,-ground.x+.68*ground.y+.17);
        outgoingLight*=.38+.62*sunwash;
        float tooth=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
        outgoingLight=mix(horizon,outgoingLight,fade)*occ*(1.+.014*tooth);
        #include <opaque_fragment>`,
      )
  }
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(span * 32, span * 32), floor)
  plane.rotation.x = -Math.PI / 2
  plane.position.copy(center)
  plane.receiveShadow = true
  return {
    plane,
    horizon,
    dispose() {
      contact.dispose()
      plane.geometry.dispose()
      floor.dispose()
    },
  }
}
