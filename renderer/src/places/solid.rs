//! Local, metre-scale primitives. Rotations follow Ry(yaw) Rx(pitch) Rz(roll).
use crate::math::*;

#[derive(Clone, Debug)]
pub struct Primitive {
    pub center: V,
    pub half: V,
    /// Local X, Y, Z axes in world coordinates.
    pub axis: [V; 3],
    pub color: V,
    pub material: u32,
    pub kind: u32,
    pub owner: u32,
    pub detail: f32,
    pub texture: u32,
    pub no_shadow: bool,
    pub shadow_only: bool,
    round: f32,
    profile: [f32; 5],
}

#[inline]
fn integer(x: f32, max: u32) -> bool {
    x >= 0. && x <= max as f32 && x.fract() == 0.
}
impl Primitive {
    #[inline(always)]
    pub(super) fn base_radius(&self, local_y: f32) -> f32 {
        let t = sat(local_y / (2. * self.half.y) + 0.5);
        let [base, belly, lip, c, _] = self.profile;
        if t < c {
            base + (belly - base) * smooth(0., c, t)
        } else {
            belly + (lip - belly) * smooth(c, 1., t)
        }
    }
    /// Decode exactly one 22-float record. Sizes are full dimensions in metres.
    pub fn from_slice(s: &[f32]) -> Option<Self> {
        if s.len() != 22
            || s.iter().any(|v| !v.is_finite())
            || !integer(s[0], 5)
            || !integer(s[10], 0xffffff)
            || !integer(s[11], 17)
            || !integer(s[12], 4095)
            || !integer(s[15], 128)
            || !(0. ..=1.).contains(&s[14])
            || !(s[16] == 0. || s[16] == 1. || s[16] == 2.)
            || s[4..7].iter().any(|v| *v <= 0. || *v > 10_000.)
            || s[13] < 0.
            || (s[0] == 4. && s[5] > s[4])
        {
            return None;
        }
        // A hollow vessel must fit its advertised box; invalid profiles cannot
        // be safely represented in the BVH or traced by the pot kernel.
        if s[0] == 5. {
            let (base, belly, lip, waist, wall) = (s[17], s[18], s[19], s[20], s[21]);
            if wall <= 0.
                || base <= wall
                || lip <= wall
                || belly < base
                || belly < lip
                || belly > 0.5 * s[4].min(s[6])
                || waist <= 0.
                || waist >= 1.
                || wall >= s[5]
            {
                return None;
            }
        }
        let (sp, cp) = s[7].sin_cos();
        let (sy, cy) = s[8].sin_cos();
        let (sr, cr) = s[9].sin_cos();
        let half = v(s[4] * 0.5, s[5] * 0.5, s[6] * 0.5);
        Some(Self {
            center: v(s[1], s[2], s[3]),
            half,
            axis: [
                v(cy * cr + sy * sp * sr, cp * sr, -sy * cr + cy * sp * sr),
                v(-cy * sr + sy * sp * cr, cp * cr, sy * sr + cy * sp * cr),
                v(sy * cp, -sp, cy * cp),
            ],
            color: V::rgb(s[10] as u32),
            material: s[11] as u32,
            kind: s[0] as u32,
            owner: s[12] as u32,
            detail: s[14],
            texture: s[15] as u32,
            no_shadow: s[16] == 1.,
            shadow_only: s[16] == 2.,
            round: s[13].min(half.x.min(half.y).min(half.z)),
            profile: [s[17], s[18], s[19], s[20], s[21]],
        })
    }

