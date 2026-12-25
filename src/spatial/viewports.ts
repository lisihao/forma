/** CSS coordinates, relative to the canvas. The same rectangles drive WebGL,
 * ray picking and projected labels. Keep the two backing stores at their final
 * sizes while a portal slides out so a transition cannot churn MSAA targets. */
export type Viewport = {
  x: number
  y: number
  width: number
  height: number
  bufferWidth: number
  bufferHeight: number
}
export function pairedViews(
  width: number,
  height: number,
  // -1 fills the canvas with A, 0 shows both, +1 fills it with B.
  // Interpolate this one value even when reversing partway through a slide.
  position: number,
): [Viewport, Viewport] {
  const vertical = height > width
  const length = vertical ? height : width
  const a = Math.floor(length / 2),
    b = length - a
  const seam = a - Math.round(position * (position > 0 ? a : b))
  const panel = (offset: number, extent: number, buffer: number): Viewport =>
    vertical
      ? { x: 0, y: offset, width, height: extent, bufferWidth: width, bufferHeight: buffer }
      : { x: offset, y: 0, width: extent, height, bufferWidth: buffer, bufferHeight: height }
  return position > 0
    ? [panel(seam - a, a, a), panel(seam, length - seam, b)]
    : [panel(0, seam, a), panel(seam, b, b)]
}
export function paneAt(panes: readonly Viewport[], x: number, y: number) {
  return panes.findIndex((p) => x >= p.x && x < p.x + p.width && y >= p.y && y < p.y + p.height)
}
