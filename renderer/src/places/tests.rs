use super::*;

fn object(kind: u32, at: [f32; 3], size: [f32; 3], owner: u32) -> [f32; 22] {
    let mut p = [0.; 22];
    p[0] = kind as f32;
    p[1..4].copy_from_slice(&at);
    p[4..7].copy_from_slice(&size);
    p[10] = 0xa18d72 as f32;
    p[11] = 1.;
    p[12] = owner as f32;
    p[13] = 0.04;
    p[14] = 0.3;
    if kind == 5 {
        p[17..22].copy_from_slice(&[0.19, 0.36, 0.23, 0.42, 0.04]);
    }
    p
}

fn view(width: usize, height: usize) -> [f32; 14] {
    [
        width as f32,
        height as f32,
        0.,
        0.,
        0.,
        0.,
        0.,
        61.,
        0.,
        0.,
        0.,
        1.,
        1.,
        1.,
    ]
}

fn compare_brute(space: &Space) {
    let cam = space.view.unwrap();
    let n = cam.w * cam.h;
    let mut colors = vec![0; n];
    let mut depths = vec![0; n];
    let mut ids = vec![0; n];
    space.band(0, cam.h, &mut colors, &mut depths, &mut ids);
    let mut hits = 0;
    for y in 0..cam.h {
        for x in 0..cam.w {
            let ray = cam.base(y) + cam.right * (x as f32 / cam.f);
            let scale = ray.dot(ray).sqrt();
            let rd = ray / scale;
            let mut z = 1000.;
            let mut owner = 0u16;
            for p in &space.parts {
                let eps = if cam.fast { 0.00022 } else { 0.000025 };
                if let Some((t, _)) = p.trace_unit(cam.eye, rd, z, eps, cam.fast) {
                    if t > 0.00001 && t < z {
                        z = t;
                        owner = p.owner as u16;
                    }
                }
            }
            let i = y * cam.w + x;
            assert_eq!(ids[i], owner, "owner at {x},{y}");
            let want = if owner == 0 {
                0
            } else {
                (z / scale * 1000. + 0.5).clamp(1., 65535.) as u16
            };
            assert!(
                (depths[i] as i32 - want as i32).abs() <= 1,
                "depth at {x},{y}: actual {} expected {want}",
                depths[i]
            );
            hits += usize::from(owner != 0);
        }
    }
    assert!(hits > 0, "test scene must intersect at least one pixel");
}

#[test]
fn projected_hulls_match_brute_force_for_shapes_and_oblique_view() {
    let mut stream = Vec::new();
    let mut box_a = object(0, [-0.85, 0.0, -3.], [0.9, 1.1, 0.75], 1);
    box_a[7..10].copy_from_slice(&[0.2, 0.48, -0.15]);
    let mut oval = object(1, [0.1, 0.15, -3.4], [0.8, 1.4, 0.65], 2);
    oval[7..10].copy_from_slice(&[-0.28, 0.3, 0.2]);
    let mut pot = object(5, [1.1, -0.2, -3.1], [0.8, 1., 0.8], 3);
    pot[8] = 0.3;
    for p in [box_a, oval, pot] {
        stream.extend_from_slice(&p);
    }
    for (yaw, pitch, fast) in [(0., 0., 0.), (0.22, -0.09, 0.), (-0.14, 0.08, 1.)] {
        let mut space = Space::default();
        assert!(space.set(&stream));
        let mut cfg = view(72, 50);
        cfg[5] = yaw;
        cfg[6] = pitch;
        cfg[8] = fast;
        assert!(space.prepare(&cfg));
        compare_brute(&space);
    }
}

#[test]
fn clipped_box_containing_camera_matches_brute_force() {
    let mut p = object(0, [0., 0., -0.04], [0.30, 0.26, 0.20], 9);
    p[13] = 0.015;
    let mut s = Space::default();
    assert!(s.set(&p));
    assert!(s.prepare(&view(32, 24)));
    compare_brute(&s);
}

