import type { Rect } from './floor'
import type { Pose, Shape } from './footprint'
import type { FurnitureItem } from './furniture-page'

export type Upholstery = {
  style: 'loose' | 'shelter' | 'tufted' | 'modular' | 'daybed' | 'high' | 'compact' | 'classic'
  finish: 'woven' | 'leather' | 'cord'
  color: number
  arm: number
  armTop: number
  leg: 'metal' | 'wood' | 'plinth'
  legHeight: number
  seatHeight: number
  seats: number
  backs: number
  returnSide?: 'left' | 'right'
  chaise?: 'left' | 'right'
  seatDepth?: number
  chaiseDepth?: number
}
export type Assembly = {
  shape: Shape
  height: number
  area: number
  specs?: Upholstery
  pieces: Piece[]
}
export type PieceRole =
  | 'seat'
  | 'back'
  | 'pillow'
  | 'bolster'
  | 'headrest'
  | 'base'
  | 'arm'
  | 'frame'
  | 'leg'
  | 'module'
  | 'platform'
export type Piece = {
  role: PieceRole
  alert?: boolean
  x: number
  y: number
  z: number
  w: number
  h: number
  d: number
  yaw: number
  tilt: number
  roll: number
  r: number
  puff: number
  form: number
  finish: number
  color: number
  stitching: number
  ground: boolean
}
export const isCushion = (p: Piece): boolean =>
  p.role === 'seat' ||
  p.role === 'back' ||
  p.role === 'pillow' ||
  p.role === 'bolster' ||
  p.role === 'headrest'

const roleNames: Record<PieceRole, string> = {
  seat: '坐垫',
  back: '靠垫',
  pillow: '抱枕',
  bolster: '圆滚垫',
  headrest: '头枕',
  base: '底座',
  arm: '扶手',
  frame: '框架',
  leg: '支腿',
  module: '部件',
  platform: '承托面',
}
export function partLabel(model: Assembly, index: number): string {
  const piece = model.pieces[index]
  if (!piece || !Number.isInteger(index)) throw new Error('找不到这块部件')
  const peers = model.pieces.map((p, i) => ({ p, i })).filter(({ p }) => p.role === piece.role)
  const label = roleNames[piece.role]
  if (peers.length === 1) return label
  if (peers.length === 2 && Math.abs(peers[0].p.x - peers[1].p.x) > 1e-6) {
    return (piece.x < peers.find(({ i }) => i !== index)!.p.x ? '左' : '右') + label
  }
  return label + ' ' + (peers.findIndex(({ i }) => i === index) + 1)
}
const box = 0,
  seat = 1,
  back = 2,
  leg = 3,
  roll = 4
const materials = { woven: 0, leather: 1, cord: 4, metal: 2, wood: 3 }
const tone = (s: string, leather: boolean): number => {
  if (/黑色|炭黑|black/i.test(s)) return 0x33343a
  if (/深绿|dark green/i.test(s)) return 0x3b5446
  if (/绿|green/i.test(s)) return 0x7b8b73
  if (/浅米|象牙|cream/i.test(s)) return 0xd6c9b6
  if (/米色|米黄|beige/i.test(s)) return 0xcebea6
  if (/蓝|blue/i.test(s)) return 0x597885
  if (/白|white/i.test(s)) return 0xe5dfd1
  if (/褐色|棕色|brown/i.test(s)) return 0x825238
  if (/橘|橙|orange/i.test(s)) return 0xc37a50
  if (/红色|red\b/i.test(s)) return 0x944637
  if (/深灰|dark gr[ea]y/i.test(s)) return 0x555552
  if (/灰|gr[ea]y/i.test(s)) return 0xa39f98
  return leather ? 0xb47646 : 0xb8afa2
}
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

/** Web pages with measurements need no per-item code. Optional retailer/catalogue
 * descriptors refine the part counts and style, without changing the renderer. */
