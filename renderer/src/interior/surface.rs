//! Approximate area-light transport, continuous object-local upholstery, and floor contact.
//! Textures stay fixed to the material through every rotation and zoom.
use super::solid::*;
use crate::math::*;

#[inline(always)]
fn noise(x: f32, y: f32) -> f32 {
    let u = frac(x);
    let v = frac(y);
    let a = u * u * (3. - 2. * u);
    let b = v * v * (3. - 2. * v);
    (grain(x, y) * (1. - a) + grain(x + 1., y) * a) * (1. - b)
        + (grain(x, y + 1.) * (1. - a) + grain(x + 1., y + 1.) * a) * b
}
#[inline(always)]
fn pow4(t: f32) -> f32 {
    sq(sq(t))
}
#[inline(always)]
fn pow16(t: f32) -> f32 {
    pow4(pow4(t))
}

fn ambient(p: V, normal: V, idx: usize, pieces: &[Piece], sun: V, fast: bool) -> (f32, f32) {
    let mut inner: f32 = 1.;
    let mut outer: f32 = 1.;
    let mut visibility: f32 = 1.;
    for (j, a) in pieces.iter().enumerate() {
        if j == idx || a.form == LEG {
            continue;
        }
        let d = p - a.pos;
        let b = a.half;
        if d.y.abs() > b.y + 0.82 || d.dot(d) > b.dot(b) + 2.5 {
            continue;
        }
        let l = a.local(d);
        let q = a.edge(l);
        let margin = q.x.max(q.y.max(q.z));
        if margin < 0.44 {
            let n = a.local(normal);
            let test = |k: f32| {
                let c = a.edge(l + n * k);
                box3(c.x, c.y, c.z, a.round).max(0.) / k
            };
            if margin < 0.076 {
                inner = inner.min(test(0.034));
            }
            outer = outer.min(test(0.187));
        }
        if !fast && visibility > 0. && margin < 0.99 {
            let (near, far) = bounds(l, a.local(sun), a.half - splat(a.round * 0.26));
            if far >= near.max(0.009) && near < 1.4 {
                let span = far - near.max(0.);
                let coverage = smooth(0., 0.035 + 0.23 * near.max(0.), span);
                visibility = visibility.min(1. - coverage);
            }
        }
    }
    let under = smooth(0., 0.32, p.y);
    let ao = (0.64 + 0.36 * inner.min(1.).sqrt())
        * (0.72 + 0.28 * outer.min(1.))
        * (0.80 + 0.20 * under);
    (ao, visibility)
}

