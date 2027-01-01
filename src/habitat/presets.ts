import { parseViewpoint } from './viewpoint'

// The URL selects a reviewed data import, never an arbitrary file or module.
export const workshop = {
  id: 'living-mechanics',
  load: () => import('../../examples/habitat/living-mechanics.world.json'),
}
export const studios = [
  {
    id: 'seaside-residence',
    load: () => import('../../examples/habitat/seaside-residence.world.json'),
  },
  { id: 'seaside-speaker', load: () => import('../../examples/habitat/seaside-speaker.world.json') },
  { id: 'seaside-atelier', load: () => import('../../examples/habitat/seaside-atelier.world.json') },
]
export const homeId = 'co-built-home'
export const linkedWorlds = [
  { id: 'dusk-showcase', load: () => import('../../examples/habitat/dusk-showcase.world.json') },
  ...studios,
  workshop,
  { id: homeId, load: () => import('../../examples/habitat/co-built-home.world.json') },
  { id: 'project-island', load: () => import('../../examples/habitat/project-island.world.json') },
  { id: 'island-beacon', load: () => import('../../examples/habitat/island-beacon.world.json') },
]
export function presetFor(hash: string) {
  const name =
    parseViewpoint(hash) || hash === '#golden-meadow'
      ? 'project-island'
      : hash === '#design'
        ? studios[0].id
        : hash.slice(1)
  return linkedWorlds.find((s) => s.id === name)
}
