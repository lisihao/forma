//! A calibrated photographic room and editable metre-scale SDF assemblies.
//! The same camera and geometry are used for visibility, picking and floor distances.
//! First cull against projected bounds, then trace only the pieces touching a scanline.
mod solid;
mod surface;
use crate::math::*;
use solid::{Piece, STRIDE};

const HEADER: usize = 30;
const MAX_PARTS: usize = 220;
const MAX_ROUTE: usize = 512;
// Format -2 appends the original photograph's yaw and aspect after the path.
// Legacy -1 callers keep using the viewer yaw and the decoded image size.
const SOURCE_LENS: usize = 2;
const MAX_PARAMS: usize = HEADER + MAX_PARTS * STRIDE + MAX_ROUTE * 2 + SOURCE_LENS;

// Header slots 24 and 25 are route-point and piece counts. Pieces precede
// route x/z pairs, so part indices remain independent of the route length.
fn layout(q: &[f32]) -> Option<(usize, &[f32])> {
    if q.len() < HEADER || q.len() > MAX_PARAMS {
        return None;
    }
    let count = |v: f32, max: usize| -> Option<usize> {
        if !v.is_finite() || v < 0. || v.fract() != 0. || v > max as f32 {
            None
        } else {
            Some(v as usize)
        }
    };
    let points = count(q[24], MAX_ROUTE)?;
    let pieces = count(q[25], MAX_PARTS)?;
    let end = HEADER + pieces * STRIDE;
    let stop = end + points * 2;
    if q[2] == -2. {
        if q.len() != stop + SOURCE_LENS
            || !q[stop].is_finite()
            || !(0.01..=100.).contains(&q[stop + 1])
        {
            return None;
        }
    } else if q.len() != stop {
        return None;
    }
    let route = &q[end..stop];
    if route.iter().any(|v| !v.is_finite() || v.abs() > 1_000_000.) {
        return None;
    }
    Some((end, route))
}
#[derive(Clone, Copy)]
struct Segment {
    x: f32,
    z: f32,
    dx: f32,
    dz: f32,
    inv: f32,
    len: f32,
    along: f32,
}
impl Segment {
    fn new(a: &[f32], b: &[f32], along: f32) -> Self {
        let (dx, dz) = (b[0] - a[0], b[1] - a[1]);
        let square = dx * dx + dz * dz;
        Self {
            x: a[0],
            z: a[1],
            dx,
            dz,
            inv: 1. / square.max(0.000001),
            len: square.sqrt(),
            along,
        }
    }
    #[inline(always)]
    fn distance(&self, p: V) -> (f32, f32) {
        let t = sat(((p.x - self.x) * self.dx + (p.z - self.z) * self.dz) * self.inv);
        (
            len(p.x - self.x - t * self.dx, p.z - self.z - t * self.dz),
            self.along + t * self.len,
        )
    }
}
enum Route {
    Empty,
    Point(f32, f32),
    Straight(Segment),
    Polyline(Vec<Segment>),
}
impl Route {
    fn new(points: &[f32]) -> Self {
        match points.len() {
            0 => Self::Empty,
            2 => Self::Point(points[0], points[1]),
            4 => Self::Straight(Segment::new(&points[..2], &points[2..4], 0.)),
            _ => {
                let mut segments = Vec::with_capacity(points.len() / 2 - 1);
                let mut along = 0.;
                for pair in points.windows(4).step_by(2) {
                    let segment = Segment::new(&pair[..2], &pair[2..], along);
                    along += segment.len;
                    segments.push(segment);
                }
                Self::Polyline(segments)
            }
        }
    }
    #[inline(always)]
    fn distance(&self, p: V, clearance: f32) -> (f32, f32) {
        let (d, along) = match self {
            Self::Empty => return (1_000_000., 0.),
            Self::Point(x, z) => (len(p.x - x, p.z - z), 0.),
            Self::Straight(segment) => segment.distance(p),
            Self::Polyline(segments) => {
                let mut best = (f32::INFINITY, 0.);
                for segment in segments {
                    let candidate = segment.distance(p);
                    if candidate.0 < best.0 {
                        best = candidate;
                    }
                }
                best
            }
        };
        (d - clearance * 0.5, along)
    }
}
pub struct Interior {
    w: usize,
    h: usize,
    pixels: Vec<u32>,
}
impl Interior {
    #[inline(always)]
    fn texel(&self, x: usize, y: usize) -> V {
        let c = self.pixels[y * self.w + x];
        v(
            (c & 255) as f32,
            ((c >> 8) & 255) as f32,
            ((c >> 16) & 255) as f32,
        ) * (1. / 255.)
    }
    #[inline(always)]
    fn sample(&self, u: f32, t: f32, fast: bool) -> V {
        let x = (u * self.w as f32 - 0.5).clamp(0., (self.w - 1) as f32);
        let y = (t * self.h as f32 - 0.5).clamp(0., (self.h - 1) as f32);
        let i = x as usize;
        let j = y as usize;
        if fast {
            return self.texel(i, j);
        }
        let a = (i + 1).min(self.w - 1);
        let b = (j + 1).min(self.h - 1);
        let s = x - i as f32;
        mix(
            mix(self.texel(i, j), self.texel(a, j), s),
            mix(self.texel(i, b), self.texel(a, b), s),
            y - j as f32,
        )
    }
}
#[derive(Clone, Copy)]
struct Camera {
    eye: V,
    origin_x: f32,
    origin_y: f32,
    focal: f32,
    right: V,
    up: V,
    forward: V,
    top: bool,
}
impl Camera {
    fn new(q: &[f32]) -> Self {
        let (s, c) = if q[8] == 2. {
            q[23].sin_cos()
        } else {
            (0., 1.)
        };
        let (sy, cy) = if q[8] == 0. {
            q[23].sin_cos()
        } else {
            (0., 1.)
        };
        Self {
            eye: v(q[3], q[4], q[5]),
            origin_x: q[6] * q[0],
            origin_y: q[7] * q[1],
            focal: q[9] * q[0],
            right: v(cy, 0., sy),
            up: v(-s * sy, c, s * cy),
            forward: v(-sy * c, -s, cy * c),
            top: q[8] == 1.,
        }
    }
    #[inline(always)]
    fn ray(&self, x: f32, y: f32) -> (V, V) {
        let r = (x - self.origin_x) / self.focal;
        let u = (self.origin_y - y) / self.focal;
        if self.top {
            (self.eye + v(r, 0., u), v(0., -1., 0.))
        } else {
            (self.eye, self.forward + self.up * u + self.right * r)
        }
    }
    #[inline(always)]
    fn project(&self, p: V) -> (f32, f32) {
        let d = p - self.eye;
        if self.top {
            (
                self.origin_x + self.focal * d.x,
                self.origin_y - self.focal * d.z,
            )
        } else {
            let s = self.focal / d.dot(self.forward).max(0.001);
            (
                self.origin_x + d.dot(self.right) * s,
                self.origin_y - d.dot(self.up) * s,
            )
        }
    }
    fn interval(&self, a: &Piece) -> (i32, i32, i32, i32) {
        let mut x0 = f32::MAX;
        let mut y0 = f32::MAX;
        let mut x1 = f32::MIN;
        let mut y1 = f32::MIN;
        for i in 0..8 {
            let j = |k| if i & k == 0 { -1. } else { 1. };
            let p = a.pos + a.world(a.half * v(j(1), j(2), j(4)));
            if !self.top && (p - self.eye).dot(self.forward) < 0.001 {
                return (-4096, -4096, 4096, 4096);
            }
            let (x, y) = self.project(p);
            x0 = x0.min(x);
            x1 = x1.max(x);
            y0 = y0.min(y);
            y1 = y1.max(y);
        }
        (x0 as i32 - 2, y0 as i32 - 2, x1 as i32 + 2, y1 as i32 + 2)
    }
}