export function inferUpholstery(item: FurnitureItem, profile: Partial<Upholstery> = {}): Upholstery {
  const s = [item.name, item.description, item.color, item.material].join(' ')
  const leather = /牛皮|羊皮|皮革|人造革|真皮|leather/i.test(s)
  const corner = item.cornerSides != null || /转角|corner (sofa|sectional)|[LU]型/i.test(s)
  const withChaise = /贵妃椅|躺椅|chaise|[Uu]型/i.test(s)
  const chaise = /左贵妃|贵妃椅在左|left.hand chaise/i.test(s) ? 'left' : 'right'
  const w = item.width ?? 2
  const h = item.height ?? 0.83
  const style = /模块|组合式|modular/i.test(s)
    ? 'modular'
    : /纽扣|拉扣|tuft/i.test(s)
      ? 'tufted'
      : h > 0.95
        ? 'high'
        : 'classic'
  const size = clamp(Math.round((w - 0.3) / 0.785), 1, 5)
  return {
    style,
    finish: leather ? 'leather' : /灯芯绒|corduroy/i.test(s) ? 'cord' : 'woven',
    color: tone(item.color || s, leather),
    arm: clamp(0.075 * w, 0.08, 0.21),
    armTop: h * 0.76,
    leg: /金属腿|金属支腿|metal leg/i.test(s) ? 'metal' : 'wood',
    legHeight: corner ? 0.046 : 0.11,
    seatHeight: item.measurements?.['座高'] ?? item.measurements?.['座面高度'] ?? 0.43,
    seats: size,
    backs: size,
    returnSide: corner ? (chaise === 'right' ? 'left' : 'right') : undefined,
    chaise: withChaise ? chaise : undefined,
    seatDepth: item.measurements?.['深度'] ?? 0.97,
    ...profile,
  }
}
export const renderable = (
  item: FurnitureItem,
): item is FurnitureItem & { width: number; depth: number } =>
  !!item.width &&
  Number.isFinite(item.width) &&
  item.width >= 0.62 &&
  item.width <= 8 &&
  !!item.depth &&
  Number.isFinite(item.depth) &&
  item.depth >= 0.42 &&
  item.depth <= 5 &&
  (item.height === undefined ||
    (Number.isFinite(item.height) && item.height >= 0.36 && item.height <= 2.2))

/** One recipe emits both the exact occupied rectangles and the visible volumes.
 * Extension modules occupy only the area in front of the main span. */
