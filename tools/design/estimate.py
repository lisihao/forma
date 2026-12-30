#!/usr/bin/env python3
"""Local relative depth and foreground texture from one image.

Depth Anything predicts relative inverse depth, not metric distance. Foreground
is an edge-colour and depth heuristic unless usable input alpha is present.
Inputs, weights and generated data remain local and are never logged.
"""

import base64
import io
import json
import sys
import time
import warnings

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps, UnidentifiedImageError
from scipy import ndimage as ndi

MAX_BYTES = 8 * 1024 * 1024
MAX_PIXELS = 24_000_000
Image.MAX_IMAGE_PIXELS = MAX_PIXELS


def fail(message):
    print(message, file=sys.stderr)
    raise SystemExit(1)


def scale_to(size, longest):
    factor = longest / max(size)
    return tuple(max(1, round(n * factor)) for n in size)


def read_image(data):
    if not data or len(data) > MAX_BYTES:
        raise ValueError('Invalid image size')
    with warnings.catch_warnings():
        warnings.simplefilter('error', Image.DecompressionBombWarning)
        with Image.open(io.BytesIO(data)) as image:
            if image.format not in {'PNG', 'JPEG', 'WEBP'} or getattr(image, 'n_frames', 1) != 1:
                raise ValueError('Unsupported image')
            if image.width * image.height > MAX_PIXELS or min(image.size) < 8:
                raise ValueError('Invalid image dimensions')
            image.load()
            return ImageOps.exif_transpose(image).convert('RGBA')


def depth_map(image, path):
    # Depth Anything V2's ViT patch stride is 14. Preserve the source aspect.
    grid = scale_to(image.size, 392)
    model_size = tuple(max(14, round(n / 14) * 14) for n in grid)
    background = Image.new('RGBA', image.size, (127, 127, 127, 255))
    background.alpha_composite(image)
    rgb = background.convert('RGB').resize(model_size, Image.Resampling.LANCZOS)
    data = np.asarray(rgb, dtype=np.float32) / 255.0
    data = (data - np.array([0.485, 0.456, 0.406], dtype=np.float32)) / np.array(
        [0.229, 0.224, 0.225], dtype=np.float32
    )
    tensor = np.ascontiguousarray(data.transpose(2, 0, 1)[None, ...], dtype=np.float32)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(path, sess_options=options, providers=['CPUExecutionProvider'])
    started = time.perf_counter()
    result = np.asarray(session.run(None, {session.get_inputs()[0].name: tensor})[0]).squeeze()
    inference_ms = (time.perf_counter() - started) * 1000
    if result.ndim != 2 or not np.isfinite(result).all():
        raise ValueError('Invalid depth result')
    result = Image.fromarray(result.astype(np.float32)).resize(grid, Image.Resampling.BILINEAR)
    return np.asarray(result), inference_ms


