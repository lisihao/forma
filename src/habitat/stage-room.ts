import { readWorldResource } from '../composer/world-resources'
import { decodeImage, loadImageBatch } from '../studio/world-assets'
import { unpackGeometry } from '../spatial/packed-geometry'
import { createHabitatInterior } from './interior'
import { decodeVessel } from '../spatial/window-bay'
import { createCourtyard } from '../spatial/courtyard'
import { createPersimmonTree } from '../spatial/orchard'
import type { DeskAssets } from './stage-resources'

const image = async (key: string) =>
  createImageBitmap(
    new Blob([(await readWorldResource(key)).slice()], {
      type: key.endsWith('.webp') ? 'image/webp' : 'image/jpeg',
    }),
    { colorSpaceConversion: 'none', premultiplyAlpha: 'none' },
  )
export async function roomFinishes(desk: DeskAssets) {
  const [art, vessel, glaze, normal, masonry, courtyard, gallery, bark] = await loadImageBatch([
    readWorldResource('/habitat/art.webp').then((b) => decodeImage(b, 512)),
    readWorldResource('/habitat/vase.fgp')
      .then((b) => unpackGeometry(b, 'mesh'))
      .then(decodeVessel),
    image('/objects/vase.jpg'),
    image('/objects/vase-normal.jpg'),
    image('/habitat/court-finish.webp'),
    image('/habitat/courtyard.webp'),
    image('/habitat/studio-court.webp'),
    image('/habitat/bark.webp'),
  ])
  return {
    ...desk,
    art,
    vessel,
    glaze,
    normal,
    masonry,
    courtyard,
    gallery,
    bark,
    createInterior: createHabitatInterior,
    createCourtyard,
    createTree: createPersimmonTree,
    dispose() {
      for (const bitmap of [art, glaze, normal, masonry, courtyard, gallery, bark])
        if ('close' in bitmap) bitmap.close()
    },
  }
}
