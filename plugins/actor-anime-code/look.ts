import * as THREE from 'three'
import type { ActorLighting } from '../../src/plugins/types'
import { Face } from './face'
import type { ActorAppearance } from '../../src/composer/appearance'
import { palette } from './palette'
import { sculptPilot } from './morph'
import { wardrobe } from './wardrobe'
import { PAINT as COAT } from './paint/coat'
import { BEND, PAINT as HAIR } from './paint/hair'
import { PAINT as LEGS } from './paint/legs'
import { PAINT as TORSO } from './paint/torso'
import { createLight } from './light'
import { dress, toon, toonFace } from './toon'

/** Paint the loaded model once; every actor owns its uniforms and outline materials. */
export function paintPilot(
  model: THREE.Object3D,
  textures: { coat: THREE.Texture; legs: THREE.Texture; clear: THREE.Texture },
) {
  const head = model.getObjectByName('Head')
  if (!head) throw new Error('anime-pilot model has no Head')
  const face = new Face(head, model)
  const light = createLight()
  for (const texture of Object.values(textures)) {
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 8
    texture.needsUpdate = true
  }
  const skin = toonFace(face, light)
  const torso = toon(TORSO, textures.clear, face, light)
  const legs = toon(LEGS, textures.legs, face, light)
  const coat = toon(COAT, textures.coat, face, light)
  const hair = toon(HAIR, textures.clear, face, light, BEND)
  const trench = model.getObjectByName('Coat') as THREE.SkinnedMesh
  const { jacket, accessory } = wardrobe(trench)
  trench.parent!.add(jacket, accessory)
  const meshes: THREE.Mesh[] = []
  model.traverse((o) => {
    if (o instanceof THREE.Mesh) meshes.push(o)
  })
  const originals = new Set<THREE.Material>()
  const outlines = new Map<THREE.Mesh, THREE.Mesh>()
  const pistol = model.getObjectByName('Pistol') as THREE.Mesh
  for (const mesh of meshes) {
    for (const old of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) originals.add(old)
    mesh.frustumCulled = false
    const material =
      mesh.name === 'Face'
        ? skin
        : mesh.name === 'Torso'
          ? torso
          : mesh.name === 'Legs' || mesh === pistol || mesh === accessory
            ? legs
            : mesh === trench || mesh === jacket
              ? coat
              : hair
    outlines.set(mesh, dress(mesh, material, face, light))
  }
  for (const material of originals) material.dispose()
  const show = (mesh: THREE.Mesh, visible: boolean) => {
    mesh.visible = outlines.get(mesh)!.visible = visible
  }
  const sculpt = sculptPilot(meshes)
  const paint = (appearance?: ActorAppearance) => {
    const style = palette(appearance)
    const morphs = sculpt(appearance?.morphs)
    face.setEyeShape(morphs.eyeShape)
    const cropped = appearance?.garments?.outerwear === 'cropped-jacket'
    const clipped = appearance?.garments?.accessory === 'hair-clip'
    show(trench, !cropped)
    show(jacket, cropped)
    show(accessory, clipped)
    show(pistol, style.pistol)
    face.uniforms.uIris.value.set(style.iris)
    // Exact upstream linear values for its default colours; custom colours are sRGB hex.
    if (style.hair.toLowerCase() === '#373f60') hair.uniforms.uHair.value.setRGB(0.0385, 0.049, 0.118)
    else hair.uniforms.uHair.value.set(style.hair)
    if (style.highlight.toLowerCase() === '#3f62b6')
      hair.uniforms.uHighlight.value.setRGB(0.05, 0.123, 0.47)
    else hair.uniforms.uHighlight.value.set(style.highlight)
    coat.uniforms.uCoat.value.set(
      style.outfit === 'maple' ? '#e9c5a4' : style.outfit === 'breeze' ? '#29384f' : '#ffffff',
    )
    return {
      ...style,
      morphs,
      garments: {
        outerwear: cropped ? jacket.name : 'long-coat',
        accessory: clipped ? accessory.name : 'none',
      },
    }
  }
  const previous = new THREE.Color()
  let portrait = true
  const updateToon = (camera: THREE.PerspectiveCamera, height: number, snapshot?: ActorLighting) => {
    previous.copy(light.uAir.value)
    portrait = snapshot?.portrait ?? true
    light.uStudio.value = !portrait && snapshot?.studio ? 1 : 0
    if (Number.isFinite(height) && height > 0)
      light.uPixel.value = (2 * Math.tan((camera.getEffectiveFOV() * Math.PI) / 360)) / height
    if (!snapshot || snapshot.portrait) {
      light.uAir.value.setRGB(1, 1, 1)
      light.uDusk.value.setRGB(1, 1, 1)
      light.uAura.value.setRGB(0, 0, 0)
      return !previous.equals(light.uAir.value)
    }
    // Irradiance is already linear. Keep the drawing readable in dim weather while
    // preserving the actual colour of warm sunsets and cool rainy scenes.
    const rgb = snapshot.irradiance.map((v) => (Number.isFinite(v) ? Math.max(0, v) : 1))
    const gain =
      snapshot.optical && Number.isFinite(snapshot.gain * snapshot.exposureFactor)
        ? Math.max(1, snapshot.gain * snapshot.exposureFactor)
        : 1
    const luminance = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
    const weather = Number.isFinite(snapshot.weather) ? snapshot.weather : 1
    const rain = Number.isFinite(snapshot.rain) ? snapshot.rain : 0
    const clear = THREE.MathUtils.clamp(weather * (1 - rain), 0, 1)
    const level =
      (0.525 + 0.315 * THREE.MathUtils.smoothstep(luminance, 0.2, 3.55) + 0.065 * clear) / gain
    const colour = new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2])
    const peak = Math.max(colour.r, colour.g, colour.b, 0.001)
    colour.multiplyScalar(level / peak)
    colour.setRGB(Math.max(0.1, colour.r), Math.max(0.1, colour.g), Math.max(0.1, colour.b))
    light.uAir.value.copy(colour)
    light.uDusk.value.copy(colour).multiplyScalar(0.88)
    // A small reflected rim from the same incident sample. Without the
    // multiplicative air term, additive aura alone could only brighten rain.
    light.uAura.value.copy(colour).multiplyScalar(0.024)
    return !previous.equals(light.uAir.value)
  }
  const lighting = () => ({
    portrait,
    air: light.uAir.value.toArray(),
    aura: light.uAura.value.toArray(),
  })
  return { face, meshes, paint, updateToon, lighting }
}
