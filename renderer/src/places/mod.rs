//! General CPU renderer for small interactive spaces. Project primitive bounds to
//! convex scanline spans before solving exact ray/surface intersections. The same
//! hit produces colour, forward depth, primitive index and the logical object ID.
mod damage;
mod finish;
mod light;
mod mesh;
pub mod pot;
mod shade;
pub mod solid;
use crate::math::*;
use solid::Primitive;
use std::slice;

#[derive(Clone, Copy, Debug, Default)]
struct Spot {
    at: V,
    direction: V,
    target_distance2: f32,
    lux: f32,
    inner: f32,
    outer: f32,
}
#[derive(Clone, Copy, Debug)]
struct VirtualLights {
    ambient: f32,
    spots: [Spot; 4],
    count: usize,
}
impl VirtualLights {
    fn parse(cfg: &[f32]) -> Option<Self> {
        if cfg.len() < 2
            || cfg.iter().any(|x| !x.is_finite())
            || !(0. ..=10000.).contains(&cfg[0])
            || cfg[1] < 0.
            || cfg[1] > 4.
            || cfg[1].fract() != 0.
            || cfg.len() != 2 + cfg[1] as usize * 8
        {
            return None;
        }
        let mut lights = Self {
            ambient: cfg[0],
            spots: [Spot::default(); 4],
            count: cfg[1] as usize,
        };
        for (i, s) in cfg[2..].chunks_exact(8).enumerate() {
            if s[..6].iter().any(|x| x.abs() > 128.)
                || !(0. ..=10000.).contains(&s[6])
                || !(1. ..=89.).contains(&s[7])
            {
                return None;
            }
            let at = v(s[0], s[1], s[2]);
            let delta = v(s[3], s[4], s[5]) - at;
            let distance2 = delta.dot(delta);
            if distance2 < 0.0001 {
                return None;
            }
            lights.spots[i] = Spot {
                at,
                direction: delta / distance2.sqrt(),
                target_distance2: distance2,
                lux: s[6],
                inner: (s[7] * 0.68).to_radians().cos(),
                outer: s[7].to_radians().cos(),
            };
        }
        Some(lights)
    }
}
#[derive(Clone, Copy, Debug)]
struct View {
    w: usize,
    h: usize,
    eye: V,
    right: V,
    up: V,
    forward: V,
    f: f32,
    fast: bool,
    angle: f32,
    palette: usize,
    exposure: f32,
    debug: bool,
    studio: bool,
    // In the intermediate mesh pass only, alpha carries key-light visibility.
    receiver_mask: bool,
    virtual_lights: Option<VirtualLights>,
}
impl View {
    fn parse(cfg: &[f32]) -> Option<Self> {
        if cfg.len() != 14 || cfg.iter().any(|n| !n.is_finite()) {
            return None;
        }
        let w = cfg[0] as usize;
        let h = cfg[1] as usize;
        if !(2..=4096).contains(&w)
            || !(2..=4096).contains(&h)
            || w * h > 10_000_000
            || !(6.0..=110.0).contains(&cfg[7])
            || cfg[10] < 0.
            || cfg[10] > 2.
            || !matches!(cfg[13], 0. | 1. | 2. | 3.)
        {
            return None;
        }
        let (sy, cy) = cfg[5].sin_cos();
        let (sp, cp) = cfg[6].sin_cos();
        let forward = v(sy * cp, sp, -cy * cp);
        let right = v(cy, 0., sy);
        let up = right.cross(forward);
        Some(Self {
            w,
            h,
            eye: v(cfg[2], cfg[3], cfg[4]),
            forward,
            right,
            up,
            f: (h as f32 * 0.5) / (cfg[7].to_radians() * 0.5).tan(),
            fast: cfg[8] != 0.,
            angle: cfg[9],
            palette: cfg[10] as usize,
            exposure: cfg[11].clamp(0.25, 2.),
            debug: cfg[12] != 0.,
            studio: cfg[13] as u8 & 1 != 0,
            receiver_mask: cfg[13] as u8 & 2 != 0,
            virtual_lights: None,
        })
    }
    #[inline]
    fn base(&self, y: usize) -> V {
        self.forward
            + self.up * ((self.h as f32 * 0.5 - y as f32 - 0.5) / self.f)
            + self.right * ((0.5 - self.w as f32 * 0.5) / self.f)
    }
    fn camera(&self, p: V) -> V {
        let q = p - self.eye;
        v(self.right.dot(q), self.up.dot(q), self.forward.dot(q))
    }
}
struct Image {
    px: Vec<u32>,
    w: usize,
    h: usize,
}
impl Image {
    #[inline]
    fn sample(&self, u: f32, t: f32, wrap: bool) -> V {
        let x = if wrap {
            frac(u) * self.w as f32
        } else {
            sat(u) * (self.w - 1) as f32
        };
        let y = sat(t) * (self.h - 1) as f32;
        let i = (x as usize).min(self.w - 1);
        let j = (y as usize).min(self.h - 1);
        let x1 = if i + 1 == self.w {
            if wrap {
                0
            } else {
                i
            }
        } else {
            i + 1
        };
        let y1 = (j + 1).min(self.h - 1);
        let a = x - i as f32;
        let b = y - j as f32;
        let read = |i: usize, j: usize| {
            let pixel = self.px[i + j * self.w];
            v(
                (pixel & 255) as f32,
                ((pixel >> 8) & 255) as f32,
                ((pixel >> 16) & 255) as f32,
            )
        };
        mix(
            mix(read(i, j), read(x1, j), a),
            mix(read(i, y1), read(x1, y1), a),
            b,
        ) * (1. / 255.)
    }
}

