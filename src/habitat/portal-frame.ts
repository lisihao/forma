import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/** A near-field, stepped timber reveal with brass corner keys. It lives in
 * scene depth and catches the light of each room. No image of either room
 * is put on a plane. One mesh and one borrowed finish serve both apertures. */
export function portalFrame(oak?: THREE.Texture) {
  const parts: THREE.BufferGeometry[] = []
  const bronze = 0xeab65a,
    oakDark = 0x603821,
    edge = 0x241512
  const rail = (x: number, y: number, w: number, h: number, z: number, color: number, angle = 0) => {
    const g = new THREE.BoxGeometry(w, h, 0.014)
    g.rotateZ(angle).translate(x, y, z)
    const uv = g.getAttribute('uv')
    const c = new THREE.Color(color)
    const colors = new THREE.BufferAttribute(new Float32Array(uv.count * 3), 3)
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i),
        v = uv.getY(i)
      uv.setXY(i, w > h ? u * w : v * h, w > h ? v * h : u * w)
      colors.setXYZ(i, c.r, c.g, c.b)
    }
    g.setAttribute('color', colors)
    parts.push(g)
  }
  for (const s of [-1, 1]) {
    const border = (d: number, width: number, depth: number, color: number) => {
      rail(d * s, 0, width, 2.12, depth, color)
      rail(0, d * s, d * 2 - width, width, depth, color)
    }
    border(1.005, 0.112, -0.009, edge)
    border(0.987, 0.06, 0.001, oakDark)
    border(0.977, 0.005, 0.005, bronze)
    border(0.951, 0.008, -0.003, 0xa96f35)
    for (const t of [-1, 1]) {
      rail(0.898 * s, 0.898 * t, 0.164, 0.02, -0.004, edge, -Math.PI * 0.25 * s * t)
      rail(0.894 * s, 0.894 * t, 0.155, 0.005, 0.002, bronze, -Math.PI * 0.25 * s * t)
      for (const [x, y, w, h] of [
        [0.909, 0.939, 0.074, 0.006],
        [0.873, 0.92, 0.006, 0.044],
        [0.886, 0.9, 0.031, 0.006],
      ]) {
        rail(x * s, y * t, w, h, 0.001, bronze)
        rail(y * s, x * t, h, w, 0.001, bronze)
      }
      rail(0.922 * s, 0.922 * t, 0.018, 0.018, 0.006, bronze, Math.PI / 4)
    }
  }
  const geometry = mergeGeometries(parts)!
  parts.forEach((g) => g.dispose())
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: oak ?? null,
    roughness: 0.43,
    metalness: 0.23,
    emissive: 0x2e1605,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'portal-reveal'
  mesh.frustumCulled = false
  return {
    mesh,
    place(camera: THREE.PerspectiveCamera, yaw: number, pitch: number, progress: number) {
      const m = camera.projectionMatrix.elements
      const d = 0.51
      // Shift the near reveal slightly against the linked orbit. A closing
      // portal pushes the rail past the lens instead of scaling a screenshot.
      const travel = 1 + 0.28 * (1 - progress) ** 2
      mesh.scale.set((travel * d) / m[0], (travel * d) / m[5], d)
      mesh.position
        .set((0.017 * Math.sin(yaw) * d) / m[0], (0.012 * Math.sin(pitch - 0.335) * d) / m[5], -d)
        .applyMatrix4(camera.matrixWorld)
      mesh.quaternion.copy(camera.quaternion)
    },
    dispose() {
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
    },
  }
}
