//! CPU triangle overlay for the places RGBA / forward-depth / owner buffer.
use super::View;
use crate::math::*;
use std::slice;

// On WebAssembly, reject ranges outside linear memory before creating slices.
#[inline]
pub(super) fn valid_range(ptr: usize, bytes: usize) -> bool {
    if ptr == 0 || ptr % 4 != 0 {
        return false;
    }
    #[cfg(target_arch = "wasm32")]
    {
        ptr.checked_add(bytes)
            .is_some_and(|end| end <= core::arch::wasm32::memory_size::<0>() * 65536)
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = bytes;
        true
    }
}

#[derive(Clone, Copy, Default)]
struct Vertex {
    p: V, // camera coordinates, positive Z forward
    n: V, // world-space normal
    u: f32,
    v: f32,
}
impl Vertex {
    #[inline]
    fn lerp(a: Self, b: Self, t: f32) -> Self {
        Self {
            p: a.p + (b.p - a.p) * t,
            n: a.n + (b.n - a.n) * t,
            u: a.u + (b.u - a.u) * t,
            v: a.v + (b.v - a.v) * t,
        }
    }
}
#[derive(Clone, Copy, Default)]
struct Projected {
    x: f32,
    y: f32,
    iz: f32,
    u: f32,
    v: f32,
    n: V,
}
#[inline]
fn project(p: Vertex, cam: &View) -> Projected {
    let iz = 1. / p.p.z;
    Projected {
        x: cam.w as f32 * 0.5 + p.p.x * cam.f * iz,
        y: cam.h as f32 * 0.5 - p.p.y * cam.f * iz,
        iz,
        u: p.u * iz,
        v: p.v * iz,
        n: p.n * iz,
    }
}
#[inline]
fn edge(a: Projected, b: Projected, x: f32, y: f32) -> f32 {
    (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)
}

/// Bilinear, clamped sampling in glTF's top-left UV convention. Returns RGBA.
#[inline]
fn sample(tex: &[u32], tw: usize, th: usize, u: f32, v: f32) -> (V, f32) {
    let x = sat(u) * (tw - 1) as f32;
    let y = sat(v) * (th - 1) as f32;
    let i = x as usize;
    let j = y as usize;
    let x1 = (i + 1).min(tw - 1);
    let y1 = (j + 1).min(th - 1);
    let a = x - i as f32;
    let b = y - j as f32;
    let read = |x: usize, y: usize| {
        let p = tex[y * tw + x];
        (v3(p), ((p >> 24) & 255) as f32 / 255.)
    };
    let (c00, a00) = read(i, j);
    let (c10, a10) = read(x1, j);
    let (c01, a01) = read(i, y1);
    let (c11, a11) = read(x1, y1);
    (
        mix(mix(c00, c10, a), mix(c01, c11, a), b),
        (a00 * (1. - a) + a10 * a) * (1. - b) + (a01 * (1. - a) + a11 * a) * b,
    )
}
#[inline]
fn v3(p: u32) -> V {
    v(
        (p & 255) as f32,
        ((p >> 8) & 255) as f32,
        ((p >> 16) & 255) as f32,
    ) * (1. / 255.)
}