#[test]
fn invalid_scene_and_view_leave_existing_state_and_reject_bad_texture() {
    let mut s = Space::default();
    let p = object(0, [0., 0., -2.], [1., 1., 1.], 4);
    assert!(s.set(&p));
    assert!(!s.set(&p[..21]));
    assert_eq!(s.parts.len(), 1);
    let mut bad = p;
    bad[4] = -1.;
    assert!(!s.set(&bad));
    assert_eq!(s.parts[0].owner, 4);
    let mut cfg = view(32, 24);
    cfg[7] = 111.;
    assert!(!s.prepare(&cfg));
    cfg[7] = 60.;
    cfg[2] = f32::NAN;
    assert!(!s.prepare(&cfg));
    let pixels = [0xff0000ffu32; 4];
    unsafe {
        assert_eq!(places_texture(&mut s, 129, pixels.as_ptr(), 2, 2), 0);
        assert_eq!(places_texture(&mut s, 1, pixels.as_ptr(), 1, 4), 0);
        assert_eq!(places_texture(&mut s, 1, pixels.as_ptr(), 2, 2), 1);
    }
    let sample = s.textures[1].as_ref().unwrap().sample(0.5, 0.5, false);
    assert!(sample.x > 0.99 && sample.y < 0.01 && sample.z < 0.01);
}

#[test]
fn debug_and_tile_partition_preserve_owner_and_depth() {
    let p = object(0, [0., 0., -2.], [1., 1., 1.], 4);
    let mut s = Space::default();
    assert!(s.set(&p));
    let mut cfg = view(32, 24);
    assert!(s.prepare(&cfg));
    let mut a = vec![0; 32 * 24];
    let mut d = vec![0; 32 * 24];
    let mut id = vec![0; 32 * 24];
    s.band(0, 24, &mut a, &mut d, &mut id);
    cfg[12] = 0.;
    assert!(s.prepare(&cfg));
    let mut b = vec![0; 32 * 24];
    let mut dd = vec![0; 32 * 24];
    let mut ii = vec![0; 32 * 24];
    s.band(
        0,
        11,
        &mut b[..32 * 11],
        &mut dd[..32 * 11],
        &mut ii[..32 * 11],
    );
    s.band(
        11,
        24,
        &mut b[32 * 11..],
        &mut dd[32 * 11..],
        &mut ii[32 * 11..],
    );
    assert_eq!(id, ii);
    assert_eq!(d, dd);
    assert!(id.iter().any(|x| *x == 4));
    assert!(id.contains(&0));
}

#[test]
fn tiny_surface_in_front_of_near_plane_matches_brute_force() {
    let mut p = object(0, [0., 0., -0.0003], [0.0002, 0.0002, 0.0002], 11);
    p[13] = 0.;
    let mut s = Space::default();
    assert!(s.set(&p));
    assert!(s.prepare(&view(33, 25)));
    compare_brute(&s);
}

#[test]
fn overlapping_objects_choose_the_nearest_owner_independently_of_order() {
    let mut back = object(1, [0., 0., -3.], [2., 2., 2.], 2);
    back[8] = 0.4;
    let front = object(0, [0., 0., -2.], [0.9, 0.9, 0.5], 1);
    for ordered in [[back, front], [front, back]] {
        let mut packed = Vec::new();
        for item in ordered {
            packed.extend_from_slice(&item);
        }
        let mut s = Space::default();
        assert!(s.set(&packed));
        assert!(s.prepare(&view(41, 31)));
        compare_brute(&s);
        let mut c = vec![0; 41 * 31];
        let mut d = vec![0; 41 * 31];
        let mut ids = vec![0; 41 * 31];
        s.band(0, 31, &mut c, &mut d, &mut ids);
        assert_eq!(ids[15 * 41 + 20], 1);
        assert!(ids.contains(&2));
    }
}

#[test]
fn band_ffi_writes_packed_stripe_and_rejects_invalid_ranges() {
    let p = object(1, [0., 0., -2.], [1., 1., 1.], 21);
    let mut s = Space::default();
    assert!(s.set(&p));
    assert!(s.prepare(&view(31, 23)));
    let n = 31 * 9;
    let mut color = vec![0; n];
    let mut depth = vec![0; n];
    let mut ids = vec![0; n];
    let count = s.band(3, 12, &mut color, &mut depth, &mut ids);
    let mut out = vec![0xa5a5a5a5u32; 2 * n + 1];
    unsafe {
        assert_eq!(places_band(&mut s, out.as_mut_ptr(), 3, 12), count);
        assert_eq!(&out[..n], color);
        assert_eq!(
            std::slice::from_raw_parts(out.as_ptr().add(n) as *const u16, n),
            depth
        );
        assert_eq!(
            std::slice::from_raw_parts((out.as_ptr().add(n) as *const u16).add(n), n),
            ids
        );
        assert_eq!(out[2 * n], 0xa5a5a5a5);
        assert_eq!(places_band(&mut s, out.as_mut_ptr(), 12, 12), 0);
        assert_eq!(places_band(&mut s, out.as_mut_ptr(), 0, 24), 0);
    }
}

