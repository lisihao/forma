import * as THREE from 'three'
import type { EnvironmentFrame } from './environment'
import { contactFalloff } from './daylight'

/** Compact local rig. A single rain instance buffer advances only on demand. */
export function createWeather(scene: THREE.Scene) {
  const sky = new THREE.Color(),
    fog = new THREE.Fog(0xdbe5e2, 6, 20)
  scene.fog = fog
  scene.background = sky
  const hemi = new THREE.HemisphereLight(0xe4f2ff, 0xd5b69d, 1.7)
  const sun = new THREE.DirectionalLight(0xffdf97, 2.38)
  const fill = new THREE.DirectionalLight(0xffe1bb, 1.2)
  fill.position.set(-0.5, 3, 4)
  const lamp = new THREE.PointLight(0xff6832, 0, 2.35, 2)
  lamp.position.set(2.21, 1.18, 3.03)
  sun.castShadow = true
  sun.position.set(5.52, 3.39, -2.56)
  sun.target.position.set(2.67, 0.77, 2.68)
  Object.assign(sun.shadow.camera, { near: 0.12, far: 16, left: -4, right: 4, top: 3.7, bottom: -3.7 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.bias = -0.00018
  sun.shadow.normalBias = 0.006
  sun.shadow.radius = 2.4
  sun.shadow.mapSize.set(2048, 2048)
  const rain = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.43,
      color: 0xdcfbff,
      depthWrite: false,
      fog: false,
    }),
    1024,
  )
  let seed = 32932
  const rand = () => {
    seed = Math.imul(16807, seed) >>> 0
    return seed / 4294967296
  }
  const transform = new THREE.Object3D()
  for (let i = 0; i < rain.count; i++) {
    transform.position.set(-1.6 + rand() * 9.6, rand() * 5.7, -0.26 - rand() * 4)
    transform.rotation.z = -0.18
    transform.scale.set(0.0019 + rand() * 0.0045, 0.04 + rand() * 0.177, 1)
    transform.updateMatrix()
    rain.setMatrixAt(i, transform.matrix)
  }
  const mist = new THREE.Mesh(
    new THREE.PlaneGeometry(4.2, 1.08),
    new THREE.MeshBasicMaterial({
      map: contactFalloff(),
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      color: 0xe0e7df,
    }),
  )
  mist.position.set(3.2, 1.03, 3.28)
  const shafts = new THREE.Mesh(
    new THREE.PlaneGeometry(5.3, 4),
    new THREE.MeshBasicMaterial({
      map: contactFalloff(),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      color: 0xffb856,
    }),
  )
  shafts.position.set(3.64, 1.61, 1.3)
  shafts.rotation.set(-0.49, -0.72, 0.71)
  scene.add(hemi, sun, sun.target, fill, lamp, rain, mist, shafts)
  const mix = (color: THREE.Color, a: number, b: number, t: number) =>
    color.setHex(a).lerp(other.setHex(b), t)
  const other = new THREE.Color()
  return {
    sun,
    set(frame: EnvironmentFrame, modern: boolean, phase: number) {
      const v = frame.weather
      mix(sky, modern ? 0xc1d4d8 : 0x94b6bd, 0xffebbb, v)
      mix(fog.color, modern ? 0xdce5df : 0x96bcc0, 0xffedc8, v)
      fog.near = modern ? 6.6 : 5.65
      fog.far = 16.4 + v * 3
      mix(hemi.color, modern ? 0xf3f9ff : 0xb3d8ee, 0xffefd6, v)
      mix(hemi.groundColor, modern ? 0xe2c8a4 : 0x968678, 0xcd9a6b, v)
      hemi.intensity = modern ? 1.52 : 1.27
      mix(sun.color, 0xd3eeff, 0xffdd94, v)
      sun.intensity = (modern ? 1.25 : 0.89) + v * 3.67
      fill.intensity = (modern ? 0.86 : 0.72) + v * 0.13
      lamp.intensity = frame.lampGlow * 0.27
      mist.visible = frame.deskFog > 0.001
      mist.material.opacity = frame.deskFog * 0.79
      rain.visible = frame.rain > 0.001
      rain.material.opacity = frame.rain * (modern ? 0.28 : 0.57)
      rain.position.y = -phase * 2.32
      shafts.visible = v > 0.001
      shafts.material.opacity = v * 0.165
    },
    dispose() {
      sun.shadow.dispose()
      for (const m of [rain, mist, shafts]) {
        m.geometry.dispose()
        m.material.map?.dispose()
        m.material.dispose()
      }
      rain.dispose()
      scene.remove(hemi, sun, sun.target, fill, lamp, rain, mist, shafts)
    },
  }
}
