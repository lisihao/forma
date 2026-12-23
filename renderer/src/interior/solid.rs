//! A compact union of independently oriented, padded distance fields.
//! All geometry, including the narrowing legs and tuft depressions, lives in metres.
use crate::math::*;

pub(super) const STRIDE: usize = 18;
pub(super) const SEAT: u8 = 1;
pub(super) const BACK: u8 = 2;
pub(super) const LEG: u8 = 3;
pub(super) const BOLSTER: u8 = 4;
pub(super) const LEATHER: u8 = 1;
pub(super) const METAL: u8 = 2;
pub(super) const WOOD: u8 = 3;
pub(super) const CORD: u8 = 4;

#[derive(Clone, Copy)]
pub(super) struct Piece {
    pub pos: V,
    pub half: V,
    pub u: V,
    pub v: V,
    pub w: V,
    pub round: f32,
    pub puff: f32,
    pub form: u8,
    pub finish: u8,
    pub color: V,
    pub owner: u32,
    pub alert: bool,
    pub stitch: f32,
    pub ground: bool,
}
fn axis(n: f32) -> bool {
    (0.001..=10.).contains(&n)
}
impl Piece {
    pub fn decode(q: &[f32]) -> Option<Self> {
        if !axis(q[3])
            || !axis(q[4])
            || !axis(q[5])
            || !(1.0..=127.0).contains(&q[14])
            || q[..3].iter().any(|n| n.abs() > 64.)
            || !(0.0..=4.).contains(&q[11])
            || !(0.0..=4.).contains(&q[12])
            || !(0.0..=0xffffff as f32).contains(&q[13])
            || !(0.0..=0.25).contains(&q[10])
        {
            return None;
        }
        let (s, c) = q[6].sin_cos();
        let (st, ct) = q[7].sin_cos();
        let (sr, cr) = q[8].sin_cos();
        let right = v(c, 0., s);
        let vertical = v(0., 1., 0.);
        let front = v(-s, 0., c);
        let up = vertical * cr - right * sr;
        let a = q[3].min(q[4]).min(q[5]);
        Some(Self {
            pos: v(q[0], q[1], q[2]),
            half: v(q[3], q[4], q[5]),
            u: right * cr + vertical * sr,
            v: up * ct + front * st,
            w: front * ct - up * st,
            round: q[9].clamp(0.0002, a),
            puff: q[10].min(a * 0.66),
            form: q[11] as u8,
            finish: q[12] as u8,
            color: V::rgb(q[13] as u32),
            owner: q[14] as u32,
            alert: q[15] > 0.,
            stitch: q[16].clamp(-32., 32.),
            ground: q[17] > 0.,
        })
    }
    #[inline(always)]
    pub fn local(&self, q: V) -> V {
        v(q.dot(self.u), q.dot(self.v), q.dot(self.w))
    }
    #[inline(always)]
    pub fn world(&self, q: V) -> V {
        self.u * q.x + self.v * q.y + self.w * q.z
    }
    #[inline(always)]
    pub fn edge(&self, p: V) -> V {
        v(
            p.x.abs() - self.half.x,
            p.y.abs() - self.half.y,
            p.z.abs() - self.half.z,
        )
    }
    #[inline(always)]
    fn quilting(&self, x: f32, y: f32) -> f32 {
        let n = self.stitch;
        if n <= 0. {
            return 0.;
        }
        let dist = sq(repeat(x, 2. / n)) + sq(repeat(y, 1.));
        let quilt = (1. - sat(dist * 8.)) * 0.006;
        let tack = sq(sat(1. - dist * 110.)) * 0.012;
        let seam = sq(sat(1. - repeat(x, 2. / n).abs() * 62.)) * 0.003
            + sq(sat(1. - repeat(y, 1.).abs() * 51.)) * 0.0024;
        tack + quilt + seam
    }
    #[inline(always)]
    pub fn sdf(&self, p: V) -> f32 {
        let h = self.half;
        let mut b = self.edge(p);
        if self.form == LEG {
            let radius = h.x * (0.81 + 0.19 * (p.y / h.y).clamp(-1., 1.));
            return rounded2(len(p.x, p.z) - radius, b.y, 0.0014);
        }
        if self.form == BOLSTER {
            return rounded2(b.x, len(p.y * h.z / h.y, p.z) - h.z, self.round.min(0.04)) * 0.82;
        }
        if self.puff > 0. {
            let u = p.x / h.x;
            let seat = self.form == SEAT;
            let t = if seat { p.z / h.z } else { p.y / h.y };
            let f = sat(1. - u * u);
            let g = sat(1. - t * t);
            let pad = self.puff * (1. - f * g) + self.quilting(u, t);
            if seat {
                b.y += pad;
                b.z += self.puff * 0.26 * (1. - f);
                b.x += self.puff * 0.30 * (1. - g);
            } else {
                b.z += pad;
                b.y += self.puff * 0.39 * (1. - f);
                b.x += self.puff * 0.52 * (1. - g);
            }
        }
        box3(b.x, b.y, b.z, self.round)
    }
    #[inline]
    pub fn trace(&self, eye: V, dir: V, cutoff: f32, eps: f32, fast: bool) -> Option<(f32, V)> {
        let ro = self.local(eye - self.pos);
        let rd = self.local(dir);
        let (t0, t1) = bounds(ro, rd, self.half);
        let mut t = t0.max(0.0001);
        let end = t1.min(cutoff);
        if end < t {
            return None;
        }
        let step = if self.stitch > 0. { 0.76 } else { 0.93 };
        for _ in 0..if fast {
            15
        } else if self.stitch > 0. {
            58
        } else {
            32
        } {
            let point = ro + rd * t;
            let sd = self.sdf(point);
            if sd < eps {
                return Some((t, point));
            }
            t += sd * step;
            if t > end + eps {
                break;
            }
        }
        None
    }
    pub fn normal(&self, p: V) -> V {
        let e = 0.00037;
        let x = v(e, 0., 0.);
        let y = v(0., e, 0.);
        let z = v(0., 0., e);
        v(
            self.sdf(p + x) - self.sdf(p - x),
            self.sdf(p + y) - self.sdf(p - y),
            self.sdf(p + z) - self.sdf(p - z),
        )
        .unit()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn curved_signed_surface_has_real_sides_and_a_back() {
        let a = Piece::decode(&[
            0., 0., 0., 0.55, 0.13, 0.33, 0., 0., 0., 0.07, 0.03, 1., 1., 11., 1., 0., 0., 1.,
        ])
        .unwrap();
        assert!(a.sdf(V::default()) < 0.);
        assert!(a.sdf(a.half) > 0.05);
        let (left, _) = a
            .trace(v(-2., 0., 0.), v(1., 0., 0.), 4., 0.0002, false)
            .unwrap();
        let (right, _) = a
            .trace(v(2., 0., 0.), v(-1., 0., 0.), 4., 0.0002, false)
            .unwrap();
        assert!((left - right).abs() < 0.002);
        assert!((left - 1.45).abs() < 0.002);
        assert!(a
            .trace(v(0., 0., 2.), v(0., 0., -1.), 4., 0.0002, false)
            .is_some());
        assert!(a
            .trace(v(2., 0.22, 0.), v(-1., 0., 0.), 4., 0.0002, false)
            .is_none());
    }
}
