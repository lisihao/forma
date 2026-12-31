import * as THREE from 'three'

/** Integer chamfer distance, in thirds of a pixel, from the foreground edge. */
function distanceToBoundary(width: number, height: number, field: Uint8Array) {
  const distance = new Uint16Array(width * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!field[i]) continue
      let nearest = x === 0 || y === 0 || x === width - 1 || y === height - 1 ? 3 : 0xffff
      if (x) nearest = Math.min(nearest, distance[i - 1] + 3)
      if (y) {
        nearest = Math.min(nearest, distance[i - width] + 3)
        if (x) nearest = Math.min(nearest, distance[i - width - 1] + 4)
        if (x + 1 < width) nearest = Math.min(nearest, distance[i - width + 1] + 4)
      }
      distance[i] = nearest
    }
  let maximum = 0
  for (let y = height - 1; y >= 0; y--)
    for (let x = width - 1; x >= 0; x--) {
      const i = y * width + x
      if (!field[i]) continue
      let nearest = distance[i]
      if (x + 1 < width) nearest = Math.min(nearest, distance[i + 1] + 3)
      if (y + 1 < height) {
        nearest = Math.min(nearest, distance[i + width] + 3)
        if (x) nearest = Math.min(nearest, distance[i + width - 1] + 4)
        if (x + 1 < width) nearest = Math.min(nearest, distance[i + width + 1] + 4)
      }
      distance[i] = nearest
      maximum = Math.max(maximum, nearest)
    }
  // Relax the squared radius towards a smooth membrane inside the
  // silhouette. Its square root gives a rounded cross-section even when a
  // region narrows to a handle. Never diffuse across a hole.
  let fieldA = Float32Array.from(distance, (d) => (d / maximum) ** 2)
  let fieldB = new Float32Array(distance.length)
  const load = 9 / (maximum * maximum)
  for (let pass = 0; pass < 36; pass++) {
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = y * width + x
        if (distance[i] <= 3) continue
        fieldB[i] =
          load + (fieldA[i - 1] + fieldA[i + 1] + fieldA[i - width] + fieldA[i + width]) * 0.25
      }
    ;[fieldA, fieldB] = [fieldB, fieldA]
  }
  let peak = 0
  for (let i = 0; i < distance.length; i++) {
    fieldA[i] = Math.sqrt(fieldA[i])
    peak = Math.max(peak, fieldA[i])
  }
  return { distance: fieldA, maximum: peak || 1 }
}

/** Suppress isolated depth noise without ever blending the transparent mask. */
function smoothDepth(width: number, height: number, field: Uint8Array) {
  const out = new Float32Array(width * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const index = y * width + x
      if (!field[index]) continue
      let sum = 0
      let weight = 0
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= height) continue
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          if (xx < 0 || xx >= width) continue
          const value = field[yy * width + xx]
          if (!value) continue
          const w = (dx ? 1 : 2) * (dy ? 1 : 2)
          sum += value * w
          weight += w
        }
      }
      out[index] = sum / weight
    }
  return out
}

const NORTH_WEST = 1
const NORTH_EAST = 2
const SOUTH_WEST = 4
const SOUTH_EAST = 8

// Normalizing each face before averaging avoids the deep side of a one-pixel
// silhouette overwhelming its small front face. The geometry remains indexed
// and closed, while narrow hair, fingers and props keep visible front colour.
function smoothNormals(positions: Float32Array, indices: Uint16Array | Uint32Array) {
  const normals = new Float32Array(positions.length)
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3,
      b = indices[i + 1] * 3,
      c = indices[i + 2] * 3
    const abx = positions[b] - positions[a],
      aby = positions[b + 1] - positions[a + 1],
      abz = positions[b + 2] - positions[a + 2]
    const acx = positions[c] - positions[a],
      acy = positions[c + 1] - positions[a + 1],
      acz = positions[c + 2] - positions[a + 2]
    const x = aby * acz - abz * acy,
      y = abz * acx - abx * acz,
      z = abx * acy - aby * acx
    const length = Math.hypot(x, y, z)
    if (!length) continue
    const nx = x / length,
      ny = y / length,
      nz = z / length
    normals[a] += nx
    normals[a + 1] += ny
    normals[a + 2] += nz
    normals[b] += nx
    normals[b + 1] += ny
    normals[b + 2] += nz
    normals[c] += nx
    normals[c + 1] += ny
    normals[c + 2] += nz
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2])
    if (!length) continue
    normals[i] /= length
    normals[i + 1] /= length
    normals[i + 2] /= length
  }
  return normals
}

