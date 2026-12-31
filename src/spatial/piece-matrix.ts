import * as THREE from 'three'
import type { Piece } from './upholstery'

/** The same basis as soft-parts.axes: yaw rotates x toward +z. */
export function pieceMatrix(p: Pick<Piece, 'x' | 'y' | 'z' | 'yaw' | 'tilt' | 'roll'>): THREE.Matrix4 {
  const c = Math.cos(p.yaw),
    s = Math.sin(p.yaw),
    ct = Math.cos(p.tilt),
    st = Math.sin(p.tilt),
    cr = Math.cos(p.roll),
    sr = Math.sin(p.roll)
  return new THREE.Matrix4().set(
    c * cr,
    -c * sr * ct - s * st,
    c * sr * st - s * ct,
    p.x,
    sr,
    cr * ct,
    -cr * st,
    p.y,
    s * cr,
    -s * sr * ct + c * st,
    s * sr * st + c * ct,
    p.z,
    0,
    0,
    0,
    1,
  )
}
