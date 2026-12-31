import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { Color, Matrix3, Matrix4, Vector3 } from 'three'
import type { GlbAsset, GlbPrimitive } from '../spatial/glb'
import { pieceMatrix } from '../spatial/piece-matrix'
import type { ViewAsset } from '../spatial/asset-view'
import type { Assembly } from '../spatial/upholstery'
import geometry from '../composer/world-geometry.json'
import { readWorldResource, daylightPaths, registeredMeshPaths } from '../composer/world-resources'
import type { InteriorFinish } from '../spatial/room-interior'

const objects = new Set<string>(registeredMeshPaths)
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

/** Fit registered source pieces in model coordinates; every target keeps its own identity. */
function fitAsset(source: GlbAsset, model: Assembly): ViewAsset {
  const parts: ViewAsset['parts'] = []
  let vertices = 0,
    indices = 0
  for (const [index, target] of model.pieces.entries()) {
    const candidates = source.parts
      .filter((part) => part.proxy.role === target.role)
      .map((part) => {
        const p = part.proxy
        const ratios = [target.w / p.w, target.h / p.h, target.d / p.d]
        const distortion = Math.max(...ratios) / Math.min(...ratios)
        const sidePenalty = target.x * p.x < 0 ? 0.05 : 0
        return { part, ratios, distortion, score: Math.log(distortion) + sidePenalty }
      })
      .sort((a, b) => a.score - b.score)
    const choice = candidates[0]
    if (choice && Math.max(...choice.ratios) > 64) throw Error('资产部件缩放过大')
    // Disparate proportions would turn a composite part (e.g. four legs) into one leg.
    const useSource = choice && choice.distortion <= 3
    const fallback = () => modelAsset({ ...model, pieces: [target] }).parts[0].primitives[0]
    if (!useSource) {
      const primitive = fallback()
      const original = choice?.part.primitives.find((p) => p.material?.baseColorTexture)
      if (original?.material)
        primitive.material = tintMaterial(original, target.color, choice!.part.proxy.color)
      primitive.geometryKey = `fit:${index}:fallback`
      vertices += primitive.positions.length / 3
      indices += primitive.indices.length
      parts.push({ key: String(index), primitives: [primitive] })
    } else {
      const p = choice.part.proxy
      const matrix = pieceMatrix(target)
        .multiply(new Matrix4().makeScale(...(choice.ratios as [number, number, number])))
        .multiply(pieceMatrix({ ...p, yaw: 0, tilt: 0, roll: 0 }).invert())
      const normalMatrix = new Matrix3().getNormalMatrix(matrix)
      const primitives = choice.part.primitives.map((primitive, primitiveIndex) => {
        vertices += primitive.positions.length / 3
        indices += primitive.indices.length
        if (vertices > 500_000 || indices > 1_500_000) throw Error('资产部件几何扩展过大')
        const positions = new Float32Array(primitive.positions.length)
        const normals = new Float32Array(primitive.normals.length)
        const point = new Vector3(),
          normal = new Vector3()
        for (let i = 0; i < positions.length; i += 3) {
          point.fromArray(primitive.positions, i).applyMatrix4(matrix)
          normal.fromArray(primitive.normals, i).applyMatrix3(normalMatrix).normalize()
          if (![point.x, point.y, point.z, normal.x, normal.y, normal.z].every(Number.isFinite))
            throw Error('资产部件变换无效')
          point.toArray(positions, i)
          normal.toArray(normals, i)
        }
        return {
          ...primitive,
          positions,
          normals,
          indices: primitive.indices.slice(),
          uvs: primitive.uvs?.slice(),
          ...(primitive.uv2 ? { uv2: primitive.uv2.slice() } : {}),
          color: target.color,
          material: tintMaterial(primitive, target.color, p.color),
          geometryKey: `fit:${index}:${primitiveIndex}`,
        }
      })
      parts.push({ key: String(index), primitives })
    }
    if (vertices > 500_000 || indices > 1_500_000) throw Error('资产部件几何扩展过大')
  }
  return { parts }
}

