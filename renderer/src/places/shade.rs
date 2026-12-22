//! Directional shadow map for loose meshes. The coordinates on the y=0 worktop
//! also parameterize all points above it along the same ray to the key light.
//! A cached map is independent of the viewer. Only a changed pose/light rebuilds it.
use super::{light::Lighting, mesh::valid_range, View};
use crate::math::*;
use std::slice;
pub(super) const SIDE: usize = 768;
pub(super) const CELLS: usize = SIDE * SIDE;
const SCALE: f32 = SIDE as f32 / 3.4;
#[inline(always)]
fn project(p: V, slope: V) -> V {
    v(
        (p.x - (p.y - 0.8) * slope.x) * SCALE + SIDE as f32 * 0.5,
        p.y,
        (p.z - (p.y - 0.8) * slope.z) * SCALE + SIDE as f32 * 0.5,
    )
}
#[inline(always)]
fn edge(a: V, b: V, x: f32, z: f32) -> f32 {
    (b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x)
}
fn draw(map: &mut [f32], a: V, b: V, c: V) {
    let area = edge(a, b, c.x, c.z);
    if area.abs() < 1e-7 {
        return;
    }
    let x0 = a.x.min(b.x).min(c.x).floor().max(0.) as usize;
    let x1 = (a.x.max(b.x).max(c.x).ceil() as usize).min(SIDE);
    let z0 = a.z.min(b.z).min(c.z).floor().max(0.) as usize;
    let z1 = (a.z.max(b.z).max(c.z).ceil() as usize).min(SIDE);
    let inv = 1. / area;
    for iz in z0..z1 {
        for ix in x0..x1 {
            let x = ix as f32 + 0.5;
            let z = iz as f32 + 0.5;
            let u = edge(b, c, x, z) * inv;
            let w = edge(c, a, x, z) * inv;
            let t = 1. - u - w;
            if u >= -0.00001 && w >= -0.00001 && t >= -0.00001 {
                let h = u * a.y + w * b.y + t * c.y;
                let cell = &mut map[iz * SIDE + ix];
                *cell = cell.max(h);
            }
        }
    }
}
/// The JS bridge owns an aligned SIDE² map, 19 camera floats and the stated
/// numbers of interleaved vertices and indices, with disjoint allocations.
#[no_mangle]
pub unsafe extern "C" fn places_cast(
    map: *mut f32,
    cfg: *const f32,
    verts: *const f32,
    n: usize,
    idx: *const u32,
    m: usize,
    factors: *const f32,
) -> u32 {
    if map.is_null()
        || cfg.is_null()
        || verts.is_null()
        || idx.is_null()
        || (map as usize) % 4 != 0
        || (cfg as usize) % 4 != 0
        || (verts as usize) % 4 != 0
        || (idx as usize) % 4 != 0
        || (!factors.is_null() && (factors as usize) % 4 != 0)
        || n == 0
        || n > 1_000_000
        || m == 0
        || m > 3_000_000
        || m % 3 != 0
    {
        return 0;
    }
    if !valid_range(map as usize, CELLS * 4)
        || !valid_range(cfg as usize, 19 * 4)
        || !valid_range(verts as usize, n * 8 * 4)
        || !valid_range(idx as usize, m * 4)
        || (!factors.is_null() && !valid_range(factors as usize, 9 * 4))
    {
        return 0;
    }
    let cfg = slice::from_raw_parts(cfg, 19);
    let Some(cam) = View::parse(&cfg[..14]) else {
        return 0;
    };
    if !cfg[14..18].iter().all(|x| x.is_finite()) {
        return 0;
    }
    let indices = slice::from_raw_parts(idx, m);
    if indices.iter().any(|&i| i as usize >= n) {
        return 0;
    }
    let map = slice::from_raw_parts_mut(map, CELLS);
    let f = if factors.is_null() {
        &[1., 1., 1., 1., 1., 0., 0., 0., 1.][..]
    } else {
        slice::from_raw_parts(factors, 9)
    };
    if !f.iter().all(|v| v.is_finite()) || !(0.0001..=100.).contains(&f[8]) {
        return 0;
    }
    let (s, c) = cfg[17].sin_cos();
    let (sp, cp) = f[5].sin_cos();
    let offset = v(cfg[14], cfg[15], cfg[16]);
    let sun = Lighting::direction(cam.palette);
    let slope = sun / sun.y;
    let mut pts = Vec::with_capacity(n);
    for q in slice::from_raw_parts(verts, n * 8).chunks_exact(8) {
        if !q[..3].iter().all(|x| x.is_finite() && x.abs() < 1000.) {
            return 0;
        }
        let x = q[0] * c + q[2] * s;
        let z = -q[0] * s + q[2] * c;
        let y = q[1] - f[6];
        pts.push(project(
            offset + v(x, y * cp - z * sp + f[6], y * sp + z * cp) * f[8],
            slope,
        ));
    }
    for t in indices.chunks_exact(3) {
        draw(
            map,
            pts[t[0] as usize],
            pts[t[1] as usize],
            pts[t[2] as usize],
        )
    }
    1
}

