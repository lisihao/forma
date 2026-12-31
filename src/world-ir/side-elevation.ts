/** Two recessed bays per side. The piers, sills and frames all share the
 * same opening expressions. A change of depth or storey height cannot leave a
 * solid wall behind the glass. Side elevations are explicit design conjecture. */
export function sideElevation(storeys: number, glazed: boolean, finish: string, tint: string) {
  const body = { finish, tint }
  const pieces: Record<string, unknown>[] = []
  if (!glazed)
    return [
      {
        ...body,
        size: [0.18, 'height', 'depth'],
        at: ['-width/2', 'height/2', 0],
        repeat: 2,
        offset: ['width', 0, 0],
      },
    ]
  const story = '(height/' + storeys + ')'
  const pane = '(depth*0.34/(1+depth*0.092))'
  const pier = '(depth/2-' + pane + ')'
  const centre = story + '*0.53'
  const span = story + '*side_glazing'
  const base = centre + '-' + span + '/2'
  const head = centre + '+' + span + '/2'
  const stone = { finish: 'stone', tint: '#dfd7c5' }
  const joinery = { finish: 'metal', tint: '#393632' }
  for (const sign of [-1, 1]) {
    const axis = sign + '*width/2'
    const face = axis + '+' + sign + '*0.062'
    const bay = (
      material: typeof body,
      width: number,
      height: string | number,
      depth: string | number,
      x: string,
      y: string,
      z: string,
    ) => {
      pieces.push({
        ...material,
        component: 'side_windows',
        size: [width, height, depth],
        at: [x, y, z],
        repeat: storeys,
        offset: [0, story, 0],
      })
    }
    // Full-height piers with a shared central mullion wall.
    pieces.push({ ...body, size: [0.18, 'height', pier], at: [axis, 'height/2', 0] })
    for (const side of [-1, 1]) {
      const z = side + '*depth/4'
      pieces.push({
        ...body,
        size: [0.18, 'height', pier + '/2'],
        at: [axis, 'height/2', side + '*(depth/2-' + pier + '/4)'],
      })
      bay(body, 0.18, base, pane, axis, '(' + base + ')/2', z)
      bay(body, 0.18, story + '-(' + head + ')', pane, axis, '(' + story + '+' + head + ')/2', z)
      bay({ finish: 'glass', tint: '#accbd0' }, 0.012, span, pane, axis, centre, z)
      bay(stone, 0.35, 0.1, pane + '+0.24', face, base + '-0.05', z)
      bay(stone, 0.26, 0.14, pane + '+0.20', face, head + '+0.07', z)
      for (const edge of [-1, 1])
        bay(joinery, 0.093, span, 0.062, face, centre, z + '+' + edge + '*(' + pane + '-0.062)/2')
      for (const y of [base + '+0.03', head + '-0.03', centre + '+' + span + '*0.22'])
        bay(joinery, 0.093, 0.06, pane, face, y, z)
      bay(joinery, 0.082, span, 0.048, face, centre, z)
    }
  }
  return pieces
}
