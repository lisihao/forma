import * as THREE from 'three'
import {
  homeSlot,
  initialHomeEntities,
  type HomeEntityState,
} from '../../src/world-query/home-registry'

/** Change just the tonearm and switch vertices in the original raycastable batch. */
function bindPlayer(table: THREE.Group) {
  const player = table.children.find((node) => node.userData.tonearm)
  if (!(player instanceof THREE.Mesh)) return
  player.name = 'phonograph'
  player.userData.entityId = 'turntable_player'
  const { arm, led, pivot, center } = player.userData.tonearm
  const { position, normal, color } = player.geometry.attributes
  const anchor = new THREE.Vector3().fromArray(pivot)
  const vertex = new THREE.Vector3()
  const orientation = new THREE.Euler(0.1, -0.33, 0, 'YXZ')
  const rest = [position, normal].map((attribute) =>
    Array.from({ length: led - arm }, (_, i) =>
      new THREE.Vector3().fromBufferAttribute(attribute, i + arm),
    ),
  )
  const off = new THREE.Color().fromBufferAttribute(color, led)
  const on = new THREE.Color(3, 0.48, 0.04)
  // Seat the rear end on the spindle in this room only. Other worlds keep their authored pose.
  const base = new THREE.Vector3().fromArray(center)
  const align = new THREE.Matrix4().makeRotationY(-0.48)
  for (const v of rest[0]) v.sub(base).applyMatrix4(align).add(base)
  for (const v of rest[1]) v.applyMatrix4(align)
  let playing: boolean | undefined
  return {
    sync(next: boolean) {
      if (playing === next) return
      for (const [n, attribute] of [position, normal].entries()) {
        for (const [i, v] of rest[n].entries()) {
          vertex.copy(v)
          if (next) {
            if (!n) vertex.sub(anchor)
            vertex.applyEuler(orientation)
            if (!n) vertex.add(anchor)
          }
          attribute.setXYZ(arm + i, vertex.x, vertex.y, vertex.z)
        }
        attribute.needsUpdate = true
      }
      const c = next ? on : off
      for (let i = led; i < color.count; i++) color.setXYZ(i, c.r, c.g, c.b)
      color.needsUpdate = true
      playing = next
    },
    read: () => ({ arm: position.getX(arm), led: color.getX(led) }),
  }
}

/** Bind once to the existing meshes. Each contact shadow belongs to its original prop.
 * Only empty pivots are added. The room and the furnished desk retain resource ownership. */
export function bindHomeEntities(root: THREE.Group, table: THREE.Group, light: THREE.PointLight) {
  const details = root.getObjectByName('home-desk-details')!
  const bind = (id: string, members: string[]) => {
    const group = new THREE.Group()
    group.name = id
    group.position.fromArray(homeSlot(id, 'study_desk'))
    for (const node of [...details.children]) {
      const contact =
        node.name === 'home-object-contact' &&
        node.position.x === group.position.x &&
        node.position.z === group.position.z
      if (contact || members.includes(node.name)) {
        node.position.sub(group.position)
        group.add(node)
      }
    }
    details.add(group)
    return group
  }
  const cup = bind('desk_cup', [
    'cup-coaster-edge',
    'cup-coaster',
    'glazed-tea-cup',
    'cup-lip',
    'tea-surface',
    'cup-handle',
    'tea-spoon',
  ])
  const books = bind('desk_book', ['home-book', 'paper-note', 'pencil'])
  const volume = books.children.filter((o) => o.name === 'home-book').at(-1)!
  const cover = volume.getObjectByName('book-cover-top') as THREE.Mesh<THREE.BoxGeometry>
  const hinge = new THREE.Group()
  hinge.name = 'book-hinge'
  hinge.position.set(-cover.geometry.parameters.width / 2, cover.position.y, 0)
  for (const node of [...volume.children]) {
    if (node !== cover && node.name !== 'book-cover-gilt') continue
    node.position.sub(hinge.position)
    hinge.add(node)
  }
  volume.add(hinge)
  const stationery = ['paper-note', 'pencil'].map((name) => {
    const node = books.getObjectByName(name)!
    return { node, y: node.position.y }
  })
  const layer = (group: THREE.Object3D, name: string) =>
    (
      group.getObjectByName(name) as
        THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | undefined
    )?.material
  const shade = layer(root, 'home-lamp-shade')!
  const bulb = layer(root, 'home-lamp-bulb')!
  const player = bindPlayer(table)
  const initial = initialHomeEntities()
  let displayed: HomeEntityState | undefined
  return {
    sync(state: HomeEntityState = initial) {
      // The room resets its practical lights for each environment sample.
      if (!state.lampOn) light.intensity = shade.emissiveIntensity = bulb.emissiveIntensity = 0
      if (displayed === state) return
      displayed = state
      player?.sync(state.playing)
      cup.position.fromArray(homeSlot('desk_cup', state.cupOn))
      books.position.fromArray(homeSlot('desk_book', state.bookOn))
      hinge.rotation.z = state.open ? 1.92 : 0
      for (const { node, y } of stationery)
        node.position.y = y - (state.open ? cover.geometry.parameters.height : 0)
    },
    read() {
      return {
        cup: cup.position.toArray(),
        book: books.position.toArray(),
        cover: hinge.rotation.z,
        shade: shade.emissiveIntensity,
        bulb: bulb.emissiveIntensity,
        player: player?.read(),
      }
    },
  }
}