#[inline(always)]
pub(super) fn shade(map: &[f32], p: V, slope: V, bias: f32, fast: bool) -> f32 {
    let q = project(p, slope);
    if q.x < 7. || q.z < 7. || q.x >= SIDE as f32 - 7. || q.z >= SIDE as f32 - 7. {
        return 0.;
    }
    let x = q.x as usize;
    let z = q.z as usize;
    let h = map[z * SIDE + x];
    let limit = q.y + bias;
    if fast {
        return (h > limit) as u8 as f32;
    }
    let r = (1. + (h - q.y).max(0.) * 11.).min(4.);
    let step = (r * 0.67).round().max(1.) as usize;
    let mut occ = 0.;
    let mut taps = 0.;
    for j in [z - step, z, z + step] {
        for i in [x - step, x, x + step] {
            let dx = i as f32 + 0.5 - q.x;
            let dz = j as f32 + 0.5 - q.z;
            let w = (1. - 0.26 * (dx * dx + dz * dz) / sq(step as f32)).max(0.);
            occ += w * ((map[j * SIDE + i] > limit) as u8 as f32);
            taps += w;
        }
    }
    occ / taps.max(0.1)
}

/// Composite on the nearest analytic surface using *forward* millimetre depth.
#[no_mangle]
pub unsafe extern "C" fn places_ground(out: *mut u32, cfg: *const f32, map: *const f32) -> u32 {
    if out.is_null()
        || cfg.is_null()
        || map.is_null()
        || (out as usize) % 4 != 0
        || (cfg as usize) % 4 != 0
        || (map as usize) % 4 != 0
    {
        return 0;
    }
    if !valid_range(cfg as usize, 14 * 4) || !valid_range(map as usize, CELLS * 4) {
        return 0;
    }
    let Some(cam) = View::parse(slice::from_raw_parts(cfg, 14)) else {
        return 0;
    };
    let n = cam.w * cam.h;
    if !valid_range(out as usize, n * 8) {
        return 0;
    }
    let colors = slice::from_raw_parts_mut(out, n);
    let depth = slice::from_raw_parts(out.add(n) as *const u16, n);
    let map = slice::from_raw_parts(map, CELLS);
    let sun = Lighting::direction(cam.palette);
    let slope = sun / sun.y;
    let strength = [0.39, 0.30, 0.43][cam.palette];
    for y in 0..cam.h {
        let base = cam.base(y);
        for x in 0..cam.w {
            let i = y * cam.w + x;
            // Mixed scenes use the otherwise opaque alpha byte to transport direct
            // visibility without a new buffer. Restore it even on an unlit surface.
            let exposure = if cam.receiver_mask {
                let direct = colors[i] >> 24;
                colors[i] |= 0xff000000;
                if direct == 0 {
                    continue;
                }
                direct as f32 / 255.
            } else {
                1.
            };
            if depth[i] == 0 {
                continue;
            }
            let pos = cam.eye + (base + cam.right * (x as f32 / cam.f)) * (depth[i] as f32 * 0.001);
            let t = shade(map, pos, slope, 0.0018, cam.fast) * strength * exposure;
            if t > 0. {
                let c = colors[i];
                let v = v(
                    (c & 255) as f32,
                    ((c >> 8) & 255) as f32,
                    ((c >> 16) & 255) as f32,
                ) / 255.;
                colors[i] = (v * (splat(1.) - v3(t))).pack();
            }
        }
    }
    1
}
#[inline]
fn v3(t: f32) -> V {
    v(t * 1.09, t * 0.98, t * 0.85)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_shadow_has_an_outline_and_respects_elevation() {
        let mut map = vec![f32::NEG_INFINITY; CELLS];
        let sun = Lighting::direction(0);
        let slope = sun / sun.y;
        let p = |x, z| project(v(x, 0.18, z), slope);
        draw(&mut map, p(-0.09, -0.08), p(0.09, -0.08), p(0., 0.085));
        let target = v(0., 0.18, 0.) - slope * 0.18;
        assert!(shade(&map, target, slope, 0.002, false) > 0.96);
        assert_eq!(shade(&map, v(0., 0.18, 0.), slope, 0.002, false), 0.);
        assert_eq!(
            shade(&map, target + v(0.2, 0., 0.), slope, 0.002, false),
            0.
        );
    }
    #[test]
    fn elevated_supports_share_world_projection_and_ignore_below_occluder() {
        let mut map = vec![f32::NEG_INFINITY; CELLS];
        let sun = Lighting::direction(0);
        let slope = sun / sun.y;
        let caster = |x, z| project(v(x, 1.2, z), slope);
        draw(
            &mut map,
            caster(-0.08, -0.08),
            caster(0.08, -0.08),
            caster(0., 0.08),
        );
        for height in [0.8, 1.0, 1.19] {
            let p = v(0., 1.2, 0.) - slope * (1.2 - height);
            assert!(
                shade(&map, p, slope, 0.001, false) > 0.95,
                "height {height}"
            );
        }
        assert_eq!(
            shade(&map, v(0., 1.21, 0.) + slope * 0.01, slope, 0.001, false),
            0.
        );
        assert_eq!(shade(&map, v(100., 0.8, 100.), slope, 0.001, false), 0.);
    }
    #[test]
    fn cast_applies_pitch_and_pivot_without_partial_writes_on_invalid_input() {
        let cfg = [
            31., 31., 0., 0., 0., 0., 0., 60., 0., 0., 0., 1., 0., 1., 0., 0.8, 0., 0., 1.,
        ];
        let verts = [
            -0.1, 0., 0., 0., 1., 0., 0., 0., 0.1, 0., 0., 0., 1., 0., 0., 0., 0., 0., 0.2, 0., 1.,
            0., 0., 0.,
        ];
        let indices = [0, 1, 2];
        let factors = [
            1.,
            1.,
            1.,
            1.,
            1.,
            -std::f32::consts::FRAC_PI_2,
            0.,
            0.8,
            1.,
        ];
        let mut map = vec![f32::NEG_INFINITY; CELLS];
        assert_eq!(
            unsafe {
                places_cast(
                    map.as_mut_ptr(),
                    cfg.as_ptr(),
                    verts.as_ptr(),
                    3,
                    indices.as_ptr(),
                    3,
                    factors.as_ptr(),
                )
            },
            1
        );
        assert!(map.iter().any(|x| *x > 0.9));
        let before = map.clone();
        let bad = [0, 1, 3];
        assert_eq!(
            unsafe {
                places_cast(
                    map.as_mut_ptr(),
                    cfg.as_ptr(),
                    verts.as_ptr(),
                    3,
                    bad.as_ptr(),
                    3,
                    factors.as_ptr(),
                )
            },
            0
        );
        assert_eq!(map, before);
    }

    #[test]
    fn mesh_shadows_skip_backfaces_and_respect_analytic_occlusion() {
        let mut room = super::super::Space::default();
        let mut wall = [0.; 22];
        wall[4..7].copy_from_slice(&[2., 2., 0.1]);
        wall[10] = 0xcccccc as f32;
        wall[12] = 1.;
        assert!(room.set(&wall));
        let mut cfg = [15., 15., 0., 0., 1.25, 0., 0., 52., 0., 0., 2., 1., 0., 2.];
        let mut rgba = vec![0; 225];
        let mut depth = vec![0; 225];
        let mut ids = vec![0; 225];
        let render = |r: &mut super::super::Space,
                      c: &[f32],
                      pixels: &mut [u32],
                      d: &mut [u16],
                      owners: &mut [u16]| {
            assert!(r.prepare(c));
            r.band(0, 15, pixels, d, owners);
            assert_eq!(owners[112], 1);
            pixels[112] >> 24
        };
        // A west-facing facade under back light receives indirect light only.
        assert_eq!(render(&mut room, &cfg, &mut rgba, &mut depth, &mut ids), 0);
        cfg[10] = 0.;
        assert!(render(&mut room, &cfg, &mut rgba, &mut depth, &mut ids) > 240);
        // A shadow-only blocker between the sun and the wall leaves the wall visible.
        let mut occluder = wall;
        occluder[3] = 0.32;
        occluder[16] = 2.;
        occluder[12] = 2.;
        assert!(room.set(&[wall, occluder].concat()));
        assert!(render(&mut room, &cfg, &mut rgba, &mut depth, &mut ids) < 16);
        cfg[13] = 0.;
        assert_eq!(
            render(&mut room, &cfg, &mut rgba, &mut depth, &mut ids),
            255
        );
    }

    #[test]
    fn receiver_visibility_is_consumed_before_presenting_opaque_pixels() {
        let cfg = [3., 3., 0., 0.8, 1., 0., 0., 42., 0., 0., 0., 1., 0., 2.];
        let map = vec![10.; CELLS];
        let mut pixels = [0u32; 18];
        pixels[..9].fill(0xff909090);
        pixels[3] = 0x00909090;
        pixels[4] = 0x80909090;
        let depths =
            unsafe { slice::from_raw_parts_mut(pixels.as_mut_ptr().add(9) as *mut u16, 9) };
        depths.fill(1000);
        assert_eq!(
            unsafe { places_ground(pixels.as_mut_ptr(), cfg.as_ptr(), map.as_ptr()) },
            1
        );
        assert_eq!(pixels[3], 0xff909090);
        assert!(pixels[3] > pixels[4] && pixels[4] > pixels[5]);
        assert!(pixels[..9].iter().all(|v| v >> 24 == 255));
    }

    #[test]
    fn ground_composite_shadows_elevated_analytic_receivers() {
        let cfg = [31., 31., 0., 2., 1., 0., -0.7, 60., 0., 0., 0., 1., 0., 1.];
        let cam = View::parse(&cfg).unwrap();
        let sun = Lighting::direction(0);
        let slope = sun / sun.y;
        let ray = cam.base(15) + cam.right * (15. / cam.f);
        let distance = (0.8 - cam.eye.y) / ray.y;
        let target = cam.eye + ray * distance;
        let caster = target + slope * 0.2;
        let mut map = vec![f32::NEG_INFINITY; CELLS];
        let point = |x, z| project(caster + v(x, 0., z), slope);
        draw(
            &mut map,
            point(-0.1, -0.1),
            point(0.1, -0.1),
            point(0., 0.1),
        );
        let n = 31 * 31;
        let mut out = vec![0xffffffff; 2 * n];
        let depths = unsafe { slice::from_raw_parts_mut(out.as_mut_ptr().add(n) as *mut u16, n) };
        depths.fill(0);
        depths[15 * 31 + 15] = (distance * 1000.).round() as u16;
        assert_eq!(
            unsafe { places_ground(out.as_mut_ptr(), cfg.as_ptr(), map.as_ptr()) },
            1
        );
        assert_ne!(out[15 * 31 + 15], 0xffffffff);
        assert_eq!(out[0], 0xffffffff);
    }
}