/**
 * Generate a closed, indexed shell from a top-down relative-depth field.
 *
 * Zero-valued pixels are background; other values are increasing proximity.
 * The source image maps to the front material group. The side and rounded back
 * use a separate material group and therefore never mirror the front image.
 *
 * X is centred, Y runs from zero at the bottom to one at the top, and width is
 * width/height. Depth is centred and spans one unit; the caller scales Z for
 * its intended proportions. Diagonal pixel contacts have separate vertices so
 * narrow disconnected elements do not create non-manifold seams.
 */
export function buildPhotoGeometry(width: number, height: number, field: Uint8Array) {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 2048 ||
    height > 2048 ||
    width * height > 2_000_000
  )
    throw new RangeError('Photo depth dimensions are invalid or too large')
  if (!(field instanceof Uint8Array) || field.length !== width * height)
    throw new TypeError('Photo depth field length does not match its dimensions')

  let solidPixels = 0
  let exposedEdges = 0
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!field[i]) continue
      solidPixels++
      if (y === 0 || !field[i - width]) exposedEdges++
      if (x === width - 1 || !field[i + 1]) exposedEdges++
      if (y === height - 1 || !field[i + width]) exposedEdges++
      if (x === 0 || !field[i - 1]) exposedEdges++
    }
  if (!solidPixels) throw new RangeError('Photo depth field contains no foreground')

  const { distance, maximum } = distanceToBoundary(width, height, field)
  const depth = smoothDepth(width, height, field)
  const stride = width + 1
  const cornerCount = stride * (height + 1)
  const masks = new Uint8Array(cornerCount)
  const first = new Uint32Array(cornerCount)
  const second = new Uint32Array(cornerCount)
  let verticesPerSide = 0
  for (let y = 0; y <= height; y++)
    for (let x = 0; x <= width; x++) {
      let mask = 0
      if (x && y && field[(y - 1) * width + x - 1]) mask |= NORTH_WEST
      if (x < width && y && field[(y - 1) * width + x]) mask |= NORTH_EAST
      if (x && y < height && field[y * width + x - 1]) mask |= SOUTH_WEST
      if (x < width && y < height && field[y * width + x]) mask |= SOUTH_EAST
      if (!mask) continue
      const corner = y * stride + x
      masks[corner] = mask
      first[corner] = verticesPerSide++
      if (mask === (NORTH_WEST | SOUTH_EAST) || mask === (NORTH_EAST | SOUTH_WEST))
        second[corner] = verticesPerSide++
    }

  const positions = new Float32Array(verticesPerSide * 2 * 3)
  const uvs = new Float32Array(verticesPerSide * 2 * 2)
  let minZ = Infinity
  let maxZ = -Infinity
  for (let y = 0; y <= height; y++)
    for (let x = 0; x <= width; x++) {
      const corner = y * stride + x
      const mask = masks[corner]
      if (!mask) continue
      const diagonalA = mask === (NORTH_WEST | SOUTH_EAST)
      const diagonalB = mask === (NORTH_EAST | SOUTH_WEST)
      const components = diagonalA || diagonalB ? 2 : 1
      for (let component = 0; component < components; component++) {
        const select = diagonalA
          ? component === 0
            ? NORTH_WEST
            : SOUTH_EAST
          : diagonalB
            ? component === 0
              ? NORTH_EAST
              : SOUTH_WEST
            : mask
        let sumDepth = 0
        let sumRadius = 0
        let count = 0
        const take = (bit: number, pixel: number) => {
          if (!(select & bit)) return
          sumDepth += depth[pixel]
          sumRadius += distance[pixel]
          count++
        }
        if (select & NORTH_WEST) take(NORTH_WEST, (y - 1) * width + x - 1)
        if (select & NORTH_EAST) take(NORTH_EAST, (y - 1) * width + x)
        if (select & SOUTH_WEST) take(SOUTH_WEST, y * width + x - 1)
        if (select & SOUTH_EAST) take(SOUTH_EAST, y * width + x)
        const relief = count === 4 ? Math.min(1, sumRadius / (count * maximum)) : 0
        const proximity = Math.max(0, Math.min(1, (sumDepth / count - 1) / 254))
        // Carry the measured depth into *both* surfaces. A small, nonzero
        // seam keeps fine outlines watertight without extruding a slab.
        const middle = (proximity - 0.5) * 0.22
        const frontZ = middle + 0.016 + 0.36 * relief
        const backZ = middle - 0.016 - 0.52 * relief
        minZ = Math.min(minZ, backZ)
        maxZ = Math.max(maxZ, frontZ)
        const index = component ? second[corner] : first[corner]
        const back = index + verticesPerSide
        const px = (x - width / 2) / height
        const py = 1 - y / height
        positions[index * 3] = positions[back * 3] = px
        positions[index * 3 + 1] = positions[back * 3 + 1] = py
        positions[index * 3 + 2] = frontZ
        positions[back * 3 + 2] = backZ
        uvs[index * 2] = uvs[back * 2] = x / width
        // Three textures with flipY=true use the usual bottom-up UV origin.
        uvs[index * 2 + 1] = uvs[back * 2 + 1] = 1 - y / height
      }
    }
  const centre = (minZ + maxZ) / 2
  const range = maxZ - minZ
  for (let i = 2; i < positions.length; i += 3) positions[i] = (positions[i] - centre) / range

  const frontCount = solidPixels * 6
  const totalCount = frontCount * 2 + exposedEdges * 6
  const Index = verticesPerSide * 2 > 65535 ? Uint32Array : Uint16Array
  const indices = new Index(totalCount)
  let front = 0
  let back = frontCount
  let side = frontCount * 2

  function vertex(cx: number, cy: number, pixelX: number, pixelY: number) {
    const corner = cy * stride + cx
    const mask = masks[corner]
    if (mask === (NORTH_WEST | SOUTH_EAST) && pixelX === cx && pixelY === cy) return second[corner]
    if (mask === (NORTH_EAST | SOUTH_WEST) && pixelX < cx && pixelY === cy) return second[corner]
    return first[corner]
  }
  function edge(a: number, b: number) {
    const aBack = a + verticesPerSide
    const bBack = b + verticesPerSide
    indices[side++] = a
    indices[side++] = b
    indices[side++] = bBack
    indices[side++] = a
    indices[side++] = bBack
    indices[side++] = aBack
  }
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!field[i]) continue
      const tl = vertex(x, y, x, y)
      const tr = vertex(x + 1, y, x, y)
      const bl = vertex(x, y + 1, x, y)
      const br = vertex(x + 1, y + 1, x, y)
      indices[front++] = tl
      indices[front++] = bl
      indices[front++] = br
      indices[front++] = tl
      indices[front++] = br
      indices[front++] = tr
      indices[back++] = tl + verticesPerSide
      indices[back++] = br + verticesPerSide
      indices[back++] = bl + verticesPerSide
      indices[back++] = tl + verticesPerSide
      indices[back++] = tr + verticesPerSide
      indices[back++] = br + verticesPerSide
      if (y === 0 || !field[i - width]) edge(tl, tr)
      if (x === width - 1 || !field[i + 1]) edge(tr, br)
      if (y === height - 1 || !field[i + width]) edge(br, bl)
      if (x === 0 || !field[i - 1]) edge(bl, tl)
    }

  // Follow each perimeter (including hole perimeters) instead of smoothing
  // across neighbouring, potentially disconnected silhouettes. Each update
  // stays within a fraction of the original pixel so thin pieces survive.
  if (Math.max(width, height) >= 64 && exposedEdges > 0) {
    const boundary = frontCount * 2
    const prev = new Uint32Array(verticesPerSide)
    for (let i = boundary; i < indices.length; i += 6) prev[indices[i + 1]] = indices[i]
    const original = positions.slice()
    for (let pass = 0; pass < 3; pass++) {
      const old = positions.slice()
      for (let i = boundary; i < indices.length; i += 6) {
        const v = indices[i]
        for (const offset of [0, verticesPerSide]) {
          for (let j = 0; j < 3; j++) {
            const a = 3 * (offset + v) + j
            const before = old[3 * (offset + prev[v]) + j]
            const after = old[3 * (offset + indices[i + 1]) + j]
            const delta = (before + after + 2 * old[a]) * 0.25 - original[a]
            const max = j === 2 ? 0.02 : 0.36 / height
            positions[a] = original[a] + Math.max(-max, Math.min(max, delta))
          }
        }
      }
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.addGroup(0, frontCount, 0)
  geometry.addGroup(frontCount, totalCount - frontCount, 1)
  geometry.setAttribute('normal', new THREE.BufferAttribute(smoothNormals(positions, indices), 3))
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}