pub(super) fn shade(
    pieces: &[Piece],
    idx: usize,
    q: V,
    view: V,
    fast: bool,
    px: f32,
    sun: V,
    canopy: bool,
) -> V {
    let a = &pieces[idx];
    let p = a.pos + a.world(q);
    let mut nl = a.normal(q);
    let leather = a.finish == LEATHER;
    let cloth = !leather && a.finish != METAL && a.finish != WOOD;
    let mut grain_value = 0.;
    let mut trim = 1.;
    let mut sheen = 1.;
    let mut edge_light = 0.;
    let warp = if a.form == SEAT { v(q.x, q.z, q.y) } else { q };
    let n = if a.form == SEAT {
        v(nl.x, nl.z, nl.y)
    } else {
        nl
    };
    let u = warp.x + warp.z * n.x.abs();
    let vcoord = warp.y + warp.z * n.y.abs();
    let base_u = u + 0.67 * a.half.x + 0.325 * a.pos.y;
    if a.form != LEG {
        let edge = a.edge(q);
        let bulged = a.form == SEAT || a.form == BACK;
        let radius = a.round.max(0.009);
        // A piped welt follows the tangency band on the outside of the upholstery.
        // Its double stitch is filtered to the footprint of a pixel.
        let path = if bulged {
            (n.z.abs() - 0.565) * radius
        } else {
            let lo = edge.x.min(edge.y).min(edge.z);
            let hi = edge.x.max(edge.y).max(edge.z);
            edge.x + edge.y + edge.z - lo - hi + radius * 1.06
        };
        let seam = if a.form == BOLSTER {
            (q.x.abs() - a.half.x + 0.027).abs()
        } else {
            path.abs()
        };
        let aa = px.clamp(0.00038, 0.0038);
        let sharp = 1. - smooth(0.0002, 0.00165 + aa, seam);
        let raised = 1. - smooth(0.0001, 0.00195 + aa, (path - 0.0032).abs());
        if a.form == BOLSTER || bulged || a.round < 0.05 {
            trim -= (if bulged { 0.27 } else { 0.093 }) * sharp;
            edge_light += (if bulged { 0.047 } else { 0.019 }) * raised;
            if !fast && px < 0.0038 {
                let stitch = 1. - smooth(0., 0.0008 + aa, (path - 0.0066).abs());
                trim -= (if bulged { 0.18 } else { 0.062 })
                    * stitch
                    * (0.62 + grain((u + vcoord) * 260., 13.));
            }
        }
        if a.stitch < 0. {
            let spacing = (2. * a.half.x / -a.stitch).max(0.04);
            let h = repeat(q.x + a.half.x, spacing);
            let line = (1. - smooth(0.00035, 0.0017 + aa, h.abs()))
                * smooth(0.018, 0.09, a.half.x - q.x.abs());
            trim -= line * 0.14 + 0.027 * pow4(sat(1. - h.abs() / 0.026));
            edge_light += 0.025 * sat(1. - (h - 0.006).abs() / 0.006);
        }
        if !fast {
            let g = grain(u * 611., vcoord * 668.);
            let fine = grain(u * 1607., vcoord * 1491.);
            let micro = sat(0.002 / px);
            let mottled =
                noise(base_u * 8., vcoord * 9.) * 0.060 + noise(u * 31., vcoord * 33.) * 0.027;
            grain_value += mottled
                + (g + 0.5 * fine) * (if leather { 0.063 } else { 0.115 }) * (0.58 + 0.42 * micro);
            if cloth {
                let ribs = if a.finish == CORD { 127. } else { 451. };
                let rib = repeat(u + 0.003 * noise(u * 3., vcoord * 4.), 1. / ribs) * ribs;
                let strand = 1. - smooth(0.28, 0.48, rib.abs());
                grain_value += (strand - 0.72)
                    * sat(1. / (ribs * 1.9 * px))
                    * (if a.finish == CORD { 0.165 } else { 0.074 });
            }
            if bulged {
                // A tension wrinkle fans out from the compressed boundary. Its
                // normal and polish change at grazing incidence, not its silhouette.
                let h = if a.form == SEAT { a.half.z } else { a.half.y };
                let ex = (a.half.x - warp.x.abs()).max(0.);
                let ey = (h - warp.y.abs()).max(0.);
                let reach = ex.min(ey);
                let across = if ex < ey {
                    warp.y + 0.5 * warp.z
                } else {
                    warp.x + 0.3 * warp.z
                };
                let stress = pow4(sat(1. - reach / 0.22));
                let u0 = across
                    + 0.017 * noise(across * 8., reach * 15.)
                    + reach * noise(across * 4., 1.);
                let w0 = noise(u0 * 114., reach * 8.) + 0.67 * noise(u0 * 195., reach * 15.);
                let fold = stress * w0 * (if leather { 0.13 } else { 0.09 });
                let low = noise(base_u * 10., vcoord * 13.);
                nl = (nl
                    + v(
                        fold + g * 0.038,
                        low * 0.098 + fold * 0.46,
                        low * 0.11 + fold * 0.34,
                    ))
                .unit();
                grain_value += fold * 0.46 + low * 0.034;
                sheen = 0.88 + 0.42 * noise(u * 42., vcoord * 39.) + fine * 0.2;
            }
        }
    }
    let normal = a.world(nl);
    let (occlusion, direct) = ambient(p, normal, idx, pieces, sun, fast);
    let eye = (-view).unit();
    let fresnel = pow4(1. - sat(normal.dot(eye)));
    let mut c = if a.finish == METAL {
        let r = (-eye).reflect(normal);
        let window = smooth(0.14, 0.33, -r.x) * smooth(-0.32, -0.1, r.y);
        let soft = smooth(-0.85, 0.08, r.y) - smooth(0.08, 0.34, r.y);
        let glint = pow16(sat(r.dot(sun))) + pow16(sat(-r.x));
        v(0.735, 0.694, 0.653)
            * (0.47 + 0.66 * soft + 0.38 * window + 0.73 * glint + 0.25 * fresnel)
            * occlusion
    } else {
        let light = normal.dot(sun);
        let up = sat((normal.y + 0.2) / 1.2);
        let bounced = sat(0.55 - 0.48 * normal.z - 0.25 * normal.x);
        let ambient =
            v(0.62, 0.538, 0.484) + v(0.146, 0.159, 0.154) * up + v(0.177, 0.166, 0.161) * bounced;
        let key = v(0.315, 0.327, 0.32) * (sat(light * 0.88 + 0.20) * (0.32 + 0.68 * direct));
        let reflect = (-eye).reflect(normal);
        let half = (sun + eye).unit();
        let spec = sat(half.dot(normal));
        let broad = pow4(spec);
        let polish = pow16(spec);
        let specular = if leather {
            0.038 * broad + 0.078 * polish + 0.115 * pow4(polish)
        } else if a.finish == WOOD {
            0.13 * polish
        } else {
            0.052 * broad + 0.027 * polish
        };
        let window = smooth(0.15, 0.92, -reflect.x) * smooth(-0.46, 0.45, reflect.y);
        let soft = (0.4 + 0.6 * direct)
            * (specular * sheen + window * (if leather { 0.079 } else { 0.028 }));
        let rim = (if leather { 0.18 } else { 0.13 }) * fresnel;
        let albedo = a.color * (1. + grain_value) * trim;
        ((ambient + key) * albedo + v(1., 0.956, 0.87) * (soft + rim + edge_light)) * occlusion
    };
    // Diffuse skylight is modulated by a soft canopy near the window. The
    // projected coordinates are stationary in the room, including during drags.
    if canopy && !fast && p.x > 0. && p.x < 2.7 && p.z > 0. {
        let a0 = p.z - 0.45 * p.x;
        let b0 = p.y + 0.58 * p.x;
        let weight =
            smooth(0.1, 0.6, p.x) * smooth(2.7, 1.1, p.x) * sat(normal.dot(sun) * 0.8 + 0.29);
        let veil = 0.67 * noise(6. * a0, 4. * b0)
            + 0.55 * noise(13. * a0, 18. * b0)
            + 0.19 * noise(a0 * 32., b0 * 27.);
        let light = (smooth(0.016, 0.31, veil) - 0.23) * weight * occlusion * direct;
        c = c + v(0.263, 0.239, 0.201) * light;
    }
    c
}

