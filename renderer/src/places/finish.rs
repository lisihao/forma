//! Object-space materials. Surface detail follows the part, even in the hand.
use super::{Space, View};
use crate::math::*;

#[inline(always)]
fn pow4(x: f32) -> f32 {
    sq(sq(x))
}
#[inline(always)]
fn pow16(x: f32) -> f32 {
    pow4(pow4(x))
}
#[inline(always)]
fn noise(x: f32, y: f32) -> f32 {
    let ix = x.floor();
    let iy = y.floor();
    let a = x - ix;
    let b = y - iy;
    let a = a * a * (3. - 2. * a);
    let b = b * b * (3. - 2. * b);
    let i = grain(ix, iy);
    let j = grain(ix + 1., iy);
    let k = grain(ix, iy + 1.);
    let l = grain(ix + 1., iy + 1.);
    (i + (j - i) * a) * (1. - b) + (k + (l - k) * a) * b
}
#[inline(always)]
fn atan(z: f32) -> f32 {
    let q = z * z;
    (((0.0208351 * q - 0.085133) * q + 0.180141) * q - 0.3302995) * z * q + 0.999866 * z
}
#[inline(always)]
pub(super) fn angular(y: f32, x: f32) -> f32 {
    let a = x.abs();
    let b = y.abs();
    let v = if a >= b {
        atan(b / (a + 1e-15))
    } else {
        std::f32::consts::FRAC_PI_2 - atan(a / b)
    };
    let u = if x < 0. { std::f32::consts::PI - v } else { v };
    if y < 0. {
        -u
    } else {
        u
    }
}

fn timber(x: f32, y: f32, px: f32, fast: bool, floor: bool) -> f32 {
    let seed = if floor {
        (y / 0.24).floor()
    } else {
        (y / 0.195).floor()
    };
    let knot = grain(seed, 19.);
    let t = x + seed * 2.713;
    let y = y + 0.012 * noise(t * 1.04, y * 1.31) + 0.002 * noise(t * 1.63, y * 17.);
    let wave = t * 0.82 + noise(t * 2.6, y * 4.) * 0.19;
    let fiber = y + 0.005 * noise(wave * 2.13, y * 7.);
    let aa = sat(1. - px * 95.);
    let mut v =
        knot * 0.13 + noise(t * 1.36, fiber * 34.) * 0.137 + noise(t * 3.2, fiber * 86.) * 0.10;
    if !fast {
        let streak = noise(t * 3.55, fiber * 178.);
        v += aa
            * (streak * 0.125
                + noise(t * 9., fiber * 470.) * 0.064
                + grain(t * 812., y * 917.) * 0.059);
        let ring = (fiber * 273. + 1.9 * noise(t * 2.1, y * 42.)).sin();
        v += 0.022 * ring + 0.035 * noise(t * 29., fiber * 891.) * sat(0.0016 / px);
        let pores = grain(t * 201., fiber * 810.);
        if pores > 0.42 {
            v -= (pores - 0.42) * 0.78 * sat(0.0011 / px)
        }
    }
    if floor {
        let cut = repeat(t, 1.65).abs();
        let edge = repeat(y - 0.012 * noise(t * 1.04, y * 1.31), 0.24).abs();
        v -= 0.19 * (1. - smooth(0., 0.0015 + px, edge.min(cut)));
    }
    1. + v
}

