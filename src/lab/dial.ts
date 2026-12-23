import type { Pic } from '../places/render'

/** Print once in local metres. The artwork and the moving rod share the same
 * origin and 1 cm intervals, independently of viewport size or camera. */
export function instrumentFace(): Pic {
  const cvs = document.createElement('canvas')
  const w = (cvs.width = 1320),
    h = (cvs.height = 720)
  const c = cvs.getContext('2d', { willReadFrequently: true })
  if (!c) throw Error('无法绘制刻度盘')
  c.fillStyle = '#eee8d5'
  c.fillRect(0, 0, w, h)
  c.strokeStyle = '#847657'
  c.lineWidth = 3
  c.strokeRect(14, 14, w - 28, h - 28)
  c.lineWidth = 1
  c.strokeRect(23, 23, w - 46, h - 46)
  c.translate(w / 2, 64)
  c.strokeStyle = '#504f3c'
  c.fillStyle = '#353d34'
  c.lineWidth = 2
  for (const r of [460, 475, 530]) {
    c.beginPath()
    c.arc(0, 0, r, Math.PI / 6, (Math.PI * 5) / 6)
    c.stroke()
  }
  for (let degrees = -60; degrees <= 60; degrees++) {
    const a = (degrees * Math.PI) / 180
    const x = Math.sin(a),
      y = Math.cos(a)
    const major = degrees % 10 === 0,
      medium = degrees % 5 === 0
    const r = major ? 466 : medium ? 488 : 508
    c.lineWidth = major ? 5 : medium ? 3 : 1.5
    c.beginPath()
    c.moveTo(r * x, r * y)
    c.lineTo(530 * x, 530 * y)
    c.stroke()
    if (major) {
      c.font = '500 34px system-ui'
      c.textAlign = 'center'
      c.fillText(Math.abs(degrees) + '°', 576 * x, 576 * y + 9)
    }
  }
  c.font = '500 25px system-ui'
  c.fillStyle = '#77603e'
  c.textAlign = 'center'
  c.fillText('F O R M A', -485, 40)
  c.fillText('P E N D U L U M', 460, 40)
  return { w, h, data: c.getImageData(0, 0, w, h).data }
}
