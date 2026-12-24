import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { importGlb } from '../spatial/glb'
import { pieceMatrix, type ViewAsset } from '../spatial/asset-view'
import type { Assembly } from '../spatial/upholstery'
import { readWorldResource, daylightPaths } from '../composer/world-resources'
import type { InteriorFinish } from '../spatial/room-interior'

const objects = new Set([
  '/objects/forma-sofa-pbr.glb',
  '/objects/forma-console-v1.glb',
  '/objects/forma-console-v2.glb',
])
const guide = ['/guide/lin.fgm', '/guide/lin.png', '/guide/wardrobe.png'] as const

/** Geometry is in original model coordinates, as required by partTransform. */
export function modelAsset(model: Assembly): ViewAsset {
  return {
    parts: model.pieces.map((piece, index) => {
      const radius = Math.min(piece.r, piece.w / 2, piece.h / 2, piece.d / 2)
      const geometry = new RoundedBoxGeometry(piece.w, piece.h, piece.d, 3, radius)
      geometry.applyMatrix4(pieceMatrix(piece))
      const positions = new Float32Array(geometry.getAttribute('position').array)
      const normals = new Float32Array(geometry.getAttribute('normal').array)
      const uvs = new Float32Array(geometry.getAttribute('uv').array)
      const indices = geometry.index
        ? new Uint32Array(geometry.index.array)
        : Uint32Array.from({ length: positions.length / 3 }, (_, i) => i)
      geometry.dispose()
      return {
        key: String(index),
        primitives: [
          { positions, normals, indices, uvs, color: piece.color, geometryKey: `part-${index}` },
        ],
      }
    }),
  }
}

async function decodeImage(bytes: Uint8Array, width?: number): Promise<ImageBitmap | HTMLImageElement> {
  const blob = new Blob([bytes.slice()], { type: width ? 'image/jpeg' : 'image/png' })
  if (typeof createImageBitmap === 'function')
    return createImageBitmap(
      blob,
      width ? { resizeWidth: width, resizeQuality: 'high', imageOrientation: 'flipY' } : {},
    )
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return image
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** A loader belongs to one view. Failed requests are evicted so a later render may retry. */
export function createWorldAssetLoader(
  read: (path: string) => Promise<Uint8Array> = readWorldResource,
) {
  const cache = new Map<string, Promise<ViewAsset>>()
  let finishes: Promise<InteriorFinish> | undefined
  let character:
    | Promise<{
        fgm: ArrayBuffer
        face: ImageBitmap | HTMLImageElement
        wardrobe: ImageBitmap | HTMLImageElement
      }>
    | undefined
  return {
    dispose() {
      const close = (image: ImageBitmap | HTMLImageElement) => {
        if ('close' in image) image.close()
      }
      void finishes?.then(
        (f) => {
          close(f.art)
          close(f.oak)
          close(f.view)
        },
        () => {},
      )
      void character?.then(
        (c) => {
          close(c.face)
          close(c.wardrobe)
        },
        () => {},
      )
      cache.clear()
      finishes = undefined
      character = undefined
    },
    finish() {
      const load = (path: string, width: number) =>
        read(path).then((bytes) => decodeImage(bytes, width))
      return (finishes ??= Promise.all([
        load(daylightPaths.oak, 1536),
        load(daylightPaths.view, 3072),
        load(daylightPaths.art, 1024),
      ])
        .then(([oak, view, art]) => ({ oak, view, art }))
        .catch((error: unknown) => {
          finishes = undefined
          throw error
        }))
    },
    object(path: string): Promise<ViewAsset> {
      if (!objects.has(path)) return Promise.reject(new Error('不支持的世界资产路径：' + path))
      let value = cache.get(path)
      if (!value) {
        value = read(path)
          .then((bytes) => importGlb(bytes))
          .catch((error: unknown) => {
            cache.delete(path)
            throw error
          })
        cache.set(path, value)
      }
      return value
    },
    character(modelKey: string) {
      if (modelKey !== guide[0]) return Promise.reject(new Error('不支持的人物资产路径：' + modelKey))
      if (!character) {
        character = Promise.all(guide.map((path) => read(path)))
          .then(async ([fgm, face, wardrobe]) => ({
            fgm: fgm.slice().buffer,
            face: await decodeImage(face),
            wardrobe: await decodeImage(wardrobe),
          }))
          .catch((error: unknown) => {
            character = undefined
            throw error
          })
      }
      return character
    },
  }
}
