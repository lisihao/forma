// The offline player keeps the accessory for later outfit changes. The online
// loader only reads the first four resources during initial actor mounting.
const path = (file: string) => '/plugins/actor-anime-code/' + file
export const pilotPistolResource = path('pistol.glb')
export const pilotRequiredResources = ['pilot.glb', 'coat.webp', 'legs.png', 'clear.png'].map(path)
const clips = [
  'accad-stand',
  'accad-talk',
  'accad-wait',
  'accad-walk-cycle',
  'mesh-greeting',
  'mesh-head-nod',
  'mesh-idle-listening',
  'mesh-sitting-enter',
  'mesh-sitting-exit',
  'mesh-sitting-idle',
  'mesh-sitting-talking',
  'mesh-walk-female',
]
const motion = [...clips.map((c) => path('motion/' + c + '.fpm')), path('motion/NOTICE.txt')]
export const pilotResources = [...pilotRequiredResources, pilotPistolResource, ...motion]