#[inline]
pub(super) fn shadow(p: V, shapes: &[&Piece], light: V) -> f32 {
    let mut base: f32 = 0.;
    let mut sun: f32 = 0.;
    let mut contact: f32 = 0.;
    for a in shapes {
        let d = p - a.pos;
        // Cheap conservative reject before projecting all three axes.
        let reach = a.half.x + a.half.y + a.half.z + 1.25;
        if d.x.abs() > reach || d.z.abs() > reach {
            continue;
        }
        // Project all three oriented half axes onto the floor. A back cushion
        // rotated onto its face uses its original height as footprint depth.
        let horizontal = v(a.u.x, 0., a.u.z);
        let axis = if horizontal.dot(horizontal) > 1e-8 {
            horizontal.unit()
        } else {
            v(a.v.z, 0., -a.v.x).unit()
        };
        let across = v(-axis.z, 0., axis.x);
        let extent = |dir: V| {
            a.half.x * a.u.dot(dir).abs()
                + a.half.y * a.v.dot(dir).abs()
                + a.half.z * a.w.dot(dir).abs()
        };
        let hx = extent(axis);
        let hz = extent(across);
        let reach = hx + hz + 1.25;
        if d.x.abs() > reach || d.z.abs() > reach {
            continue;
        }
        let u = d.dot(axis);
        let w = d.dot(across);
        let ex = u.abs() - hx;
        let ez = w.abs() - hz;
        if a.form == LEG {
            if ex < 0.14 && ez < 0.14 {
                let r = len(u, w) - a.half.x * 0.81;
                contact = contact
                    .max(0.55 * (1. - smooth(0., 0.026, r)) + 0.21 * (1. - smooth(0., 0.083, r)));
            }
            continue;
        }
        let height = (a.pos.y - extent(v(0., 1., 0.))).clamp(0., 0.36);
        let dist = rounded2(ex, ez, 0.058);
        let occlusion = (1. - smooth(-0.16, 0.112 + height * 0.94, dist)) * 0.45
            + (1. - smooth(-0.08, 0.44 + height * 0.7, dist)) * 0.15;
        base = base.max(occlusion);
        let offset = v(-0.32 * light.x.signum(), 0., 0.07);
        let cast = rounded2(
            (u - offset.dot(axis)).abs() - hx,
            (w - offset.dot(across)).abs() - hz,
            0.06,
        );
        sun = sun.max((1. - smooth(-0.145, 0.255, cast)) * 0.24);
        contact = contact.max(
            (1. - smooth(-0.022, 0.025 + height * 1.08, dist))
                * 0.38
                * (1. - smooth(0.02, 0.11, height)),
        );
    }
    (1. - base) * (1. - sun) * (1. - contact)
}

