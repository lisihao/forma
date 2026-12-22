//! Reuse of a stationary view. A changed profile can affect a pixel through a
//! direct ray, its shadow, or local contact. Evaluate all three conservatively
//! using the displayed depth, before tracing only affected spans.
use super::{light::Lighting, Footprint, Primitive, Space, View};
use crate::math::*;
use std::slice;
struct Envelope {
    x: f32,
    z: f32,
    low: f32,
    high: f32,
    radius: f32,
    reach: f32,
    shear: V,
    a: f32,
    b: f32,
    c: f32,
    d: f32,
}
impl Envelope {
    fn new(p: &Primitive, sun: V) -> Self {
        let radius = p.half.x.max(p.half.z);
        let shear = sun / sun.y;
        let low = p.center.y - p.half.y;
        let high = p.center.y + p.half.y;
        // The closest-point soft shadow is bounded by 0.08m. Add 0.01 for
        // the normal offset, mm-quantized forward depth and floating point.
        let halo = radius + 0.09;
        let x = p.center.x;
        let z = p.center.z;
        let (u, v) = (x - low * shear.x, x - high * shear.x);
        let (m, n) = (z - low * shear.z, z - high * shear.z);
        let span = (p.half.dot(p.half).sqrt() * 0.54).clamp(0.025, 0.23);
        Self {
            x,
            z,
            radius,
            low,
            high,
            reach: span + 0.021,
            shear,
            a: u.min(v) - halo,
            b: u.max(v) + halo,
            c: m.min(n) - halo,
            d: m.max(n) + halo,
        }
    }
    #[inline(always)]
    fn touches(&self, q: V) -> bool {
        if q.y > self.high + 0.11 {
            return false;
        }
        let dx = q.x - self.x;
        let dz = q.z - self.z;
        if q.y >= self.low - self.reach && dx * dx + dz * dz <= sq(self.radius + self.reach) {
            return true;
        }
        let u = q.x - q.y * self.shear.x;
        let v = q.z - q.y * self.shear.z;
        q.y <= self.high + 0.01 && u >= self.a && u <= self.b && v >= self.c && v <= self.d
    }
}
fn damage(cam: &View, old: &Primitive, new: &Primitive, depth: &[u16], out: &mut [u16]) -> bool {
    if !cam.fast
        || cam.w > 4 * cam.h
        || cam.f < cam.h as f32 * 0.5
        || [old, new].iter().any(|p| {
            p.kind != 5
                || p.material == 11
                || p.axis[1].x != 0.
                || p.axis[1].z != 0.
                || p.axis[1].y != 1.
                || p.half.x.max(p.half.y).max(p.half.z) > 2.
                || p.center.dot(p.center) > 1000.
        })
    {
        return false;
    }
    let sun = Lighting::direction(cam.palette);
    let a = Envelope::new(old, sun);
    let b = Envelope::new(new, sun);
    let hulls = [Footprint::make(cam, old, 0), Footprint::make(cam, new, 0)];
    let step = cam.right / cam.f;
    for y in 0..cam.h {
        let mut left = cam.w;
        let mut right = 0;
        for hull in hulls.iter().flatten() {
            if y < hull.top || y >= hull.bottom {
                continue;
            }
            let (l, r) = hull.span(y as f32 + 0.5, cam.w);
            if l < r {
                left = left.min(l);
                right = right.max(r)
            }
        }
        if !cam.debug {
            let row = &depth[y * cam.w..(y + 1) * cam.w];
            let base = cam.base(y);
            let affected = |x: usize| {
                let mm = row[x];
                if mm == 0 {
                    return false;
                }
                if mm == 65535 || mm <= 1 {
                    return true;
                }
                let world = cam.eye + (base + step * (x as f32)) * (mm as f32 * 0.001);
                a.touches(world) || b.touches(world)
            };
            let direct_left = left;
            let direct_right = right;
            for x in 0..direct_left {
                if affected(x) {
                    left = x;
                    right = right.max(x + 1);
                    break;
                }
            }
            for x in (direct_right.max(left)..cam.w).rev() {
                if affected(x) {
                    right = x + 1;
                    break;
                }
            }
        }
        if left >= right {
            left = 0;
            right = 0
        }
        out[2 * y] = left as u16;
        out[2 * y + 1] = right as u16;
    }
    true
}
/// Caller provides the two packed records of the ONLY changed primitive,
/// and guarantees a matching camera, owner table, texture set and depth image.
#[no_mangle]
pub unsafe extern "C" fn places_damage(
    cfg: *const f32,
    delta: *const f32,
    depth: *const u16,
    spans: *mut u16,
) -> u32 {
    if cfg.is_null() || delta.is_null() || depth.is_null() || spans.is_null() {
        return 0;
    }
    let Some(c) = View::parse(slice::from_raw_parts(cfg, 14)) else {
        return 0;
    };
    let Some(old) = Primitive::from_slice(slice::from_raw_parts(delta, 22)) else {
        return 0;
    };
    let Some(new) = Primitive::from_slice(slice::from_raw_parts(delta.add(22), 22)) else {
        return 0;
    };
    damage(
        &c,
        &old,
        &new,
        slice::from_raw_parts(depth, c.w * c.h),
        slice::from_raw_parts_mut(spans, c.h * 2),
    ) as u32
}
#[no_mangle]
pub unsafe extern "C" fn places_clip(handle: *mut Space, ptr: *const u16, count: usize) -> u32 {
    if handle.is_null() || ptr.is_null() {
        return 0;
    }
    let s = &mut *handle;
    let Some(c) = s.view else { return 0 };
    if count != 2 * c.h {
        return 0;
    }
    let a = slice::from_raw_parts(ptr, count);
    if a.chunks_exact(2)
        .any(|p| p[0] > p[1] || p[1] as usize > c.w)
    {
        return 0;
    }
    s.spans.clear();
    s.spans
        .extend(a.chunks_exact(2).map(|p| (p[0] as usize, p[1] as usize)));
    1
}
