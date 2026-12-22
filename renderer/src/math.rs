use std::ops::{Add, Div, Mul, Neg, Sub};
#[derive(Copy, Clone, Debug, Default)]
pub struct V {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}
#[inline(always)]
pub const fn v(x: f32, y: f32, z: f32) -> V {
    V { x, y, z }
}
#[inline(always)]
pub fn splat(f: f32) -> V {
    v(f, f, f)
}
#[inline(always)]
pub fn sat(x: f32) -> f32 {
    x.clamp(0., 1.)
}
#[inline(always)]
pub fn smooth(a: f32, b: f32, x: f32) -> f32 {
    let k = sat((x - a) / (b - a));
    k * k * (3. - 2. * k)
}
#[inline(always)]
pub fn mix(a: V, b: V, t: f32) -> V {
    a + (b - a) * t
}
#[inline(always)]
pub fn sq(x: f32) -> f32 {
    x * x
}
#[inline(always)]
pub fn len(x: f32, y: f32) -> f32 {
    (x * x + y * y).sqrt()
}
#[inline(always)]
pub fn frac(x: f32) -> f32 {
    x - x.floor()
}
#[inline(always)]
pub fn repeat(x: f32, period: f32) -> f32 {
    x - period * (x / period + 0.5).floor()
}
#[inline(always)]
pub fn rounded2(x: f32, y: f32, r: f32) -> f32 {
    let u = x + r;
    let w = y + r;
    (sq(u.max(0.)) + sq(w.max(0.))).sqrt() + u.max(w).min(0.) - r
}
#[inline(always)]
pub fn box3(a: f32, b: f32, c: f32, r: f32) -> f32 {
    let (x, y, z) = (a + r, b + r, c + r);
    (sq(x.max(0.)) + sq(y.max(0.)) + sq(z.max(0.))).sqrt() + x.max(y.max(z)).min(0.) - r
}
impl V {
    #[inline(always)]
    pub fn dot(self, b: V) -> f32 {
        self.x * b.x + self.y * b.y + self.z * b.z
    }
    #[inline(always)]
    pub fn unit(self) -> V {
        self / self.dot(self).max(1e-18).sqrt()
    }
    #[inline(always)]
    pub fn cross(self, b: V) -> V {
        v(
            self.y * b.z - self.z * b.y,
            self.z * b.x - self.x * b.z,
            self.x * b.y - self.y * b.x,
        )
    }
    #[inline(always)]
    pub fn reflect(self, n: V) -> V {
        self - n * (2. * self.dot(n))
    }
    #[inline(always)]
    pub fn pack(self) -> u32 {
        0xff000000
            | (sat(self.x) * 255. + 0.5) as u32
            | (((sat(self.y) * 255. + 0.5) as u32) << 8)
            | (((sat(self.z) * 255. + 0.5) as u32) << 16)
    }
    pub fn rgb(rgb: u32) -> V {
        v(
            (rgb >> 16 & 255) as f32,
            (rgb >> 8 & 255) as f32,
            (rgb & 255) as f32,
        ) * (1. / 255.)
    }
}
impl Add for V {
    type Output = Self;
    #[inline(always)]
    fn add(self, b: V) -> V {
        v(self.x + b.x, self.y + b.y, self.z + b.z)
    }
}
impl Sub for V {
    type Output = Self;
    #[inline(always)]
    fn sub(self, b: V) -> V {
        v(self.x - b.x, self.y - b.y, self.z - b.z)
    }
}
impl Mul<f32> for V {
    type Output = Self;
    #[inline(always)]
    fn mul(self, b: f32) -> V {
        v(self.x * b, self.y * b, self.z * b)
    }
}
impl Mul for V {
    type Output = Self;
    #[inline(always)]
    fn mul(self, b: V) -> V {
        v(self.x * b.x, self.y * b.y, self.z * b.z)
    }
}
impl Div<f32> for V {
    type Output = Self;
    #[inline(always)]
    fn div(self, b: f32) -> V {
        self * (1. / b)
    }
}
impl Neg for V {
    type Output = Self;
    #[inline(always)]
    fn neg(self) -> V {
        v(-self.x, -self.y, -self.z)
    }
}

// Stationary surface noise in millimetres. The same scratches remain in place when the camera moves.
#[inline(always)]
pub fn grain(x: f32, y: f32) -> f32 {
    let mut h = ((x.floor() as i32 as u32).wrapping_mul(2511791))
        ^ ((y.floor() as i32 as u32).wrapping_mul(9373559));
    h ^= h >> 16;
    h = h.wrapping_mul(0x7feb352d);
    h ^= h >> 15;
    h = h.wrapping_mul(0x846ca68b);
    h ^= h >> 16;
    (h >> 9) as f32 * (1. / 8388608.) - 0.5
}
#[inline(always)]
pub fn detail(x: f32, y: f32, px: f32) -> f32 {
    let strength = 1. - smooth(0.038, 0.19, px);
    (grain(x * 38., y * 45.) * 0.043 + grain(x * 183., y * 173.) * 0.031) * strength
}

#[derive(Copy, Clone)]
pub struct Camera {
    pub eye: V,
    pub right: V,
    pub up: V,
    pub px: f32,
    pub x: f32,
    pub y: f32,
    pub w: usize,
    pub h: usize,
}
impl Camera {
    pub fn new(
        width: usize,
        height: usize,
        yaw: f32,
        pitch: f32,
        roll: f32,
        span: f32,
        x: f32,
        y: f32,
    ) -> Self {
        let (sy, cy) = yaw.sin_cos();
        let (sp, cp) = pitch.sin_cos();
        let (sr, cr) = roll.sin_cos();
        let eye = v(sy * cp, sp, cy * cp);
        let r = v(cy, 0., -sy);
        let u = eye.cross(r);
        Self {
            eye,
            right: r * cr + u * sr,
            up: u * cr - r * sr,
            px: span / width as f32,
            x,
            y,
            w: width,
            h: height,
        }
    }
    #[inline(always)]
    pub fn plane(self, u: f32, v: f32) -> V {
        self.right * ((u - self.w as f32 * 0.5) * self.px + self.x)
            + self.up * ((self.h as f32 * 0.5 - v) * self.px + self.y)
    }
}

#[inline(always)]
pub fn bounds(origin: V, dir: V, half: V) -> (f32, f32) {
    let inv = v(1. / dir.x, 1. / dir.y, 1. / dir.z);
    let a = (-half - origin) * inv;
    let b = (half - origin) * inv;
    (
        a.x.min(b.x).max(a.y.min(b.y)).max(a.z.min(b.z)),
        a.x.max(b.x).min(a.y.max(b.y)).min(a.z.max(b.z)),
    )
}
