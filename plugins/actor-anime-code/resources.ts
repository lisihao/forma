// The offline player keeps the accessory for later outfit changes. The online
// loader only reads the first four resources during initial actor mounting.
const path = (file: string) => '/plugins/actor-anime-code/' + file
export const pilotPistolResource = path('pistol.glb')
export const pilotRequiredResources = ['pilot.glb', 'coat.webp', 'legs.png', 'clear.png'].map(path)
export const pilotResources = [...pilotRequiredResources, pilotPistolResource]
