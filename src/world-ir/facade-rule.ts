import { z } from 'zod'
import { sideElevation } from './side-elevation'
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
  // Optional fields preserve older saved observations; unknown is not a detection.
  massing: z.enum(['single', 'left', 'right', 'center', 'unknown']).optional(),
  porch: z.enum(['present', 'absent', 'unknown']).optional(),
  terrace: z.enum(['present', 'absent', 'unknown']).optional(),
  wallMaterial: z.enum(['brick', 'plaster', 'stone', 'timber', 'unknown']).optional(),
  roofTone: z.enum(['red', 'dark', 'light', 'unknown']).optional(),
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
export function facadeAssembly(raw: unknown, rawDimensions: unknown = {}) {
  const o = facadeObservation.parse(raw)
  const user = dimensionsSchema.parse(rawDimensions)
  const doorCount = Math.max(1, o.doors) // A provisional entrance is necessary to visit the interior.
  const needsWingBay = ['left', 'right', 'center'].includes(o.massing ?? '') && o.windows === 0
  const cols = Math.max(2, Math.ceil(o.windows / o.storeys) + doorCount + (needsWingBay ? 1 : 0))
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
  const extras: Record<string, unknown>[] = []
  const wingPieces: Record<string, unknown>[] = []
  const massing = o.massing ?? 'unknown'
  const groundDoor = Math.floor((cols - doorCount) / 2)
  const candidates = Array.from({ length: cols }, (_, i) => i).filter(
    (i) => i < groundDoor || i >= groundDoor + doorCount,
  )
  const desired = massing === 'left' ? 0 : massing === 'right' ? cols - 1 : (cols - 1) / 2
  const wingColumn =
    ['left', 'right', 'center'].includes(massing) && candidates.length
      ? candidates.reduce((a, b) => (Math.abs(b - desired) < Math.abs(a - desired) ? b : a))
      : -1
  const hasWing = wingColumn >= 0
  const hasPorch = o.porch === 'present'
  const hasTerrace = o.terrace === 'present' && o.storeys > 1
  const roofTint = o.roofTone === 'red' ? '#8c4c3a' : o.roofTone === 'light' ? '#a9a59c' : '#53555a'
  const wallFinish =
    o.wallMaterial === 'brick'
      ? 'brick'
      : o.wallMaterial === 'stone'
        ? 'stone'
        : o.wallMaterial === 'timber'
          ? 'oak'
          : 'plaster'
  const casing = { finish: 'stone', tint: '#e8dfcf' }
  const story = `height/${o.storeys}`
  let remaining = o.windows
  for (let row = 0; row < o.storeys; row++) {
    const rowWindows = Math.min(remaining, Math.ceil(o.windows / o.storeys))
    remaining -= rowWindows
    const reserved = row === 0 ? doorCount : 0
    const firstDoor = Math.floor((cols - reserved) / 2)
    const available = Array.from({ length: cols }, (_, i) => i).filter(
      (i) => !(reserved > 0 && i >= firstDoor && i < firstDoor + reserved),
    )
    // Spread windows across the entire visible frontage instead of filling left to right.
    const windowCols = new Set(
      Array.from(
        { length: rowWindows },
        (_, i) => available[Math.floor(((i + 0.5) * available.length) / rowWindows)],
      ),
    )
    // A terrace needs an access bay. Prefer unused wall near the centre
    // and keep a projecting wing clear. A glazed door replaces a window
    // only when there is no spare bay.
    const midpoint = (cols - 1) / 2
    const terraceColumn =
      hasTerrace && row === 1
        ? available
            .filter((c) => c !== wingColumn)
            .sort(
              (a, b) =>
                Number(windowCols.has(a)) - Number(windowCols.has(b)) ||
                Math.abs(a - midpoint) - Math.abs(b - midpoint),
            )[0]
        : undefined
    for (let col = 0; col < cols; col++) {
      const center = `-width/2+width*${(col + 0.5) / cols}`
      const y = `${row}*${story}`
      const isDoor = reserved > 0 && col >= firstDoor && col < firstDoor + reserved
      const isWindow = windowCols.has(col)
      const front = col === wingColumn ? 'depth/2+wing_projection' : 'depth/2'
      const wingPart = col === wingColumn ? { component: 'wing' } : {}
      const windowPart = col === wingColumn ? 'wing' : 'windows'
      const common = { ...wingPart, finish: wallFinish, tint: colour }
      if (col === terraceColumn) {
        const bay = `width/${cols}`
        const freeSides = col > 0 && col < cols - 1 && Math.abs(col - wingColumn) > 1
        const half = freeSides ? `${bay}*0.94` : `(${bay}*0.5-0.12)`
        const span = `${half}*2`
        const reach = 'terrace_projection'
        const edge = `${front}+${reach}`
        const rail = { component: 'terrace', finish: 'metal', tint: '#bc9a70' }
        // Give the door its own lintel and jambs. Its sill meets the deck.
        for (const side of [-1, 1]) {
          wall.push({
            ...common,
            size: [`${bay}*0.14`, story, 0.18],
            at: [`${center}+${side}*${bay}*0.43`, `${y}+${story}/2`, front],
          })
        }
        wall.push({
          ...common,
          size: [`${bay}*0.72`, `${story}-2.2`, 0.18],
          at: [center, `${y}+2.2+(${story}-2.2)/2`, front],
        })
        const frame = { ...casing, component: 'terrace' }
        windows.push({
          component: 'terrace',
          size: [`${bay}*0.72`, 2.1, 0.04],
          at: [center, `${y}+1.15`, front],
          finish: 'glass',
          tint: '#728d99',
        })
        for (const side of [-1, 0, 1])
          windows.push({
            ...frame,
            size: [0.085, 2.15, 0.13],
            at: [`${center}+${side}*(${bay}*0.36-0.04)`, `${y}+1.145`, `${front}+0.06`],
          })
        windows.push({
          ...frame,
          size: [`${bay}*0.72+0.13`, 0.13, 0.19],
          at: [center, `${y}+2.19`, `${front}+0.07`],
        })
        extras.push({
          ...frame,
          size: [span, 0.16, `${reach}+0.1`],
          at: [center, `${y}+0.02`, `${front}+${reach}/2-0.05`],
        })
        extras.push({
          component: 'terrace',
          size: [span, 0.04, reach],
          at: [center, `${y}+0.12`, `${front}+${reach}/2`],
          finish: 'oak',
          tint: '#ad8055',
        })
        // Front and both return rails follow the same parametric deck edges.
        for (const level of [0.25, 1.14]) {
          extras.push({
            ...rail,
            size: [span, 0.065, 0.065],
            at: [center, `${y}+${level}`, `${edge}-0.04`],
          })
          for (const side of [-1, 1])
            extras.push({
              ...rail,
              size: [0.065, 0.065, reach],
              at: [`${center}+${side}*(${half}-0.04)`, `${y}+${level}`, `${front}+${reach}/2`],
            })
        }
        const bars = Math.max(5, Math.ceil(w / cols / 0.2))
        extras.push({
          ...rail,
          size: [0.037, 1, 0.04],
          at: [`${center}-(${half}-0.04)`, `${y}+0.64`, `${edge}-0.04`],
          repeat: bars + 1,
          offset: [`(${span}-0.08)/${bars}`, 0, 0],
        })
        for (const side of [-1, 1])
          extras.push({
            ...rail,
            size: [0.04, 1, 0.04],
            at: [`${center}+${side}*(${half}-0.04)`, `${y}+0.64`, `${front}+0.1`],
            repeat: 4,
            offset: [0, 0, `(${reach}-0.14)/4`],
          })
        continue
      }
      // Keep plinth interrupted at entrances so the walkway remains open.
      if (row === 0 && !isDoor)
        trims.push({
          ...wingPart,
          size: [`width/${cols}`, 0.24, 0.12],
          at: [center, 0.12, `${front}+0.12`],
          finish: 'stone',
          tint: '#aaa39a',
        })
      if (!isDoor && !isWindow) {
        wall.push({
          size: [`width/${cols}`, story, 0.18],
          at: [center, `${y}+${story}/2`, front],
          ...common,
        })
        continue
      }
      const opening = isDoor ? '1' : `width/${cols}*0.6`
      const edge = `(width/${cols}-${opening})/2`
      for (const sign of [-1, 1])
        wall.push({
          size: [edge, story, 0.18],
          at: [`${center}+${sign}*(width/${cols}+${opening})/4`, `${y}+${story}/2`, front],
          ...common,
        })
      if (isDoor) {
        wall.push({
          size: [opening, `${story}-2.1`, 0.18],
          at: [center, `${y}+2.1+(${story}-2.1)/2`, front],
          ...common,
        })
        doors.push({
          component: 'door',
          size: [1, 2.1, 0.07],
          at: [center, 1.05, front],
          pivot: [-0.5, 0, 0],
          rotate: [0, 'door_angle', 0],
          finish: 'oak',
          tint: '#765945',
        })
        for (const sign of [-1, 1])
          trims.push({
            size: [0.13, 2.16, 0.18],
            at: [`${center}+${sign}*0.55`, 1.08, `${front}+0.06`],
            ...casing,
          })
        trims.push({ size: [1.23, 0.16, 0.22], at: [center, 2.18, `${front}+0.08`], ...casing })
        if (hasPorch && col === firstDoor) {
          // Shared portico across adjacent entrances; columns clear both
          // the outer jambs and the neighbouring projecting bays.
          const hall = '-width/2+width*' + (firstDoor + doorCount / 2) / cols
          const half =
            '(width/' + cols + '*' + (doorCount - 1) / 2 + '+0.59+(width/' + cols + '-1.2)*0.34)'
          const span = half + '*2'
          const porch = (
            size: (number | string)[],
            at: (number | string)[],
            finish: string,
            tint: string,
          ) => extras.push({ component: 'porch', size, at, finish, tint })
          const centreZ = front + '+porch_projection/2'
          const outside = front + '+porch_projection'
          const canopy = '(' + story + '*0.1+2.07)'
          porch([span, 0.11, 'porch_projection'], [hall, canopy + '+0.055', centreZ], 'slate', roofTint)
          porch([span, 0.1, 0.13], [hall, canopy + '-0.05', outside + '-0.065'], 'oak', '#765945')
          porch([span, 0.14, 'porch_projection'], [hall, 0.03, centreZ], 'stone', '#b5a994')
          for (const sign of [-1, 1]) {
            const x = hall + '+' + sign + '*(' + half + '-0.086)'
            porch(
              [0.118, canopy + '-0.2', 0.118],
              [x, canopy + '/2', outside + '-0.11'],
              'oak',
              '#846752',
            )
            for (const y of [0.19, canopy + '-0.19'])
              porch([0.164, 0.18, 0.164], [x, y, outside + '-0.11'], 'stone', '#ded5c8')
          }
        }
        doors.push({
          component: 'door',
          shape: 'ellipsoid',
          size: [0.09, 0.09, 0.09],
          at: [`${center}+0.33`, 1.05, `${front}+0.07`],
          pivot: [-0.83, 0, -0.07],
          rotate: [0, 'door_angle', 0],
          finish: 'metal',
          tint: '#d6b875',
        })
      } else {
        wall.push({
          size: [opening, `${story}*0.3`, 0.18],
          at: [center, `${y}+${story}*0.15`, front],
          ...common,
        })
        wall.push({
          size: [opening, `${story}*0.25`, 0.18],
          at: [center, `${y}+${story}*0.875`, front],
          ...common,
        })
        const windowY = `${y}+${story}*0.525`
        const windowH = `${story}*0.45`
        windows.push({
          component: windowPart,
          size: [opening, windowH, 0.06],
          at: [center, windowY, front],
          finish: 'glass',
          tint: '#75909c',
        })
        // Recessed frame, mullion and projecting sill remain sized from the opening.
        const frame = { finish: 'metal', tint: '#423e38' }
        for (const sign of [-1, 1])
          windows.push({
            component: windowPart,
            size: [0.09, windowH, 0.12],
            at: [`${center}+${sign}*(${opening}/2-0.045)`, windowY, `${front}+0.06`],
            ...frame,
          })
        for (const sign of [-1, 1])
          windows.push({
            component: windowPart,
            size: [opening, 0.09, 0.12],
            at: [center, `${windowY}+${sign}*(${windowH}/2-0.045)`, `${front}+0.06`],
            ...frame,
          })
        windows.push({
          component: windowPart,
          size: [0.045, windowH, 0.13],
          at: [center, windowY, `${front}+0.07`],
          ...frame,
        })
        windows.push({
          component: windowPart,
          size: [opening, 0.045, 0.13],
          at: [center, `${windowY}+${windowH}*0.22`, `${front}+0.07`],
          ...frame,
        })
        windows.push({
          component: windowPart,
          size: [`${opening}+0.24`, 0.13, 0.28],
          at: [center, `${y}+${story}*0.3-0.065`, `${front}+0.11`],
          ...casing,
        })
        windows.push({
          component: windowPart,
          size: [`${opening}+0.24`, 0.14, 0.23],
          at: [center, `${y}+${story}*0.75+0.07`, `${front}+0.09`],
          ...casing,
        })
      }
    }
  }
  if (hasWing) {
    const center = `-width/2+width*${(wingColumn + 0.5) / cols}`
    const span = `width/${cols}`
    // Two return walls and a floor form a real volumetric wing; the front openings
    // above were moved with it, rather than pasted on the original wall.
    for (const sign of [-1, 1])
      wingPieces.push({
        component: 'wing',
        size: [0.18, 'height', 'wing_projection'],
        at: [`${center}+${sign}*${span}/2`, 'height/2', 'depth/2+wing_projection/2'],
        finish: wallFinish,
        tint: colour,
      })
    wingPieces.push({
      component: 'wing',
      size: [span, 0.22, 'wing_projection'],
      at: [center, -0.01, 'depth/2+wing_projection/2'],
      finish: 'stone',
      tint: '#b5aea2',
    })
    if (o.roof === 'gable') {
      // An arithmetic-only ratio keeps the intersection on the main
      // front slope even after the footprint is edited to a shallow depth.
      const slope = `(depth-0.18)/(depth+${span})`
      const rear = `${span}*0.5*(${slope})+0.09`
      const roofLength = `wing_projection+(${rear})+0.3`
      const roofCentre = `depth/2+(wing_projection-(${rear})+0.3)/2`
      for (const sign of [-1, 1])
        wingPieces.push({
          component: 'wing',
          size: [`${span}*0.559017+0.35`, 0.18, roofLength],
          at: [`${center}+${sign}*${span}/4`, `height+${span}*0.125*(${slope})`, roofCentre],
          rotate: [0, 0, `${-sign * 26.565051}*(${slope})`],
          finish: 'slate',
          tint: roofTint,
        })
      wingPieces.push({
        component: 'wing',
        shape: 'prism',
        size: [span, `${span}*0.25*(${slope})`, 0.18],
        at: [center, `height+${span}*0.125*(${slope})`, 'depth/2+wing_projection'],
        finish: wallFinish,
        tint: colour,
      })
      wingPieces.push({
        component: 'wing',
        size: [0.16, 0.16, roofLength],
        at: [center, `height+${span}*0.25*(${slope})+0.1`, roofCentre],
        finish: 'stone',
        tint: roofTint,
      })
    } else {
      // Other roof profiles use a low wing cover to meet the eave without
      // projecting an unsupported gable through the main roof.
      wingPieces.push({
        component: 'wing',
        size: [`${span}+0.3`, 0.18, 'wing_projection+0.3'],
        at: [center, o.roof === 'hip' ? 'height-0.09' : 'height+0.09', 'depth/2+wing_projection/2+0.05'],
        finish: 'stone',
        tint: roofTint,
      })
    }
  }
  // Parametric roof framing and eaves are conjectural, including ridge length.
  const roof: Record<string, unknown>[] =
    o.roof === 'hip'
      ? [
          {
            shape: 'pyramid',
            ridge: 'width*ridge_ratio',
            size: ['width+0.7', 'depth*0.25', 'depth+0.7'],
            at: [0, 'height+depth*0.125', 0],
            finish: 'slate',
            tint: roofTint,
          },
          {
            size: ['width*ridge_ratio+0.16', 0.14, 0.22],
            at: [0, 'height+depth*0.25+0.04', 0],
            finish: 'stone',
            tint: roofTint,
          },
          {
            size: ['width+0.7', 0.16, 'depth+0.7'],
            at: [0, 'height-0.08', 0],
            finish: 'oak',
            tint: '#675843',
          },
        ]
      : o.roof === 'gable'
        ? [
            {
              size: ['width+0.7', 0.24, 'depth*0.559017+0.5'],
              at: [0, 'height+depth*0.125', '-depth*0.25'],
              rotate: [-26.565051, 0, 0],
              finish: 'slate',
              tint: roofTint,
            },
            {
              size: ['width+0.7', 0.24, 'depth*0.559017+0.5'],
              at: [0, 'height+depth*0.125', 'depth*0.25'],
              rotate: [26.565051, 0, 0],
              finish: 'slate',
              tint: roofTint,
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
              finish: wallFinish,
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
  if (o.roof === 'gable' || o.roof === 'hip') {
    // Edge shadow, fascia and rainwater leader follow the roof overhang.
    const gable = o.roof === 'gable'
    for (const sign of [-1, 1]) {
      const eave = sign + '*(depth/2+' + (gable ? '0.25' : '0.35') + ')'
      roof.push({
        size: ['width+0.72', 0.14, 0.12],
        at: [0, gable ? 'height-0.17' : 'height-0.065', eave],
        finish: 'metal',
        tint: '#423f39',
      })
      roof.push({
        shape: 'cylinder',
        size: [0.096, 'height-0.34', 0.096],
        at: [sign + '*(width/2+0.15)', 'height/2-0.08', '-depth/2+0.16'],
        finish: 'metal',
        tint: '#62554a',
      })
      roof.push({
        size: [0.1, 0.1, gable ? 0.54 : 0.64],
        at: [sign + '*(width/2+0.15)', 'height-0.20', gable ? '-depth/2-0.07' : '-depth/2-0.11'],
        finish: 'metal',
        tint: '#62554a',
      })
    }
  }
  const sideOpenings = o.windows > 0
  const interior = generateInterior({
    storeys: o.storeys,
    windows: o.windows,
    doors: doorCount,
    sideOpenings,
  })
  // Fit the rotated facade and eaves within the tabletop's horizontal envelope.
  const yaw = (12 * Math.PI) / 180
  const frontExtension = Math.max(hasWing ? 1.2 : 0, hasPorch ? 1.1 : 0, hasTerrace ? 1.2 : 0)
  const roofDepth = d + Math.max(0.7, frontExtension + 0.4)
  const envelope = Math.max(
    (w + 0.74) * Math.cos(yaw) + roofDepth * Math.sin(yaw),
    roofDepth * Math.cos(yaw) + (w + 0.74) * Math.sin(yaw),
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
        ...(sideOpenings
          ? [
              {
                key: 'side_glazing',
                unit: '',
                label: '侧窗高度占层高比例',
                min: 0.32,
                max: 0.64,
                step: 0.01,
                initial: 0.5,
              },
            ]
          : []),
        ...(o.roof === 'hip'
          ? [
              {
                key: 'ridge_ratio',
                unit: '',
                label: '屋脊长度占面宽比例',
                min: 0.15,
                max: 0.8,
                step: 0.01,
                initial: 0.47,
              },
            ]
          : []),
        { key: 'door_angle', label: '门开启角度', min: 0, max: 90, step: 5, unit: '°', initial: 90 },
        ...(hasWing
          ? [
              {
                key: 'wing_projection',
                label: '翼楼进深',
                min: 0.4,
                max: 2.4,
                step: 0.1,
                unit: 'm',
                initial: 1.2,
              },
            ]
          : []),
        ...(hasPorch
          ? [
              {
                key: 'porch_projection',
                label: '门廊进深',
                min: 0.8,
                max: 1.8,
                step: 0.1,
                unit: 'm',
                initial: 1.1,
              },
            ]
          : []),
        ...(hasTerrace
          ? [
              {
                key: 'terrace_projection',
                label: '露台进深',
                min: 0.5,
                max: 1.5,
                step: 0.1,
                unit: 'm',
                initial: 1.2,
              },
            ]
          : []),
        ...interior.parameters,
      ],
      components: [
        { id: 'door', title: '入口门', parameters: ['door_angle'] },
        ...(sideOpenings
          ? [{ id: 'side_windows', title: '推断侧窗', parameters: ['side_glazing'] }]
          : []),
        ...(windows.some((piece) => piece.component === 'windows')
          ? [{ id: 'windows', title: '窗户', parameters: [] }]
          : []),
        ...(hasWing ? [{ id: 'wing', title: '前伸翼楼', parameters: ['wing_projection'] }] : []),
        ...(hasPorch ? [{ id: 'porch', title: '入口门廊', parameters: ['porch_projection'] }] : []),
        ...(hasTerrace ? [{ id: 'terrace', title: '露台', parameters: ['terrace_projection'] }] : []),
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
            ...sideElevation(o.storeys, sideOpenings, wallFinish, colour),
            {
              size: ['width', 'height', 0.18],
              at: [0, 'height/2', '-depth/2'],
              finish: wallFinish,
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
        ...(hasWing
          ? [{ id: 'wing_volume', title: '推断翼楼与次屋顶', after: ['shell'], pieces: wingPieces }]
          : []),
        { id: 'roof', title: '推断屋顶', after: ['shell'], pieces: roof },
        { id: 'openings', title: '正面窗门示意', after: ['shell'], pieces: [...windows, ...doors] },
        ...(extras.length
          ? [{ id: 'facade_details', title: '门廊与露台', after: ['shell'], pieces: extras }]
          : []),
        ...interior.steps,
      ],
    },
  }
  return config
}
