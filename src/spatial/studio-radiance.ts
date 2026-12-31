/** Linear scene radiance, in multiples of diffuse white. The same virtual daylit
 * studio is sampled by the browser PMREM and by the optional local exporter.
 * The windows and flags are in direction space, not painted on the subject. */
export function studioRadiance(width: number, layout: 'three' | 'radiance') {
  const height = width / 2
  const data = new Float32Array(width * height * 4)
  const tau = 2 * Math.PI
  const ramp = (x: number) => {
    const t = Math.max(0, Math.min(1, x))
    return t * t * (3 - 2 * t)
  }
  const band = (x: number, half: number, edge: number) => ramp((half - Math.abs(x)) / edge)
  for (let j = 0; j < height; j++) {
    const latitude = Math.PI * ((j + 0.5) / height - 0.5) * (layout === 'three' ? 1 : -1)
    const y = Math.sin(latitude),
      h = Math.cos(latitude)
    for (let i = 0; i < width; i++) {
      const a = ((i + 0.5) / width - 0.5) * tau - (layout === 'three' ? 0 : Math.PI / 2)
      const x = Math.cos(a) * h,
        z = Math.sin(a) * h
      const sky = ramp((y + 0.04) * 6)
      const haze = (1 - Math.abs(y)) ** 4
      const rim = Math.max(0, -0.83 * x + 0.41 * y - 0.37 * z) ** 35
      const warm = ramp(-x * 1.2 + z * 0.5)
      const ground = (1 - sky) * (0.11 + 0.085 * warm + 0.12 * haze)
      const blue = sky * (0.25 + 0.29 * haze)
      // A tall bank of north windows, a warm silk and two narrow edge lights.
      const f = Math.max(0.001, z)
      const lateral = x / f + 0.43
      const panes =
        band(lateral, 1.31, 0.04) *
        band(y / f - 0.23, 0.62, 0.055) *
        (1 - 0.94 * band(Math.sin(lateral * 4.8), 0.1, 0.044)) *
        (1 - 0.9 * band(y / f - 0.8, 0.023, 0.012))
      const key =
        band(z / Math.max(0.001, -x) - 0.12, 0.57, 0.12) *
        band(y / Math.max(0.001, -x) - 0.93, 0.92, 0.13)
      const strip =
        band(z / Math.max(0.001, x) + 0.38, 0.145, 0.032) *
        band(y / Math.max(0.001, x) - 0.55, 0.69, 0.055)
      const top =
        band(x / Math.max(0.001, y), 0.62, 0.14) * band(z / Math.max(0.001, y) + 0.52, 0.19, 0.04)
      const soft = 4.9 * key + 11.5 * rim + 0.45 * panes
      const glassBank =
        band(x / f + 0.58, 0.43, 0.038) *
        band(y / f + 0.14, 0.3, 0.14) *
        band(Math.cos((x / f + 0.13) * 8.5), 0.955, 0.035)
      const cool = blue + 5.2 * strip + 3.3 * top + 0.73 * panes + 3.0 * glassBank
      const offset = 4 * (i + j * width)
      data[offset] = ground * 1.07 + cool * 0.69 + soft * 1.19
      data[offset + 1] = ground * 0.88 + cool * 0.89 + soft * 0.99
      data[offset + 2] = ground * 0.75 + cool * 1.24 + soft * 0.78
      data[offset + 3] = 1
    }
  }
  return data
}
