import * as THREE from 'three'
import type { EnvironmentFrame } from './environment'
import { contactFalloff } from './daylight'

/** Compact local rig. A single rain instance buffer advances only on demand. */
export function createWeather(scene: THREE.Scene, atmosphere?: (sun: number, mist: number) => void) {
  const sky = new THREE.Color(),
    fog = new THREE.Fog(0xdbe5e2, 6, 20)
  scene.fog = fog
  scene.background = sky
  const hemi = new THREE.HemisphereLight(0xe4f2ff, 0xd5b69d, 1.7)
  const sun = new THREE.DirectionalLight(0xffdf97, 2.38)
  const fill = new THREE.DirectionalLight(0xdbeafa, 1.2)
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
  sun.shadow.radius = 3.4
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
  scene.add(hemi, sun, sun.target, fill, lamp, rain, mist)
  const mix = (color: THREE.Color, a: number, b: number, t: number) =>
    color.setHex(a).lerp(other.setHex(b), t)
  const other = new THREE.Color()
  return {
    sun,
    lighting: { sun, hemi, fill, lamp, sky, fog },
    set(frame: EnvironmentFrame, modern: boolean, phase: number) {
      const v = frame.weather
      mix(sky, modern ? 0xc1d4d8 : 0xc3d8d8, modern ? 0xffebbb : 0xffefcf, v)
      mix(fog.color, modern ? 0xdce5df : 0xacc4c8, modern ? 0xeeeadc : 0xd0dfda, v)
      fog.near = modern ? 7.9 : 9.1
      fog.far = modern ? 28 + v * 5.4 : 29.3 + v * 4.8
      mix(hemi.color, modern ? 0xf3f9ff : 0xb3d8ee, 0xe2edf9, v)
      mix(hemi.groundColor, modern ? 0xe2c8a4 : 0x948e85, 0xb39471, v)
      hemi.intensity = modern ? 1.34 : 0.94
      mix(sun.color, 0xd3eeff, 0xffe5b7, v)
      sun.intensity = (modern ? 1.13 : 0.54) + v * 4.04
      fill.color.setHex(0xdbeafa)
      lamp.color.setHex(0xff6832)
      lamp.position.set(2.21, 1.18, 3.03)
      lamp.distance = 2.35
      fill.intensity = (modern ? 0.49 : 0.32) + v * 0.05
      lamp.intensity = frame.lampGlow * 0.095
      atmosphere?.(v, frame.deskFog)
      mist.visible = !atmosphere && frame.deskFog > 0.001
      mist.material.opacity = frame.deskFog * 0.79
      rain.visible = frame.rain > 0.001
      rain.material.opacity = frame.rain * (modern ? 0.24 : 0.395)
      rain.position.y = -phase * 2.32
    },
    dispose() {
      sun.shadow.dispose()
      for (const m of [rain, mist]) {
        m.geometry.dispose()
        m.material.map?.dispose()
        m.material.dispose()
      }
      rain.dispose()
      scene.remove(hemi, sun, sun.target, fill, lamp, rain, mist)
    },
  }
}