export function assemble(item: FurnitureItem, profile: Partial<Upholstery> = {}): Assembly {
  if (!renderable(item)) throw new Error('缺少可信的沙发宽度或进深，暂不能试摆')
  const W = item.width,
    D = item.depth,
    H = item.height ?? 0.83
  const a = inferUpholstery(item, profile)
  if (
    ![a.arm, a.armTop, a.legHeight, a.seatHeight, a.seats, a.backs, a.color].every(Number.isFinite) ||
    ![a.chaiseDepth, a.seatDepth].every((v) => v === undefined || Number.isFinite(v)) ||
    !Object.hasOwn(materials, a.finish) ||
    a.color < 0 ||
    a.color > 0xffffff ||
    !Number.isInteger(a.color) ||
    a.seats < 1 ||
    a.backs < 1 ||
    a.seats > 8 ||
    a.backs > 8
  )
    throw new Error('外观参数格式或单位错误')
  const mod = a.style === 'modular',
    shelter = a.style === 'shelter',
    flat = a.style === 'daybed',
    deep = a.style === 'loose'
  const armless = flat,
    high = a.style === 'high',
    quilt = a.style === 'tufted',
    compact = a.style === 'compact'
  const pieces: Piece[] = []
  const part = (
    form: number,
    role: PieceRole,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    r: number,
    extras: Partial<Piece> = {},
  ) => {
    if (Math.min(w, h, d) < 0.0021) return
    pieces.push({
      form,
      role,
      x,
      y,
      z,
      w,
      h,
      d,
      r,
      finish: materials[a.finish],
      color: a.color,
      tilt: 0,
      roll: 0,
      yaw: 0,
      stitching: 0,
      puff: 0,
      ground: false,
      ...extras,
    })
  }
  const extension = !!(a.returnSide || a.chaise) && D > 1.14 && W > 1.34
  const rowD = extension ? clamp(a.seatDepth ?? 0.98, 0.68, Math.min(1.13, D - 0.13)) : D
  const rowZ = (D - rowD) / 2
  const R = a.returnSide && extension ? (a.returnSide === 'left' ? -1 : 1) : 0
  const L = a.chaise && extension ? (a.chaise === 'left' ? -1 : 1) : 0
  const aw = armless ? 0 : clamp(a.arm, 0.044, W * 0.19)
  const left = mod && L === 1 ? 0 : aw,
    right = mod && L === -1 ? 0 : aw
  const lh = clamp(a.legHeight, 0.018, H * 0.26),
    top = clamp(a.seatHeight, lh + 0.13, H * 0.725)
  const armTop = clamp(a.armTop, top + 0.012, H)
  const seatT = clamp(
    mod ? 0.173 : flat || high || shelter || compact ? 0.257 : deep ? 0.138 : 0.162,
    0.071,
    (top - lh) * 0.855,
  )
  const plinth = top - seatT
  const mainRect = { x: 0, z: rowZ, w: W, d: rowD, yaw: 0 }
  const rects: Rect[] = [mainRect]
  const midW = clamp(rowD, 0.7, W * 0.415)
  const longW = (W - left - right) / clamp(Math.floor(a.seats), 1, 8)
  const longD = L ? (R ? clamp(a.chaiseDepth ?? 1.64, rowD, D) : D) : 0
  const foot = (x: number, z: number) => {
    if (a.leg === 'plinth') return
    const r = a.leg === 'metal' ? 0.019 : shelter ? 0.041 : flat ? 0.046 : 0.027
    part(leg, 'leg', x, lh / 2, z, r * 2, lh + 0.002, r * 2, r, {
      ground: true,
      finish: materials[a.leg],
      color: flat ? 0xb48a60 : shelter ? 0x62412b : 0x664331,
    })
    if (shelter)
      part(box, 'leg', x, lh * 0.64, z, r * 2.4, lh * 0.36, r * 2.4, r * 0.48, {
        finish: 3,
        color: 0x593626,
      })
  }
  const lower = (rect: Rect, stitching: number, oneEnd = false) => {
    const { x, z, w, d } = rect
    const inset = mod ? 0.003 : flat ? 0.035 : 0.006
    part(
      box,
      'base',
      x,
      (lh + plinth) / 2,
      z,
      w - 2 * inset,
      plinth - lh + 0.003,
      d - 2 * inset,
      mod ? 0.012 : flat ? 0.028 : 0.014,
      {
        ground: true,
        stitching,
        finish: flat ? 3 : materials[a.finish],
        color: flat ? 0x9f724b : a.color,
      },
    )
    const dx = w / 2 - (a.leg === 'metal' ? 0.063 : flat ? 0.196 : 0.075)
    for (const side of [-1, 1]) {
      foot(x + side * dx, z - d / 2 + 0.083)
      if (!oneEnd) foot(x + side * dx, z + d / 2 - 0.083)
    }
  }
  lower(mainRect, deep ? -2 : mod ? -a.seats : 0)
  const front = -rowD / 2 + rowZ
  const rear = D / 2
  const hardD = Math.min(rowD * 0.235, mod ? 0.218 : deep ? 0.085 : 0.116)
  const backH = clamp(shelter || mod ? H : armTop + 0.01, top, H)
  if (!flat) {
    part(
      box,
      'frame',
      0,
      (plinth + backH) / 2,
      rear - hardD / 2,
      W - 0.016,
      backH - plinth,
      hardD,
      mod ? 0.029 : shelter ? 0.058 : 0.02,
      { stitching: mod ? -a.backs : 0 },
    )
  }
  function arm(side: number, depth: number) {
    const sw = side < 0 ? left : right
    if (sw === 0) return
    const x = (side * (W - sw)) / 2
    const h = armTop - lh
    part(
      box,
      'arm',
      x,
      lh + h / 2,
      rear - depth / 2,
      sw,
      h,
      depth,
      shelter ? 0.055 : compact ? 0.043 : deep ? 0.017 : 0.028,
    )
    if (shelter) {
      part(
        box,
        'arm',
        x - side * 0.014,
        armTop - 0.018,
        rear - depth / 2 + 0.003,
        sw + 0.028,
        0.198,
        depth - 0.005,
        0.095,
      )
    }
  }
  for (const side of [-1, 1]) {
    if (side === R) continue
    arm(side, mod && L === side ? Math.min(0.47, rowD) : rowD)
  }
  const flatBack = mod || shelter
  const upCushion = (x: number, w: number, extra: number, i: number) => {
    const phase = (i % 3) - 1
    const z = rear - (mod ? 0.122 : flat ? 0.22 : shelter ? 0.172 : 0.198)
    const start = flat || mod ? top - 0.047 : top - 0.086
    const bh = H - start
    const thick = mod ? 0.228 : shelter ? 0.213 : deep ? 0.2 : compact ? 0.225 : 0.233
    if (flat) {
      part(roll, 'bolster', x, top + bh * 0.5, z, w - 0.007, bh, Math.min(0.313, rowD * 0.42), 0.046, {
        tilt: 0.1,
        stitching: -6,
      })
    } else if (high) {
      for (const k of [0, 1]) {
        part(
          back,
          k ? 'headrest' : 'back',
          x,
          start + bh * (0.24 + 0.48 * k),
          z + (k - 0.5) * 0.065,
          w - 0.004,
          bh * (k ? 0.57 : 0.54),
          thick * 0.92,
          0.069,
          { tilt: 0.17, roll: phase * 0.014, puff: 0.037 },
        )
      }
    } else {
      const angle = mod ? 0 : shelter ? 0.04 : deep ? 0.178 : 0.195
      part(
        flatBack ? box : back,
        'back',
        x,
        start + bh * 0.5,
        z + extra + phase * 0.004,
        w + (flatBack ? 0.001 : 0.012),
        bh + (mod ? 0.004 : 0.006),
        thick,
        mod ? 0.022 : shelter ? 0.076 : quilt ? 0.053 : deep ? 0.041 : 0.063,
        {
          tilt: angle,
          roll: flatBack ? 0 : phase * 0.01,
          yaw: flatBack ? 0 : phase * 0.008,
          puff: mod ? 0 : shelter ? 0.012 : quilt ? 0.019 : deep ? 0.029 : 0.036,
          stitching: quilt ? 4 : shelter ? -3 : deep ? -2 : 0,
        },
      )
    }
  }
  const mainLeft = -W / 2 + left,
    mainRight = W / 2 - right
  const inW = mainRight - mainLeft
  const padding = clamp(Math.floor(a.seats), 1, 8)
  const nBack = clamp(Math.floor(a.backs), 1, 8)
  for (let i = 0; i < nBack; i++) {
    const w = inW / nBack
    upCushion(mainLeft + (i + 0.5) * w, w, 0, i)
  }
  const seatBlock = (x: number, w: number, depth: number, z: number, yaw = 0) => {
    part(
      seat,
      'seat',
      x,
      plinth + seatT * 0.5 - (mod ? 0.006 : 0.021),
      z,
      w + 0.005,
      seatT + (mod ? 0.015 : 0.046),
      depth,
      mod ? 0.024 : flat ? 0.074 : shelter ? 0.072 : deep ? 0.036 : 0.055,
      {
        puff: mod ? 0.009 : flat ? 0.024 : shelter ? 0.036 : deep ? 0.024 : 0.026,
        stitching: quilt ? 4 : flat ? -10 : deep ? -3 : 0,
        yaw,
        tilt: -0.008,
      },
    )
  }
  if (flat) seatBlock(0, W, rowD, rowZ)
  else {
    const width = inW / padding
    for (let i = 0; i < padding; i++) {
      const chaise = (L === -1 && i === 0) || (L === 1 && i === padding - 1)
      const end = chaise ? rear - longD : front
      const size = rear - hardD * 0.88 - end
      seatBlock(mainLeft + (i + 0.5) * width, width, size, end + size * 0.5)
    }
  }
  if (deep) {
    const pillowH = Math.min(0.383, H - top + 0.025)
    for (const side of [-1, 1]) {
      part(
        back,
        'pillow',
        side * (inW / 2 - 0.102),
        top + pillowH * 0.408,
        front + rowD * 0.357,
        0.432,
        pillowH,
        0.134,
        0.028,
        { yaw: side * Math.PI * 0.46, tilt: -0.272, roll: side * 0.044, puff: 0.022, stitching: -2 },
      )
    }
  }
  if (R) {
    const x = (R * (W - midW)) / 2
    const length = D - rowD
    const sideRect = { x, z: -rowD / 2, w: midW, d: length, yaw: 0 }
    rects.push(sideRect)
    lower(sideRect, 0, true)
    const n = Math.max(1, Math.round((length + 0.21) / 0.8))
    const dw = (length - aw + 0.19) / n
    const above = armTop - plinth
    part(
      box,
      'frame',
      (R * (W - hardD)) / 2,
      plinth + above / 2,
      front - (length - rowD * 0.76) / 2,
      hardD,
      above,
      length + rowD * 0.76,
      0.033,
    )
    part(box, 'arm', x, lh + (armTop - lh) / 2, -D / 2 + aw / 2, midW, armTop - lh, aw, 0.033)
    for (let j = 0; j < n; j++) {
      const posZ = -D / 2 + aw + dw * (j + 0.5)
      seatBlock(x - R * hardD * 0.48, dw, midW - hardD, posZ, Math.PI / 2)
      part(
        back,
        'back',
        R * (W / 2 - 0.185),
        (top + H) / 2,
        posZ,
        dw - 0.005,
        H - top + 0.061,
        0.227,
        0.073,
        {
          puff: 0.027,
          yaw: (-R * Math.PI) / 2,
          tilt: 0.15,
        },
      )
    }
  }
  if (L && L !== R) {
    const wing = {
      x: L * ((W - longW) / 2 - (L === 1 ? right : left)),
      z: rear - (rowD + longD) / 2,
      w: longW,
      d: longD - rowD,
      yaw: 0,
    }
    if (wing.d > 0.004) {
      rects.push(wing)
      lower(wing, 0, true)
    }
  }
  return {
    shape: { w: W, d: D, parts: rects },
    area: rects.reduce((acc, r) => acc + r.w * r.d, 0),
    height: H,
    specs: a,
    pieces,
  }
}

/** Wire order is shared with renderer/src/interior/solid.rs (18 floats per part). */
export function packAssembly(model: Assembly, pose: Pose, owner: number, alert: boolean) {
  if (
    ![pose.x, pose.z, pose.yaw].every(Number.isFinite) ||
    Math.abs(pose.x) > 64 ||
    Math.abs(pose.z) > 64 ||
    !Number.isInteger(owner) ||
    owner < 1 ||
    owner > 127
  )
    throw new Error('无效的物件位置或编号')
  const c = Math.cos(pose.yaw),
    s = Math.sin(pose.yaw)
  const packed = model.pieces.flatMap((p) => [
    pose.x + p.x * c - p.z * s,
    p.y,
    pose.z + p.z * c + p.x * s,
    p.w / 2,
    p.h / 2,
    p.d / 2,
    pose.yaw + p.yaw,
    p.tilt,
    p.roll,
    p.r,
    p.puff,
    p.form,
    p.finish,
    p.color,
    owner,
    Number(p.alert ?? alert),
    p.stitching,
    Number(p.ground),
  ])
  if (!packed.every(Number.isFinite)) throw new Error('几何数据包含无效数值')
  return packed
}