impl Space {
    #[inline]
    fn sky(&self, c: &View, d: V) -> V {
        let Some(Some(map)) = self.textures.first() else {
            return mix(
                v(0.92, 0.85, 0.71),
                v(0.42, 0.68, 0.86),
                sat(d.y * 1.45 + 0.28),
            );
        };
        let u = c.angle + angular(d.x, -d.z) * 0.15915494;
        let y = 0.5 - angular(d.y, len(d.x, d.z)) * 0.31830989;
        map.sample(u, y, true)
    }
    pub(super) fn background(&self, c: &View, d: V) -> V {
        if c.studio {
            let t = smooth(-0.7, 0.4, d.y);
            return mix(v(0.87, 0.839, 0.77), v(0.965, 0.953, 0.908), t);
        }
        let outside = self.sky(c, d);
        let haze = match c.palette {
            1 => v(0.846, 0.883, 0.795),
            2 => v(0.97, 0.755, 0.55),
            _ => v(0.88, 0.893, 0.85),
        };
        mix(outside, haze, if c.palette == 2 { 0.045 } else { 0.085 })
    }
    // Three visibility samples soften frame and object shadows without a GPU.
    fn spot_shadow(&self, id: usize, world: V, normal: V, light: V, fast: bool) -> f32 {
        let samples = if fast { 1 } else { 3 };
        let offsets = [v(0., 0., 0.), v(0.045, 0., 0.), v(-0.045, 0., 0.)];
        let mut visible = 0.;
        for offset in offsets.iter().take(samples) {
            let start = world + normal * 0.002;
            let ray = light + *offset - start;
            let distance = ray.dot(ray).sqrt();
            if distance < 0.004 {
                visible += 1.;
                continue;
            }
            let dir = ray / distance;
            let mut blocked = false;
            for (j, p) in self.parts.iter().enumerate() {
                if j == id || p.no_shadow {
                    continue;
                }
                let delta = p.center - start;
                let along = delta.dot(dir).clamp(0., distance);
                let radius2 = p.half.dot(p.half);
                let closest = delta - dir * along;
                if closest.dot(closest) > radius2 {
                    continue;
                }
                if p.trace_unit(start, dir, distance - 0.003, 0.0004, true)
                    .is_some()
                {
                    blocked = true;
                    break;
                }
            }
            if !blocked {
                visible += 1.;
            }
        }
        visible / samples as f32
    }
    pub(super) fn finish(
        &self,
        c: &View,
        idx: usize,
        world: V,
        q: V,
        mut n: V,
        rx: V,
        px: f32,
    ) -> (V, f32) {
        let p = &self.parts[idx];
        let h = p.half;
        let mat = p.material;
        if mat == 11 {
            let rim = 1. - sat(-n.dot(rx));
            return (mix(v(1., 0.971, 0.829), p.color, rim * 0.77), 0.);
        }
        let fast = c.fast;
        let local = v(n.dot(p.axis[0]), n.dot(p.axis[1]), n.dot(p.axis[2]));
        let (u, vv) = if local.y.abs() > 0.65 {
            (q.x, q.z)
        } else if local.z.abs() > 0.65 {
            (q.x, q.y)
        } else {
            (q.z, q.y)
        };
        let mut base = p.color;
        let mut g = 0.;
        let mut polish: f32 = 0.04;
        let mut reflective = 0.;
        let mut extra = 0.;
        if p.texture > 0 && local.z > 0.68 {
            if let Some(Some(img)) = self.textures.get(p.texture as usize) {
                base = img.sample(0.5 + 0.5 * q.x / h.x, 0.5 - 0.5 * q.y / h.y, false);
            }
        }
        match mat {
            1 | 14 => {
                let along_x = h.x >= h.z && h.x >= h.y;
                let (s, t) = if mat == 14 {
                    (world.z, world.x)
                } else if along_x {
                    (u, vv)
                } else {
                    (vv, u)
                };
                let s = s + p.center.x * 0.13 + p.center.z * 0.76;
                if let Some(Some(map)) = self.textures.get(128) {
                    let freq = if mat == 14 { 0.76 } else { 1.156 };
                    let wood = map.sample(
                        s * freq + 0.155,
                        frac(t * freq + 0.473 + p.center.y * 0.37),
                        true,
                    );
                    let lum = wood.dot(v(0.33, 0.55, 0.12));
                    base = base * (0.571 + 0.92 * lum) * (v(1.0, 1.044, 1.084) + wood * 0.088);
                    if !fast {
                        base = base * (1. + 0.041 * grain(s * 963., t * 880.))
                    }
                } else {
                    base = base * timber(s, t, px, fast, mat == 14);
                }
                if mat == 14 {
                    let plank = repeat(world.x, 0.24).abs();
                    base = base * (1. - 0.17 * (1. - smooth(0.0004, 0.002 + px, plank)));
                }
                polish = 0.145;
            }
            2 | 15 => {
                let chalk = noise(u * 6., vv * 6.) * 0.066 + noise(u * 28., vv * 39.) * 0.038;
                g += chalk;
                if !fast {
                    g += grain(u * 557., vv * 662.) * 0.066;
                    if mat == 2 {
                        g += 0.04 * noise(u * 119., vv * 130.)
                            - 0.05 * sat(0.066 - noise(u * 8.3, vv * 39.).abs()) * 6.;
                    }
                }
                polish = if mat == 2 { 0.13 } else { 0.024 };
            }
            3 | 4 | 12 | 17 => {
                if !fast {
                    let grainy = grain(u * 862., vv * 920.);
                    g += grainy * 0.075;
                    if mat == 3 && local.z.abs() < 0.6 {
                        g += grain(q.z * 1600., 128.) * 0.135 * sat(0.002 / px)
                    }
                    if mat != 3 {
                        let tex = if mat == 17 { 235. } else { 516. };
                        let weft = repeat(u, 1. / tex).abs() * tex;
                        let warp = repeat(vv, 1. / (tex * 0.885)).abs() * (tex * 0.885);
                        g += ((weft * 1.4 + warp) - 0.60) * 0.095 * sat(0.0013 / px);
                        g += noise(u * 8., vv * 9.) * 0.076 + noise(u * 47., vv * 59.) * 0.045;
                    }
                }
                polish = if mat == 12 { 0.29 } else { 0.029 }
            }
            6 | 7 => {
                let y = (q.y / h.y + 1.) * 0.5;
                let az = angular(q.z, q.x);
                let s = az * h.x;
                let clay = mat == 7;
                let t = q.y;
                let flow = noise(s * 26., t * 5.);
                let pooled = noise(s * 13., t * 14.) + 0.53 * noise(s * 74., t * 49.);
                let groove = noise(s * 4., t * 133.) * 0.047;
                g += 0.135 * pooled + groove + 0.11 * flow;
                if p.kind == 5 {
                    let foot = 0.055 + flow * 0.014;
                    let lip = smooth(0.975 + flow * 0.009, 0.995, y);
                    let inside = q.x * local.x + q.z * local.z < -0.001;
                    if !clay {
                        base = mix(
                            base,
                            v(0.705, 0.488, 0.327),
                            1. - smooth(foot - 0.002, foot + 0.005, y),
                        );
                        base = mix(base, v(0.827, 0.704, 0.508), 0.65 * lip);
                        if p.detail > 0.61 {
                            let stripe = repeat(s + 0.0005 * flow, 0.018).abs();
                            g += 0.10 * (smooth(0.0, 0.006, stripe) - 0.5);
                        }
                        if p.detail > 0.34 && p.detail < 0.5 {
                            let y0 = y + flow * 0.005;
                            let ring = (y0 - 0.764).abs().min((y0 - 0.795).abs());
                            let line = 1. - smooth(0.0015, 0.007 + px, ring);
                            base = mix(base, v(0.82, 0.705, 0.477), 0.59 * line);
                        }
                    }
                    if inside {
                        base = base * (0.41 + 0.59 * smooth(0.18, 1., y));
                    }
                    if local.y > 0.92 && y < 0.06 {
                        base = base * 0.53
                    }
                }
                if !fast {
                    let flecks = grain(s * 671., t * 734.);
                    let fine = grain(s * 1493., t * 1720.);
                    let micro = sat(0.0015 / px);
                    g += 0.05 * noise(s * 133., t * 196.) + micro * (flecks * 0.056 + fine * 0.067);
                    let cell_x = s * 251.;
                    let cell_y = t * 260.;
                    let grit = grain(cell_x, cell_y);
                    if grit > 0.427 {
                        let d = grain(cell_x + 17., cell_y + 31.);
                        let dy = grain(cell_x + 91., cell_y + 11.);
                        let r = len(
                            frac(cell_x) - 0.5 - 0.56 * d,
                            frac(cell_y) - 0.5 - 0.56 * dy,
                        );
                        let edge = 0.06 + 1.77 * (grit - 0.427);
                        g -= 0.36 * micro * (1. - smooth(edge * 0.36, edge + px * 123., r));
                    }
                    let rib = (t * 1882. + flow * 1.3 + 0.5 * pooled).sin() * sat(0.0012 / px);
                    g += 0.013 * rib;
                    n = (n + v(
                        0.013 * flow + 0.006 * fine,
                        0.011 * rib + 0.015 * pooled + 0.013 * noise(s * 12., t * 264.),
                        0.012 * flow,
                    ))
                    .unit()
                }
                polish = if clay { 0.086 } else { 0.78 };
                reflective = if clay { 0.0 } else { 0.185 };
            }
            5 | 16 => {
                polish = 0.86;
                reflective = if mat == 16 { 0.63 } else { 0.47 };
                g += grain(vv * 524., u * 279.) * 0.068;
            }
            8 => {
                polish = 0.17;
                extra = 0.075 * sat(-n.dot(self.light.sun))
            }
            9 => {
                polish = 0.14;
                g += noise(q.x * 113., q.y * 117.) * 0.036;
                extra = 0.041
            }
            10 => {
                polish = 0.19;
                g += grain(q.x * 320., q.z * 349.) * 0.066
            }
            13 => polish = 0.29,
            _ => {
                if !fast {
                    g += grain(u * 801., vv * 992.) * 0.052
                }
            }
        }
        if let Some(lights) = c.virtual_lights {
            // The input lux is calibrated at the aim point in this virtual exposure model.
            // The cone has a soft shoulder and each emitter has a small finite aperture.
            let ao = self.light.contact(&self.parts, idx, world, n, fast);
            let ambient = (lights.ambient / 73.).min(3.);
            let mut illumination = v(1., 0.97, 0.92) * ambient;
            let mut specular = 0.;
            for spot in &lights.spots[..lights.count] {
                if spot.lux == 0. {
                    continue;
                }
                // A modest diffuse return from illuminated walls reaches upward-facing surfaces.
                let floor_bounce = sat(n.y) * 0.082 * (spot.lux / 300.)
                    / (1. + 0.16 * (world.x - spot.at.x).powi(2) + 0.12 * world.z.powi(2));
                illumination = illumination + v(1., 0.91, 0.80) * floor_bounce;
                let to_light = spot.at - world;
                let d2 = to_light.dot(to_light).max(0.01);
                let direction = to_light / d2.sqrt();
                let cone = smooth(spot.outer, spot.inner, (-direction).dot(spot.direction));
                let facing = sat(n.dot(direction));
                if cone <= 0. || facing <= 0. {
                    continue;
                }
                let strength =
                    spot.lux / 300. * (spot.target_distance2 / d2).min(3.) * cone * facing;
                let shadow = self.spot_shadow(idx, world, n, spot.at, fast);
                illumination = illumination + v(1., 0.962, 0.90) * (strength * shadow);
                let reflection = rx.reflect(n);
                specular +=
                    pow16(sat(reflection.dot(direction))) * strength * shadow * polish * 0.12;
            }
            let color = (base * illumination * (1. + g) + v(1., 0.96, 0.9) * specular) * ao;
            let shoulder = |x: f32| {
                if x > 0.87 {
                    0.87 + 0.13 * (x - 0.87) / (0.13 + x - 0.87)
                } else {
                    x
                }
            };
            return (
                v(shoulder(color.x), shoulder(color.y), shoulder(color.z)),
                1.,
            );
        }
        let sun = self.light.sun;
        let diffuse = sat(n.dot(sun));
        let shadow = if diffuse <= 0.01 {
            0.
        } else {
            self.light.shadow(&self.parts, idx, world, n, fast)
        };
        let ao = self.light.contact(&self.parts, idx, world, n, fast);
        let normal_up = sat(n.y * 0.5 + 0.5);
        let morning = match c.palette {
            1 => v(0.96, 1., 0.91),
            2 => v(1., 0.676, 0.37),
            _ => v(1., 0.913, 0.76),
        };
        let bounced = match c.palette {
            1 => v(0.618, 0.676, 0.596),
            2 => v(0.497, 0.402, 0.406),
            _ => v(0.631, 0.649, 0.684),
        };
        let ambient = mix(
            bounced * v(1.03, 0.879, 0.745),
            bounced * v(1.199, 1.197, 1.21),
            normal_up,
        );
        let key = morning * ((0.495 + 0.05 * normal_up) * diffuse.sqrt() * (0.07 + 0.93 * shadow));
        let fill = sat(n.z * 0.58 + n.x * 0.14 + 0.21) * 0.156;
        let light = ambient + key + splat(fill + extra) + self.light.bounce(world, n);
        let fresnel = pow4(1. - sat(-n.dot(rx)));
        let refl = rx.reflect(n);
        let specular = sat(sun.dot(refl));
        let spec = pow16(specular);
        let broad = pow4(specular);
        let highlight = polish * (0.076 * broad + 0.25 * spec + 0.6 * pow4(spec)) * shadow;
        let window = smooth(0.08, 0.34, refl.y) * smooth(-0.21, 0.28, -refl.z);
        let warm = if c.palette == 2 {
            v(1., 0.71, 0.42)
        } else {
            v(0.97, 0.958, 0.908)
        };
        let mut color = (base * light) * (1. + g);
        if reflective > 0. {
            let reflected = if fast {
                mix(v(0.51, 0.42, 0.34), v(0.91, 0.95, 1.), normal_up)
            } else {
                self.sky(c, refl)
            };
            let amount = reflective * (0.31 + 0.38 * window + 0.34 * fresnel);
            let env = mix(
                v(0.40, 0.325, 0.265),
                reflected,
                smooth(-0.23, 0.46, refl.y),
            );
            color = mix(color, env * (0.44 + 0.82 * normal_up), amount);
            let bar =
                smooth(-0.014, 0.008, refl.x + 0.62) * (1. - smooth(0.165, 0.201, refl.x + 0.62));
            color = color + warm * (bar * window * reflective * 0.4);
        }
        color = color
            + warm * (highlight + (0.021 + 0.085 * polish) * fresnel + 0.047 * polish * window);
        color = color * ao;
        if mat == 3 && p.texture > 0 && local.z > 0.68 {
            // A cream paper surface reflects the broad room light. Keep ink
            // contrast when reading in the shade or against the sunset.
            color = mix(color, base * v(0.998, 0.994, 0.982), 0.72);
        }
        // Gentle highlight roll-off keeps porcelain distinct from its background.
        let shoulder = |x: f32| {
            if x > 0.87 {
                0.87 + 0.13 * (x - 0.87) / (0.13 + x - 0.87)
            } else {
                x
            }
        };
        // The later mesh pass can only remove sunlight still reaching this surface.
        // This also prevents silhouettes on shaded floors behind a solid counter.
        let visibility = if c.receiver_mask {
            smooth(0., 0.25, diffuse) * smooth(0.05, 1., shadow)
        } else {
            1.
        };
        (
            v(shoulder(color.x), shoulder(color.y), shoulder(color.z)),
            visibility,
        )
    }
}