    /// Conservative axis-aligned world bounds for this oriented primitive.
    #[inline]
    pub fn bounds(&self) -> (V, V) {
        let a = self.axis;
        let h = self.half;
        let e = v(
            a[0].x.abs() * h.x + a[1].x.abs() * h.y + a[2].x.abs() * h.z,
            a[0].y.abs() * h.x + a[1].y.abs() * h.y + a[2].y.abs() * h.z,
            a[0].z.abs() * h.x + a[1].z.abs() * h.y + a[2].z.abs() * h.z,
        );
        (self.center - e, self.center + e)
    }
    #[inline(always)]
    pub fn local(&self, p: V) -> V {
        let d = p - self.center;
        v(
            d.dot(self.axis[0]),
            d.dot(self.axis[1]),
            d.dot(self.axis[2]),
        )
    }
    #[inline(always)]
    pub fn world_dir(&self, d: V) -> V {
        self.axis[0] * d.x + self.axis[1] * d.y + self.axis[2] * d.z
    }
    #[inline(always)]
    fn distance(&self, p: V) -> f32 {
        let h = self.half;
        match self.kind {
            0 => box3(
                p.x.abs() - h.x,
                p.y.abs() - h.y,
                p.z.abs() - h.z,
                self.round,
            ),
            1 => {
                let n = v(p.x / h.x, p.y / h.y, p.z / h.z);
                (n.dot(n).sqrt() - 1.) * h.x.min(h.y).min(h.z)
            }
            2 => {
                let radial = (len(p.x / h.x, p.z / h.z) - 1.) * h.x.min(h.z);
                rounded2(radial, p.y.abs() - h.y, self.round)
            }
            3 => {
                let r = h.x.min(h.y).min(h.z);
                let y = (p.y.abs() - (h.y - r)).max(0.);
                (v(p.x / h.x, y / r, p.z / h.z)
                    .dot(v(p.x / h.x, y / r, p.z / h.z))
                    .sqrt()
                    - 1.)
                    * r
            }
            4 => {
                let radial = len(p.x, p.z * h.x / h.z);
                (len(radial - (h.x - h.y), p.y) - h.y) * (h.z / h.x).min(1.)
            }
            _ => super::pot::distance(p, h, self.profile),
        }
    }
    /// Returns physical distance and local hit point. `rd` need not be normalized.
    /// A ray starting inside exits at the first outward surface.
    pub fn trace(&self, eye: V, rd: V, limit: f32, eps: f32, fast: bool) -> Option<(f32, V)> {
        if limit.is_nan()
            || limit < 0.
            || !eps.is_finite()
            || eps <= 0.
            || ![eye.x, eye.y, eye.z, rd.x, rd.y, rd.z]
                .iter()
                .all(|x| x.is_finite())
        {
            return None;
        }
        let length = rd.dot(rd).sqrt();
        if !length.is_finite() || length < 1e-12 {
            return None;
        }
        self.trace_unit(eye, rd / length, limit, eps, fast)
    }

