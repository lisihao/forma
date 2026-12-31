/** Select high-contrast patches within the operator's reach. Local luminance
 * differences only. These coordinates are never sent to the model or saved. */
export function referenceDetails(
  image: Pick<ImageData, 'data' | 'width' | 'height'>,
  w: number,
  h: number,
) {
  const { data, width, height } = image
  const luminance = (x: number, y: number) => {
    const offset = (y * width + x) * 4
    return (data[offset] + 2 * data[offset + 1] + data[offset + 2]) / 4
  }
  const radius = Math.max(0, Math.min(34, Math.floor(0.085 * Math.min(w, h)) - 2))
  const choose = (left: number, right: number) => {
    let best = { x: ((left + right) / 2) * w, y: 0 },
      energy = 0
    for (let i = 0; i <= 6; i++)
      for (let j = -3; j <= 3; j++) {
        const x = Math.round(width / 2 + w * (left + ((right - left) * i) / 6)),
          y = Math.round(height / 2 + h * 0.06 * j)
        let score = 0
        for (let row = y - radius; row < y + radius; row += 3)
          for (let col = x - radius; col < x + radius; col += 3) {
            const mid = luminance(col, row)
            score += Math.abs(mid - luminance(col + 1, row)) + Math.abs(mid - luminance(col, row + 1))
          }
        if (score > energy) {
          energy = score
          best = { x: x - width / 2, y: height / 2 - y }
        }
      }
    return best
  }
  return [choose(0.19, 0.385), choose(-0.035, 0.1)]
}