#[derive(Clone, Copy, Debug)]
struct P {
    x: f64,
    y: f64,
}
impl P {
    fn cross(self, b: Self, c: Self) -> f64 {
        (b.x - self.x) * (c.y - self.y) - (c.x - self.x) * (b.y - self.y)
    }
}
struct Footprint {
    hull: Vec<P>,
    near: f32,
    top: usize,
    bottom: usize,
    idx: usize,
}
impl Footprint {
    fn make(cam: &View, p: &Primitive, idx: usize) -> Option<Self> {
        // Clip the oriented box in camera space, including objects that straddle
        // the eye. Projection of a convex clipped volume is itself convex.
        let mut q = [V::default(); 8];
        let u = p.axis[0] * p.half.x;
        let v = p.axis[1] * p.half.y;
        let w = p.axis[2] * p.half.z;
        let mut near = f32::INFINITY;
        for (i, corner) in q.iter_mut().enumerate() {
            *corner = cam.camera(
                p.center
                    + if i & 1 == 1 { u } else { -u }
                    + if i & 2 == 2 { v } else { -v }
                    + if i & 4 == 4 { w } else { -w },
            );
            near = near.min(corner.z);
        }
        // No accepted hit can project closer than the front depth of a corner ray.
        let eps = 0.000005 / (cam.base(0).dot(cam.base(0))).sqrt();
        let mut pts = Vec::with_capacity(16);
        let mut projected = |v: V| {
            pts.push(P {
                x: cam.w as f64 * 0.5 + v.x as f64 * cam.f as f64 / v.z as f64,
                y: cam.h as f64 * 0.5 - v.y as f64 * cam.f as f64 / v.z as f64,
            })
        };
        for (i, &point) in q.iter().enumerate() {
            if point.z < eps {
                continue;
            }
            projected(point);
            for bit in [1, 2, 4] {
                let other = q[i ^ bit];
                if other.z < eps {
                    let mut joint =
                        point + (other - point) * ((point.z - eps) / (point.z - other.z));
                    joint.z = eps;
                    projected(joint)
                }
            }
        }
        if pts.len() < 3 {
            return None;
        }
        let mut top = f64::INFINITY;
        let mut bottom = -top;
        let mut minx = top;
        let mut maxx = bottom;
        for a in &pts {
            top = top.min(a.y);
            bottom = bottom.max(a.y);
            minx = minx.min(a.x);
            maxx = maxx.max(a.x)
        }
        if top >= cam.h as f64 || bottom < 0. || minx >= cam.w as f64 || maxx < 0. {
            return None;
        }
        pts.sort_unstable_by(|a, b| a.x.total_cmp(&b.x).then_with(|| a.y.total_cmp(&b.y)));
        let mut hull: Vec<P> = Vec::with_capacity(12);
        for side in 0..2 {
            let boundary = hull.len();
            for k in 0..pts.len() {
                let a = if side == 0 {
                    pts[k]
                } else {
                    pts[pts.len() - 1 - k]
                };
                while hull.len() >= boundary + 2
                    && hull[hull.len() - 2].cross(hull[hull.len() - 1], a) <= 0.
                {
                    hull.pop();
                }
                hull.push(a);
            }
            hull.pop();
        }
        Some(Self {
            hull,
            near: near.max(0.),
            top: top.floor() as usize,
            bottom: (bottom.ceil() as usize).min(cam.h),
            idx,
        })
    }
    #[inline]
    fn span(&self, py: f32, w: usize) -> (usize, usize) {
        let py = py as f64;
        let mut left = f64::INFINITY;
        let mut right = -left;
        let mut a = self.hull[self.hull.len() - 1];
        for &b in &self.hull {
            if (b.y > py) != (a.y > py) {
                let x = a.x + (b.x - a.x) * ((py - a.y) / (b.y - a.y));
                left = left.min(x);
                right = right.max(x);
            }
            a = b;
        }
        (
            (left - 0.05).floor() as usize,
            ((right + 0.05).ceil() as usize).min(w),
        )
    }
}