    /// Hot path: caller guarantees finite inputs, unit `rd`, nonnegative limit,
    /// and positive epsilon. A positive infinite limit is also supported.
    #[inline]
    pub fn trace_unit(&self, eye: V, rd: V, limit: f32, eps: f32, fast: bool) -> Option<(f32, V)> {
        let ro = self.local(eye);
        let dir = v(
            rd.dot(self.axis[0]),
            rd.dot(self.axis[1]),
            rd.dot(self.axis[2]),
        );
        let mut enter: f32 = 0.;
        let mut exit = limit;
        for (o, d, h) in [
            (ro.x, dir.x, self.half.x),
            (ro.y, dir.y, self.half.y),
            (ro.z, dir.z, self.half.z),
        ] {
            if d.abs() < 1e-12 {
                if o < -h || o > h {
                    return None;
                }
            } else {
                let a = (-h - o) / d;
                let b = (h - o) / d;
                enter = enter.max(a.min(b));
                exit = exit.min(a.max(b));
                if enter > exit {
                    return None;
                }
            }
        }
        // Ellipsoids have an exact quadratic, avoiding slow tangent convergence.
        if self.kind == 1 {
            let h = self.half;
            // Solve after entering the local bounds to avoid catastrophic
            // cancellation for tiny objects seen from a distant camera.
            let at_entry = ro + dir * enter;
            let o = v(at_entry.x / h.x, at_entry.y / h.y, at_entry.z / h.z);
            let d = v(dir.x / h.x, dir.y / h.y, dir.z / h.z);
            let a = d.dot(d);
            let b = o.dot(d);
            let c = o.dot(o) - 1.;
            if enter > 0. && c <= 0. {
                return Some((enter, at_entry));
            }
            let disc = b * b - a * c;
            if disc < 0. {
                return None;
            }
            let root = disc.sqrt();
            let near = (-b - root) / a;
            let far = (-b + root) / a;
            let step = if near >= 0. { near } else { far };
            let t = enter + step;
            return if step >= 0. && t <= limit {
                Some((t, ro + dir * t))
            } else {
                None
            };
        }
        let mut t = enter;
        for _ in 0..if fast { 160 } else { 640 } {
            let p = ro + dir * t;
            let sd = self.distance(p);
            if !sd.is_finite() {
                return None;
            }
            if sd.abs() <= eps {
                return Some((t, p));
            }
            let next = t + sd.abs() * 0.9;
            if next > exit {
                // Check the last point: surfaces may coincide with the bounds.
                if t == exit {
                    return None;
                }
                t = exit;
            } else if next <= t {
                return None;
            } else {
                t = next;
            }
        }
        None
    }
    /// Local-space unit surface normal.
    pub fn normal(&self, q: V) -> V {
        let h = self.half;
        if self.kind == 1 {
            return v(q.x / (h.x * h.x), q.y / (h.y * h.y), q.z / (h.z * h.z)).unit();
        }
        if self.kind == 0 {
            let d = v(
                q.x.abs() - h.x + self.round,
                q.y.abs() - h.y + self.round,
                q.z.abs() - h.z + self.round,
            );
            let outside = v(
                d.x.max(0.) * q.x.signum(),
                d.y.max(0.) * q.y.signum(),
                d.z.max(0.) * q.z.signum(),
            );
            if outside.dot(outside) > 1e-24 {
                return outside.unit();
            }
            return if d.x >= d.y && d.x >= d.z {
                v(q.x.signum(), 0., 0.)
            } else if d.y >= d.z {
                v(0., q.y.signum(), 0.)
            } else {
                v(0., 0., q.z.signum())
            };
        }
        let e = (h.x.min(h.y).min(h.z) * 0.0001).clamp(0.000001, 0.001);
        let x = v(e, 0., 0.);
        let y = v(0., e, 0.);
        let z = v(0., 0., e);
        v(
            self.distance(q + x) - self.distance(q - x),
            self.distance(q + y) - self.distance(q - y),
            self.distance(q + z) - self.distance(q - z),
        )
        .unit()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn primitive(kind: f32, size: [f32; 3]) -> Primitive {
        let mut s = [0.; 22];
        s[0] = kind;
        s[4..7].copy_from_slice(&size);
        s[10] = 0x808080 as f32;
        s[11] = 2.;
        s[12] = 7.;
        s[14] = 0.5;
        Primitive::from_slice(&s).unwrap()
    }
    #[test]
    fn validates_records_and_exact_integer_ranges() {
        let mut s = [0.; 22];
        s[4..7].copy_from_slice(&[1., 1., 1.]);
        assert!(Primitive::from_slice(&s).is_some());
        assert!(Primitive::from_slice(&s[..21]).is_none());
        for (i, value) in [
            (0, 6.),
            (11, 18.),
            (12, 4096.),
            (15, 129.),
            (12, 0.5),
            (4, 0.),
            (3, f32::NAN),
        ] {
            let mut b = s;
            b[i] = value;
            assert!(Primitive::from_slice(&b).is_none(), "field {i}");
        }
    }
    #[test]
    fn rotated_bounds_contain_corners_and_local_is_inverse() {
        let mut s = [0.; 22];
        s[1..7].copy_from_slice(&[2., 3., -4., 2., 4., 6.]);
        s[7..10].copy_from_slice(&[0.7, -0.4, 0.3]);
        let p = Primitive::from_slice(&s).unwrap();
        let (lo, hi) = p.bounds();
        for i in 0..8 {
            let a = |j| if i & j == 0 { -1. } else { 1. };
            let q = p.half * v(a(1), a(2), a(4));
            let w = p.center + p.world_dir(q);
            assert!(w.x >= lo.x - 1e-5 && w.x <= hi.x + 1e-5);
            assert!(w.y >= lo.y - 1e-5 && w.y <= hi.y + 1e-5);
            assert!(w.z >= lo.z - 1e-5 && w.z <= hi.z + 1e-5);
            assert!((p.local(w) - q).dot(p.local(w) - q) < 1e-10);
        }
    }
    #[test]
    fn surfaces_hits_limits_inside_and_normals() {
        for (kind, size, expected) in [
            (0., [2., 2., 2.], 1.),
            (1., [2., 2., 2.], 1.),
            (2., [2., 2., 2.], 1.),
            (3., [2., 2., 2.], 1.),
            (4., [2., 0.4, 2.], 1.),
        ] {
            let p = primitive(kind, size);
            let (t, q) = p
                .trace(v(0., 0., 2.), v(0., 0., -2.), 5., 0.00001, false)
                .unwrap();
            assert!((t - expected).abs() < 0.001, "kind {kind} t={t}");
            assert!(p.normal(q).z > 0.99);
            assert!(p
                .trace(v(0., 0., 2.), v(0., 0., -1.), 0.5, 0.00001, false)
                .is_none());
            if kind != 4. {
                let (t, _) = p
                    .trace(v(0., 0., 0.), v(1., 0., 0.), 3., 0.00001, false)
                    .unwrap();
                assert!((t - 1.).abs() < 0.001, "inside kind {kind} t={t}");
            }
        }
        let ring = primitive(4., [2., 0.4, 2.]);
        assert!(ring
            .trace(v(0., 2., 0.), v(0., -1., 0.), 4., 0.00001, false)
            .is_none());
        let (t, _) = ring
            .trace(v(0.8, 0., 0.), v(1., 0., 0.), 3., 0.00001, false)
            .unwrap();
        assert!((t - 0.2).abs() < 0.001);
    }
    #[test]
    fn thin_oval_and_parallel_boundary_are_stable() {
        let p = primitive(1., [2., 0.002, 1.]);
        let (t, _) = p
            .trace(v(0., 1., 0.), v(0., -1., 0.), 2., 1e-7, false)
            .unwrap();
        assert!((t - 0.999).abs() < 0.0001);
        assert!(p
            .trace(v(1.01, 1., 0.), v(0., -1., 0.), 2., 1e-7, false)
            .is_none());
        let (far, _) = p
            .trace(v(0., 100., 0.), v(0., -1., 0.), 101., 1e-7, false)
            .unwrap();
        assert!((far - 99.999).abs() < 0.00002);
        let b = primitive(0., [2., 2., 2.]);
        assert!(b
            .trace(v(1., 0., 2.), v(0., 0., -1.), 3., 1e-5, false)
            .is_some());
    }
    #[test]
    fn vessel_has_open_top_bottom_and_side_surface() {
        let mut s = [0.; 22];
        s[0] = 5.;
        s[4..7].copy_from_slice(&[1., 1., 1.]);
        s[17..22].copy_from_slice(&[0.25, 0.45, 0.30, 0.4, 0.04]);
        let p = Primitive::from_slice(&s).unwrap();
        let (t, q) = p
            .trace(v(0., 2., 0.), v(0., -1., 0.), 4., 0.00001, false)
            .unwrap();
        assert!((t - 2.46).abs() < 0.002, "open cavity, t={t} q={q:?}");
        assert!(p.normal(q).y > 0.9);
        let (side, _) = p
            .trace(v(0., -0.1, 2.), v(0., 0., -1.), 4., 0.00001, false)
            .unwrap();
        assert!((1.5..1.8).contains(&side));
    }
    #[test]
    fn unit_ray_and_general_trace_agree_and_box_normals_are_analytic() {
        let p = primitive(0., [2., 2., 2.]);
        let a = p
            .trace(v(0., 0., 2.), v(0., 0., -4.), 8., 1e-5, false)
            .unwrap();
        let b = p
            .trace_unit(v(0., 0., 2.), v(0., 0., -1.), 8., 1e-5, false)
            .unwrap();
        assert!((a.0 - b.0).abs() < 1e-7);
        assert!(p.normal(a.1).z > 0.99999);
        let mut s = [0.; 22];
        s[4..7].copy_from_slice(&[2., 2., 2.]);
        s[13] = 0.2;
        let rounded = Primitive::from_slice(&s).unwrap();
        let q = v(0.8 + 0.2 / 2f32.sqrt(), 0.8 + 0.2 / 2f32.sqrt(), 0.);
        let n = rounded.normal(q);
        assert!((n.x - 1. / 2f32.sqrt()).abs() < 1e-5 && (n.y - n.x).abs() < 1e-5);
        let oval = primitive(1., [2., 1., 4.]);
        let normal = oval.normal(v(2f32.sqrt() / 2., 2f32.sqrt() / 4., 0.));
        assert!((normal.y / normal.x - 2.).abs() < 1e-5);
    }
}
