/**
 * Generic provisional interior for an inferred building. These are editable
 * assembly declarations, not features inferred from a single facade photo.
 * `width`, `depth` and `height` are host parameters in building metres.
 */
export function generateInterior({
  storeys,
  windows,
  doors,
  floorY = 0.1,
  sideOpenings = false,
}: {
  storeys: number
  windows: number
  doors: number
  /** Elevation of the host floor top, in assembly metres. */
  floorY?: number
  sideOpenings?: boolean
}) {
  if (
    !Number.isInteger(storeys) ||
    storeys < 1 ||
    storeys > 4 ||
    !Number.isInteger(windows) ||
    windows < 0 ||
    !Number.isInteger(doors) ||
    doors < 0 ||
    !Number.isFinite(floorY) ||
    Math.abs(floorY) > 1000
  )
    throw Error('Invalid interior context')
  const component = 'interior_furniture'
  const oak = { finish: 'oak', tint: '#b79978' }
  const dark = { finish: 'metal', tint: '#4a4741' }
  const white = { finish: 'matte', tint: '#e5dccb' }
  const book = { finish: 'matte', tint: '#9f7861' }
  // Rational size rules preserve near-human proportions over the full room range.
  const dw = '(width*0.6/(1+width*0.3))'
  const dd = '(depth*0.6/(1+depth*0.65))'
  const dx = '-width*0.32'
  const dz = '-depth*0.34'
  const ceiling = storeys > 1 ? `height/${storeys}-0.04` : 'height-0.10'
  const chairZ = `${dz}+${dd}*0.5+0.27`
  const pieces: Record<string, unknown>[] = [
    // Thin floor stays distinctly above the host slab to avoid z-fighting.
    {
      component: 'interior_floor',
      size: ['width-0.20', 0.022, 'depth-0.20'],
      at: [0, 0.012, 0],
      finish: 'oak',
      tint: '#bfa58a',
    },
    {
      component: 'interior_floor',
      size: ['width*0.28', 0.008, 'depth*0.20'],
      at: ['width*0.30', 0.028, 'depth*0.10'],
      finish: 'matte',
      tint: '#c5b5a0',
    },
    // Neutral inner linings are independent of the inferred exterior colour.
    // The facade is intentionally left open around its real windows and door.
    {
      component: 'interior_walls',
      size: ['width-0.20', `height/${storeys}-(${floorY})`, 0.02],
      at: [0, `(height/${storeys}-(${floorY}))/2`, '-depth/2+0.105'],
      finish: 'matte',
      tint: '#e0dcd2',
    },
    ...(sideOpenings
      ? []
      : [
          {
            component: 'interior_walls',
            size: [0.02, `height/${storeys}-(${floorY})`, 'depth-0.20'],
            at: ['-width/2+0.105', `(height/${storeys}-(${floorY}))/2`, 0],
            finish: 'matte',
            tint: '#e0dcd2',
          },
          {
            component: 'interior_walls',
            size: [0.02, `height/${storeys}-(${floorY})`, 'depth-0.20'],
            at: ['width/2-0.105', `(height/${storeys}-(${floorY}))/2`, 0],
            finish: 'matte',
            tint: '#e0dcd2',
          },
        ]),
    // Skirting follows the actual wall extents; the entry wall stays open.
    {
      component: 'interior_trim',
      size: ['width-0.22', 0.11, 0.035],
      at: [0, 0.055, '-depth/2+0.115'],
      finish: 'oak',
      tint: '#a38b72',
    },
    {
      component: 'interior_trim',
      size: [0.035, 0.11, 'depth-0.24'],
      at: ['-width/2+0.115', 0.055, 0],
      finish: 'oak',
      tint: '#a38b72',
    },
    {
      component: 'interior_trim',
      size: [0.035, 0.11, 'depth-0.24'],
      at: ['width/2-0.115', 0.055, 0],
      finish: 'oak',
      tint: '#a38b72',
    },
    // Desk along the back left leaves an open central approach from the door.
    {
      component,
      size: [dw, 0.06, dd],
      at: ['-width*0.32', 'interior_desk_h', '-depth*0.34'],
      ...oak,
    },
  ]
  if (storeys > 1)
    pieces.push({
      component: 'interior_ceiling',
      size: ['width-0.2', 0.08, 'depth-0.2'],
      at: [0, `height/${storeys}-(${floorY})`, 0],
      finish: 'matte',
      tint: '#eeeae2',
    })
  for (const x of [`${dx}-${dw}*0.43`, `${dx}+${dw}*0.43`])
    for (const z of [`${dz}-${dd}*0.40`, `${dz}+${dd}*0.40`])
      pieces.push({
        component,
        size: [0.045, 'interior_desk_h', 0.045],
        at: [x, 'interior_desk_h/2', z],
        ...dark,
      })
  pieces.push(
    // Monitor, stand and low desk accessories are genuine distinct geometry.
    {
      component,
      size: [`${dw}*0.48`, 0.38, 0.025],
      at: ['-width*0.32', 'interior_desk_h+0.31', `${dz}-${dd}*0.30`],
      ...dark,
    },
    {
      component,
      size: [`${dw}*0.44`, 0.31, 0.006],
      at: ['-width*0.32', 'interior_desk_h+0.31', `${dz}-${dd}*0.30+0.016`],
      finish: 'matte',
      tint: '#6b8390',
    },
    {
      component,
      size: [0.035, 0.12, 0.035],
      at: ['-width*0.32', 'interior_desk_h+0.10', `${dz}-${dd}*0.30`],
      ...dark,
    },
    {
      component,
      size: [0.25, 0.012, 0.12],
      at: ['-width*0.32', 'interior_desk_h+0.038', `${dz}-${dd}*0.30+0.12`],
      ...dark,
    },
    {
      component,
      size: [`${dw}*0.20`, 0.022, `${dd}*0.23`],
      at: [`${dx}+${dw}*0.30`, 'interior_desk_h+0.047', dz],
      ...white,
    },
    // A small cabinet gives the desk visual weight without blocking its knee space.
    {
      component,
      size: [`${dw}*0.22`, 'interior_desk_h-0.08', `${dd}*0.75`],
      at: [`${dx}-${dw}*0.35`, '(interior_desk_h-0.08)/2', dz],
      ...oak,
    },
    {
      component,
      size: [`${dw}*0.13`, 0.018, 0.018],
      at: [`${dx}-${dw}*0.35`, 'interior_desk_h*0.72', `${dz}+${dd}*0.38`],
      ...dark,
    },
    {
      component,
      size: [`${dw}*0.13`, 0.018, 0.018],
      at: [`${dx}-${dw}*0.35`, 'interior_desk_h*0.38', `${dz}+${dd}*0.38`],
      ...dark,
    },
    // Seat is also off the center axis; depth follows the room.
    {
      component,
      size: [0.4, 0.05, 0.4],
      at: [dx, 0.44, chairZ],
      ...white,
    },
    {
      component,
      size: [0.4, 0.42, 0.05],
      at: [dx, 0.67, `${chairZ}+0.18`],
      ...white,
    },
  )
  for (const x of [`${dx}-0.15`, `${dx}+0.15`])
    for (const z of [`${chairZ}-0.15`, `${chairZ}+0.15`])
      pieces.push({ component, size: [0.035, 0.44, 0.035], at: [x, 0.22, z], ...dark })
  // A reading seat on the right leaves the central entrance axis open.
  pieces.push(
    {
      component: 'interior_seating',
      size: ['width*0.22', 0.28, 0.62],
      at: ['width*0.34', 0.24, 'depth*0.10'],
      ...oak,
    },
    {
      component: 'interior_seating',
      size: ['width*0.20', 0.12, 0.57],
      at: ['width*0.34', 0.44, 'depth*0.10'],
      ...white,
    },
    {
      component: 'interior_seating',
      size: ['width*0.22', 0.46, 0.1],
      at: ['width*0.34', 0.68, 'depth*0.10-0.27'],
      ...white,
    },
    {
      component: 'interior_seating',
      size: [0.1, 0.32, 0.62],
      at: ['width*0.24', 0.48, 'depth*0.10'],
      ...oak,
    },
    {
      component: 'interior_seating',
      size: [0.1, 0.32, 0.62],
      at: ['width*0.44', 0.48, 'depth*0.10'],
      ...oak,
    },
    {
      component: 'interior_seating',
      shape: 'cylinder',
      size: [0.28, 0.3, 0.28],
      at: ['width*0.42', 0.15, '-depth*0.22'],
      finish: 'stone',
      tint: '#ad9d88',
    },
    {
      component: 'interior_seating',
      shape: 'ellipsoid',
      size: [0.4, 0.48, 0.4],
      at: ['width*0.42', 0.49, '-depth*0.22'],
      finish: 'matte',
      tint: '#738474',
    },
  )
  // Shelving is wall-mounted to keep the central path clear.
  for (const y of [0.76, 1.18, 1.6])
    pieces.push({
      component: 'interior_shelf',
      size: ['width*0.25', 0.035, 'depth*0.085'],
      at: ['width*0.31', y, '-depth*0.44'],
      ...oak,
    })
  for (let i = 0; i < 6; i++)
    pieces.push({
      component: 'interior_shelf',
      size: [0.045, 0.25 + (i % 3) * 0.035, 'depth*0.05'],
      at: [`width*0.21+${i * 0.055}`, 1.36 + (i % 3) * 0.0175, '-depth*0.44'],
      ...(i % 2 ? white : book),
    })
  pieces.push(
    // Wall design board, a frame and a believable work surface.
    {
      component: 'interior_board',
      size: ['width*0.28', 0.68, 0.045],
      at: ['width*0.02', 1.5, '-depth/2+0.115'],
      ...dark,
    },
    {
      component: 'interior_board',
      size: ['width*0.26', 0.6, 0.012],
      at: ['width*0.02', 1.5, '-depth/2+0.145'],
      ...white,
    },
    // A low cabinet sits against the back wall, clear of the entrance path.
    {
      component: 'interior_cabinet',
      size: ['width*0.22', 0.66, 0.38],
      at: [0, 0.33, '-depth/2+0.31'],
      ...oak,
    },
    {
      component: 'interior_cabinet',
      size: ['width*0.21', 0.025, 0.4],
      at: [0, 0.68, '-depth/2+0.31'],
      finish: 'stone',
      tint: '#ddd4c6',
    },
    {
      component: 'interior_cabinet',
      size: [0.24, 0.018, 0.018],
      at: ['-width*0.055', 0.49, '-depth/2+0.51'],
      ...dark,
    },
    {
      component: 'interior_cabinet',
      size: [0.24, 0.018, 0.018],
      at: ['width*0.055', 0.49, '-depth/2+0.51'],
      ...dark,
    },
    // Framed, restrained graphic remains editable assembly geometry.
    {
      component: 'interior_board',
      size: ['width*0.17', 0.026, 0.008],
      at: ['width*0.02', 1.52, '-depth/2+0.155'],
      finish: 'matte',
      tint: '#a4a99c',
    },
    {
      component: 'interior_board',
      size: ['width*0.10', 0.026, 0.008],
      at: ['width*0.005', 1.39, '-depth/2+0.155'],
      finish: 'matte',
      tint: '#b9a18e',
    },
    // Compact warm practical lamp; the light follows the editable assembly.
    {
      component: 'interior_furniture',
      shape: 'cylinder',
      size: [0.16, 0.035, 0.16],
      at: [`${dx}-${dw}*0.35`, 'interior_desk_h+0.05', `${dz}-${dd}*0.30`],
      ...dark,
    },
    {
      component: 'interior_furniture',
      size: [0.025, 0.34, 0.025],
      at: [`${dx}-${dw}*0.35`, 'interior_desk_h+0.22', `${dz}-${dd}*0.30`],
      ...dark,
    },
    {
      component: 'interior_furniture',
      shape: 'cone',
      size: [0.2, 0.14, 0.2],
      at: [`${dx}-${dw}*0.35`, 'interior_desk_h+0.40', `${dz}-${dd}*0.30`],
      finish: 'glow',
      tint: '#ffe0ad',
      light: { intensity: 4, range: 3 },
    },
    // Linear fixture is attached to the actual top slab, even in a
    // multi-storey shell without intermediate floors.
    {
      component: 'interior_lighting',
      size: [1.2, 0.05, 0.2],
      at: [0, `(${ceiling})-0.025-(${floorY})`, 0],
      finish: 'metal',
      tint: '#dbd3c5',
    },
    {
      component: 'interior_lighting',
      size: [1.08, 0.012, 0.12],
      at: [0, `(${ceiling})-0.056-(${floorY})`, 0],
      finish: 'glow',
      tint: '#ffe8c9',
      light: { intensity: 8, range: 12 },
    },
  )
  // Shift furniture relative to the host floor top; retain editable expressions.
  for (const piece of pieces) {
    const at = piece.at as [number | string, number | string, number | string]
    at[1] = typeof at[1] === 'number' ? at[1] + floorY : `(${at[1]})+(${floorY})`
  }
  return {
    parameters: [
      {
        key: 'interior_desk_h',
        label: '书桌高度',
        min: 0.55,
        max: 1,
        step: 0.05,
        unit: 'm',
        initial: 0.75,
      },
    ],
    components: [
      { id: 'interior_floor', title: '木地板', parameters: [] },
      { id: 'interior_trim', title: '踢脚线', parameters: [] },
      { id: 'interior_walls', title: '室内墙面', parameters: [] },
      ...(storeys > 1 ? [{ id: 'interior_ceiling', title: '楼板与天花', parameters: [] }] : []),
      { id: 'interior_furniture', title: '设计工作桌', parameters: ['interior_desk_h'] },
      { id: 'interior_shelf', title: '书架与书册', parameters: [] },
      { id: 'interior_seating', title: '阅读座椅', parameters: [] },
      { id: 'interior_board', title: '设计展示板', parameters: [] },
      { id: 'interior_cabinet', title: '低柜', parameters: [] },
      { id: 'interior_lighting', title: '室内暖灯', parameters: [] },
    ],
    steps: [{ id: 'interior_fitout', title: '推测的设计工作室陈设', after: ['shell'], pieces }],
  }
}
