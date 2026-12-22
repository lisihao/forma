use super::Primitive;
use crate::math::*;

const N: usize = 48;
const SCALE: f32 = 3.5;
#[inline(always)]
fn ix(x: f32) -> usize {
    ((x * SCALE + (N / 2) as f32) as usize).min(N - 1)
}
#[inline(always)]
fn slot(x: f32, z: f32) -> usize {
    ix(z) * N + ix(x)
}
#[derive(Default)]
struct Grid {
    cells: Vec<Vec<u16>>,
}
impl Grid {
    fn new() -> Self {
        Self {
            cells: vec![Vec::new(); N * N],
        }
    }
    fn add(&mut self, i: usize, l: f32, r: f32, t: f32, b: f32) {
        for z in ix(t)..=ix(b) {
            for x in ix(l)..=ix(r) {
                self.cells[z * N + x].push(i as u16)
            }
        }
    }
}
struct Shade {
    top: f32,
    bottom: f32,
    local_sun: V,
    inv_sun: V,
    bounding_radius: f32,
    pot_radius: [f32; 17],
}
#[derive(Default)]
pub(super) struct Lighting {
    pub sun: V,
    shear: V,
    key: Option<usize>,
    blockers: Grid,
    close: Grid,
    caster: Vec<Shade>,
    lights: Vec<(V, V)>,
}
#[inline(always)]
fn inv(x: f32) -> f32 {
    if x.abs() < 1e-8 {
        1e8
    } else {
        1. / x
    }
}
// Project the lathed exterior onto the plane normal to the light. Every
// horizontal profile circle contributes a disk; the union is the silhouette.
// Its signed radial gap gives continuous coverage rather than a binary trace.
#[inline]
fn pot_shadow(p: &Primitive, m: &Shade, local: V, dir: V, _pos: V, _sun: V, _fast: bool) -> f32 {
    let h = p.half;
    // A conservative expanded ray/box rejects the common unshadowed case before
    // evaluating the profile. Penumbra is bounded to 8 cm.
    let mut start: f32 = 0.;
    let mut end: f32 = 20.;
    for (o, d, half) in [
        (local.x, dir.x, h.x + 0.08),
        (local.y, dir.y, h.y + 0.08),
        (local.z, dir.z, h.z + 0.08),
    ] {
        if d.abs() < 1e-8 {
            if o.abs() > half {
                return 1.;
            }
        } else {
            let a = (-half - o) / d;
            let b = (half - o) / d;
            start = start.max(a.min(b));
            end = end.min(a.max(b));
            if end < start {
                return 1.;
            }
        }
    }
    // Near-horizontal local light: solve the closest radial approach directly,
    // avoiding division by a vanishing vertical component.
    if dir.y.abs() < 1e-5 {
        let den = dir.x * dir.x + dir.z * dir.z;
        let t = (-(local.x * dir.x + local.z * dir.z) / den).clamp(start, end);
        let q = local + dir * t;
        let gap = ((q.x * q.x + q.z * q.z).sqrt() - p.base_radius(q.y)).max(q.y.abs() - h.y);
        let soft = (0.0035 + 0.065 * t).min(0.08);
        return 0.04 + 0.96 * smooth(-soft, soft, gap);
    }
    let mut best = f32::INFINITY;
    let mut best_t = 0.;
    let mut best_index = 0usize;
    let mut gaps = [f32::INFINITY; 17];
    for i in 0..17 {
        let y = -h.y + 2. * h.y * (i as f32 / 16.);
        let t = (y - local.y) / dir.y;
        if t < 0. || t > 20. {
            continue;
        }
        let x = local.x + dir.x * t;
        let z = local.z + dir.z * t;
        let gap = (x * x + z * z).sqrt() - m.pot_radius[i];
        gaps[i] = gap;
        if gap < best {
            best = gap;
            best_t = t;
            best_index = i;
        }
    }
    // Include the ray's own height for surfaces alongside or under the base.
    if local.y >= -h.y && local.y <= h.y {
        let gap = (local.x * local.x + local.z * local.z).sqrt() - p.base_radius(local.y);
        if gap < best {
            best = gap;
            best_t = 0.;
        }
    }
    // Parabolic refinement of the best profile interval avoids a faceted
    // silhouette without extra ray marches or extra per-frame allocations.
    if best_index > 0 && best_index < 16 {
        let a = gaps[best_index - 1];
        let b = gaps[best_index];
        let c = gaps[best_index + 1];
        let denom = a - 2. * b + c;
        if a.is_finite() && c.is_finite() && denom > 1e-8 {
            let offset = (0.5 * (a - c) / denom).clamp(-1., 1.);
            let y = -h.y + 2. * h.y * ((best_index as f32 + offset) / 16.);
            let t = (y - local.y) / dir.y;
            if t >= 0. && t <= 20. {
                let x = local.x + dir.x * t;
                let z = local.z + dir.z * t;
                let gap = (x * x + z * z).sqrt() - p.base_radius(y);
                if gap < best {
                    best = gap;
                    best_t = t;
                }
            }
        }
    }
    let soft = (0.0035 + 0.065 * best_t).min(0.08);
    0.04 + 0.96 * smooth(-soft, soft, best)
}
impl Lighting {
    pub(super) fn ready(&self, k: usize) -> bool {
        self.key == Some(k)
    }
    pub(super) fn direction(k: usize) -> V {
        match k {
            0 => v(-0.82, 1., 0.41),
            1 => v(-0.62, 1., -0.48),
            _ => v(0.81, 0.62, -0.66),
        }
        .unit()
    }
    pub(super) fn make(parts: &[Primitive], k: usize) -> Self {
        let sun = Self::direction(k);
        let shear = sun / sun.y;
        let mut blockers = Grid::new();
        let mut close = Grid::new();
        let mut caster = vec![];
        let mut lights = vec![];
        for (i, p) in parts.iter().enumerate() {
            let (a, b) = p.bounds();
            let d = v(p.axis[0].dot(sun), p.axis[1].dot(sun), p.axis[2].dot(sun));
            let r = p.half.dot(p.half).sqrt();
            let mut pot_radius = [0.; 17];
            if p.kind == 5 {
                for (k, radius) in pot_radius.iter_mut().enumerate() {
                    *radius = p.base_radius(-p.half.y + 2. * p.half.y * (k as f32 / 16.));
                }
            }
            caster.push(Shade {
                top: b.y,
                bottom: a.y,
                local_sun: d,
                inv_sun: v(inv(d.x), inv(d.y), inv(d.z)),
                bounding_radius: r,
                pot_radius,
            });
            if p.material == 11 && lights.len() < 12 {
                lights.push((p.center, p.color))
            }
            if p.no_shadow || p.material == 14 || p.material == 11 || r < 0.006 {
                continue;
            }
            let x0 = a.x - shear.x * a.y;
            let x1 = b.x - shear.x * b.y;
            let z0 = a.z - shear.z * a.y;
            let z1 = b.z - shear.z * b.y;
            let pad = 0.115;
            blockers.add(
                i,
                x0.min(a.x - shear.x * b.y) - pad,
                x1.max(b.x - shear.x * a.y) + pad,
                z0.min(a.z - shear.z * b.y) - pad,
                z1.max(b.z - shear.z * a.y) + pad,
            );
            close.add(i, a.x - 0.28, b.x + 0.28, a.z - 0.28, b.z + 0.28);
        }
        Self {
            sun,
            shear,
            key: Some(k),
            blockers,
            close,
            caster,
            lights,
        }
    }
    // Soft shadows are evaluated in the directional light's plane. A rolling
    // penumbra expands with blocker distance. Curved pottery uses its actual rim.
    #[inline]
    pub(super) fn shadow(&self, parts: &[Primitive], id: usize, at: V, n: V, fast: bool) -> f32 {
        let pos = at + n * 0.0016;
        let cell = slot(pos.x - self.shear.x * pos.y, pos.z - self.shear.z * pos.y);
        let mut mask: f32 = 1.;
        for &key in &self.blockers.cells[cell] {
            let j = key as usize;
            let m = &self.caster[j];
            if j == id || m.top <= pos.y + 0.0003 {
                continue;
            }
            let p = &parts[j];
            let local = p.local(pos);
            let dir = m.local_sun;
            let len = (-dir.dot(local)).max(0.);
            let soft = (0.0035 + 0.037 * len).min(0.135);
            let h = p.half;
            let amount = if p.kind == 1 || p.kind == 3 {
                let d = v(dir.x / h.x, dir.y / h.y, dir.z / h.z);
                let o = v(local.x / h.x, local.y / h.y, local.z / h.z);
                let delta = o - d * (o.dot(d) / d.dot(d)).min(0.);
                let gap = (delta.dot(delta).sqrt() - 1.) * h.x.min(h.z).max(0.012);
                smooth(-soft, soft, gap)
            } else if p.kind == 5 {
                pot_shadow(p, m, local, dir, pos, self.sun, fast)
            } else if p.kind == 4 {
                if p.trace_unit(
                    pos,
                    self.sun,
                    20.,
                    if fast { 0.0006 } else { 0.00025 },
                    true,
                )
                .is_some()
                {
                    0.04
                } else {
                    1.
                }
            } else {
                let i = m.inv_sun;
                let a = (-h - local) * i;
                let b = (h - local) * i;
                let start = a.x.min(b.x).max(a.y.min(b.y)).max(a.z.min(b.z)).max(0.);
                let end = a.x.max(b.x).min(a.y.max(b.y)).min(a.z.max(b.z));
                if end < -0.001 || end < start - soft * 5. {
                    continue;
                }
                if p.kind == 2 {
                    let q = local + dir * ((start + end) * 0.5);
                    let radius = ((q.x / h.x) * (q.x / h.x) + (q.z / h.z) * (q.z / h.z)).sqrt();
                    let edge = (radius - 1.) * h.x.min(h.z);
                    smooth(-soft, soft, edge.max((start - end) * 0.35))
                } else {
                    let projection = local.cross(dir);
                    let sep = (projection.x.abs() - h.y * dir.z.abs() - h.z * dir.y.abs())
                        .max(projection.y.abs() - h.z * dir.x.abs() - h.x * dir.z.abs())
                        .max(projection.z.abs() - h.x * dir.y.abs() - h.y * dir.x.abs());
                    smooth(-soft, soft, sep)
                }
            };
            mask = mask.min(amount);
            if mask <= 0.005 {
                break;
            }
        }
        mask
    }
    // Local form factors are shared by the floor, furniture and movable actors.
    pub(super) fn contact(
        &self,
        parts: &[Primitive],
        id: usize,
        at: V,
        normal: V,
        fast: bool,
    ) -> f32 {
        if fast && normal.y < 0.4 {
            return 1.;
        }
        let mut occ: f32 = 0.;
        let mut second: f32 = 0.;
        for &key in &self.close.cells[slot(at.x, at.z)] {
            let j = key as usize;
            if id == j {
                continue;
            }
            let m = &self.caster[j];
            let r = m.bounding_radius;
            if m.top < at.y - 0.10 || m.bottom > at.y + 0.33 || r < 0.009 {
                continue;
            }
            let p = &parts[j];
            let delta = p.center - at;
            if delta.dot(delta) > (r + 0.3) * (r + 0.3) {
                continue;
            }
            let q = p.local(at + normal * 0.013);
            let h = p.half;
            let gap = if p.kind == 1 || p.kind == 3 {
                (v(q.x / h.x, q.y / h.y, q.z / h.z)
                    .dot(v(q.x / h.x, q.y / h.y, q.z / h.z))
                    .sqrt()
                    - 1.)
                    * h.x.min(h.z).min(h.y).max(0.015)
            } else if p.kind == 2 || p.kind == 5 {
                let foot = if p.kind == 5 { p.base_radius(q.y) } else { h.x };
                rounded2(len(q.x, q.z) - foot, q.y.abs() - h.y, 0.)
            } else {
                box3(q.x.abs() - h.x, q.y.abs() - h.y, q.z.abs() - h.z, 0.)
            };
            if gap > 0.245 {
                continue;
            }
            let span = (r * 0.54).clamp(0.025, 0.23);
            let d = gap.max(0.);
            let s = sat(1. - d / span);
            let alignment = sat((delta.dot(normal) / (r + 0.002) + 0.3) * 1.2);
            let weight = (0.315 * s * s + 0.22 * sat(1. - d / 0.024)) * (0.46 + 0.54 * alignment);
            second = second.max(occ.min(weight));
            occ = occ.max(weight);
        }
        (1. - occ - 0.34 * second).max(0.43)
    }
    pub(super) fn bounce(&self, p: V, n: V) -> V {
        let mut sum = V::default();
        for &(pos, col) in &self.lights {
            let d = pos - p;
            let l = d.dot(d);
            if l < 2.2 {
                let facing = sat(n.dot(d) / (l + 0.003).sqrt());
                sum = sum + col * (facing * 0.061 / (l + 0.105));
            }
        }
        sum
    }
}

