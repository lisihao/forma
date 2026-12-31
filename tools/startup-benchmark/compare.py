#!/usr/bin/env python3
"""Compare two startup benchmark screenshots without rescaling or altering either input."""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

baseline = Path(sys.argv[1] if len(sys.argv) > 1 else "test-results/startup-benchmark/before")
candidate = Path(sys.argv[2] if len(sys.argv) > 2 else "test-results/startup-benchmark/after")
out = candidate / "comparison"
out.mkdir(parents=True, exist_ok=True)
result = {}
for name in ("seaside-residence", "seaside-speaker"):
    left = np.asarray(Image.open(baseline / (name + ".png")).convert("RGB"))
    right = np.asarray(Image.open(candidate / (name + ".png")).convert("RGB"))
    if left.shape != right.shape or left.shape != (900, 1440, 3):
        raise ValueError(f"{name} requires two 1440x900 screenshots, got {left.shape} and {right.shape}")
    diff = np.abs(left.astype(np.int16) - right.astype(np.int16))
    def measure(a):
        pixels = np.max(a, axis=2)
        return {
            "mae_rgb_0_to_255": float(np.mean(a)),
            "p95_channel_difference": float(np.percentile(a, 95)),
            "p99_channel_difference": float(np.percentile(a, 99)),
            "pixels_changed_gt_1_channel": float(np.mean(pixels > 1)),
        }
    result[name] = {
        "full_image": measure(diff),
        "scene_without_ui": measure(diff[60:805, :, :]),
        "actor_region": measure(diff[100:470, 250:500, :]),
        "note": "Identical viewport and camera. Pixel differences also include scene timing and UI state; inspect images before attributing them to asset degradation.",
    }
    heat = np.clip(diff * 8, 0, 255).astype(np.uint8)
    Image.fromarray(heat).save(out / (name + "-difference-x8.png"))
    Image.fromarray(np.concatenate((left, right), axis=1)).save(out / (name + "-side-by-side.png"))
    print(name, json.dumps(result[name]))
(out / "pixel-difference.json").write_text(json.dumps(result, indent=2) + "\n")