struct View {
    cam: Camera,
    room_w: f32,
    room_d: f32,
    src: V,
    source_forward: V,
    source_right: V,
    px: f32,
    py: f32,
    f: f32,
    ratio: f32,
    studio: bool,
    fast: bool,
    debug: bool,
    exp: f32,
    sun: V,
    route: Route,
    clearance: f32,
    guides: i32,
    route_opacity: f32,
    rug: bool,
}
impl View {
    fn decode(q: &[f32], image: &Interior, route: &[f32]) -> Self {
        let side = if q[14] < 0. { 1. } else { -1. };
        let cam = Camera::new(q);
        let (source_forward, source_right, ratio) = if q[2] == -2. {
            let (sy, cy) = q[q.len() - 2].sin_cos();
            (v(-sy, 0., cy), v(cy, 0., sy), q[q.len() - 1])
        } else {
            (cam.forward, cam.right, image.w as f32 / image.h as f32)
        };
        Self {
            cam,
            source_forward,
            source_right,
            room_w: q[15],
            room_d: q[16],
            src: v(q[17], q[18], q[19]),
            px: q[20],
            py: q[21],
            f: q[22],
            ratio,
            studio: q[8] == 2.,
            fast: q[12] > 0.,
            debug: q[10] == 1.,
            exp: q[13].clamp(-1., 1.).exp2(),
            sun: v(0.81 * side, 0.73, -0.38).unit(),
            route: Route::new(route),
            clearance: q[26],
            guides: q[27] as i32,
            route_opacity: sat(q[28]),
            rug: q[29] > 0.,
        }
    }
    #[inline(always)]
    fn aisle_distance(&self, p: V) -> (f32, f32) {
        self.route.distance(p, self.clearance)
    }
    #[inline(always)]
    fn warning(&self, p: V, c: V) -> V {
        let (d, _) = self.aisle_distance(p);
        // Preserve the real upholstery outside the crossing. The contact stripe
        // and floor are two samples of the very same swept segment.
        let mask = if self.guides == 2 {
            0.065 + 0.55 * (1. - smooth(-0.032, 0.032, d))
        } else {
            0.46
        };
        let contour = if self.guides == 2 {
            1. - smooth(0.003, 0.011, d.abs())
        } else {
            0.
        };
        let l = c.dot(v(0.28, 0.57, 0.15));
        let tint = mix(
            c,
            v(0.535 + 0.74 * l, 0.015 + 0.15 * l, 0.012 + 0.085 * l),
            mask,
        );
        mix(tint, v(1., 0.29, 0.15), contour * 0.86)
    }
    #[inline(always)]
    fn floor_guide(&self, p: V, c: V, px: f32) -> V {
        if self.guides == 0 || p.z < 0. || p.z > self.room_d || p.x < 0. || p.x > self.room_w {
            return c;
        }
        let (d, along) = self.aisle_distance(p);
        if d > 0.024 {
            return c;
        }
        let aa = px.min(0.016);
        let warn = self.guides == 2;
        let ink = if warn {
            v(0.88, 0.125, 0.052)
        } else {
            v(0.065, 0.43, 0.33)
        };
        let mut col = mix(c, ink, if warn { 0.32 } else { 0.128 });
        let border = 1. - smooth(0.002, aa + 0.009, d.abs());
        let dash = if repeat(along, 0.23) < 0.031 {
            0.94
        } else {
            0.
        };
        if border > 0. {
            col = mix(
                col,
                if warn { ink } else { v(1., 0.991, 0.94) },
                border * dash,
            )
        }
        mix(
            c,
            col,
            self.route_opacity * (1. - smooth(0.012, 0.012 + aa, d)),
        )
    }
    #[inline(always)]
    fn background(&self, image: &Interior, ro: V, rd: V, shadows: &[&Piece]) -> (V, f32) {
        let floor_t = if rd.y < -0.00001 {
            -ro.y / rd.y
        } else {
            10000.
        };
        if self.cam.top {
            let p = ro + rd * floor_t;
            let bounds = rounded2(
                (p.x - self.room_w * 0.5).abs() - self.room_w * 0.5,
                (p.z - self.room_d * 0.5).abs() - self.room_d * 0.5,
                0.018,
            );
            if bounds > 0.068 {
                return (v(0.912, 0.909, 0.877), floor_t);
            }
            if bounds >= 0. {
                return (v(0.279, 0.307, 0.289), floor_t);
            }
            let rug = self.rug
                && p.x > self.room_w * 0.159
                && p.x < self.room_w * 0.859
                && p.z > self.room_d * 0.128
                && p.z < self.room_d * 0.878;
            let mut c = if rug {
                v(0.881, 0.834, 0.74)
            } else {
                let seed = grain((p.x + grain(p.z * 5., 5.) * 1.7) * 0.47, p.z * 5.);
                v(0.776, 0.664, 0.524)
                    * (1. + seed * 0.073 - sat(1. - repeat(p.z, 0.2).abs() * 232.) * 0.117)
            };
            c = c * (1. + grain(p.x * 580., p.z * 795.) * 0.032);
            // No painted grid under a measured footprint.
            return (
                self.floor_guide(
                    p,
                    c * surface::shadow(p, shadows, self.sun),
                    1. / self.cam.focal,
                ),
                floor_t,
            );
        }
        if self.studio {
            let base = v(0.955, 0.945, 0.921) * (0.96 + 0.04 * sat(0.46 - rd.y * 1.2));
            if floor_t < 60. {
                let p = ro + rd * floor_t;
                return (base * surface::shadow(p, shadows, self.sun), floor_t);
            }
            return (base, 10000.);
        }
        let back_t = if rd.z > 0.0001 {
            (self.room_d - ro.z) / rd.z
        } else {
            10000.
        };
        let side_t = if rd.x.abs() < 0.00001 {
            10000.
        } else {
            (if rd.x > 0. { self.room_w } else { 0. } - ro.x) / rd.x
        };
        let t = floor_t
            .min(if back_t > 0. { back_t } else { 10000. })
            .min(if side_t > 0. { side_t } else { 10000. });
        let p = ro + rd * t;
        let d = p - self.src;
        let f = self.f / d.dot(self.source_forward).max(0.0001);
        let u = self.px + f * d.dot(self.source_right);
        // The sample interior extends beyond the photo on ultrawide screens.
        // Mirror the margin instead of stretching the outermost texel.
        let u = if self.rug {
            1. - (1. - u.abs()).abs()
        } else {
            u
        };
        let g = self.py - f * d.y * self.ratio;
        if !self.rug && !self.debug && (!(0.0..=1.).contains(&u) || !(0.0..=1.).contains(&g)) {
            return (v(0.895, 0.899, 0.874), t);
        }
        let mut c = if self.debug {
            let a = if t == floor_t { p.x } else { p.y };
            let b = if t == back_t { p.x } else { p.z };
            let line = repeat(a, 0.25).abs().min(repeat(b, 0.25).abs()) < 0.005;
            if line {
                v(0.43, 0.58, 0.57)
            } else {
                v(0.788, 0.863, 0.84)
            }
        } else if self.rug && g > 1. && t == floor_t {
            // Material continuation for portrait screens. Tile only the unoccupied
            // oak at the foreground edge, with alternating plank offsets.
            let extension = g - 1.;
            let band = (extension / 0.109).floor();
            let y = 0.89 + repeat(extension, 0.218).abs();
            let x = (u + 0.09 * band + 0.33 * extension).clamp(0., 1.);
            image.sample(x, 0.89 + (1. - y) * 0.98, self.fast)
                * (1. - 0.165 * sat(1.55 * extension))
        } else if self.rug && g < 0. {
            let plaster = image.sample(u.clamp(0.16, 0.865), 0.002, self.fast);
            let wall =
                v(0.88, 0.808, 0.712) * (1.045 - u * 0.14 + grain(p.x * 614., p.y * 600.) * 0.018);
            mix(plaster, wall, smooth(0., 0.08, -g))
        } else {
            image.sample(u, g, self.fast)
        };
        if t == floor_t {
            c = self.floor_guide(
                p,
                c * surface::shadow(p, shadows, self.sun),
                t / self.cam.focal,
            );
        }
        (c, t)
    }
}

