// Compare two valleys of a vertical luminance profile, not a particular lip
// colour. Units scale with the fitted lip lens, including low-DPR SwiftShader.
export async function lipProfile(png) {
  const img = new Image()
  img.src = 'data:image/png;base64,' + png
  await img.decode()
  const canvas = document.createElement('canvas')
  const width = (canvas.width = img.naturalWidth),
    height = (canvas.height = img.naturalHeight)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(img, 0, 0)
  const { data } = ctx.getImageData(0, 0, width, height)
  const px = (x, y) => {
    const i = (y * width + x) * 4
    return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
  }
  const span = Math.max(1, Math.round(0.003 * height))
  function scan(offset) {
    const x = Math.round(width / 2 + offset * height)
    const rows = []
    for (let y = Math.floor(height * 0.37); y < height * 0.58; y++) {
      let sum = 0
      for (let i = -span; i <= span; i++) sum += px(x + i, y)
      rows.push(sum / (span * 2 + 1))
    }
    const darkest = Math.min(...rows)
    const centre = rows.indexOf(darkest)
    // A separate crease has to recover and dip again at least 1 mm
    // away from the first. Ignore pores, dimples and isolated highlights.
    let peak = 0
    for (const direction of [-1, 1]) {
      let ridge = darkest
      for (let i = 1; i <= 0.04 * height; i++) {
        const j = centre + i * direction
        if (j < 1 || j >= rows.length - 1) break
        if (i >= height * 0.01 && rows[j] < 116 && rows[j] <= rows[j - 1] && rows[j] <= rows[j + 1]) {
          const edge = j + direction * Math.round(0.009 * height)
          if (edge >= 0 && edge < rows.length)
            peak = Math.max(peak, Math.min(ridge, rows[edge]) - rows[j])
        }
        ridge = Math.max(ridge, rows[j])
      }
    }
    return {
      peak,
      contrast: Math.min(Math.max(...rows.slice(0, centre)), Math.max(...rows.slice(centre))) - darkest,
    }
  }
  const n = Math.min(32, Math.floor(0.062 * height) + 1)
  const corners = [-1, 1].map((side) => {
    const band = Array.from({ length: n }, (_, i) => scan(side * (0.135 + (0.062 * i) / (n - 1))))
    return band.filter((s) => s.peak >= 9).length
  })
  const contrast = Math.round(scan(0).contrast)
  // Nearest-neighbour crop from the tested pixels. No changes to the render.
  const w = Math.round(height * 0.57),
    h = Math.round(height * 0.28)
  const x = Math.round((width - w) / 2),
    y = Math.round(0.483 * height - h / 2)
  canvas.width = 2 * w
  canvas.height = 2 * h
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(img, x, y, w, h, 0, 0, 2 * w, 2 * h)
  const metrics = {
    columnsPerSide: n,
    doubleValleys: corners,
    centreContrast: contrast,
    box: [x, y, w, h],
    pass: n >= 16 && contrast >= 25 && Math.max(...corners) <= Math.floor(n * 0.17),
  }
  return { metrics, zoom: canvas.toDataURL('image/png').split(',')[1] }
}
