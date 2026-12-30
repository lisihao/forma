import * as THREE from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import type { PhotoSolidConfig } from './index'
import { photoSolidObject } from './render'

/** Export the generated object alone, at the requested physical height in metres. */
export async function exportPhotoGLB(input: PhotoSolidConfig): Promise<ArrayBuffer> {
  const root = await photoSolidObject(input)
  try {
    // The display model uses an intentionally enlarged centimetre scale. The
    // body geometry can occupy only part of its source image, so measure the
    // actual generated mesh rather than assuming the image is tightly cropped.
    const body = root.children.find((child): child is THREE.Mesh => child instanceof THREE.Mesh)
    if (!body) throw new Error('Photo solid body is missing')
    body.geometry.computeBoundingBox()
    const bounds = body.geometry.boundingBox
    const height = bounds ? (bounds.max.y - bounds.min.y) * body.scale.y : 0
    if (!Number.isFinite(height) || height <= 0) throw new Error('Photo solid body has no height')
    root.scale.setScalar(input.height / 100 / height)
    // Keep only the generated object and avoid exporting runtime metadata.
    root.traverse((object) => {
      object.userData = {}
      object.name = ''
    })
    const result = await new GLTFExporter().parseAsync(root, { binary: true, onlyVisible: true })
    if (!(result instanceof ArrayBuffer)) throw new Error('GLB exporter returned non-binary data')
    return result
  } finally {
    root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return
      object.geometry.dispose()
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if ('map' in material && material.map instanceof THREE.Texture) material.map.dispose()
        material.dispose()
      }
    })
    root.removeFromParent()
  }
}