def foreground(image, depth):
    h, w = depth.shape
    sample = np.asarray(image.resize((w, h), Image.Resampling.LANCZOS))
    alpha = sample[:, :, 3]
    if np.any(alpha < 245):
        mask = alpha > 20
    else:
        rgb = sample[:, :, :3].astype(np.float32)
        # Dominant edge colour, quantised for tolerance to compression/antialiasing.
        band = max(1, min(h, w) // 100)
        inset = max(2, min(h, w) // 32)
        edge = np.concatenate([rgb[inset:inset + band].reshape(-1, 3),
                               rgb[-inset - band:-inset].reshape(-1, 3),
                               rgb[:, inset:inset + band].reshape(-1, 3),
                               rgb[:, -inset - band:-inset].reshape(-1, 3)])
        bins = (edge.astype(np.uint8) // 16).astype(np.int32)
        ids = bins[:, 0] * 256 + bins[:, 1] * 16 + bins[:, 2]
        dominant = np.bincount(ids, minlength=4096).argmax()
        background = np.median(edge[ids == dominant], axis=0)
        distance = np.linalg.norm(rgb - background, axis=2)
        chroma = np.ptp(rgb, axis=2)
        # Estimate the backdrop separately on each row, so a perspective floor
        # does not become foreground just because its depth changes vertically.
        rows = []
        for row in range(h):
            background_depth = depth[row][distance[row] < 18]
            rows.append(np.median(background_depth) if len(background_depth) >= max(3, w * 0.04) else np.nan)
        rows = np.asarray(rows)
        known = np.flatnonzero(np.isfinite(rows))
        if len(known):
            rows = ndi.gaussian_filter1d(np.interp(np.arange(h), known, rows[known]), 4)
        else:
            rows = np.full(h, np.median(depth))
        ahead = depth - rows[:, None]
        candidate = ((distance > 24) & ((chroma > 50) | (ahead > 0.15))) | ((distance > 12) & (ahead > 0.3))
        # Long, locally thin strokes that leave the image are common editor
        # guides. Keep portions that overlap solid foreground and all short or
        # non-axis-aligned structures, including a hand-held slender object.
        neighbours = ndi.convolve(candidate.astype(np.uint8), np.ones((3, 3), dtype=np.uint8))
        thin = candidate & (neighbours <= 6)
        margin = max(3, min(h, w) // 35)
        for structure in (np.ones((1, max(5, w // 6))), np.ones((max(5, h // 6), 1))):
            straight = ndi.binary_opening(thin, structure=structure)
            segments, _ = ndi.label(straight, structure=np.ones((3, 3)))
            boundary = np.unique(np.concatenate([segments[:margin].ravel(), segments[-margin:].ravel(),
                                                  segments[:, :margin].ravel(), segments[:, -margin:].ravel()]))
            boundary = boundary[boundary != 0]
            if len(boundary):
                candidate &= ~np.isin(segments, boundary)
        # A few outer pixels often belong to the surrounding screenshot frame.
        candidate[:2] = candidate[-2:] = False
        candidate[:, :2] = candidate[:, -2:] = False
        # Join almost-touching antialiased pieces only for grouping; retain the
        # original pixels and therefore internal holes and thin structures.
        joined = ndi.binary_dilation(candidate, structure=np.ones((3, 3)), iterations=1)
        labels, count = ndi.label(joined, structure=np.ones((3, 3)))
        counts = np.bincount(labels.ravel(), weights=candidate.ravel())
        counts[0] = 0
        if not count or counts.max() == 0:
            raise ValueError('No foreground detected')
        # Keep substantial disconnected pieces without swallowing a noisy backdrop.
        keep = counts >= max(4, counts.max() * 0.003)
        boxes = ndi.find_objects(labels)
        main_box = boxes[int(counts.argmax()) - 1]
        padding = max(4, min(h, w) // 10)
        for label in np.flatnonzero((counts >= 4) & ~keep):
            box = boxes[label - 1]
            if not box or not main_box:
                continue
            y, x = box
            main_y, main_x = main_box
            close = (x.start <= main_x.stop + padding and x.stop >= main_x.start - padding and
                     y.start <= main_y.stop + padding and y.stop >= main_y.start - padding)
            if close and max(x.stop - x.start, y.stop - y.start) >= max(6, min(h, w) // 18):
                keep[label] = True
        mask = candidate & keep[labels]
        # Restore tiny isolated gaps caused by similarly coloured dark fabric.
        # Larger holes remain untouched, including openings around accessories.
        holes = ndi.binary_fill_holes(mask) & ~mask
        hole_labels, _ = ndi.label(holes)
        hole_sizes = np.bincount(hole_labels.ravel())
        small = (hole_sizes <= 8)
        small[0] = False
        mask |= small[hole_labels]
        # Some glossy dark surfaces are nearly the backdrop colour. Fill a
        # bounded hole only when its own RGB matches the surrounding surface;
        # contrasting openings between hair, limbs and accessories stay open.
        boxes = ndi.find_objects(hole_labels)
        for label in np.flatnonzero((hole_sizes > 8) & (hole_sizes <= 100)):
            box = boxes[label - 1]
            if box is None:
                continue
            y, x = box
            y0, y1 = max(0, y.start - 1), min(h, y.stop + 1)
            x0, x1 = max(0, x.start - 1), min(w, x.stop + 1)
            local = hole_labels[y0:y1, x0:x1] == label
            border = ndi.binary_dilation(local) & mask[y0:y1, x0:x1]
            if not border.any():
                continue
            colors = rgb[y0:y1, x0:x1]
            if np.linalg.norm(np.median(colors[local], axis=0) - np.median(colors[border], axis=0)) < 24:
                mask[y0:y1, x0:x1] |= local
    if np.count_nonzero(mask) < max(12, mask.size * 0.001):
        raise ValueError('No foreground detected')
    return mask


def make_output(image, depth, mask, inference_ms, started):
    gh, gw = mask.shape
    ys, xs = np.nonzero(mask)
    left, top = max(0, int(xs.min()) - 2), max(0, int(ys.min()) - 2)
    right, bottom = min(gw, int(xs.max()) + 3), min(gh, int(ys.max()) + 3)
    crop_mask = mask[top:bottom, left:right]
    crop_depth = depth[top:bottom, left:right]
    if min(crop_mask.shape) < 2:
        raise ValueError('Foreground too small')
    width, height = scale_to((right - left, bottom - top), 392)
    m = np.asarray(Image.fromarray(crop_mask).resize((width, height), Image.Resampling.NEAREST), dtype=bool)
    d = np.asarray(Image.fromarray(crop_depth.astype(np.float32)).resize(
        (width, height), Image.Resampling.BILINEAR))
    lo, hi = np.percentile(d[m], [1, 99])
    if hi - lo < 1e-8:
        normalized = np.full(d.shape, 128, dtype=np.uint8)
    else:
        normalized = np.round(1 + np.clip((d - lo) / (hi - lo), 0, 1) * 254).astype(np.uint8)
    field = np.where(m, normalized, 0).astype(np.uint8)

    # Align with the same grid-derived crop. Upscale the mask to the source crop.
    original = image.crop((int(left * image.width / gw), int(top * image.height / gh),
                           int(np.ceil(right * image.width / gw)), int(np.ceil(bottom * image.height / gh))))
    original.thumbnail((1200, 1200), Image.Resampling.LANCZOS)
    rgba = np.asarray(original).copy()
    alpha = np.asarray(Image.fromarray(crop_mask.astype(np.uint8) * 255).resize(
        original.size, Image.Resampling.BILINEAR), dtype=np.uint8)
    alpha = ((alpha.astype(np.uint16) * rgba[:, :, 3].astype(np.uint16)) // 255).astype(np.uint8)
    inside = alpha > 127
    if not inside.any():
        raise ValueError('Foreground too small')
    # Extend edge colours into the transparent margin so filtering avoids dark halos.
    nearest = ndi.distance_transform_edt(~inside, return_distances=False, return_indices=True)
    rgba[:, :, :3][~inside] = rgba[:, :, :3][tuple(nearest[:, ~inside])]
    rgba[:, :, 3] = alpha
    texture = Image.fromarray(rgba)
    # Fit dual IR/snapshot storage while preserving the largest texture that
    # reaches the desired size. Transparent edges remain alpha encoded.
    data = None
    for bound in (1200, 960, 768, 614, 512, 410):
        candidate = texture.copy()
        candidate.thumbnail((bound, bound), Image.Resampling.LANCZOS)
        for quality in (90, 82, 74, 66):
            output = io.BytesIO()
            candidate.save(output, format='WEBP', quality=quality, method=4, exact=True)
            data = output.getvalue()
            if len(data) <= 225000:
                break
        if len(data) <= 225000:
            break
    if data is None or len(data) >= 345000:
        raise ValueError('Texture encoding too large')
    return {
        'width': width,
        'height': height,
        'field': base64.b64encode(field.tobytes(order='C')).decode('ascii'),
        'texture': base64.b64encode(data).decode('ascii'),
        'inferenceMs': round(inference_ms, 2),
        'elapsedMs': round((time.perf_counter() - started) * 1000, 2),
        'coverage': round(float(m.mean()), 6),
    }


def main():
    started = time.perf_counter()
    if len(sys.argv) != 2 or not sys.argv[1]:
        fail('Model argument required')
    try:
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
        image = read_image(raw)
        depth, inference_ms = depth_map(image, sys.argv[1])
        mask = foreground(image, depth)
        json.dump(make_output(image, depth, mask, inference_ms, started), sys.stdout, separators=(',', ':'))
        sys.stdout.write('\n')
    except (ValueError, OSError, UnidentifiedImageError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        fail('Image or model could not be processed')
    except Exception:
        fail('Depth inference failed')


if __name__ == '__main__':
    main()