impl Interior {
    fn render(
        &self,
        out: &mut [u32],
        depth: &mut [u32],
        part: &mut [u8],
        q: &[f32],
        first: usize,
        until: usize,
    ) -> u32 {
        let w = q[0] as usize;
        let Some((end, route)) = layout(q) else {
            return 0;
        };
        let Some(parts) = q[HEADER..end]
            .chunks_exact(STRIDE)
            .map(Piece::decode)
            .collect::<Option<Vec<_>>>()
        else {
            return 0;
        };
        let f = View::decode(q, self, route);
        // q[11] deliberately disables broad-phase rejection for a paired
        // measurement. The tracer, shading and camera stay identical.
        let exhaustive = q[11] > 0.;
        let mut tested: u32 = 0;
        let shadows = parts.iter().filter(|a| a.ground).collect::<Vec<_>>();
        let mut intervals = vec![];
        for (idx, a) in parts.iter().enumerate() {
            let (x0, y0, x1, y1) = if exhaustive {
                (0, 0, w as i32 - 1, q[1] as i32 - 1)
            } else {
                f.cam.interval(a)
            };
            if x0 < w as i32 && x1 >= 0 && y0 < until as i32 && y1 >= first as i32 {
                intervals.push((x0, y0, x1, y1, idx));
            }
        }
        let mut active = Vec::with_capacity(intervals.len());
        for y in first..until {
            active.clear();
            for &(x0, y0, x1, y1, idx) in &intervals {
                if y0 <= y as i32 && y as i32 <= y1 {
                    tested += (x1.min(w as i32 - 1) - x0.max(0) + 1) as u32;
                    active.push((x0, x1, idx));
                }
            }
            for x in 0..w {
                let (ro, rd) = f.cam.ray(x as f32 + 0.5, y as f32 + 0.5);
                let mut z = 2000.;
                let mut hit = None;
                for &(left, right, idx) in &active {
                    if (x as i32) < left || (x as i32) > right {
                        continue;
                    }
                    let eps = if f.fast { 0.0016 } else { 0.00021 };
                    if let Some((t, p)) = parts[idx].trace(ro, rd, z, eps, f.fast) {
                        if t < z {
                            z = t;
                            hit = Some((idx, p));
                        }
                    }
                }
                let (color, owner) = if let Some((idx, q)) = hit {
                    let p = &parts[idx];
                    let px = if f.cam.top {
                        1. / f.cam.focal
                    } else {
                        z / f.cam.focal
                    };
                    let c = if f.debug {
                        (p.world(p.normal(q)) + splat(1.)) * 0.5
                    } else {
                        surface::shade(&parts, idx, q, rd, f.fast, px, f.sun, f.rug && !f.studio)
                    };
                    (
                        if p.alert && !f.debug && f.guides == 2 && !matches!(f.route, Route::Empty)
                        {
                            f.warning(p.pos + p.world(q), c)
                        } else {
                            c
                        },
                        p.owner,
                    )
                } else {
                    let (c, t) = f.background(self, ro, rd, &shadows);
                    z = t;
                    (c, 0)
                };
                let i = (y - first) * w + x;
                out[i] = ((color * f.exp).pack() & 0x00ffffff) | (owner << 24);
                depth[i] = (z * 1000. + 0.5) as u32;
                part[i] = hit.map_or(0, |(idx, _)| (idx + 1) as u8);
            }
        }
        // Zero is reserved for an invalid tile. 4096² × 225 pieces fits in u32.
        tested + 1
    }
}

