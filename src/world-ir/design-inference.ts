import { z } from 'zod'
import { parseWorldIR } from './ir'
import { generateInterior } from './interior-layout'

// Model output is evidence, not executable geometry. This closed schema prevents
// model text from becoming source code or an unchecked World IR declaration.
export const facadeObservation = z.strictObject({
  description: z.string().trim().min(1).max(500),
  roof: z.enum(['flat', 'gable', 'hip', 'shed', 'unknown']),
  storeys: z.number().int().min(1).max(4),
  windows: z.number().int().min(0).max(12),
  doors: z.number().int().min(0).max(4),
  widthRatio: z.number().finite().min(0.5).max(3),
  wallColour: z.enum(['white', 'beige', 'grey', 'brown', 'red', 'dark', 'other']),
  uncertainty: z.string().trim().min(1).max(500),
})
export type FacadeObservation = z.infer<typeof facadeObservation>
export const dimensionsSchema = z.strictObject({
  width: z.number().finite().min(2).max(30).multipleOf(0.01).optional(),
  height: z.number().finite().min(2).max(18).multipleOf(0.01).optional(),
  depth: z.number().finite().min(2).max(30).multipleOf(0.01).optional(),
})
export type Dimensions = z.infer<typeof dimensionsSchema>
const round = (x: number) => Math.round(x * 10) / 10

/** A generic, explicitly conjectural volumetric construction from visual evidence.
 *  The rear, depth, openings layout, and true size cannot be recovered from one photo. */