#[test]
fn varied_camera_angles_and_slender_rotated_shapes_match_brute_force() {
    let mut stream = Vec::new();
    for i in 0..6 {
        let mut p = object(
            if i % 2 == 0 { 0 } else { 1 },
            [
                (i as f32 - 2.5) * 0.36,
                (i as f32 - 2.5) * 0.11,
                -2.4 - (i % 3) as f32 * 0.43,
            ],
            [0.15 + 0.08 * i as f32, 0.85, 0.27],
            i + 1,
        );
        p[7..10].copy_from_slice(&[0.13 * i as f32, 0.31 * i as f32, -0.19 * i as f32]);
        p[13] = 0.035;
        stream.extend_from_slice(&p);
    }
    for angle in [-0.38_f32, -0.2, 0., 0.2, 0.38] {
        let mut s = Space::default();
        assert!(s.set(&stream));
        let mut cfg = view(45, 33);
        cfg[5] = angle;
        cfg[6] = angle * -0.3;
        assert!(s.prepare(&cfg));
        compare_brute(&s);
    }
}

#[test]
fn map_reuses_a_plane_and_keeps_non_book_assets() {
    let mut s = Space::default();
    unsafe {
        assert!(places_map(&mut s, 129, 2, 2).is_null());
        assert!(places_map(&mut s, 0, 4096, 4096).is_null());
        for i in [0, 1, 2, 3, 128] {
            let ptr = places_map(&mut s, i, 32, 32);
            assert!(!ptr.is_null());
            *ptr = 0x12345678;
            assert_eq!(places_map(&mut s, i, 32, 32), ptr);
            assert_eq!(s.textures[i].as_ref().unwrap().px[0], 0x12345678);
        }
        places_trim(&mut s, 1);
        for i in [0, 1, 128] {
            assert!(s.textures[i].is_some())
        }
        for i in [2, 3] {
            assert!(s.textures[i].is_none())
        }
    }
}

#[test]
fn localized_profile_edits_match_the_full_image_including_depth_and_owner() {
    let (w, h) = (99, 71);
    let n = w * h;
    let mut checks = 0;
    let mut reused = 0;
    let mut ground = object(0, [0., -0.065, 0.], [7., 0.13, 7.], 1);
    ground[13] = 0.;
    let side = object(0, [0.38, 0.135, 0.17], [0.18, 0.27, 0.22], 3);
    let back = object(0, [0., 1.2, -1.3], [4., 2.4, 0.08], 4);
    let base = object(2, [0., 0.012, 0.], [0.50, 0.024, 0.50], 5);
    for k in 0..36 {
        let mut cfg = view(w, h);
        let yaw = k as f32 * 0.54;
        let pitch = 0.02 + ((k * 7) % 11) as f32 * 0.095;
        let r = if k % 4 == 0 { 0.61 } else { 1.26 };
        cfg[2] = yaw.sin() * r * pitch.cos();
        cfg[3] = 0.2 + pitch.sin() * r;
        cfg[4] = yaw.cos() * r * pitch.cos();
        cfg[5] = -yaw;
        cfg[6] = -pitch;
        cfg[7] = if k % 3 == 0 { 47. } else { 35. };
        cfg[8] = 1.;
        cfg[10] = (k % 3) as f32;
        cfg[12] = if k % 9 == 0 { 1. } else { 0. };
        cfg[13] = 0.;
        let mut p = object(5, [0., 0.214, 0.], [0.29, 0.38, 0.29], 2);
        p[11] = 6.;
        p[17..].copy_from_slice(&[0.068, 0.145, 0.041, 0.51, 0.005]);
        let mut q = p;
        q[1] = if k % 4 == 1 { 0.125 } else { 0. };
        q[3] = if k % 4 == 2 { -0.18 } else { 0. };
        q[4] = 0.266;
        q[5] = 0.318;
        q[6] = 0.266;
        q[2] = q[5] * 0.5 + 0.024;
        q[8] = 0.71;
        q[10] = 0x387361 as f32;
        q[17..].copy_from_slice(&[0.046, 0.133, 0.09, 0.27, 0.006]);
        let mut a = Space::default();
        assert!(a.set(&[ground, side, base, back, p].concat()) && a.prepare(&cfg));
        let mut b = Space::default();
        assert!(b.set(&[ground, side, base, back, q].concat()) && b.prepare(&cfg));
        let mut color = vec![0; n];
        let mut depth = vec![0; n];
        let mut owner = vec![0; n];
        a.band(0, h, &mut color, &mut depth, &mut owner);
        let mut reference = vec![0; n];
        let mut full_z = vec![0; n];
        let mut full_id = vec![0; n];
        b.band(0, h, &mut reference, &mut full_z, &mut full_id);
        let mut spans = vec![0u16; 2 * h];
        let delta = [p, q].concat();
        unsafe {
            assert_eq!(
                damage::places_damage(
                    cfg.as_ptr(),
                    delta.as_ptr(),
                    depth.as_ptr(),
                    spans.as_mut_ptr()
                ),
                1
            );
            assert_eq!(damage::places_clip(&mut b, spans.as_ptr(), spans.len()), 1);
        }
        reused += n - b.spans.iter().map(|(l, r)| r - l).sum::<usize>();
        b.band(0, h, &mut color, &mut depth, &mut owner);
        for i in 0..n {
            assert_eq!(
                (color[i], depth[i], owner[i]),
                (reference[i], full_z[i], full_id[i]),
                "palette/view {k} at ({},{})",
                i % w,
                i / w
            );
            checks += 1;
        }
        assert!(b.prepare(&cfg) && b.spans.is_empty());
    }
    assert_eq!(checks, 36 * n);
    assert!(reused > checks / 4);
}
#[test]
fn no_reuse_for_unrelated_materials_camera_modes_or_invalid_ranges() {
    let mut s = Space::default();
    let mut cfg = view(10, 10);
    let mut p = object(5, [0., 0., -2.], [1., 1., 1.], 7);
    let depth = [0; 100];
    let mut spans = [0u16; 20];
    let mut call = |config: &[f32; 14], p: [f32; 22]| unsafe {
        damage::places_damage(
            config.as_ptr(),
            [p, p].concat().as_ptr(),
            depth.as_ptr(),
            spans.as_mut_ptr(),
        )
    };
    assert_eq!(call(&cfg, p), 0);
    cfg[8] = 1.;
    assert_eq!(call(&cfg, p), 1);
    p[7] = 0.01;
    assert_eq!(call(&cfg, p), 0);
    p[7] = 0.;
    p[11] = 11.;
    assert_eq!(call(&cfg, p), 0);
    p[11] = 0.;
    p[0] = 1.;
    assert_eq!(call(&cfg, p), 0);
    assert!(s.prepare(&cfg));
    spans[1] = 25;
    unsafe {
        assert_eq!(damage::places_clip(&mut s, spans.as_ptr(), 20), 0);
    }
    assert!(s.spans.is_empty())
}