#[cfg(test)]
mod pot_shadow_tests {
    use super::*;
    fn vessel(profile: [f32; 5]) -> Primitive {
        let mut s = [0.; 22];
        s[0] = 5.;
        s[2] = 0.4;
        s[4] = 1.;
        s[5] = 0.8;
        s[6] = 1.;
        s[12] = 1.;
        s[17..22].copy_from_slice(&profile);
        Primitive::from_slice(&s).unwrap()
    }
    fn dense(p: &Primitive, local: V, dir: V) -> f32 {
        let mut best = f32::INFINITY;
        let mut best_t = 0.;
        for i in 0..=2048 {
            let y = -p.half.y + 2. * p.half.y * (i as f32 / 2048.);
            let t = (y - local.y) / dir.y;
            if t < 0. || t > 20. {
                continue;
            }
            let x = local.x + dir.x * t;
            let z = local.z + dir.z * t;
            let gap = (x * x + z * z).sqrt() - p.base_radius(y);
            if gap < best {
                best = gap;
                best_t = t;
            }
        }
        if local.y >= -p.half.y && local.y <= p.half.y {
            let gap = (local.x * local.x + local.z * local.z).sqrt() - p.base_radius(local.y);
            if gap < best {
                best = gap;
                best_t = 0.;
            }
        }
        let soft = (0.0035 + 0.065 * best_t).min(0.08);
        0.04 + 0.96 * smooth(-soft, soft, best)
    }
    #[test]
    fn projected_profile_matches_dense_reference_and_changes_shape() {
        let a = vessel([0.15, 0.45, 0.22, 0.55, 0.03]);
        let b = vessel([0.15, 0.27, 0.22, 0.55, 0.03]);
        let mut differing = 0;
        let mut checked = 0;
        let la = Lighting::make(std::slice::from_ref(&a), 0);
        for pot in [&a, &b] {
            let lighting = Lighting::make(std::slice::from_ref(pot), 0);
            let m = &lighting.caster[0];
            for i in 0..61 {
                for j in 0..41 {
                    let pos = v(-0.15 + i as f32 * 0.02, 0.0016, -0.65 + j as f32 * 0.025);
                    let local = pot.local(pos);
                    let approx = pot_shadow(pot, m, local, m.local_sun, pos, lighting.sun, false);
                    let reference = dense(pot, local, m.local_sun);
                    assert!(
                        (approx - reference).abs() < 0.11,
                        "p={pos:?}, approx={approx}, reference={reference}"
                    );
                    if std::ptr::eq(pot, &a) && approx < 0.9 {
                        checked += 1;
                    }
                    if std::ptr::eq(pot, &b) {
                        let va = pot_shadow(
                            &a,
                            &la.caster[0],
                            a.local(pos),
                            la.caster[0].local_sun,
                            pos,
                            la.sun,
                            false,
                        );
                        if (va - approx).abs() > 0.1 {
                            differing += 1;
                        }
                    }
                }
            }
        }
        assert!(checked > 100 && differing > 20);
    }
    #[test]
    fn projected_profile_does_not_miss_clear_sdf_hits() {
        let pot = vessel([0.15, 0.45, 0.22, 0.55, 0.03]);
        let light = Lighting::make(std::slice::from_ref(&pot), 0);
        let m = &light.caster[0];
        let mut hits = 0;
        let mut missed = 0;
        for i in 0..81 {
            for j in 0..61 {
                let pos = v(-0.3 + i as f32 * 0.02, 0.0016, -0.7 + j as f32 * 0.02);
                if pot.trace_unit(pos, light.sun, 20., 0.0001, false).is_some() {
                    hits += 1;
                    let amount =
                        pot_shadow(&pot, m, pot.local(pos), m.local_sun, pos, light.sun, false);
                    if amount > 0.99 {
                        missed += 1;
                    }
                }
            }
        }
        assert!(hits > 200);
        assert!(missed * 200 < hits, "missed={missed}, hits={hits}");
    }
}