// Per-object, view-independent contact masks. Each occupies 64 KiB plus six
// floats, and only geometry within 8 cm of the declared support contributes.
const CONTACT_SIDE: usize = 128;
const CONTACT_CELLS: usize = CONTACT_SIDE * CONTACT_SIDE;
const CONTACT_LEN: usize = CONTACT_CELLS + 6;
const CONTACT_RANGE: f32 = 0.08;

#[no_mangle]
pub unsafe extern "C" fn places_contact(
    out: *mut f32,
    cfg: *const f32,
    verts: *const f32,
    n: usize,
    idx: *const u32,
    m: usize,
    factors: *const f32,
) -> u32 {
    if n == 0
        || n > 1_000_000
        || m == 0
        || m > 3_000_000
        || m % 3 != 0
        || !valid_range(out as usize, CONTACT_LEN * 4)
        || !valid_range(cfg as usize, 19 * 4)
        || !valid_range(verts as usize, n * 8 * 4)
        || !valid_range(idx as usize, m * 4)
        || !valid_range(factors as usize, 9 * 4)
    {
        return 0;
    }
    let cfg = slice::from_raw_parts(cfg, 19);
    if View::parse(&cfg[..14]).is_none() || !cfg[14..18].iter().all(|v| v.is_finite()) {
        return 0;
    }
    let f = slice::from_raw_parts(factors, 9);
    if !f.iter().all(|v| v.is_finite()) || !(0.0001..=100.).contains(&f[8]) {
        return 0;
    }
    let indices = slice::from_raw_parts(idx, m);
    if indices.iter().any(|&i| i as usize >= n) {
        return 0;
    }
    let (s, c) = cfg[17].sin_cos();
    let (sp, cp) = f[5].sin_cos();
    let origin = v(cfg[14], cfg[15], cfg[16]);
    let mut points = Vec::with_capacity(n);
    let mut lo = v(f32::INFINITY, 0., f32::INFINITY);
    let mut hi = v(f32::NEG_INFINITY, 0., f32::NEG_INFINITY);
    for q in slice::from_raw_parts(verts, n * 8).chunks_exact(8) {
        if !q[..3].iter().all(|x| x.is_finite() && x.abs() < 1000.) {
            return 0;
        }
        let x = q[0] * c + q[2] * s;
        let z = -q[0] * s + q[2] * c;
        let y = q[1] - f[6];
        let p = origin + v(x, y * cp - z * sp + f[6], y * sp + z * cp) * f[8];
        if p.y <= f[7] + CONTACT_RANGE {
            lo.x = lo.x.min(p.x);
            lo.z = lo.z.min(p.z);
            hi.x = hi.x.max(p.x);
            hi.z = hi.z.max(p.z);
        }
        points.push(p);
    }
    let out = slice::from_raw_parts_mut(out, CONTACT_LEN);
    out.fill(0.);
    if !lo.x.is_finite() {
        return 1;
    }
    // Include intersected edges near the cutoff; using the whole footprint as
    // bounds prevents clipped triangles escaping the local mask.
    for p in &points {
        lo.x = lo.x.min(p.x);
        lo.z = lo.z.min(p.z);
        hi.x = hi.x.max(p.x);
        hi.z = hi.z.max(p.z);
    }
    let padding = 0.04;
    lo.x -= padding;
    lo.z -= padding;
    hi.x += padding;
    hi.z += padding;
    let dx = (hi.x - lo.x).max(0.001);
    let dz = (hi.z - lo.z).max(0.001);
    out[0] = lo.x;
    out[1] = lo.z;
    out[2] = dx;
    out[3] = dz;
    out[4] = f[7];
    out[5] = 1.;
    let grid = &mut out[6..];
    let to_grid = |p: V| {
        v(
            (p.x - lo.x) / dx * (CONTACT_SIDE - 1) as f32,
            p.y,
            (p.z - lo.z) / dz * (CONTACT_SIDE - 1) as f32,
        )
    };
    let mut mark = |p: V| {
        let x = (p.x.round() as isize).clamp(0, CONTACT_SIDE as isize - 1) as usize;
        let z = (p.z.round() as isize).clamp(0, CONTACT_SIDE as isize - 1) as usize;
        let weight = 1. - smooth(0.0, CONTACT_RANGE, (p.y - f[7]).max(0.));
        let at = &mut grid[z * CONTACT_SIDE + x];
        *at = at.max(weight);
    };
    // Rasterize a near-ground clipping of each triangle. Sampling its projected
    // edges also preserves near-vertical feet, whose projected area is zero.
    for tri in indices.chunks_exact(3) {
        let source = [
            points[tri[0] as usize],
            points[tri[1] as usize],
            points[tri[2] as usize],
        ];
        let mut poly = [V::default(); 4];
        let mut count = 0;
        let mut a = source[2];
        for b in source {
            let ia = a.y <= f[7] + CONTACT_RANGE;
            let ib = b.y <= f[7] + CONTACT_RANGE;
            if ia != ib {
                let t = (f[7] + CONTACT_RANGE - a.y) / (b.y - a.y);
                poly[count] = a + (b - a) * t;
                count += 1;
            }
            if ib {
                poly[count] = b;
                count += 1;
            }
            a = b;
        }
        if count < 2 {
            continue;
        }
        for k in 0..count {
            let a = to_grid(poly[k]);
            let b = to_grid(poly[(k + 1) % count]);
            let steps = (a.x - b.x).abs().max((a.z - b.z).abs()).ceil().max(1.) as usize;
            for j in 0..=steps {
                mark(a + (b - a) * (j as f32 / steps as f32));
            }
        }
        // For interiors use scanline barycentric interpolation.
        if count >= 3 {
            for k in 1..count - 1 {
                let a = to_grid(poly[0]);
                let b = to_grid(poly[k]);
                let c = to_grid(poly[k + 1]);
                let area = edge(a, b, c.x, c.z);
                if area.abs() < 1e-6 {
                    continue;
                }
                let x0 = a.x.min(b.x).min(c.x).floor().max(0.) as usize;
                let x1 = (a.x.max(b.x).max(c.x).ceil() as usize).min(CONTACT_SIDE - 1);
                let z0 = a.z.min(b.z).min(c.z).floor().max(0.) as usize;
                let z1 = (a.z.max(b.z).max(c.z).ceil() as usize).min(CONTACT_SIDE - 1);
                for z in z0..=z1 {
                    for x in x0..=x1 {
                        let u = edge(b, c, x as f32, z as f32) / area;
                        let v = edge(c, a, x as f32, z as f32) / area;
                        if u >= 0. && v >= 0. && u + v <= 1. {
                            mark(a * u + b * v + c * (1. - u - v));
                        }
                    }
                }
            }
        }
    }
    // Bounded separable box blur softens contact with a physical ~2 cm kernel.
    let rx = ((0.018 / dx * (CONTACT_SIDE - 1) as f32).ceil() as usize).clamp(1, 10);
    let rz = ((0.018 / dz * (CONTACT_SIDE - 1) as f32).ceil() as usize).clamp(1, 10);
    let mut temp = vec![0.; CONTACT_CELLS];
    for z in 0..CONTACT_SIDE {
        for x in 0..CONTACT_SIDE {
            let mut sum = 0.;
            for xx in x.saturating_sub(rx)..=(x + rx).min(CONTACT_SIDE - 1) {
                sum += grid[z * CONTACT_SIDE + xx];
            }
            temp[z * CONTACT_SIDE + x] = sum / (2 * rx + 1) as f32;
        }
    }
    for z in 0..CONTACT_SIDE {
        for x in 0..CONTACT_SIDE {
            let mut sum = 0.;
            for zz in z.saturating_sub(rz)..=(z + rz).min(CONTACT_SIDE - 1) {
                sum += temp[zz * CONTACT_SIDE + x];
            }
            grid[z * CONTACT_SIDE + x] = sum / (2 * rz + 1) as f32;
        }
    }
    1
}

