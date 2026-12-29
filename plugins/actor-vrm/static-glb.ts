import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { release } from './rig'

import { inspectGlb } from '../../src/spatial/embedded-glb'
export { inspectGlb, MAX_GLB_BYTES } from '../../src/spatial/embedded-glb'

export async function loadStaticGlb(buffer: ArrayBuffer) {
  inspectGlb(buffer)
  const manager = new THREE.LoadingManager().setURLModifier((url) => {
    if (!url.startsWith('blob:') && !url.startsWith('data:')) throw Error('GLB 资源必须全部内嵌')
    return url
  })
  const gltf = await new GLTFLoader(manager).parseAsync(buffer, '')
  const scene = gltf.scene
  try {
    scene.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(scene)
    const size = box.getSize(new THREE.Vector3())
    const extent = Math.max(size.x, size.y, size.z)
    if (
      !scene.getObjectByProperty('isMesh', true) ||
      box.isEmpty() ||
      !Number.isFinite(extent) ||
      extent < 1e-8 ||
      extent > 1e8
    )
      throw Error('GLB 没有可展示的有效几何体')
    const root = new THREE.Group()
    const scale = 1.7 / extent
    scene.scale.multiplyScalar(scale)
    scene.position.sub(
      new THREE.Vector3(
        (box.min.x + box.max.x) / 2,
        box.min.y,
        (box.min.z + box.max.z) / 2,
      ).multiplyScalar(scale),
    )
    root.add(scene)
    root.updateMatrixWorld(true)
    const normalized = new THREE.Box3().setFromObject(root)
    return {
      scene: root,
      portraitBounds: () => normalized.clone().applyMatrix4(root.matrixWorld),
      pick: (ray: THREE.Raycaster) => ray.intersectObject(root, true).length > 0,
      dispose: () => {
        release(root)
        for (const other of gltf.scenes) if (other !== scene) release(other)
      },
    }
  } catch (error) {
    for (const other of gltf.scenes) release(other)
    throw error
  }
}
