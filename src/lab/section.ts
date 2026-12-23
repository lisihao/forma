import { element as el, folded, fmt } from './ui'

import { planeReading } from '../fields/surface'
export function fieldSection() {
  const canvas = el('canvas')
  canvas.width = 840
  canvas.height = 426
  canvas.setAttribute('aria-label', '斜面剖面。绿色点到表面的垂线为最短距离，竖虚线为垂直高度差。')
  const result = el('p', undefined, 'result')
  const slope = el('input'),
    gain = el('input')
  const slopeLabel = el('label'),
    gainLabel = el('label')
  slope.type = gain.type = 'range'
  slope.min = '0'
  slope.max = '3'
  slope.step = '.05'
  slope.value = '1'
  gain.min = '1'
  gain.max = '10'
  gain.step = '1'
  gain.value = '1'
  slope.id = 'slope'
  gain.id = 'gain'
  slopeLabel.htmlFor = slope.id
  gainLabel.htmlFor = gain.id
  const c = canvas.getContext('2d')!
  function update() {
    const m = slope.valueAsNumber,
      k = gain.valueAsNumber
    const { field, distance, foot } = planeReading(m, k)
    slopeLabel.textContent = '坡度 ' + fmt(m, 2) + '，倾角 ' + fmt((Math.atan(m) * 180) / Math.PI) + '°'
    gainLabel.textContent = '把场值乘以 ' + k
    result.textContent =
      '同一点的场值为 ' + field + '，到平面的有符号距离为 +' + fmt(distance, 3) + ' m。'
    c.fillStyle = '#eceeea'
    c.fillRect(0, 0, 840, 426)
    c.save()
    c.translate(356, 300)
    c.rotate(-Math.atan(m))
    c.fillStyle = '#ccd8cb'
    c.fillRect(-900, 0, 1800, 1000)
    c.strokeStyle = '#30463e'
    c.lineWidth = 3
    c.beginPath()
    c.moveTo(-900, 0)
    c.lineTo(900, 0)
    c.stroke()
    for (let i = -11; i <= 11; i++) {
      c.beginPath()
      c.ellipse(i * 57, 0, 47, 11, 0, 0, Math.PI * 2)
      c.fillStyle = 'rgba(42,89,69,.24)'
      c.fill()
    }
    c.restore()
    c.beginPath()
    c.moveTo(356, 80)
    c.lineTo(356, 300)
    c.setLineDash([9, 7])
    c.strokeStyle = '#69726f'
    c.lineWidth = 3
    c.stroke()
    c.setLineDash([])
    const x = 356 + 220 * foot[0],
      y = 300 - 220 * foot[1]
    c.strokeStyle = '#175d4d'
    c.lineWidth = 5
    c.beginPath()
    c.moveTo(356, 80)
    c.lineTo(x, y)
    c.stroke()
    c.fillStyle = '#175d4d'
    for (const [cx, cy] of [
      [356, 80],
      [x, y],
    ]) {
      c.beginPath()
      c.arc(cx, cy, 10, 0, 2 * Math.PI)
      c.fill()
    }
    c.font = '500 26px system-ui'
    c.fillStyle = '#21302c'
    c.fillText('采样点', 239, 88)
    c.fillText('高差 1 m', 218, 223)
    c.fillText('距离 ' + fmt(distance, 3) + ' m', x + 26, y + 39)
  }
  slope.oninput = gain.oninput = update
  update()
  return folded(
    '密度场、SDF 和表面点有什么区别？',
    el('p', '把步道的一小段看作斜面。拖动坡度，再改变场值倍率，观察同一个点到斜面的距离。'),
    canvas,
    result,
    slopeLabel,
    slope,
    gainLabel,
    gain,
    el(
      'p',
      '这里的场值取 k × (y − 坡度 × x)。乘以正数只改变数值，零面不动。标准 SDF 保存最短有符号距离，图中用绿色实线表示。',
    ),
    el(
      'p',
      '椭圆代表用于画出表面的点。经典 3DGS 还会为三维高斯体赋予形状、方向、颜色和透明度。本例使用程序采样和不透明深度测试，未训练照片模型。',
    ),
  )
}