#[derive(Clone, Copy)]
struct Surface<'a> {
    arm: &'a [u32],
    relief: &'a [u32],
    shadows: &'a [f32],
    environment: &'a [u32],
    sw: usize,
    sh: usize,
    metal: f32,
    rough: f32,
    tint: V,
    contact: f32,
    legacy: bool,
}
impl Default for Surface<'_> {
    fn default() -> Self {
        Self {
            arm: &[],
            relief: &[],
            shadows: &[],
            environment: &[],
            sw: 0,
            sh: 0,
            metal: 1.,
            rough: 1.,
            tint: splat(1.),
            contact: 0.,
            legacy: false,
        }
    }
}
#[inline(always)]
fn fourth(x: f32) -> f32 {
    sq(sq(x))
}
impl Frame<'_> {
    #[inline]
    fn finish(&self, uv: (f32, f32), orig: V, mut n: V, ray: V, world: V, tan: V, bitan: V) -> V {
        let (u, vv) = uv;
        let sf = self.surface;
        if sf.legacy {
            if self.cam.debug {
                return n * 0.5 + splat(0.5);
            }
            let hemi = 0.64 + 0.13 * sat(n.y * 0.5 + 0.5);
            let direct = 0.32 * sat(n.dot(self.sun));
            return orig * (hemi + direct);
        }
        let albedo = orig * sf.tint;
        if !sf.relief.is_empty() && !self.cam.fast && tan.dot(tan) > 1e-8 {
            let t = (tan - n * n.dot(tan)).unit();
            let cross = n.cross(t);
            let b = if bitan.dot(cross) < 0. { -cross } else { cross };
            let local = sample(sf.relief, self.tw, self.th, u, vv).0 * 2. - splat(1.);
            n = (t * local.x + b * local.y + n * local.z.max(0.035)).unit();
        }
        if self.cam.debug {
            return n * 0.5 + splat(0.5);
        }
        let arm = if sf.arm.is_empty() {
            v(1., 0.62, 0.)
        } else if self.cam.fast {
            v3(sf.arm[((self.th - 1) as f32 * vv) as usize * self.tw
                + ((self.tw - 1) as f32 * u) as usize])
        } else {
            sample(sf.arm, self.tw, self.th, u, vv).0
        };
        let rough = (arm.y * sf.rough).clamp(0.08, 1.);
        let metal = sat(arm.z * sf.metal);
        let gloss = 1. - rough;
        let reflected = ray.reflect(n);
        let facing = sat(-n.dot(ray));
        let f = fourth(1. - facing);
        let up = sat(n.y * 0.5 + 0.5);
        let sun = self.sun;
        let lit = sat(n.dot(sun));
        let direct = if sf.shadows.is_empty() || lit < 0.001 {
            1.
        } else {
            1. - 0.86
                * super::shade::shade(
                    sf.shadows,
                    world,
                    sun / sun.y,
                    0.003 + 0.005 * (1. - lit),
                    self.cam.fast,
                )
        };
        let (ambient, key) = match self.cam.palette {
            1 => (v(0.69, 0.67, 0.635), v(1., 0.95, 0.88)),
            2 => (v(0.664, 0.614, 0.633), v(1., 0.724, 0.43)),
            _ => (v(0.622, 0.664, 0.718), v(1., 0.938, 0.824)),
        };
        let rim = mix(v(0.731, 0.652, 0.57), v(1., 1., 1.), up) * f;
        let diffuse = ambient * mix(v(0.881, 0.756, 0.658), v(1.162, 1.166, 1.16), up)
            + key * (0.606 * lit.sqrt() * direct)
            + splat(0.137 * sat(0.85 * n.z + 0.25 * n.x + 0.14));
        let horizon = smooth(-0.18, 0.46, reflected.y);
        let env = if sf.environment.is_empty() || self.cam.fast {
            mix(v(0.3, 0.215, 0.165), v(0.917, 0.952, 1.), horizon)
        } else {
            let x = frac(
                self.cam.angle + super::finish::angular(reflected.x, -reflected.z) * 0.15915494,
            );
            let y = 0.5
                - super::finish::angular(reflected.y, len(reflected.x, reflected.z)) * 0.31830989;
            let sky = sample(sf.environment, sf.sw, sf.sh, x, y).0;
            let blurry = mix(v(0.42, 0.34, 0.26), v(0.81, 0.845, 0.9), horizon);
            mix(
                blurry,
                mix(v(0.33, 0.256, 0.20), sky, smooth(-0.38, 0.05, reflected.y)),
                0.92 - 0.7 * rough,
            )
        };
        let nrd = sat(reflected.dot(sun));
        let lobe = fourth(nrd);
        let medium = fourth(lobe);
        let sharp = fourth(medium);
        let glint =
            ((0.35 * rough) * lobe + 0.42 * medium + gloss * (sharp + fourth(sharp))) * direct;
        let dielectric = albedo * diffuse
            + env * (0.011 + 0.06 * gloss + 0.155 * f) * gloss
            + key * (glint * (0.029 + 0.37 * gloss * gloss))
            + rim * (0.026 + 0.043 * gloss);
        let conductor = albedo
            * (diffuse * 0.35 + env * (1.18 - rough * 0.25) + key * (0.64 * glint))
            + rim * 0.12;
        let ground = 1. - 0.26 * (1. - smooth(0., 0.045, world.y - sf.contact));
        let out = mix(dielectric, conductor, metal) * (ground * (0.34 + 0.66 * arm.x));
        let shoulder = |a: f32| {
            if a > 0.86 {
                0.86 + 0.14 * (a - 0.86) / (0.14 + a - 0.86)
            } else {
                a
            }
        };
        v(shoulder(out.x), shoulder(out.y), shoulder(out.z))
    }
}

