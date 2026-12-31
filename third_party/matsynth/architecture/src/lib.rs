// SPDX-License-Identifier: MPL-2.0
// Copyright 2026 Forma contributors. An offline tile adapter for Matsynth's solids.
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
// If a copy of the MPL was not distributed with this file, see https://mozilla.org/MPL/2.0/.

pub mod solid;
use solid::{At, Matter, Raw};
use std::cell::RefCell;

// Physical field of view in metres. This stays fixed as the pixel footprint shrinks.
fn span(m: Matter) -> f32 {
    match m {
        Matter::BrushedSteel | Matter::Aluminium => 0.108,
        Matter::Linen | Matter::Leather => 0.07936, // 128 yarn pitches
        Matter::Granite | Matter::Quartz | Matter::Carpet => 0.18,
        Matter::Stone | Matter::Brick | Matter::Concrete => 0.48,
        Matter::Pine | Matter::Oak | Matter::Floorboard | Matter::Maple => 0.32,
        _ => 0.24,
    }
}

fn blend(a: Raw, b: Raw, t: f32) -> Raw {
    Raw {
        c: solid::mix(a.c, b.c, t),
        h: solid::lerp(a.h, b.h, t),
        r: solid::lerp(a.r, b.r, t),
    }
}

// A cut through a solid isn't intrinsically periodic. Cross-fade translated
// samples only in the overlap. All three fields meet with zero blend slope.
// Unlike mirroring, this preserves the grain direction and tangent handedness.
fn tile(m: Matter, at: &At, u: f32, v: f32, width: f32) -> Raw {
    let tx = solid::ss(0.87, 1.0, u);
    let ty = solid::ss(0.87, 1.0, v);
    let row = |y: f32| {
        let sample = |x: f32| {
            let p = [(x - 0.435) * width, (0.435 - y) * width, at.half[2]];
            solid::raw_tile(m, at, p)
        };
        let a = sample(u);
        if tx == 0.0 {
            a
        } else {
            blend(a, sample(u - 1.0), tx)
        }
    };
    let a = row(v);
    if ty == 0.0 {
        a
    } else {
        blend(a, row(v - 1.0), ty)
    }
}

fn byte(x: f32) -> u8 {
    (x * 255.0 + 0.5) as u8
}

fn bake(m: Matter, n: usize, seed: u32, out: &mut Vec<u8>) {
    let width = span(m);
    let px = width / n as f32;
    let at = At {
        seed,
        px,
        half: [width * 0.65, width * 0.65, 0.012],
        ..Default::default()
    };
    // Lookup table for the exact IEC sRGB transfer function, linear inputs.
    let srgb: [u8; 4097] = std::array::from_fn(|i| {
        let x = i as f32 / 4096.0;
        byte(if x <= 0.0031308 {
            12.92 * x
        } else {
            1.055 * x.powf(1.0 / 2.4) - 0.055
        })
    });
    let count = n * n;
    out.resize(count * 10, 0);
    let (albedo, rest) = out.split_at_mut(count * 4);
    let (normal, surface) = rest.split_at_mut(count * 4);
    let mut heights = vec![0.0; count];
    let mut lo = f32::INFINITY;
    let mut hi = f32::NEG_INFINITY;
    for y in 0..n {
        for x in 0..n {
            let i = y * n + x;
            let t = tile(
                m,
                &at,
                (x as f32 + 0.5) / n as f32,
                (y as f32 + 0.5) / n as f32,
                width,
            );
            let rgb =
                t.c.map(|c| srgb[(c.clamp(0.003, 0.92) * 4096.0 + 0.5) as usize]);
            albedo[i * 4..i * 4 + 3].copy_from_slice(&rgb);
            albedo[i * 4 + 3] = 255;
            surface[i * 2 + 1] = byte(t.r.clamp(0.04, 1.0));
            heights[i] = t.h;
            lo = lo.min(t.h);
            hi = hi.max(t.h);
        }
    }
    // Differentiate the wrapped, unquantized relief once. PNG rows run
    // downwards, whereas +Y on an OpenGL tangent normal points upwards.
    for y in 0..n {
        let top = ((y + n - 1) % n) * n;
        let bottom = ((y + 1) % n) * n;
        for x in 0..n {
            let i = y * n + x;
            let dx = heights[y * n + (x + n - 1) % n] - heights[y * n + (x + 1) % n];
            let dy = heights[bottom + x] - heights[top + x];
            let [r, g, b] = solid::unit3([dx, dy, 2.0 * px]).map(|c| byte(c * 0.5 + 0.5));
            normal[4 * i..4 * i + 4].copy_from_slice(&[r, g, b, 255]);
            surface[2 * i] = if hi > lo {
                byte((heights[i] - lo) / (hi - lo))
            } else {
                128
            };
        }
    }
}

thread_local! {
    static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// Borrowed RGBA8 albedo, RGBA8 normal, RG8 (height, roughness). Read the
/// three consecutive planes before the next call on this module instance.
#[unsafe(no_mangle)]
pub extern "C" fn synthesize(id: u32, size: u32, seed: u32) -> *const u8 {
    let Some(&m) = Matter::ALL.get(id as usize) else {
        return std::ptr::null();
    };
    if !matches!(m, Matter::Oak | Matter::Drywall | Matter::Brick | Matter::BrushedSteel | Matter::Stone) {
        return std::ptr::null();
    }
    if !(1..=4096).contains(&size) {
        return std::ptr::null();
    }
    OUTPUT.with_borrow_mut(|out| {
        bake(m, size as usize, seed, out);
        out.as_ptr()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_axis_limits_match_for_every_solid() {
        for &m in Matter::ALL {
            if !matches!(m, Matter::Oak | Matter::Drywall | Matter::Brick | Matter::BrushedSteel | Matter::Stone) { continue; }
            let width = span(m);
            let at = At {
                seed: 71,
                half: [width * 0.65, width * 0.65, 0.012],
                ..Default::default()
            };
            let sample = |u, v| {
                let Raw {
                    c: [r, g, b],
                    h,
                    r: rough,
                } = tile(m, &at, u, v, width);
                [r, g, b, h, rough]
            };
            for i in 0..=31 {
                let t = i as f32 / 31.;
                for (a, b) in [
                    (sample(t, 0.), sample(t, 1.)),
                    (sample(0., t), sample(1., t)),
                ] {
                    for (x, y) in a.into_iter().zip(b) {
                        assert!((x - y).abs() < 0.000001, "{m:?}, {t}, {x} != {y}");
                    }
                }
            }
        }
    }
}