#[test]
fn virtual_spots_light_their_target_and_honor_occlusion_and_updates() {
    let mut wall = object(0, [0., 0., -2.], [8., 6., 0.1], 1);
    wall[10] = 0xffffff as f32;
    wall[11] = 15.;
    wall[13] = 0.;
    let mut room = Space::default();
    assert!(room.set(&wall));
    let mut cfg = view(32, 24).to_vec();
    cfg[12] = 0.;
    cfg.extend_from_slice(&[20., 1., 0., 1., 0., 0., 0., -1.95, 280., 33.]);
    assert!(room.prepare(&cfg));
    let point = v(0., 0., -1.95);
    let sample = |room: &Space| {
        room.finish(
            &room.view.unwrap(),
            0,
            point,
            room.parts[0].local(point),
            v(0., 0., 1.),
            v(0., 0., -1.),
            0.001,
        )
        .0
        .x
    };
    let lit = sample(&room);
    cfg[22] = 0.;
    assert!(room.prepare(&cfg));
    let dark = sample(&room);
    assert!(lit > dark + 0.25, "lit={lit} dark={dark}");
    cfg[22] = 280.;
    let blocker = object(0, [0., 0.5, -0.975], [0.6, 0.6, 0.6], 2);
    let mut scene = wall.to_vec();
    scene.extend_from_slice(&blocker);
    assert!(room.set(&scene));
    assert!(room.prepare(&cfg));
    let shaded = sample(&room);
    assert!(shaded < lit - 0.2, "lit={lit} shaded={shaded}");
    cfg[20] = 1.; // move the aim away from the target
    assert!(room.prepare(&cfg));
    assert!(sample(&room) <= shaded + 0.001);
    cfg[15] = 2.; // wrong count must fail atomically
    assert!(!room.prepare(&cfg));
    assert!(room.view.unwrap().virtual_lights.is_some());
    assert!(room.prepare(&view(32, 24)));
    assert!(room.view.unwrap().virtual_lights.is_none());
}
