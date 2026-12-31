/** Public, DOM-free adapter. This is the order of Matter::ALL in the pinned crate. */
export const initialTileSettings = { seed: 7, size: 512 } as const
export const materials = [
  'pine',
  'oak',
  'maple',
  'painted_wood',
  'fibre_cement',
  'osb',
  'drywall',
  'brick',
  'mortar',
  'concrete',
  'shingle',
  'tile',
  'batt',
  'carpet',
  'linen',
  'leather',
  'granite',
  'quartz',
  'porcelain',
  'brushed_steel',
  'chrome',
  'aluminium',
  'mill_steel',
  'felt',
  'housewrap',
  'stone',
  'floorboard',
] as const
export type Matter = (typeof materials)[number]
export type Recipe = { material: string; size: number; seed: number }
export const wasmPath = '/plugins/material-matsynth/matsynth.wasm'
export const sourcePath = '/plugins/material-matsynth/source.zip'

export function parameters({ material, size, seed }: Recipe) {
  const id = materials.indexOf(material as Matter)
  if (id < 0) throw RangeError('Unknown Matsynth solid: ' + material)
  if (!Number.isInteger(size) || size < 1 || size > 4096)
    throw RangeError('Matsynth size must be an integer from 1 to 4096')
  if (!Number.isSafeInteger(seed)) throw RangeError('Matsynth seed must be a safe integer')
  // The solid takes a u32. Preserve its native low-range seeds, fold in
  // significant high bits for larger safe integers, including negative ones.
  const key = (seed ^ Math.imul(Math.trunc(seed / 2 ** 32), 0x9e3779b1)) >>> 0
  return [id, size, key] as const
}

export function planes(buffer: ArrayBuffer, size: number) {
  const count = size ** 2
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== count * 10)
    throw Error('Invalid Matsynth pixel buffer')
  return {
    albedo: new Uint8Array(buffer, 0, count * 4),
    normal: new Uint8Array(buffer, count * 4, count * 4),
    surface: new Uint8Array(buffer, count * 8, count * 2),
  }
}
export type Maps = ReturnType<typeof planes>

/** The node sidecar owns an instance. In the app this work runs in a single worker. */
export async function createKernel(bytes: Uint8Array<ArrayBuffer>) {
  const { instance } = await WebAssembly.instantiate(bytes)
  const { memory, synthesize } = instance.exports
  if (!(memory instanceof WebAssembly.Memory) || typeof synthesize !== 'function')
    throw Error('Incompatible Matsynth module')
  return (recipe: Recipe) => {
    const ptr = synthesize(...parameters(recipe))
    if (!ptr) throw Error('Matsynth rejected the recipe')
    // Copy before the next call reuses the arena or grows WASM memory.
    return planes(memory.buffer.slice(ptr, ptr + recipe.size ** 2 * 10), recipe.size)
  }
}