struct Frame<'a> {
    surface: Surface<'a>,
    colors: &'a mut [u32],
    depths: &'a mut [u16],
    owners: &'a mut [u16],
    tex: &'a [u32],
    tw: usize,
    th: usize,
    cam: View,
    owner: u16,
    sun: V,
}
impl Frame<'_> {
    fn triangle(&mut self, a: Vertex, b: Vertex, c: Vertex) {
        let from_eye = |p: V| self.cam.right * p.x + self.cam.up * p.y + self.cam.forward * p.z;
        let e1 = from_eye(b.p - a.p);
        let e2 = from_eye(c.p - a.p);
        let du = b.u - a.u;
        let dv = b.v - a.v;
        let eu = c.u - a.u;
        let ev = c.v - a.v;
        let det = du * ev - dv * eu;
        let handed = if det.abs() < 1e-11 { 0. } else { det.signum() };
        let tangent = ((e1 * ev - e2 * dv) * handed).unit();
        let bitangent = ((e2 * du - e1 * eu) * handed).unit();
        let a = project(a, &self.cam);
        let b = project(b, &self.cam);
        let c = project(c, &self.cam);
        let area = edge(a, b, c.x, c.y);
        if !area.is_finite() || area.abs() < 1e-10 {
            return;
        }
        let minx = a.x.min(b.x).min(c.x).floor().max(0.) as usize;
        let maxx = a.x.max(b.x).max(c.x).ceil().min(self.cam.w as f32) as usize;
        let miny = a.y.min(b.y).min(c.y).floor().max(0.) as usize;
        let maxy = a.y.max(b.y).max(c.y).ceil().min(self.cam.h as f32) as usize;
        if minx >= maxx || miny >= maxy {
            return;
        }
        let inv = 1. / area;
        for y in miny..maxy {
            let py = y as f32 + 0.5;
            for x in minx..maxx {
                let px = x as f32 + 0.5;
                let wa = edge(b, c, px, py) * inv;
                let wb = edge(c, a, px, py) * inv;
                let wc = 1. - wa - wb;
                if wa < 0. || wb < 0. || wc < 0. {
                    continue;
                }
                let iz = wa * a.iz + wb * b.iz + wc * c.iz;
                if iz <= 0. || !iz.is_finite() {
                    continue;
                }
                let z = 1. / iz;
                let mm = (z * 1000. + 0.5).clamp(1., 65535.) as u16;
                let pos = y * self.cam.w + x;
                if self.depths[pos] != 0 && mm >= self.depths[pos] {
                    continue;
                }
                let u = (wa * a.u + wb * b.u + wc * c.u) * z;
                let v = (wa * a.v + wb * b.v + wc * c.v) * z;
                let wrap = |s: f32| {
                    if !(-0.0005..=1.0005).contains(&s) {
                        frac(s)
                    } else {
                        sat(s)
                    }
                };
                let (u, v) = (wrap(u), wrap(v));
                let (albedo, alpha) = sample(self.tex, self.tw, self.th, u, v);
                // glTF cutout surfaces do not occlude through transparent texels.
                if alpha < 0.5 {
                    continue;
                }
                let mut normal = (a.n * wa + b.n * wb + c.n * wc).unit();
                // Render both windings; thin fabric is visible from either side.
                let ray = self.cam.base(y) + self.cam.right * (x as f32 / self.cam.f);
                if normal.dot(ray) > 0. {
                    normal = -normal;
                }
                let color = self.finish(
                    (u, v),
                    albedo,
                    normal,
                    ray.unit(),
                    self.cam.eye + ray * z,
                    tangent,
                    bitangent,
                );
                let vignette = if self.cam.studio {
                    1.
                } else {
                    1. - 0.14 * (ray.dot(ray).sqrt() - 1.).min(0.8)
                };
                self.colors[pos] = (color * (vignette * self.cam.exposure)).pack();
                self.depths[pos] = mm;
                self.owners[pos] = self.owner;
            }
        }
    }
}