#[no_mangle]
/// On success, take ownership of the exact w*h words returned by crate::reserve.
/// A rejected input stays owned by the caller. drop_interior releases the image.
pub unsafe extern "C" fn make_interior(img: *mut u32, w: usize, h: usize) -> *mut Interior {
    if img.is_null() || !(2..=3072).contains(&w) || !(2..=3072).contains(&h) || w * h > 3_500_000 {
        return std::ptr::null_mut();
    }
    Box::into_raw(Box::new(Interior {
        w,
        h,
        pixels: Box::from_raw(std::ptr::slice_from_raw_parts_mut(img, w * h)).into_vec(),
    }))
}
#[no_mangle]
pub unsafe extern "C" fn drop_interior(ptr: *mut Interior) {
    if !ptr.is_null() {
        drop(Box::from_raw(ptr))
    }
}
/// Render a tile into `out`: `n` RGBA u32, then `n` depth u32,
/// then `n` part u8, where `n = width * (until - first)`. Part is the
/// one-based index in the complete packed piece list; zero is background.
/// The caller must provide at least 9*n writable bytes.
#[no_mangle]
pub unsafe extern "C" fn draw_interior(
    ptr: *const Interior,
    out: *mut u32,
    params: *const f32,
    len: usize,
    first: usize,
    until: usize,
) -> u32 {
    if ptr.is_null() || out.is_null() || params.is_null() || !(HEADER..=MAX_PARAMS).contains(&len) {
        return 0;
    }
    let q = std::slice::from_raw_parts(params, len);
    let w = q[0] as usize;
    if layout(q).is_none()
        || !(2..=4096).contains(&w)
        || q[0].fract() != 0.
        || q[1].fract() != 0.
        || !(2.0..=4096.0).contains(&q[1])
        || until > q[1] as usize
        || until <= first
        || !q.iter().all(|x| x.is_finite() && x.abs() < 17_000_000.)
        || !(0.001..=100.).contains(&q[9])
        || !(0.000001..=1_000_000.).contains(&q[15])
        || !(0.000001..=1_000_000.).contains(&q[16])
        || !(0.0..=1_000_000.).contains(&q[26])
        || q[22] <= 0.
    {
        return 0;
    }
    let n = (until - first) * w;
    let dst = std::slice::from_raw_parts_mut(out, n);
    let depth = std::slice::from_raw_parts_mut(out.add(n) as *mut u32, n);
    let part = std::slice::from_raw_parts_mut((out.add(n) as *mut u8).add(4 * n), n);
    (*ptr).render(dst, depth, part, q, first, until)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Interior {
        Interior {
            w: 3,
            h: 2,
            pixels: vec![
                0xffbfcaca, 0xffcfcaca, 0xffdfcaca, 0xffadacb1, 0xffcebdb0, 0xffefcfb6,
            ],
        }
    }
    fn params() -> Vec<f32> {
        vec![
            92.,
            66.,
            -1.,
            2.5,
            1.46,
            -3.1,
            0.5,
            0.22,
            0.,
            0.85,
            0.,
            0.,
            0.,
            0.,
            1.,
            5.,
            3.4,
            2.5,
            1.46,
            -3.1,
            0.5,
            0.22,
            0.85,
            0.,
            2.,
            2.,
            0.85,
            1.,
            1.,
            0.,
            2.42,
            0.38,
            1.3,
            0.96,
            0.28,
            0.44,
            -0.31,
            0.,
            0.,
            0.053,
            0.025,
            1.,
            1.,
            0xba8355 as f32,
            1.,
            0.,
            0.,
            1.,
            2.47,
            0.83,
            1.62,
            0.76,
            0.18,
            0.12,
            -0.22,
            0.14,
            0.,
            0.052,
            0.03,
            2.,
            0.,
            0x529273 as f32,
            2.,
            0.,
            0.,
            0.,
            4.,
            0.,
            4.,
            3.4,
        ]
    }
    #[test]
    fn source_lens_is_fixed_while_viewer_orbits_the_same_wall_point() {
        let image = sample();
        let mut q = params();
        let point = v(2.22, 1.04, q[16]);
        let eye = v(2.5, 1.46, -3.1);
        let base = View::decode(&q, &image, &[]);
        let (expected, _) = base.background(&image, eye, point - eye, &[]);
        q[2] = -2.;
        q.extend([0., 1.5]);
        for yaw in [-0.49, 0.49] {
            q[23] = yaw;
            let shifted = v(2.5 + yaw, 1.34, -2.1);
            let orbit = View::decode(&q, &image, &[]);
            let (actual, _) = orbit.background(&image, shifted, point - shifted, &[]);
            assert!(
                (expected.x - actual.x).abs() < 0.0001 && (expected.z - actual.z).abs() < 0.0001,
                "the same wall point must retain its source texel"
            );
        }
        assert_eq!(layout(&q).unwrap().1.len(), 4);
        let old = q.len() - 1;
        q[old] = 0.;
        assert!(layout(&q).is_none());
        q.pop();
        assert!(layout(&q).is_none());
    }
    fn render_all(q: &[f32]) -> (u32, Vec<u32>, Vec<u32>) {
        let mut color = vec![0; 92 * 66];
        let mut depth = vec![0; 92 * 66];
        let mut part = vec![0; 92 * 66];
        let result = sample().render(&mut color, &mut depth, &mut part, q, 0, 66);
        (result, color, depth)
    }
    #[test]
    fn projected_bounds_match_full_intersections_at_oblique_and_top_views() {
        for (mode, angle) in [(0., 0.), (0., 0.57), (0., -0.34), (1., 0.), (2., 0.18)] {
            let mut q = params();
            q[8] = mode;
            q[23] = angle;
            if mode == 1. {
                q[5] = 1.7;
                q[7] = 0.5;
                q[9] = 0.185;
            }
            let (count, image, depth) = render_all(&q);
            assert!(count > 0);
            q[11] = 1.;
            let (full, other, dist) = render_all(&q);
            assert_eq!(full - 1, 92 * 66 * 2);
            assert!(count < full);
            assert_eq!(image, other);
            assert_eq!(depth, dist);
        }
    }
    #[test]
    fn selection_depth_and_aisle_warning_share_the_same_surface() {
        let mut q = params();
        let (_, full, dist) = render_all(&q);
        assert!(full.iter().any(|p| p >> 24 == 1));
        assert!(full.iter().any(|p| p >> 24 == 2));
        assert!(full.iter().any(|p| p >> 24 == 0));
        assert!(full
            .iter()
            .zip(&dist)
            .filter(|(p, _)| *p >> 24 == 1)
            .all(|(_, z)| *z > 3200 && *z < 5600));
        let route = HEADER + 2 * STRIDE;
        q[route] = 2.75;
        q[route + 2] = 2.75;
        q[27] = 2.;
        q[HEADER + 15] = 1.;
        let (_, warning, other) = render_all(&q);
        assert_eq!(dist, other);
        assert!(full
            .iter()
            .zip(&warning)
            .any(|(a, b)| a >> 24 == 1 && (a & 255) < (b & 255)));
        assert!(full.iter().zip(&warning).all(|(a, b)| a >> 24 == b >> 24));
    }
    #[test]
    fn image_transfer_has_one_owner_on_success_and_preserves_caller_on_error() {
        unsafe {
            let src = crate::reserve(24);
            assert!(make_interior(src, 1, 6).is_null());
            *src = 0x12345;
            let photo = make_interior(src, 3, 2);
            assert!(!photo.is_null());
            let stored = &(*photo).pixels;
            assert_eq!(stored.as_ptr(), src);
            assert_eq!(stored[0], 0x12345);
            drop_interior(photo);
        }
    }
    #[test]
    fn reject_invalid_assembly_data_before_writing_the_buffer() {
        let mut q = params();
        q[HEADER + 3] = -1.;
        let (count, image, depth) = render_all(&q);
        assert_eq!(count, 0);
        assert!(image.iter().all(|v| *v == 0));
        assert!(depth.iter().all(|v| *v == 0))
    }
    #[test]
    fn packed_part_index_tracks_nearest_piece_and_background() {
        let mut q = params();
        q[8] = 1.;
        q[5] = 1.7;
        q[7] = 0.5;
        q[9] = 0.185;
        let second = HEADER + STRIDE;
        q[second] = q[HEADER];
        q[second + 2] = q[HEADER + 2];
        q[second + 14] = q[HEADER + 14];
        let n = 92 * 66;
        let mut colors = vec![0; n];
        let mut depth = vec![0; n];
        let mut parts = vec![0; n];
        assert!(sample().render(&mut colors, &mut depth, &mut parts, &q, 0, 66) > 0);
        assert!(parts.contains(&0) && parts.contains(&1) && parts.contains(&2));
        for (pixel, part) in colors.iter().zip(&parts) {
            assert_eq!(pixel >> 24, if *part == 0 { 0 } else { 1 });
        }
        let cam = Camera::new(&q);
        let (x, y) = cam.project(v(q[second], q[second + 1], q[second + 2]));
        let i = y as usize * 92 + x as usize;
        assert_eq!(parts[i], 2, "the upper piece occludes the lower one");
        assert!(depth[i] > 0);
    }

    #[test]
    fn route_distance_handles_empty_point_bends_and_repeated_points() {
        assert_eq!(Route::new(&[]).distance(v(1., 0., 1.), 1.).0, 1_000_000.);
        let (d, along) = Route::new(&[2., 3.]).distance(v(2., 0., 4.), 1.);
        assert!((d - 0.5).abs() < 1e-6 && along == 0.);
        let route = Route::new(&[1., 1., 3., 1., 3., 1., 3., 4.]);
        let (d, along) = route.distance(v(3.5, 0., 3.), 0.4);
        assert!((d - 0.3).abs() < 1e-6 && (along - 4.).abs() < 1e-6);
        let (d, along) = route.distance(v(2., 0., 1.5), 0.4);
        assert!((d - 0.3).abs() < 1e-6 && (along - 1.).abs() < 1e-6);
        // Segments end at their specified endpoints, not the room walls.
        let (d, _) = Route::new(&[2., 2., 2., 3.]).distance(v(2., 0., 0.), 0.);
        assert!((d - 2.).abs() < 1e-6);
    }
    #[test]
    fn route_changes_floor_and_warning_without_changing_picking_or_depth() {
        let mut q = params();
        q[8] = 1.;
        q[5] = 1.7;
        q[7] = 0.5;
        q[9] = 0.185;
        q[27] = 2.;
        q[HEADER + 15] = 1.;
        let end = HEADER + 2 * STRIDE;
        q.truncate(end);
        q[24] = 3.;
        q.extend([0.5, 0.5, 2.42, 0.5, 2.42, 2.5]);
        let (_, image, depth) = render_all(&q);
        q.truncate(end);
        q[24] = 0.;
        q[27] = 0.;
        let (_, plain, other_depth) = render_all(&q);
        assert_eq!(depth, other_depth);
        assert!(image.iter().zip(&plain).all(|(a, b)| a >> 24 == b >> 24));
        assert!(image
            .iter()
            .zip(&plain)
            .any(|(a, b)| a >> 24 == 0 && a != b));
        assert!(image
            .iter()
            .zip(&plain)
            .any(|(a, b)| a >> 24 == 1 && a != b));
        let mut a = vec![0; 92 * 66];
        let mut b = vec![0; 92 * 66];
        let mut d = vec![0; 92 * 66];
        let mut c = vec![0; 92 * 66];
        assert!(sample().render(&mut c, &mut d, &mut a, &q, 0, 66) > 0);
        q[24] = 3.;
        q[27] = 2.;
        q.extend([0.5, 0.5, 2.42, 0.5, 2.42, 2.5]);
        assert!(sample().render(&mut c, &mut d, &mut b, &q, 0, 66) > 0);
        assert_eq!(a, b);
        assert!(a.contains(&0) && a.contains(&1) && a.contains(&2));
    }
    #[test]
    fn input_counts_are_bounded_and_rejected_without_writing() {
        let mut q = params();
        let image = sample();
        let mut out = vec![0xa5a5a5a5u32; 92 * 66 * 3];
        for (index, value) in [
            (24, 513.),
            (24, -1.),
            (24, 1.5),
            (25, 221.),
            (25, 1.5),
            (0, 92.5),
            (26, -1.),
        ] {
            let before = q[index];
            q[index] = value;
            let result =
                unsafe { draw_interior(&image, out.as_mut_ptr(), q.as_ptr(), q.len(), 0, 66) };
            assert_eq!(result, 0, "slot {index}, value {value}");
            assert!(out.iter().all(|v| *v == 0xa5a5a5a5));
            q[index] = before;
        }
        let last = q.len() - 1;
        q[last] = f32::NAN;
        assert_eq!(
            unsafe { draw_interior(&image, out.as_mut_ptr(), q.as_ptr(), q.len(), 0, 66) },
            0
        );
        q[last] = 1_000_001.;
        assert_eq!(
            unsafe { draw_interior(&image, out.as_mut_ptr(), q.as_ptr(), q.len(), 0, 66) },
            0
        );
    }
    #[test]
    fn full_route_and_220_pieces_fit_without_reindexing() {
        let q = params();
        let mut full = q[..HEADER].to_vec();
        full[0] = 2.;
        full[1] = 2.;
        full[24] = 512.;
        full[25] = 220.;
        for _ in 0..220 {
            full.extend_from_slice(&q[HEADER..HEADER + STRIDE]);
        }
        for i in 0..512 {
            full.extend([i as f32 / 150., 1.]);
        }
        assert_eq!(full.len(), MAX_PARAMS - SOURCE_LENS);
        full[2] = -2.;
        full.extend([0.2, 1.5]);
        assert_eq!(full.len(), MAX_PARAMS);
        let mut out = vec![0u32; 9];
        assert!(
            unsafe { draw_interior(&sample(), out.as_mut_ptr(), full.as_ptr(), full.len(), 0, 2) }
                > 0
        );
        assert_eq!(layout(&full).unwrap().0, HEADER + 220 * STRIDE);
    }
    #[test]
    fn ffi_writes_exact_9n_bytes_with_a_global_piece_index() {
        let mut q = params();
        q[0] = 91.;
        q[1] = 65.;
        let n = 91 * 65;
        let mut color = vec![0; n];
        let mut depth = vec![0; n];
        let mut part = vec![0; n];
        let image = sample();
        let expected = image.render(&mut color, &mut depth, &mut part, &q, 0, 65);
        let bytes = 9 * n;
        let mut buffer = vec![0xa5a5a5a5u32; (bytes + 3) / 4 + 1];
        let count =
            unsafe { draw_interior(&image, buffer.as_mut_ptr(), q.as_ptr(), q.len(), 0, 65) };
        assert_eq!(count, expected);
        let ptr = buffer.as_ptr();
        unsafe {
            assert_eq!(std::slice::from_raw_parts(ptr, n), color);
            assert_eq!(
                std::slice::from_raw_parts(ptr.add(n) as *const u32, n),
                depth
            );
            let tail = (ptr.add(n) as *const u8).add(4 * n);
            assert_eq!(std::slice::from_raw_parts(tail, n), part);
            assert_eq!(*tail.add(n), 0xa5);
        }
        assert!(part.contains(&1) && part.contains(&2) && part.contains(&0));
    }
}