/// Apply only the camera-projected contact rectangle to the existing analytic
/// receiver. The directional shadow pass remains unchanged.
#[no_mangle]
pub unsafe extern "C" fn places_contact_ground(
    out: *mut u32,
    cfg: *const f32,
    contact: *const f32,
) -> u32 {
    if !valid_range(cfg as usize, 14 * 4) || !valid_range(contact as usize, CONTACT_LEN * 4) {
        return 0;
    }
    let Some(cam) = View::parse(slice::from_raw_parts(cfg, 14)) else {
        return 0;
    };
    let n = cam.w * cam.h;
    if !valid_range(out as usize, n * 8) {
        return 0;
    }
    let map = slice::from_raw_parts(contact, CONTACT_LEN);
    if map[5] == 0. {
        return 1;
    }
    if !map[..6].iter().all(|v| v.is_finite()) || map[2] <= 0. || map[3] <= 0. {
        return 0;
    }
    let mut left = cam.w as f32;
    let mut right = 0f32;
    let mut top = cam.h as f32;
    let mut bottom = 0f32;
    // Clip the support rectangle in camera space before projecting. A box
    // behind the viewer costs nothing; a near-plane crossing stays bounded by
    // the visible clipped polygon rather than defaulting to the full frame.
    let corners = [
        cam.camera(v(map[0], map[4], map[1])),
        cam.camera(v(map[0] + map[2], map[4], map[1])),
        cam.camera(v(map[0] + map[2], map[4], map[1] + map[3])),
        cam.camera(v(map[0], map[4], map[1] + map[3])),
    ];
    let mut clipped = [V::default(); 8];
    let mut count = 0;
    let mut a = corners[3];
    for b in corners {
        let ia = a.z >= 0.01;
        let ib = b.z >= 0.01;
        if ia != ib {
            clipped[count] = a + (b - a) * ((0.01 - a.z) / (b.z - a.z));
            count += 1;
        }
        if ib {
            clipped[count] = b;
            count += 1;
        }
        a = b;
    }
    if count == 0 {
        return 1;
    }
    for q in &clipped[..count] {
        let px = cam.w as f32 * 0.5 + q.x * cam.f / q.z;
        let py = cam.h as f32 * 0.5 - q.y * cam.f / q.z;
        left = left.min(px);
        right = right.max(px);
        top = top.min(py);
        bottom = bottom.max(py);
    }
    let x0 = left.floor().max(0.) as usize;
    let x1 = (right.ceil().max(0.) as usize).min(cam.w);
    let y0 = top.floor().max(0.) as usize;
    let y1 = (bottom.ceil().max(0.) as usize).min(cam.h);
    let colors = slice::from_raw_parts_mut(out, n);
    let depth = slice::from_raw_parts(out.add(n) as *const u16, n);
    for y in y0..y1 {
        let base = cam.base(y);
        for x in x0..x1 {
            let i = y * cam.w + x;
            if depth[i] == 0 {
                continue;
            }
            let p = cam.eye + (base + cam.right * (x as f32 / cam.f)) * (depth[i] as f32 * 0.001);
            if (p.y - map[4]).abs() > 0.012 {
                continue;
            }
            let u = (p.x - map[0]) / map[2] * (CONTACT_SIDE - 1) as f32;
            let vv = (p.z - map[1]) / map[3] * (CONTACT_SIDE - 1) as f32;
            if u < 0.
                || vv < 0.
                || u >= (CONTACT_SIDE - 1) as f32
                || vv >= (CONTACT_SIDE - 1) as f32
            {
                continue;
            }
            let ix = u as usize;
            let iz = vv as usize;
            let a = u - ix as f32;
            let b = vv - iz as f32;
            let sample = |x: usize, z: usize| map[6 + z * CONTACT_SIDE + x];
            let t = ((sample(ix, iz) * (1. - a) + sample(ix + 1, iz) * a) * (1. - b)
                + (sample(ix, iz + 1) * (1. - a) + sample(ix + 1, iz + 1) * a) * b)
                * 0.7;
            if t > 0.001 {
                let c = colors[i];
                let rgb = v3(t);
                let color = v(
                    (c & 255) as f32,
                    ((c >> 8) & 255) as f32,
                    ((c >> 16) & 255) as f32,
                ) / 255.;
                colors[i] = (color * (splat(1.) - rgb)).pack();
            }
        }
    }
    1
}