export function facadeBlueprint(raw: unknown, rawDimensions: unknown = {}) {
  const o = facadeObservation.parse(raw)
  const user = dimensionsSchema.parse(rawDimensions)
  const doorCount = Math.max(1, o.doors) // A provisional entrance is necessary to visit the interior.
  const cols = Math.max(2, Math.ceil(o.windows / o.storeys) + doorCount)
  const minWidth = Math.max(2, round(cols * 1.2))
  const minHeight = round(o.storeys * 2.3)
  const h = user.height ?? round(o.storeys * 3)
  const w = user.width ?? Math.max(minWidth, Math.min(30, round(h * o.widthRatio)))
  const d = user.depth ?? round(Math.max(2, Math.min(30, w * 0.7)))
  if (w < minWidth || h < minHeight)
    throw Error(`当前门窗数量需要宽度至少 ${minWidth} 米、墙高至少 ${minHeight} 米；请调整尺寸或数量。`)
  const colour = {
    white: '#e8e8e4',
    beige: '#d9cbb4',
    grey: '#a6a8a6',
    brown: '#9c8067',
    red: '#ae7165',
    dark: '#565b5a',
    other: '#d5d0c8',
  }[o.wallColour]
  const param = (key: string, label: string, initial: number, min: number, max: number) => ({
    key,
    label,
    min,
    max,
    step: 0.01,
    unit: 'm',
    initial,
  })
  const wall: Record<string, unknown>[] = []
  const windows: Record<string, unknown>[] = []
  const doors: Record<string, unknown>[] = []
  const trims: Record<string, unknown>[] = []
  const casing = { finish: 'stone', tint: '#e8dfcf' }
  const story = `height/${o.storeys}`
  let remaining = o.windows
  for (let row = 0; row < o.storeys; row++) {
    const rowWindows = Math.min(remaining, Math.ceil(o.windows / o.storeys))
    remaining -= rowWindows
    const reserved = row === 0 ? doorCount : 0
    const firstDoor = Math.floor((cols - reserved) / 2)
    let used = 0
    for (let col = 0; col < cols; col++) {
      const center = `-width/2+width*${(col + 0.5) / cols}`
      const y = `${row}*${story}`
      const isDoor = reserved > 0 && col >= firstDoor && col < firstDoor + reserved
      const isWindow = !isDoor && used < rowWindows
      if (isWindow) used++
      const common = { finish: 'plaster', tint: colour }
      // Keep plinth interrupted at entrances so the walkway remains open.
      if (row === 0 && !isDoor)
        trims.push({
          size: [`width/${cols}`, 0.24, 0.12],
          at: [center, 0.12, 'depth/2+0.12'],
          finish: 'stone',
          tint: '#aaa39a',
        })
      if (!isDoor && !isWindow) {
        wall.push({
          size: [`width/${cols}`, story, 0.18],
          at: [center, `${y}+${story}/2`, 'depth/2'],
          ...common,
        })
        continue
      }
      const opening = isDoor ? '1' : `width/${cols}*0.6`
      const edge = `(width/${cols}-${opening})/2`
      for (const sign of [-1, 1])
        wall.push({
          size: [edge, story, 0.18],
          at: [`${center}+${sign}*(width/${cols}+${opening})/4`, `${y}+${story}/2`, 'depth/2'],
          ...common,
        })
      if (isDoor) {
        wall.push({
          size: [opening, `${story}-2.1`, 0.18],
          at: [center, `${y}+2.1+(${story}-2.1)/2`, 'depth/2'],
          ...common,
        })
        doors.push({
          component: 'door',
          size: [1, 2.1, 0.07],
          at: [center, 1.05, 'depth/2'],
          pivot: [-0.5, 0, 0],
          rotate: [0, 'door_angle', 0],
          finish: 'oak',
          tint: '#765945',
        })
        for (const sign of [-1, 1])
          trims.push({
            size: [0.13, 2.16, 0.18],
            at: [`${center}+${sign}*0.55`, 1.08, 'depth/2+0.06'],
            ...casing,
          })
        trims.push({ size: [1.23, 0.16, 0.22], at: [center, 2.18, 'depth/2+0.08'], ...casing })
        doors.push({
          component: 'door',
          shape: 'ellipsoid',
          size: [0.09, 0.09, 0.09],
          at: [`${center}+0.33`, 1.05, 'depth/2+0.07'],
          pivot: [-0.83, 0, -0.07],
          rotate: [0, 'door_angle', 0],
          finish: 'metal',
          tint: '#d6b875',
        })
      } else {
        wall.push({
          size: [opening, `${story}*0.3`, 0.18],
          at: [center, `${y}+${story}*0.15`, 'depth/2'],
          ...common,
        })
        wall.push({
          size: [opening, `${story}*0.25`, 0.18],
          at: [center, `${y}+${story}*0.875`, 'depth/2'],
          ...common,
        })
        const windowY = `${y}+${story}*0.525`
        const windowH = `${story}*0.45`
        windows.push({
          component: 'windows',
          size: [opening, windowH, 0.06],
          at: [center, windowY, 'depth/2'],
          finish: 'glass',
          tint: '#75909c',
        })
        // Recessed frame, mullion and projecting sill remain sized from the opening.
        for (const sign of [-1, 1])
          windows.push({
            component: 'windows',
            size: [0.09, windowH, 0.12],
            at: [`${center}+${sign}*(${opening}/2-0.045)`, windowY, 'depth/2+0.06'],
            ...casing,
          })
        for (const sign of [-1, 1])
          windows.push({
            component: 'windows',
            size: [opening, 0.09, 0.12],
            at: [center, `${windowY}+${sign}*(${windowH}/2-0.045)`, 'depth/2+0.06'],
            ...casing,
          })
        windows.push({
          component: 'windows',
          size: [0.065, windowH, 0.13],
          at: [center, windowY, 'depth/2+0.07'],
          ...casing,
        })
        windows.push({
          component: 'windows',
          size: [opening, 0.065, 0.13],
          at: [center, windowY, 'depth/2+0.07'],
          ...casing,
        })
        windows.push({
          component: 'windows',
          size: [`${opening}+0.24`, 0.13, 0.28],
          at: [center, `${y}+${story}*0.3-0.065`, 'depth/2+0.11'],
          ...casing,
        })
        windows.push({
          component: 'windows',
          size: [`${opening}+0.24`, 0.14, 0.23],
          at: [center, `${y}+${story}*0.75+0.07`, 'depth/2+0.09'],
          ...casing,
        })
      }
    }
  }
  // Simple pitched roof planes are generic conjecture, not a matched roof mesh.
  const roof =
    o.roof === 'hip'
      ? [
          {
            shape: 'pyramid',
            size: ['width+0.7', 'depth*0.25', 'depth+0.7'],
            at: [0, 'height+depth*0.125', 0],
            finish: 'stone',
            tint: '#53555a',
          },
        ]
      : o.roof === 'gable'
        ? [
            {
              size: ['width+0.7', 0.24, 'depth*0.559017+0.5'],
              at: [0, 'height+depth*0.125', '-depth*0.25'],
              rotate: [-26.565051, 0, 0],
              finish: 'stone',
              tint: '#53555a',
            },
            {
              size: ['width+0.7', 0.24, 'depth*0.559017+0.5'],
              at: [0, 'height+depth*0.125', 'depth*0.25'],
              rotate: [26.565051, 0, 0],
              finish: 'stone',
              tint: '#53555a',
            },
            {
              size: ['width+0.74', 0.16, 0.24],
              at: [0, 'height+depth*0.25+0.12', 0],
              finish: 'stone',
              tint: '#44474a',
            },
            // Triangular end walls meet the sloped planes at the ridge and eaves.
            ...[-1, 1].map((sign) => ({
              shape: 'prism',
              size: ['depth', 'depth*0.25', 0.18],
              at: [`${sign}*width/2`, 'height+depth*0.125', 0],
              rotate: [0, 90, 0],
              finish: 'plaster',
              tint: colour,
            })),
          ]
        : [
            {
              size: ['width*1.04', 0.18, 'depth*1.04'],
              at: [0, 'height+0.09', 0],
              ...(o.roof === 'shed' ? { rotate: [8, 0, 0] } : {}),
              finish: 'stone',
              tint: '#555552',
            },
          ]
  const interior = generateInterior({ storeys: o.storeys, windows: o.windows, doors: doorCount })
  // Fit the rotated facade and eaves within the tabletop's horizontal envelope.
  const yaw = (12 * Math.PI) / 180
  const envelope = Math.max(
    (w + 0.74) * Math.cos(yaw) + (d + 0.5) * Math.sin(yaw),
    (d + 0.5) * Math.cos(yaw) + (w + 0.74) * Math.sin(yaw),
  )
  const config = {
    position: [0, 0],
    angle: -12,
    scale: Math.min(0.12, 1.05 / envelope),
    values: {},
    design: {
      enterable: true,
      parameters: [
        param('width', '宽度', w, minWidth, 30),
        param('height', '墙体高度', h, minHeight, 18),
        param('depth', '深度', d, 2, 30),
        { key: 'door_angle', label: '门开启角度', min: 0, max: 90, step: 5, unit: '°', initial: 90 },
        ...interior.parameters,
      ],
      components: [
        { id: 'door', title: '入口门', parameters: ['door_angle'] },
        ...(windows.length ? [{ id: 'windows', title: '窗户', parameters: [] }] : []),
        ...interior.components,
      ],
      steps: [
        {
          id: 'shell',
          title: '推断体量与墙体',
          pieces: [
            {
              size: ['width+0.3', 0.22, 'depth+0.3'],
              at: [0, -0.01, 0],
              finish: 'stone',
              tint: '#b5aea2',
            },
            {
              size: [0.18, 'height', 'depth'],
              at: ['-width/2', 'height/2', 0],
              finish: 'plaster',
              tint: colour,
            },
            {
              size: [0.18, 'height', 'depth'],
              at: ['width/2', 'height/2', 0],
              finish: 'plaster',
              tint: colour,
            },
            {
              size: ['width', 'height', 0.18],
              at: [0, 'height/2', '-depth/2'],
              finish: 'plaster',
              tint: colour,
            },
            ...wall,
            ...trims,
            ...Array.from({ length: o.storeys - 1 }, (_, i) => ({
              size: ['width', 0.08, 0.14],
              at: [0, `${i + 1}*${story}`, 'depth/2+0.12'],
              finish: 'stone',
              tint: '#d1c7b8',
            })),
            {
              size: ['width', 0.1, 'depth'],
              at: [0, 'height-0.05', 0],
              finish: 'plaster',
              tint: '#eee9dd',
            },
            {
              size: [0.12, 0.24, 'depth'],
              at: ['-width/2-0.1', 0.12, 0],
              finish: 'stone',
              tint: '#aaa39a',
            },
            {
              size: [0.12, 0.24, 'depth'],
              at: ['width/2+0.1', 0.12, 0],
              finish: 'stone',
              tint: '#aaa39a',
            },
          ],
        },
        { id: 'roof', title: '推断屋顶', after: ['shell'], pieces: roof },
        { id: 'openings', title: '正面窗门示意', after: ['shell'], pieces: [...windows, ...doors] },
        ...interior.steps,
      ],
    },
  }
  return parseWorldIR({
    version: 'forma.world.v1',
    world: {
      id: 'image-design',
      title: '图片设计探索',
      skin: 'coastal-valley',
      camera: 'clean',
      character: {
        name: '设计搭档',
        role: '设计',
        greeting: '这是由图片观察和尺寸假设生成的可编辑探索。',
        actor: 'anime-code',
        pose: { x: 1.99, z: 1.68, yaw: 2.68 },
        appearance: { iris: '#86a4d6', hair: '#44334f', highlight: '#734864', pistol: false },
        lines: [],
      },
    },
    domain: { budget: 100, ledger: [], tasks: [] },
    laws: [],
    objects: [{ kind: 'widget', type: 'assembly', id: 'building', title: '图片设计探索', config }],
  })
}