#[cfg(test)]
mod shadow_tests {
    use super::*;

    #[test]
    fn fallen_back_cushion_contacts_floor_and_projects_its_full_depth() {
        let mut q = [
            0.,
            0.12,
            0.,
            0.50,
            0.30,
            0.12,
            0.,
            std::f32::consts::FRAC_PI_2,
            0.,
            0.04,
            0.,
            2.,
            1.,
            0.,
            1.,
            0.,
            0.,
            1.,
        ];
        let cushion = Piece::decode(&q).unwrap();
        assert!(
            cushion
                .sdf(cushion.local(v(0., 0., 0.) - cushion.pos))
                .abs()
                < 0.00001
        );
        let light = v(-1., 1., 0.).unit();
        let at = |z| shadow(v(0., 0., z), &[&cushion], light);
        assert!(at(0.27) < at(0.7));
        assert!(at(-0.27) < at(-0.7));
        q[1] = 0.4;
        let floating = Piece::decode(&q).unwrap();
        assert!(
            shadow(v(0., 0., 0.), &[&cushion], light) < shadow(v(0., 0., 0.), &[&floating], light)
        );
    }

    #[test]
    fn cast_shadow_switches_sides_with_the_light() {
        let q = [
            0.,
            0.12,
            0.,
            0.50,
            0.30,
            0.12,
            0.,
            std::f32::consts::FRAC_PI_2,
            0.,
            0.04,
            0.,
            2.,
            1.,
            0.,
            1.,
            0.,
            0.,
            1.,
        ];
        let cushion = Piece::decode(&q).unwrap();
        let right = v(0.75, 0., 0.07);
        let left = v(-0.75, 0., 0.07);
        let from_left = v(-1., 1., 0.).unit();
        let from_right = v(1., 1., 0.).unit();
        assert!(shadow(right, &[&cushion], from_left) < shadow(left, &[&cushion], from_left));
        assert!(shadow(left, &[&cushion], from_right) < shadow(right, &[&cushion], from_right));
    }
}
