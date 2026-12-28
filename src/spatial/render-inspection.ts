import * as THREE from 'three'

export type RenderMode = 'final' | 'normal' | 'depth' | 'ao' | 'wireframe'

/** Inspection uses the scene's own vertex shaders for the depth pass, including
 * instancing, skinning and material-specific vertex deformation. */
export function createRenderInspection(renderer: THREE.WebGLRenderer) {
  const target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true })
  target.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType)
  const material = new THREE.ShaderMaterial({
    uniforms: {
      depthMap: { value: target.depthTexture },
      lines: { value: target.texture },
      inverseProjection: { value: new THREE.Matrix4() },
      cameraWorld: { value: new THREE.Matrix4() },
      resolution: { value: new THREE.Vector2(1, 1) },
      near: { value: 0.1 },
      far: { value: 100 },
      mode: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
    vertexShader: `varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      uniform sampler2D depthMap, lines;
      uniform mat4 inverseProjection, cameraWorld;
      uniform vec2 resolution;
      uniform float near, far;
      uniform int mode;
      varying vec2 vUv;
      vec3 viewPosition(vec2 uv, float depth) {
        vec4 p = inverseProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        return p.xyz / p.w;
      }
      void main() {
        if (mode == 3) {
          vec3 rgb=texture2D(lines,vUv).rgb;
          gl_FragColor=vec4(pow(rgb,vec3(.45)),1.);
          return;
        }
        float d = texture2D(depthMap, vUv).x;
        if (d >= 0.999999) { gl_FragColor = vec4(vec3(mode == 0 ? 0.12 : 1.0), 1.0); return; }
        vec3 p = viewPosition(vUv, d);
        vec2 px = 1.0 / resolution;
        // Select the closer neighbour on each axis to avoid crossing silhouettes.
        vec3 l = viewPosition(vUv - vec2(px.x, 0.0), texture2D(depthMap, vUv - vec2(px.x, 0.0)).x);
        vec3 r = viewPosition(vUv + vec2(px.x, 0.0), texture2D(depthMap, vUv + vec2(px.x, 0.0)).x);
        vec3 b = viewPosition(vUv - vec2(0.0, px.y), texture2D(depthMap, vUv - vec2(0.0, px.y)).x);
        vec3 t = viewPosition(vUv + vec2(0.0, px.y), texture2D(depthMap, vUv + vec2(0.0, px.y)).x);
        vec3 dx = abs(l.z - p.z) < abs(r.z - p.z) ? p - l : r - p;
        vec3 dy = abs(b.z - p.z) < abs(t.z - p.z) ? p - b : t - p;
        vec3 n = normalize(cross(dx, dy));
        if (mode == 0) {
          vec3 worldNormal = normalize(mat3(cameraWorld) * n);
          gl_FragColor = vec4(worldNormal * 0.5 + 0.5, 1.0);
        } else if (mode == 1) {
          float value = log(1.0 + max(0.0, -p.z - near)) / log(1.0 + far - near);
          gl_FragColor = vec4(vec3(clamp(value, 0.0, 1.0)), 1.0);
        } else {
          float occlusion = 0.0;
          for (int i = 0; i < 8; i++) {
            float angle = float(i) * 2.399963;
            vec2 offset = vec2(cos(angle), sin(angle)) * (4.0 + float(i) * 1.5) * px;
            vec2 uv = clamp(vUv + offset, vec2(0.0), vec2(1.0));
            float sampleDepth = texture2D(depthMap, uv).x;
            if (sampleDepth < 0.999999) {
              vec3 delta = viewPosition(uv, sampleDepth) - p;
              float dist = length(delta);
              occlusion += max(0.0, dot(n, delta / max(dist, 0.0001)) - 0.08) * (1.0 - smoothstep(0.0, 1.5, dist));
            }
          }
          gl_FragColor = vec4(vec3(1.0 - clamp(occlusion * 0.35, 0.0, 0.85)), 1.0);
        }
      }`,
  })
  const screen = new THREE.Scene()
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)
  quad.frustumCulled = false
  screen.add(quad)
  const screenCamera = new THREE.Camera()
  const size = new THREE.Vector2()
  let disposed = false
  const geometries = new Map<THREE.BufferGeometry, THREE.BufferGeometry>()
  function releaseGeometries() {
    for (const geometry of geometries.values()) geometry.dispose()
    geometries.clear()
  }

  function render(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    mode: Exclude<RenderMode, 'final'>,
  ) {
    if (disposed) throw new Error('Render inspection has been disposed')
    const hidden: THREE.Object3D[] = []
    const originalTarget = renderer.getRenderTarget()
    const originalAutoClear = renderer.autoClear
    const originalBackground = scene.background
    const shadowEnabled = renderer.shadowMap.enabled
    const originals = new Map<THREE.Material & { wireframe: boolean }, boolean>()
    const meshes: { mesh: THREE.Mesh; geometry: THREE.BufferGeometry }[] = []
    try {
      if (mode !== 'wireframe') releaseGeometries()
      scene.traverseVisible((object) => {
        if (object.name === 'coastal-sky' && object.visible) {
          object.visible = false
          hidden.push(object)
          return
        }
        if (mode !== 'wireframe' || !(object instanceof THREE.Mesh)) return
        const mesh: THREE.Mesh = object
        const geometry = mesh.geometry
        let temporary = geometries.get(geometry)
        if (!temporary) {
          temporary = geometry.clone()
          geometries.set(geometry, temporary)
        }
        if (
          temporary instanceof THREE.InstancedBufferGeometry &&
          geometry instanceof THREE.InstancedBufferGeometry
        )
          temporary.instanceCount = geometry.instanceCount
        temporary.setDrawRange(geometry.drawRange.start, geometry.drawRange.count)
        meshes.push({ mesh, geometry })
        mesh.geometry = temporary
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          if (!('wireframe' in m)) continue
          const wireMaterial = m as THREE.Material & { wireframe: boolean }
          if (!originals.has(wireMaterial)) originals.set(wireMaterial, wireMaterial.wireframe)
          wireMaterial.wireframe = true
        }
      })
      scene.background = null
      renderer.shadowMap.enabled = false
      renderer.autoClear = true
      // Keep the same linear target for all passes. Submitting the original
      // materials directly to the display would pin an extra output program
      // for each material variant in Three's per-material cache.
      renderer.getDrawingBufferSize(size)
      target.setSize(Math.max(1, size.x), Math.max(1, size.y))
      material.uniforms.resolution.value.copy(size)
      material.uniforms.inverseProjection.value.copy(camera.projectionMatrixInverse)
      material.uniforms.near.value = camera.near
      material.uniforms.far.value = camera.far
      material.uniforms.mode.value =
        mode === 'normal' ? 0 : mode === 'depth' ? 1 : mode === 'ao' ? 2 : 3
      renderer.setRenderTarget(target)
      renderer.render(scene, camera)
      material.uniforms.cameraWorld.value.copy(camera.matrixWorld)
      renderer.setRenderTarget(originalTarget)
      renderer.render(screen, screenCamera)
    } finally {
      for (const { mesh, geometry } of meshes) mesh.geometry = geometry
      for (const [m, value] of originals) m.wireframe = value
      for (const object of hidden) object.visible = true
      scene.background = originalBackground
      renderer.shadowMap.enabled = shadowEnabled
      renderer.autoClear = originalAutoClear
      renderer.setRenderTarget(originalTarget)
    }
  }
  function dispose() {
    if (disposed) return
    disposed = true
    releaseGeometries()
    target.dispose()
    quad.geometry.dispose()
    material.dispose()
  }
  return { render, dispose }
}
