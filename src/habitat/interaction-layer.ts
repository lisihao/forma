import * as THREE from 'three'
import { createInteraction, outlet, type Snapshot, type Transform } from '../ecs/transfer'
import { desk } from '../spatial/desk'
import type { Vec3 } from '../physics/types'
import type { SceneEntities } from '../composer/interaction'

const V = THREE.Vector3
const up = new V(0, 1, 0)
const at = (p: Transform) => new V(p.x, p.y, p.z)
type Model = { group?: THREE.Group; anchor?: THREE.Vector3 }

/** One projection per visible Workspace. No scheduler and no business writes. */
export function interactionLayer(
  scene: THREE.Scene,
  model: (id: string) => Model | undefined,
  level: (id: string, value: number) => void,
) {
  const ecs = createInteraction()
  const root = new THREE.Group()
  root.position.set(desk.x, desk.top, desk.z)
  scene.add(root)
  const disk = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2)
  const focusRing = new THREE.Mesh(
    new THREE.RingGeometry(1, 1.1, 64).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x36cab1, toneMapped: false }),
  )
  focusRing.visible = false
  root.add(focusRing)
  const liquids = new Map<string, THREE.Mesh<THREE.CircleGeometry, THREE.ShaderMaterial>>()
  const stream = new THREE.Mesh(
    new THREE.CylinderGeometry(0.009, 0.0058, 1, 14, 18),
    new THREE.ShaderMaterial({
      uniforms: { tint: { value: new THREE.Color() }, progress: { value: 0 } },
      transparent: true,
      depthWrite: false,
      vertexShader: `
        uniform float progress;
        varying vec3 n;
        varying float along;
        void main(){
          along=uv.y;
          vec3 p=position;
          p.xz*=1.+.06*sin(uv.y*23.+progress*64.);
          p.x+=.002*sin(uv.y*3.14159);
          n=normalize(normalMatrix*normal);
          gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        }`,
      fragmentShader: `
        uniform vec3 tint;
        uniform float progress;
        varying vec3 n;
        varying float along;
        void main(){
          float gleam=pow(max(0.,1.-abs(n.x+.33)*1.6),5.);
          float light=.5+.5*sin(along*17.+progress*75.);
          vec3 edge=vec3(1.,.78,.47)*pow(1.-max(n.z,0.),3.);
          gl_FragColor=vec4(tint*(.62+light*.22)+edge+gleam*vec3(1.6,1.,.55)*(.35+light),.92);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  )
  const steam = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { strength: { value: 0 } },
      vertexShader: `
        varying float age;
        void main(){
          vec4 p=modelViewMatrix*vec4(position,1.);
          age=position.y/.185;
          gl_Position=projectionMatrix*p;
          gl_PointSize=clamp((.046+.036*age)*projectionMatrix[1][1]*420./-p.z,2.,64.);
        }`,
      fragmentShader: `
        varying float age;
        uniform float strength;
        void main(){
          vec2 uv=gl_PointCoord-.5;
          uv.x=uv.x*1.45+.095*sin(uv.y*6.+age*9.);
          float a=1.-smoothstep(.0,.5,length(uv));
          gl_FragColor=vec4(1.,.96,.88,a*strength*(1.-age)*.17);
        }`,
    }),
  )
  const motes = new THREE.BufferAttribute(new Float32Array(15 * 3), 3)
  steam.geometry.setAttribute('position', motes)
  steam.frustumCulled = false
  root.add(stream, steam)
  function liquid(color: string) {
    // A shallow meniscus, window reflection and concentric impact ripple.
    const surface = new THREE.Mesh(
      disk,
      new THREE.ShaderMaterial({
        uniforms: { tea: { value: new THREE.Color(color) }, fill: { value: -1 } },
        vertexShader: `
        varying vec2 p;
        void main(){ p=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        fragmentShader: `
        varying vec2 p;
        uniform vec3 tea;
        uniform float fill;
        void main(){
          float r=length(p);
          float rim=smoothstep(.86,.99,r);
          float glow=pow(max(0.,1.-length((p-vec2(-.22,.53))*vec2(1.,3.8))),3.);
          float ripple=fill<0.?0.:pow(max(0.,cos(r*31.-fill*110.)),7.)*(1.-r);
          vec3 c=tea*(.46+.3*p.y+.38*r+rim*.57)+vec3(1.,.83,.48)*(.42*glow+.22*ripple+.045*rim);
          gl_FragColor=vec4(c,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      }),
    )
    root.add(surface)
    return surface
  }
  let expanded: string | undefined
  let stored: ReadonlyMap<string, Vec3> | undefined
  function place(advance = false) {
    const action = ecs.query('motion', 'transfer', 'transform')[0]
    stream.visible = steam.visible = false
    for (const row of ecs.query('transform')) {
      const slot = stored?.get(row.id)
      const p = slot ? { ...row.transform, x: slot[0], y: slot[1], z: slot[2] } : row.transform
      if (advance && !ecs.changed(row.id) && action && action.motion.target !== row.id) continue
      const mounted = model(row.id)
      if (mounted?.group && mounted.anchor) {
        const { group, anchor } = mounted
        group.rotation.set(0, p.yaw ?? 0, p.tilt ?? 0, 'YXZ')
        group.scale.setScalar((row.size ?? 0.5) / 0.5)
        group.position
          .copy(root.position)
          .add(at(p))
          .sub(anchor.clone().multiply(group.scale).applyQuaternion(group.quaternion))
        const contact = group.getObjectByName('Contact shadow')
        if (contact) contact.visible = !row.motion && p.y < 0.002 && expanded !== row.id
      }
      const c = row.container,
        surface = liquids.get(row.id)
      if (!c || !surface) continue
      level(row.id, c.level)
      const fraction = c.level / c.capacity
      const r = c.radius ?? 0.075
      const bottom = c.base ?? 0.01
      const parent = row.id.split('/')[0]
      surface.visible = c.level > 0 && expanded !== parent && !!model(parent)?.group
      surface.position.copy(at(p))
      surface.position.y += THREE.MathUtils.lerp(bottom, c.rim ?? 0.12, fraction)
      surface.scale.setScalar(THREE.MathUtils.lerp(c.baseRadius ?? r, r, Math.sqrt(fraction)))
      surface.material.uniforms.fill.value = -1
      if (action?.motion.target !== row.id) continue
      const { motion, transfer, transform } = action
      const t = motion.elapsed / transfer.durationMs
      if (motion.phase === 'stream' || motion.phase === 'fill') {
        const start = at(outlet(transform, transfer))
        const end = start.clone().lerp(surface.position, Math.min(1, (t - 0.36) / 0.06))
        const axis = start.clone().sub(end)
        stream.visible = axis.lengthSq() > 1e-8
        stream.position.lerpVectors(start, end, 0.5)
        // The stream emerges from the scaled nozzle in exactly the same
        // frame as the outlet. Preserve the original gauge for older worlds.
        const gauge = transfer.mode === 'pour' ? Math.min(1, (action.size ?? 0.5) / 0.5) : 1
        stream.scale.set(gauge, axis.length(), gauge)
        stream.quaternion.setFromUnitVectors(up, axis.normalize())
        stream.material.uniforms.tint.value
          .set(transfer.streamColor ?? c.color)
          .multiplyScalar(transfer.mode === 'deliver' ? 3 : 1)
        stream.material.uniforms.progress.value = t
        surface.material.uniforms.fill.value = t
      }
      if (t > 0.42 && transfer.mode === 'pour') {
        steam.visible = true
        steam.position.copy(surface.position)
        steam.material.uniforms.strength.value = Math.min(1, (t - 0.42) * 9, (1 - t) * 5)
        for (let i = 0; i < motes.count; i++) {
          const age = (t * 1.8 + i * 0.618) % 1
          motes.setXYZ(
            i,
            Math.sin(i * 3.97 + age * 4) * r * 0.43 + age * 0.022,
            age * 0.185,
            Math.cos(i * 6.7 + age * 3) * r * 0.36,
          )
        }
        motes.needsUpdate = true
      }
    }
  }
  function advance(ms: number) {
    const changed = ecs.step(ms)
    if (changed) place(true)
    return changed
  }
  let key = '',
    previous = 0
  return {
    root,
    slots(positions?: ReadonlyMap<string, Vec3>) {
      stored = positions
      place()
    },
    explode(id?: string) {
      expanded = id
      place()
    },
    focus(id?: string) {
      const row = ecs.query('container', 'transform').find((e) => e.id === id)
      focusRing.visible = !!row
      if (!row) return
      focusRing.position.copy(at(row.transform)).y += 0.003
      focusRing.scale.setScalar((row.container.radius ?? 0.075) * 1.24)
    },
    sync(rows: SceneEntities, force = false) {
      const signature = JSON.stringify(rows)
      if (force || signature !== key) {
        key = signature
        ecs.restore(rows)
        for (const [id, surface] of liquids) {
          if (rows.some((row) => row.id === id && row.container)) continue
          surface.removeFromParent()
          surface.material.dispose()
          liquids.delete(id)
        }
        for (const { id, container } of ecs.query('container')) {
          if (!liquids.has(id)) liquids.set(id, liquid(container.color))
          liquids.get(id)!.material.uniforms.tea.value.set(container.color)
        }
      }
      place()
    },
    play(snapshot: Snapshot) {
      ecs.restore(snapshot)
      previous = performance.now()
      place()
    },
    moving: () => !!ecs.query('motion').length,
    advance,
    step(now: number) {
      const changed = advance(Math.max(0, now - previous))
      previous = Math.max(previous, now)
      return changed
    },
    diagnostics: () => ({
      entities: ecs.snapshot(),
      stream: stream.visible ? { length: stream.scale.y, center: stream.position.toArray() } : null,
      steam: steam.visible,
      surfaces: Object.fromEntries(
        [...liquids].map(([id, m]) => [id, { visible: m.visible, y: m.position.y }]),
      ),
    }),
    dispose() {
      root.removeFromParent()
      disk.dispose()
      focusRing.geometry.dispose()
      focusRing.material.dispose()
      for (const { material } of liquids.values()) material.dispose()
      for (const object of [stream, steam]) {
        object.geometry.dispose()
        object.material.dispose()
      }
    },
  }
}