/// Overlay triangles onto the full frame: RGBA u32, forward-depth mm u16,
/// owner u16, each `width*height` elements. Texture alpha below 0.5 is cut out.
/// Caller owns valid, correctly aligned allocations for all pointers. Buffers
/// must not overlap and must remain valid for the duration of the call.
#[no_mangle]
pub unsafe extern "C" fn places_mesh(
    out: *mut u32,
    cfg: *const f32,
    vertices: *const f32,
    count: usize,
    indices: *const u32,
    n: usize,
    tex: *const u32,
    tw: usize,
    th: usize,
    arm: *const u32,
    relief: *const u32,
    shadow: *const f32,
    sky: *const u32,
    sw: usize,
    sh: usize,
    factors: *const f32,
) -> u32 {
    if out.is_null()
        || cfg.is_null()
        || vertices.is_null()
        || indices.is_null()
        || tex.is_null()
        || (out as usize) % 4 != 0
        || (cfg as usize) % 4 != 0
        || (vertices as usize) % 4 != 0
        || (indices as usize) % 4 != 0
        || (tex as usize) % 4 != 0
        || count == 0
        || count > 1_000_000
        || n == 0
        || n > 3_000_000
        || n % 3 != 0
        || sw > 4096
        || sh > 4096
        || (!sky.is_null() && (sw == 0 || sh == 0))
        || tw == 0
        || th == 0
        || tw > 4096
        || th > 4096
        || tw * th > 8_388_608
    {
        return 0;
    }
    if !valid_range(cfg as usize, 19 * 4)
        || !valid_range(vertices as usize, count * 8 * 4)
        || !valid_range(indices as usize, n * 4)
        || !valid_range(tex as usize, tw * th * 4)
        || (!arm.is_null() && !valid_range(arm as usize, tw * th * 4))
        || (!relief.is_null() && !valid_range(relief as usize, tw * th * 4))
        || (!shadow.is_null() && !valid_range(shadow as usize, super::shade::CELLS * 4))
        || (!sky.is_null() && !valid_range(sky as usize, sw * sh * 4))
        || (!factors.is_null() && !valid_range(factors as usize, 9 * 4))
    {
        return 0;
    }
    let cfg = slice::from_raw_parts(cfg, 19);
    let Some(cam) = View::parse(&cfg[..14]) else {
        return 0;
    };
    if !valid_range(out as usize, cam.w * cam.h * 8) {
        return 0;
    }
    if !cfg[14..19].iter().all(|x| x.is_finite())
        || cfg[18].fract() != 0.
        || !(1. ..=4095.).contains(&cfg[18])
    {
        return 0;
    }
    let verts = slice::from_raw_parts(vertices, count * 8);
    let indices = slice::from_raw_parts(indices, n);
    if verts.iter().any(|x| !x.is_finite() || x.abs() > 1_000_000.)
        || indices.iter().any(|i| *i as usize >= count)
    {
        return 0;
    }
    let tex = slice::from_raw_parts(tex, tw * th);
    let (s, c) = cfg[17].sin_cos();
    let f = if factors.is_null() {
        &[1., 1., 1., 1., 1., 0., 0., 0., 1.][..]
    } else {
        slice::from_raw_parts(factors, 9)
    };
    if !f.iter().all(|v| v.is_finite()) {
        return 0;
    }
    if !(0. ..=1.).contains(&f[0])
        || !(0. ..=1.).contains(&f[1])
        || f[2..5].iter().any(|v| !(0. ..=1.).contains(v))
    {
        return 0;
    }
    let (sp, cp) = f[5].sin_cos();
    let rotate = |p: V| {
        let x = c * p.x + s * p.z;
        let z = -s * p.x + c * p.z;
        v(x, p.y * cp - z * sp, p.y * sp + z * cp)
    };
    let center = v(0., f[6], 0.);
    let scale = f[8];
    if !(0.0001..=100.).contains(&scale) {
        return 0;
    }
    let origin = v(cfg[14], cfg[15], cfg[16]);
    let mut transformed = Vec::with_capacity(count);
    for q in verts.chunks_exact(8) {
        let p = cam.camera(origin + (rotate(v(q[0], q[1], q[2]) - center) + center) * scale);
        let n = rotate(v(q[3], q[4], q[5]));
        if ![p.x, p.y, p.z, n.x, n.y, n.z].iter().all(|x| x.is_finite()) {
            return 0;
        }
        transformed.push(Vertex {
            p,
            n,
            u: q[6],
            v: q[7],
        });
    }
    let pixels = cam.w * cam.h;
    let colors = slice::from_raw_parts_mut(out, pixels);
    let depths = slice::from_raw_parts_mut(out.add(pixels) as *mut u16, pixels);
    let owners = slice::from_raw_parts_mut((out.add(pixels) as *mut u16).add(pixels), pixels);
    let sun = super::light::Lighting::direction(cam.palette);
    let texture = |ptr: *const u32| {
        if ptr.is_null() {
            &[][..]
        } else {
            slice::from_raw_parts(ptr, tw * th)
        }
    };
    let surface = Surface {
        arm: texture(arm),
        relief: texture(relief),
        shadows: if shadow.is_null() {
            &[]
        } else {
            slice::from_raw_parts(shadow, super::shade::CELLS)
        },
        environment: if sky.is_null() {
            &[]
        } else {
            slice::from_raw_parts(sky, sw * sh)
        },
        sw,
        sh,
        metal: f[0],
        rough: f[1],
        tint: v(f[2], f[3], f[4]),
        contact: f[7],
        legacy: factors.is_null(),
    };
    let mut frame = Frame {
        surface,
        colors,
        depths,
        owners,
        tex,
        tw,
        th,
        cam,
        owner: cfg[18] as u16,
        sun,
    };
    // Clip against positive camera Z before dividing by depth. This protects
    // triangles crossing the eye while retaining geometry in front of it.
    let near = 0.00001;
    for tri in indices.chunks_exact(3) {
        let source = [
            transformed[tri[0] as usize],
            transformed[tri[1] as usize],
            transformed[tri[2] as usize],
        ];
        let mut clipped = [Vertex::default(); 4];
        let mut len = 0;
        let mut a = source[2];
        for b in source {
            let ia = a.p.z >= near;
            let ib = b.p.z >= near;
            if ia != ib {
                clipped[len] = Vertex::lerp(a, b, (near - a.p.z) / (b.p.z - a.p.z));
                clipped[len].p.z = near;
                len += 1;
            }
            if ib {
                clipped[len] = b;
                len += 1;
            }
            a = b;
        }
        if len >= 3 {
            frame.triangle(clipped[0], clipped[1], clipped[2]);
        }
        if len == 4 {
            frame.triangle(clipped[0], clipped[2], clipped[3]);
        }
    }
    1
}

