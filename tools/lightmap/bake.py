# SPDX-License-Identifier: GPL-3.0-or-later
"""Optional Blender-only process. Receives triangles; emits linear RGBA + metadata.
The RGB channels carry diffuse window light (including multi-bounce indirect
illumination) and A carries short-range contact occlusion. No sunlight is baked.
"""

import argparse
import json
from pathlib import Path
import struct
import sys
import time
import zlib

import bpy
from mathutils import Vector
import numpy as np


def select_device(backend):
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = backend
    prefs.refresh_devices()
    for d in prefs.devices:
        d.use = d.type == backend
    devices = [d.name for d in prefs.devices if d.use]
    if not devices:
        raise RuntimeError("Cycles device unavailable: " + backend)
    print("Cycles selected", backend, devices, flush=True)
    return devices


def make_object(name, batches, material, receiver):
    vertices, faces, colors, uvs = [], [], [], []
    for part in batches:
        offset = len(vertices)
        vertices.extend(part["points"])
        colors.extend(part["colors"])
        if receiver:
            uvs.extend(part["uv"])
        ix = part["indices"]
        faces.extend(
            (a + offset, b + offset, c + offset) for a, b, c in zip(ix[::3], ix[1::3], ix[2::3])
        )
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    if mesh.validate(verbose=True):
        raise ValueError("Invalid triangles in " + name)
    layer = mesh.color_attributes.new(name="Albedo", type="FLOAT_COLOR", domain="POINT")
    for dst, rgb in zip(layer.data, colors):
        dst.color = (*rgb, 1.0)
    if receiver:
        layer = mesh.uv_layers.new(name="TEXCOORD_1")
        for loop in mesh.loops:
            i = 2 * loop.vertex_index
            layer.data[loop.index].uv = (uvs[i], 1.0 - uvs[i + 1])
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    mesh.materials.append(material)
    return obj


def material():
    mat = bpy.data.materials.new("Diffuse bounce")
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    attr = tree.nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Albedo"
    diffuse = tree.nodes.new("ShaderNodeBsdfDiffuse")
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(attr.outputs["Color"], diffuse.inputs["Color"])
    tree.links.new(diffuse.outputs[0], out.inputs["Surface"])
    return mat


def bake(scene, mat, size, margin, ao):
    tree = mat.node_tree
    image = bpy.data.images.new(
        "Contact" if ao else "Skylight", width=size, height=size, float_buffer=True, is_data=True
    )
    node = tree.nodes.new("ShaderNodeTexImage")
    node.image = image
    if ao:
        occ = tree.nodes.new("ShaderNodeAmbientOcclusion")
        occ.inputs["Distance"].default_value = 0.24
        occ.samples = 16
        emit = tree.nodes.new("ShaderNodeEmission")
        out = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL")
        tree.links.new(occ.outputs["AO"], emit.inputs["Color"])
        tree.links.new(emit.outputs[0], out.inputs["Surface"])
    tree.nodes.active = node
    settings = dict(
        margin=margin, margin_type="EXTEND", use_clear=True, use_selected_to_active=False
    )
    start = time.monotonic()
    if ao:
        scene.cycles.samples = 16
        result = bpy.ops.object.bake(type="EMIT", **settings)
    else:
        result = bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, **settings)
    if "FINISHED" not in result:
        raise RuntimeError("Bake failed: " + str(result))
    pixels = np.empty((size, size, 4), np.float32)
    image.pixels.foreach_get(pixels.ravel())
    tree.nodes.remove(node)
    bpy.data.images.remove(image)
    if not np.isfinite(pixels).all() or pixels[:, :, 0].max() < 0.01:
        raise ValueError("Empty or invalid bake")
    pixels = np.ascontiguousarray(pixels[::-1, :, :])
    stats = {
        "seconds": round(time.monotonic() - start, 3),
        "samples": scene.cycles.samples,
        "percentiles": [
            round(float(x), 5) for x in np.percentile(pixels[:, :, 0], [5, 50, 95, 100])
        ],
    }
    print("Contact" if ao else "Skylight", stats, flush=True)
    return pixels, stats


def smooth(field, passes):
    # A small separable filter stays inside the dilation margin and removes
    # residual sampling noise before block compression.
    for _ in range(passes):
        for axis in (0, 1):
            # Replicate outer texels. Never wrap between opposite atlas edges.
            view = field.swapaxes(0, axis)
            out = view.copy()
            out[1:-1] = (view[:-2] + view[1:-1] * 2 + view[2:]) * 0.25
            field = out.swapaxes(0, axis)
    return field