#[derive(Default)]
pub struct Space {
    parts: Vec<Primitive>,
    textures: Vec<Option<Image>>,
    view: Option<View>,
    bounds: Vec<Footprint>,
    spans: Vec<(usize, usize)>,
    light: light::Lighting,
}
impl Space {
    fn set(&mut self, stream: &[f32]) -> bool {
        if stream.len() % 22 != 0 || stream.len() > 22 * 1536 {
            return false;
        }
        let mut parts = Vec::with_capacity(stream.len() / 22);
        for raw in stream.chunks_exact(22) {
            let Some(p) = Primitive::from_slice(raw) else {
                return false;
            };
            if p.center.x.abs() > 128.
                || p.center.y.abs() > 128.
                || p.center.z.abs() > 128.
                || p.half.x.max(p.half.y).max(p.half.z) > 128.
            {
                return false;
            }
            parts.push(p);
        }
        self.parts = parts;
        self.view = None;
        self.light = light::Lighting::default();
        true
    }
    fn prepare(&mut self, q: &[f32]) -> bool {
        let Some(mut view) = View::parse(q.get(..14).unwrap_or(q)) else {
            return false;
        };
        if q.len() != 14 {
            let Some(lights) = VirtualLights::parse(&q[14..]) else {
                return false;
            };
            if view.receiver_mask {
                return false;
            }
            view.virtual_lights = Some(lights);
        }
        if !self.light.ready(view.palette) {
            self.light = light::Lighting::make(&self.parts, view.palette)
        }
        self.spans.clear();
        self.bounds.clear();
        self.bounds.extend(
            self.parts
                .iter()
                .enumerate()
                .filter(|(_, p)| !p.shadow_only)
                .filter_map(|(i, p)| Footprint::make(&view, p, i)),
        );
        self.bounds
            .sort_unstable_by(|a, b| a.near.total_cmp(&b.near).then_with(|| a.idx.cmp(&b.idx)));
        self.view = Some(view);
        true
    }
    fn band(
        &self,
        from: usize,
        to: usize,
        colors: &mut [u32],
        depth: &mut [u16],
        ids: &mut [u16],
    ) -> u32 {
        let Some(cam) = self.view else { return 0 };
        let n = cam.w;
        let mut z = vec![1000.; n];
        let mut which = vec![usize::MAX; n];
        let mut dirs = vec![V::default(); n];
        let mut scales = vec![0.; n];
        let mut stats = 0u32;
        for y in from..to {
            let (first, after) = self.spans.get(y).copied().unwrap_or((0, n));
            if first == after {
                continue;
            }
            let a = cam.base(y);
            let dir = cam.right / cam.f;
            for x in first..after {
                let r = a + dir * (x as f32);
                let len = r.dot(r).sqrt();
                scales[x] = len;
                dirs[x] = r / len;
            }
            z[first..after].fill(1000.);
            which[first..after].fill(usize::MAX);
            for b in &self.bounds {
                if y < b.top || y >= b.bottom {
                    continue;
                }
                let p = &self.parts[b.idx];
                let (lo, hi) = b.span(y as f32 + 0.5, n);
                for x in lo.max(first)..hi.min(after) {
                    if z[x] <= b.near * scales[x] {
                        continue;
                    }
                    stats += 1;
                    let eps = if cam.fast { 0.00022 } else { 0.000025 };
                    if let Some((t, _)) = p.trace_unit(cam.eye, dirs[x], z[x], eps, cam.fast) {
                        if t > 0.00001 && t < z[x] {
                            z[x] = t;
                            which[x] = b.idx;
                        }
                    }
                }
            }
            let start = (y - from) * n;
            for x in first..after {
                let out = start + x;
                let idx = which[x];
                let ray = dirs[x];
                let (color, direct) = if idx == usize::MAX {
                    ids[out] = 0;
                    depth[out] = 0;
                    (self.background(&cam, ray), 1.)
                } else {
                    let p = &self.parts[idx];
                    let t = z[x];
                    let point = cam.eye + ray * t;
                    let q = p.local(point);
                    let normal = p.world_dir(p.normal(q));
                    ids[out] = p.owner as u16;
                    depth[out] = (t / scales[x] * 1000. + 0.5).clamp(1., 65535.) as u16;
                    if cam.debug {
                        (normal * 0.5 + splat(0.5), 0.)
                    } else {
                        self.finish(&cam, idx, point, q, normal, ray, t / cam.f)
                    }
                };
                let vignette = if cam.studio {
                    1.
                } else {
                    1. - 0.14 * (scales[x] - 1.).min(0.8)
                };
                let opaque = (color * (vignette * cam.exposure)).pack();
                colors[out] = if cam.receiver_mask {
                    (opaque & 0x00ffffff) | (((direct * 255. + 0.5) as u32) << 24)
                } else {
                    opaque
                };
            }
        }
        stats
    }
}
#[no_mangle]
pub extern "C" fn make_places() -> *mut Space {
    Box::into_raw(Box::new(Space::default()))
}
#[no_mangle]
pub unsafe extern "C" fn drop_places(p: *mut Space) {
    if !p.is_null() {
        drop(Box::from_raw(p));
    }
}
/// Owned, reusable pixels. JS writes to this plane before dispatching any ray.
#[no_mangle]
pub unsafe extern "C" fn places_map(p: *mut Space, key: usize, w: usize, h: usize) -> *mut u32 {
    if p.is_null() || key > 128 || w < 2 || h < 2 || w > 4096 || h > 4096 || w * h > 8_388_608 {
        return std::ptr::null_mut();
    }
    let p = &mut *p;
    if p.textures.len() <= key {
        p.textures.resize_with(key + 1, || None)
    }
    let img = p.textures[key].get_or_insert_with(|| Image {
        px: Vec::new(),
        w,
        h,
    });
    img.w = w;
    img.h = h;
    img.px.resize(w * h, 0);
    img.px.as_mut_ptr()
}
/// Drop surplus book/page maps, retaining the environment and the timber atlas.
#[no_mangle]
pub unsafe extern "C" fn places_trim(p: *mut Space, keep: usize) {
    if p.is_null() || keep > 127 {
        return;
    }
    let p = &mut *p;
    for key in (keep + 1)..p.textures.len().min(128) {
        p.textures[key] = None
    }
}
/// Compatibility entry point for hosts that already own a pixel plane.
#[no_mangle]
pub unsafe extern "C" fn places_texture(
    p: *mut Space,
    key: usize,
    data: *const u32,
    w: usize,
    h: usize,
) -> u32 {
    if data.is_null() {
        return 0;
    }
    let dst = places_map(p, key, w, h);
    if dst.is_null() {
        return 0;
    }
    std::ptr::copy_nonoverlapping(data, dst, w * h);
    1
}
#[no_mangle]
pub unsafe extern "C" fn places_scene(p: *mut Space, records: *const f32, len: usize) -> u32 {
    if p.is_null() || records.is_null() || len > 22 * 1536 {
        return 0;
    }
    (*p).set(slice::from_raw_parts(records, len)) as u32
}
#[no_mangle]
pub unsafe extern "C" fn places_view(p: *mut Space, params: *const f32) -> u32 {
    if p.is_null() || !mesh::valid_range(params as usize, 14 * 4) {
        return 0;
    }
    (*p).prepare(slice::from_raw_parts(params, 14)) as u32
}
/// Extended camera ABI: 14 legacy values, ambient, count, then up to four 8-float spots.
#[no_mangle]
pub unsafe extern "C" fn places_view_lit(p: *mut Space, params: *const f32, len: usize) -> u32 {
    if p.is_null() || !(16..=48).contains(&len) || !mesh::valid_range(params as usize, len * 4) {
        return 0;
    }
    (*p).prepare(slice::from_raw_parts(params, len)) as u32
}
/// A stripe contains n RGBA words, then n forward depths in mm, then n u16 IDs.
#[no_mangle]
pub unsafe extern "C" fn places_band(
    p: *mut Space,
    out: *mut u32,
    first: usize,
    until: usize,
) -> u32 {
    if p.is_null() || out.is_null() {
        return 0;
    }
    let Some(cam) = (*p).view else { return 0 };
    if first >= until || until > cam.h {
        return 0;
    }
    let n = (until - first) * cam.w;
    let c = slice::from_raw_parts_mut(out, n);
    let d = slice::from_raw_parts_mut(out.add(n) as *mut u16, n);
    let ids = slice::from_raw_parts_mut((out.add(n) as *mut u16).add(n), n);
    (*p).band(first, until, c, d, ids)
}
#[cfg(test)]
mod tests;