#[cfg(test)]
mod contact_tests {
    use super::*;
    fn cfg() -> [f32; 19] {
        [
            31., 31., 0., 2., 1., 0., -0.7, 60., 0., 0., 0., 1., 0., 1., 0., 0.8, 0., 0., 1.,
        ]
    }
    fn factors() -> [f32; 9] {
        [1., 1., 1., 1., 1., 0., 0., 0.8, 1.]
    }
    fn feet() -> Vec<f32> {
        let mut verts = Vec::new();
        for x in [-0.12, 0.12] {
            for (dx, z) in [
                (-0.025, -0.025),
                (0.025, -0.025),
                (0.025, 0.025),
                (-0.025, 0.025),
            ] {
                verts.extend_from_slice(&[x + dx, 0., z, 0., 1., 0., 0., 0.]);
            }
        }
        verts
    }
    fn build(height: f32) -> Vec<f32> {
        let mut c = cfg();
        c[15] = height;
        let verts = feet();
        let idx = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];
        let mut map = vec![0.; CONTACT_LEN];
        assert_eq!(
            unsafe {
                places_contact(
                    map.as_mut_ptr(),
                    c.as_ptr(),
                    verts.as_ptr(),
                    8,
                    idx.as_ptr(),
                    idx.len(),
                    factors().as_ptr(),
                )
            },
            1
        );
        map
    }
    fn value(map: &[f32], x: f32, z: f32) -> f32 {
        let ix = ((x - map[0]) / map[2] * (CONTACT_SIDE - 1) as f32).round() as usize;
        let iz = ((z - map[1]) / map[3] * (CONTACT_SIDE - 1) as f32).round() as usize;
        map[6 + iz * CONTACT_SIDE + ix]
    }
    #[test]
    fn two_feet_preserve_gap_and_fade_when_lifted() {
        let ground = build(0.8);
        let lifted = build(0.84);
        let away = build(0.89);
        assert!(value(&ground, -0.12, 0.) > 0.8);
        assert!(value(&ground, 0.12, 0.) > 0.8);
        assert!(value(&ground, 0., 0.) < 0.02);
        assert!(
            value(&lifted, -0.12, 0.) > 0.2
                && value(&lifted, -0.12, 0.) < value(&ground, -0.12, 0.)
        );
        assert_eq!(away[5], 0.);
    }
    #[test]
    fn contact_composite_checks_receiver_height_and_bounds() {
        let mut map = build(0.8);
        let c = cfg();
        let cam = View::parse(&c[..14]).unwrap();
        let ray = cam.base(15) + cam.right * (15. / cam.f);
        let distance = (0.8 - cam.eye.y) / ray.y;
        let target = cam.eye + ray * distance;
        // Shift map so the centre ray passes under one of the two feet.
        map[0] += target.x + 0.12;
        map[1] += target.z;
        let n = 31 * 31;
        let mut out = vec![0xffffffff; 2 * n];
        let depths = unsafe { slice::from_raw_parts_mut(out.as_mut_ptr().add(n) as *mut u16, n) };
        depths.fill(0);
        depths[15 * 31 + 15] = (distance * 1000.).round() as u16;
        assert_eq!(
            unsafe { places_contact_ground(out.as_mut_ptr(), c.as_ptr(), map.as_ptr()) },
            1
        );
        assert_ne!(out[15 * 31 + 15], 0xffffffff);
        assert_eq!(out[0], 0xffffffff);
        map[4] += 0.05;
        out[15 * 31 + 15] = 0xffffffff;
        assert_eq!(
            unsafe { places_contact_ground(out.as_mut_ptr(), c.as_ptr(), map.as_ptr()) },
            1
        );
        assert_eq!(out[15 * 31 + 15], 0xffffffff);
    }
}