def write_png(path, rgba):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    h, w, _ = rgba.shape
    rows = b"".join(b"\0" + row.tobytes() for row in rgba)
    path.write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">2I5B", w, h, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(rows, 6))
        + chunk(b"IEND", b"")
    )


def run():
    parser = argparse.ArgumentParser()
    parser.add_argument("scene", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--samples", type=int, default=64)
    parser.add_argument(
        "--device", choices=["METAL", "CUDA", "OPTIX", "HIP", "ONEAPI"], default="METAL"
    )
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    data = json.loads(args.scene.read_text())
    if data["version"] != 1 or data["size"] != 2048 or not 1 <= args.samples <= 512:
        raise ValueError("Bad sidecar input")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    devices = select_device(args.device)
    scene.cycles.device = "GPU"
    scene.cycles.samples = args.samples
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.max_bounces = 5
    scene.cycles.diffuse_bounces = 4
    scene.cycles.seed = 31
    scene.world = bpy.data.worlds.new("Overcast courtyard")
    scene.world.use_nodes = True
    world = scene.world.node_tree.nodes.get("Background")
    world.inputs["Color"].default_value = (0.82, 0.92, 1, 1)
    garden = data["skin"] in ("courtyard", "studio-court")
    world.inputs["Strength"].default_value = 1.0 if garden else 1.7
    mat = material()
    receiver = make_object("Receivers", [m for m in data["meshes"] if m["uv"]], mat, True)
    props = [m for m in data["meshes"] if not m["uv"]]
    # Close the ceiling above the camera. No direct lamp or movable shadow
    # enters this pass; the only light path is through the modeled window.
    if not garden:
        w, d, h = data["room"]
        props.append(
            {
                "points": [[0, 0, h], [w, 0, h], [w, -d, h], [0, -d, h]],
                "indices": [0, 1, 2, 0, 2, 3],
                "colors": [[0.72, 0.68, 0.62]] * 4,
            }
        )
    make_object("Static casters", props, material(), False)
    bpy.ops.object.select_all(action="DESELECT")
    receiver.select_set(True)
    bpy.context.view_layer.objects.active = receiver
    size, margin = data["size"], data["margin"]
    light, light_stats = bake(scene, mat, size, margin - 1, False)
    if garden:
        # Keep the sky and direct sun separate for weather transitions.
        # Three.js has Y up and looks along -Z, Blender has Z up.
        world.inputs["Strength"].default_value = 0
        lamp = bpy.data.lights.new("Late sun", "SUN")
        lamp.energy = 3.0
        lamp.angle = 0.105
        sun = bpy.data.objects.new("Late sun", lamp)
        sun.rotation_euler = Vector((-2.85, -5.24, -2.62)).to_track_quat("-Z", "Y").to_euler()
        bpy.context.collection.objects.link(sun)
        direct, direct_stats = bake(scene, mat, size, margin - 1, False)
    occ, ao_stats = bake(scene, mat, size, margin - 1, True)
    # Retain linear radiance, with room for a highlight. Angular/distance
    # changes of the direct light remain the renderer's responsibility.
    atlas = np.empty((size, size, 4), dtype=np.float32)
    if garden:
        atlas[:, :, 0] = smooth(light[:, :, 1], 2)
        atlas[:, :, 1] = smooth(direct[:, :, 1], 2)
        atlas[:, :, 2] = smooth(occ[:, :, 0], 2)
        atlas[:, :, 3] = 1
    else:
        # Quantize the mean, keeping the colour ratios. Rounding each RGB
        # channel independently produces tinted bands in the walnut shadows.
        rgb = smooth(light[:, :, :3], 10) * 1.65
        mean = np.maximum(rgb.mean(axis=2), 1e-6)
        atlas[:, :, :3] = rgb * (np.rint(mean * 63) / (mean * 63))[:, :, None]
        atlas[:, :, 3] = np.rint(smooth(occ[:, :, 0], 5) * 63) / 63
        if np.std(atlas[:712, :740, 3]) < 0.005 or np.std(atlas[:690, :730, 0]) < 0.01:
            raise ValueError("Unvarying light or occlusion")
    write_png(args.output, np.clip(np.rint(atlas * 255), 0, 255).astype(np.uint8))
    info = {
        "skin": data["skin"],
        "engine": scene.render.engine,
        "backend": args.device,
        "devices": devices,
        "blender": bpy.app.version_string,
        "width": size,
        "height": size,
        "skylight": light_stats,
        "contact": ao_stats,
        "diffuseBounces": scene.cycles.diffuse_bounces,
        "aoDistance": 0.24,
    }
    if garden:
        info["sun"] = direct_stats
    args.output.with_suffix(".json").write_text(json.dumps(info, indent=2) + "\n")


run()