function tintMaterial(primitive: GlbPrimitive, color: number, sourceColor: number) {
  const material = primitive.material
  if (!material) return undefined
  const [r, g, b, a] = material.baseColorFactor
  if (Math.max(r, g, b) - Math.min(r, g, b) > 0.15)
    return {
      ...material,
      baseColorFactor: [...material.baseColorFactor] as typeof material.baseColorFactor,
    }
  const target = new Color(color),
    original = new Color(sourceColor)
  return {
    ...material,
    baseColorFactor: [
      Math.min(1, (r * target.r) / Math.max(original.r, 0.01)),
      Math.min(1, (g * target.g) / Math.max(original.g, 0.01)),
      Math.min(1, (b * target.b) / Math.max(original.b, 0.01)),
      a,
    ] as typeof material.baseColorFactor,
  }
}

function validateFit(model: Assembly): void {
  if (!model || !Array.isArray(model.pieces) || !model.pieces.length || model.pieces.length > 220)
    throw Error('资产部件数量无效')
  const roles = new Set([
    'seat',
    'back',
    'pillow',
    'bolster',
    'headrest',
    'base',
    'arm',
    'frame',
    'leg',
    'module',
    'platform',
  ])
  for (const p of model.pieces) {
    if (
      !p ||
      !roles.has(p.role) ||
      ![p.x, p.y, p.z, p.w, p.h, p.d, p.yaw, p.tilt, p.roll, p.r, p.color].every(Number.isFinite) ||
      [p.w, p.h, p.d].some((v) => v < 0.002 || v > 24) ||
      [p.x, p.y, p.z].some((v) => Math.abs(v) > 1e6) ||
      p.r < 0 ||
      !Number.isInteger(p.color) ||
      p.color < 0 ||
      p.color > 0xffffff
    )
      throw Error('资产部件参数无效')
  }
}

export async function decodeImage(
  bytes: Uint8Array,
  width?: number,
): Promise<ImageBitmap | HTMLImageElement> {
  const webp =
    bytes.length >= 12 &&
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8) === 0x57454250
  const blob = new Blob([bytes.slice()], { type: webp ? 'image/webp' : 'image/png' })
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

/** A group of images may finish out of order. If any member rejects, retain
 * the original error and close successful decodes, including late arrivals.
 * Geometry that shares the batch has no ImageBitmap ownership. */
export async function loadImageBatch<const T extends readonly unknown[]>(requests: T) {
  try {
    return await Promise.all(requests)
  } catch (error) {
    for (const request of requests)
      void Promise.resolve(request).then(
        (item) => {
          if (typeof ImageBitmap !== 'undefined' && item instanceof ImageBitmap) item.close()
        },
        () => {},
      )
    throw error
  }
}

/** A loader belongs to one view. Failed requests are evicted so a later render may retry. */
export function createWorldAssetLoader(
  read: (path: string) => Promise<Uint8Array> = readWorldResource,
) {
  const cache = new Map<string, Promise<GlbAsset>>()
  function loadObject(path: string): Promise<GlbAsset> {
    if (!objects.has(path)) return Promise.reject(new Error('不支持的世界资产路径：' + path))
    let value = cache.get(path)
    if (!value) {
      value = read(path)
        .then(async (bytes) => (await import('../spatial/glb')).importGlb(bytes))
        .catch((error: unknown) => {
          cache.delete(path)
          throw error
        })
      cache.set(path, value)
    }
    return value
  }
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
      return (finishes ??= loadImageBatch([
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
      return loadObject(path)
    },
    async fit(path: string, model: Assembly): Promise<ViewAsset> {
      if (typeof path !== 'string' || !Object.hasOwn(geometry, path))
        throw Error('不支持的世界资产原型：' + String(path))
      validateFit(model)
      const snapshot = { ...model, pieces: model.pieces.map((piece) => ({ ...piece })) }
      const source = await loadObject(path)
      const registered = geometry[path as keyof typeof geometry]
      if (source.digest !== registered.digest) throw Error('世界资产与已登记原型不匹配：' + path)
      return fitAsset(source, snapshot)
    },
    character(modelKey: string) {
      if (modelKey !== guide[0]) return Promise.reject(new Error('不支持的人物资产路径：' + modelKey))
      if (!character) {
        character = Promise.all(guide.map((path) => read(path)))
          .then(async ([fgm, faceBytes, wardrobeBytes]) => {
            const [face, wardrobe] = await loadImageBatch([
              decodeImage(faceBytes),
              decodeImage(wardrobeBytes),
            ])
            return { fgm: fgm.slice().buffer, face, wardrobe }
          })
          .catch((error: unknown) => {
            character = undefined
            throw error
          })
      }
      return character
    },
  }
}