#[cfg(test)]
mod tests {
    use super::*;
    fn config() -> [f32; 19] {
        [
            31., 31., 0., 0., 0., 0., 0., 60., 0., 0., 0., 1., 0., 1., 0., 0., 0., 0., 37.,
        ]
    }
    fn vertices() -> Vec<f32> {
        vec![
            -1., -1., -2., 0., 0., 1., 0., 1., 1., -1., -2., 0., 0., 1., 1., 1., 0., 1., -2., 0.,
            0., 1., 0.5, 0.,
        ]
    }
    fn render(
        out: &mut [u32],
        cfg: &[f32],
        verts: &[f32],
        indices: &[u32],
        tex: &[u32],
        w: usize,
        h: usize,
    ) -> u32 {
        unsafe {
            places_mesh(
                out.as_mut_ptr(),
                cfg.as_ptr(),
                verts.as_ptr(),
                verts.len() / 8,
                indices.as_ptr(),
                indices.len(),
                tex.as_ptr(),
                w,
                h,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                0,
                0,
                std::ptr::null(),
            )
        }
    }
    #[test]
    fn depth_owner_and_two_sided_occlusion() {
        let count = 31 * 31;
        let cfg = config();
        let verts = vertices();
        let tex = [0xffa09080];
        let mut out = vec![0; 2 * count];
        assert_eq!(render(&mut out, &cfg, &verts, &[0, 1, 2], &tex, 1, 1), 1);
        let z = unsafe { slice::from_raw_parts(out.as_ptr().add(count) as *const u16, count) };
        let ids = unsafe {
            slice::from_raw_parts((out.as_ptr().add(count) as *const u16).add(count), count)
        };
        assert_eq!(z[15 * 31 + 15], 2000);
        assert_eq!(ids[15 * 31 + 15], 37);
        let old = out.clone();
        let mut farther = verts.clone();
        for v in farther.chunks_exact_mut(8) {
            v[2] = -3.;
        }
        assert_eq!(render(&mut out, &cfg, &farther, &[2, 1, 0], &tex, 1, 1), 1);
        assert_eq!(out, old);
        let mut nearer = verts.clone();
        for v in nearer.chunks_exact_mut(8) {
            v[2] = -1.;
        }
        let mut other = cfg;
        other[18] = 38.;
        assert_eq!(render(&mut out, &other, &nearer, &[2, 1, 0], &tex, 1, 1), 1);
        let z = unsafe { slice::from_raw_parts(out.as_ptr().add(count) as *const u16, count) };
        let ids = unsafe {
            slice::from_raw_parts((out.as_ptr().add(count) as *const u16).add(count), count)
        };
        assert_eq!(z[15 * 31 + 15], 1000);
        assert_eq!(ids[15 * 31 + 15], 38);
    }
    #[test]
    fn clip_near_plane_and_cutout_texture() {
        let count = 31 * 31;
        let mut out = vec![0; 2 * count];
        let cfg = config();
        let mut verts = vertices();
        verts[2] = 0.1;
        assert_eq!(
            render(&mut out, &cfg, &verts, &[0, 1, 2], &[0xffffffff], 1, 1),
            1
        );
        let ids = unsafe {
            slice::from_raw_parts((out.as_ptr().add(count) as *const u16).add(count), count)
        };
        assert!(ids.contains(&37));
        let mut clear = vec![0; 2 * count];
        assert_eq!(
            render(
                &mut clear,
                &cfg,
                &vertices(),
                &[0, 1, 2],
                &[0x00ffffff],
                1,
                1
            ),
            1
        );
        assert!(clear.iter().all(|p| *p == 0));
    }
    #[test]
    fn bilinear_uv_and_validation_before_writes() {
        let tex = [0xff0000ff, 0xff00ff00, 0xffff0000, 0xffffffff];
        let (c, a) = sample(&tex, 2, 2, 0.5, 0.5);
        assert!(
            (c.x - 0.5).abs() < 0.01
                && (c.y - 0.5).abs() < 0.01
                && (c.z - 0.5).abs() < 0.01
                && a == 1.
        );
        let mut out = vec![0xa5a5a5a5; 2 * 31 * 31];
        let initial = out.clone();
        assert_eq!(
            render(&mut out, &config(), &vertices(), &[0, 1, 3], &tex, 2, 2),
            0
        );
        assert_eq!(out, initial);
        let mut cfg = config();
        cfg[18] = 0.;
        assert_eq!(
            render(&mut out, &cfg, &vertices(), &[0, 1, 2], &tex, 2, 2),
            0
        );
        assert_eq!(out, initial);
    }
    #[test]
    fn correct_perspective_depth_and_uv() {
        let cfg = config();
        let cam = View::parse(&cfg[..14]).unwrap();
        let mut colors = vec![0; 31 * 31];
        let mut depths = vec![0; 31 * 31];
        let mut owners = vec![0; 31 * 31];
        let tex = [0xff000000, 0xff0000ff];
        let mut frame = Frame {
            surface: Surface::default(),
            colors: &mut colors,
            depths: &mut depths,
            owners: &mut owners,
            tex: &tex,
            tw: 2,
            th: 1,
            cam,
            owner: 1,
            sun: v(0., 0., 1.),
        };
        // Screen-space vertices (5,5),(26,5),(15.5,26) with Z 1,2,4.
        let make = |x: f32, y: f32, z: f32, u: f32| Vertex {
            p: v((x - 15.5) * z / cam.f, (15.5 - y) * z / cam.f, z),
            n: v(0., 0., 1.),
            u,
            v: 0.,
        };
        frame.triangle(
            make(5., 5., 1., 0.),
            make(26., 5., 2., 1.),
            make(15.5, 26., 4., 1.),
        );
        // Pixel centre (15.5, 15.5): barycentric weights (0.25,0.25,0.5).
        // 1/z = .25 + .125 + .125 = .5; u = (.125+.125)/.5 = .5.
        assert!((depths[15 * 31 + 15] as i32 - 2000).abs() <= 1);
        // Independent evaluation of the material at UV=(0.5,0), with the
        // known normal, central ray, sun, default factors and studio exposure.
        let n = v(0., 0., 1.);
        let ray = v(0., 0., -1.);
        let up = 0.5;
        let lit = 1.0f32;
        let ambient = v(0.622, 0.664, 0.718);
        let key = v(1., 0.938, 0.824);
        let diffuse = ambient * mix(v(0.881, 0.756, 0.658), v(1.162, 1.166, 1.16), up)
            + key * (0.606 * lit.sqrt())
            + splat(0.137 * sat(0.85 * n.z + 0.25 * n.x + 0.14));
        let gloss = 0.38f32;
        let env = mix(
            v(0.3, 0.215, 0.165),
            v(0.917, 0.952, 1.),
            smooth(-0.18, 0.46, ray.reflect(n).y),
        );
        let glint = (0.35 * 0.62) + 0.42 + gloss * 2.;
        let raw = (v(0.5, 0., 0.) * diffuse
            + env * (0.011 + 0.06 * gloss) * gloss
            + key * (glint * (0.029 + 0.37 * gloss * gloss)))
            * 0.74;
        let shoulder = |x: f32| {
            if x > 0.86 {
                0.86 + 0.14 * (x - 0.86) / (0.14 + x - 0.86)
            } else {
                x
            }
        };
        let expected = v(shoulder(raw.x), shoulder(raw.y), shoulder(raw.z)).pack();
        assert_eq!(colors[15 * 31 + 15], expected);
    }
}
