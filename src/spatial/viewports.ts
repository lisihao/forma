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
  anchor: number,
  fraction: number,
): [Viewport, Viewport] {
  const vertical = height > width
  const length = vertical ? height : width
  const a = Math.floor(length / 2),
    b = length - a
  const seam = anchor ? Math.round(a * fraction) : length - Math.round(b * fraction)
  const panel = (offset: number, extent: number, buffer: number): Viewport =>
    vertical
      ? { x: 0, y: offset, width, height: extent, bufferWidth: width, bufferHeight: buffer }
      : { x: offset, y: 0, width: extent, height, bufferWidth: buffer, bufferHeight: height }
  return anchor
    ? [panel(seam - a, a, a), panel(seam, length - seam, b)]
    : [panel(0, seam, a), panel(seam, b, b)]
}
export function paneAt(panes: readonly Viewport[], x: number, y: number) {
  return panes.findIndex((p) => x >= p.x && x < p.x + p.width && y >= p.y && y < p.y + p.height)
}
