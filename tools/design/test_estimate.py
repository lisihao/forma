#!/usr/bin/env python3
"""Local synthetic tests. Set FORMA_DEPTH_ONNX for the optional real-model test."""

import base64
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image, ImageDraw

import estimate


def sample(transparent=True):
    image = Image.new('RGBA', (240, 320), (245, 245, 245, 0 if transparent else 255))
    draw = ImageDraw.Draw(image)
    # A disconnected opening and a narrow diagonal pole exercise the mask.
    draw.rectangle((82, 45, 180, 270), fill=(195, 30, 30, 255))
    draw.rectangle((120, 90, 142, 118), fill=(245, 245, 245, 0 if transparent else 255))
    draw.line((25, 50, 90, 195), fill=(210, 20, 20, 255), width=4)
    return image


def as_bytes(image, format='PNG'):
    output = io.BytesIO()
    image.save(output, format=format)
    return output.getvalue()


class EstimateTests(unittest.TestCase):
    def test_transparency_preserves_hole_and_slender_pole(self):
        image = sample()
        depth = np.tile(np.linspace(0, 1, image.width, dtype=np.float32), (image.height, 1))
        mask = estimate.foreground(image, depth)
        self.assertFalse(mask[104, 130])
        self.assertTrue(mask[100, 47])
        self.assertTrue(mask[200, 150])
        self.assertFalse(mask[10, 10])
        result = estimate.make_output(image, depth, mask, 1.25, time.perf_counter())
        self.assertEqual(set(result), {'width', 'height', 'field', 'texture', 'inferenceMs', 'elapsedMs', 'coverage'})
        self.assertEqual(max(result['width'], result['height']), 392)
        field = np.frombuffer(base64.b64decode(result['field'], validate=True), dtype=np.uint8)
        self.assertEqual(field.size, result['width'] * result['height'])
        self.assertTrue(np.any(field == 0))
        self.assertTrue(np.any(field == 1))
        self.assertGreater(field.max(), 200)
        self.assertAlmostEqual(result['coverage'], np.count_nonzero(field) / field.size, places=6)
        texture = Image.open(io.BytesIO(base64.b64decode(result['texture'], validate=True)))
        self.assertEqual(texture.format, 'WEBP')
        self.assertLessEqual(max(texture.size), 1200)
        self.assertNotIn('exif', texture.info)
        self.assertLess(len(result['texture']), 460000)
        alpha = np.asarray(texture.convert('RGBA'))[:, :, 3]
        self.assertTrue(np.any(alpha == 0))
        self.assertTrue(np.any(alpha == 255))
        self.assertAlmostEqual(result['width'] / result['height'], texture.width / texture.height, delta=0.01)

    def test_opaque_background_and_solid_object(self):
        image = sample(transparent=False)
        rgb = np.asarray(image)[:, :, :3]
        depth = np.where(rgb[:, :, 0] < 220, 2.0, 0.1).astype(np.float32)
        mask = estimate.foreground(image, depth)
        self.assertFalse(mask[104, 130])
        self.assertTrue(mask[100, 47])
        self.assertTrue(mask[200, 150])
        self.assertFalse(mask[10, 10])

    def test_tiny_alpha_hole_is_not_discarded(self):
        image = Image.new('RGBA', (240, 320), (20, 40, 60, 255))
        ImageDraw.Draw(image).rectangle((110, 150, 119, 159), fill=(0, 0, 0, 0))
        mask = estimate.foreground(image, np.ones((320, 240), dtype=np.float32))
        self.assertFalse(mask[155, 115])
        self.assertTrue(mask[130, 115])

    def test_detached_slender_object_near_subject_is_not_discarded(self):
        image = Image.new('RGBA', (240, 320), (245, 245, 245, 255))
        draw = ImageDraw.Draw(image)
        draw.rectangle((82, 45, 180, 270), fill=(195, 30, 30, 255))
        draw.line((60, 110, 75, 125), fill=(210, 20, 20, 255), width=2)
        rgb = np.asarray(image)[:, :, :3]
        depth = np.where(rgb[:, :, 0] < 220, 2.0, 0.1).astype(np.float32)
        mask = estimate.foreground(image, depth)
        self.assertTrue(mask[117, 67])
        self.assertFalse(mask[20, 20])

    def test_hidden_transparent_rgb_is_not_sent_to_depth_model(self):
        first = np.asarray(sample()).copy()
        second = first.copy()
        second[second[:, :, 3] == 0, :3] = 0
        captured = []

        class FakeSession:
            def __init__(self, *_args, **_kwargs):
                pass

            def get_inputs(self):
                return [type('Input', (), {'name': 'input'})()]

            def run(self, _outputs, feeds):
                tensor = feeds['input']
                captured.append(tensor)
                return [np.ones((1, tensor.shape[2], tensor.shape[3]), dtype=np.float32)]

        with patch.object(estimate.ort, 'InferenceSession', FakeSession):
            estimate.depth_map(Image.fromarray(first), 'unused')
            estimate.depth_map(Image.fromarray(second), 'unused')
        np.testing.assert_array_equal(captured[0], captured[1])

    def test_read_limits_and_short_nonleaking_errors(self):
        with self.assertRaises(ValueError):
            estimate.read_image(b'x' * (estimate.MAX_BYTES + 1))
        with self.assertRaises((ValueError, OSError)):
            estimate.read_image(b'not an image')
        with self.assertRaises(ValueError):
            estimate.read_image(as_bytes(Image.new('RGB', (2, 2))))
        script = str(Path(__file__).with_name('estimate.py'))
        result = subprocess.run([sys.executable, script, '/secret/private/model.onnx'],
                                input=as_bytes(sample()), capture_output=True, check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, b'')
        self.assertNotIn(b'/secret/', result.stderr)
        self.assertLess(len(result.stderr), 100)

    @unittest.skipUnless(os.environ.get('FORMA_DEPTH_ONNX'), 'real local ONNX path not supplied')
    def test_optional_actual_local_model(self):
        script = str(Path(__file__).with_name('estimate.py'))
        result = subprocess.run([sys.executable, script, os.environ['FORMA_DEPTH_ONNX']],
                                input=as_bytes(sample()), capture_output=True, check=False, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr.decode(errors='replace'))
        self.assertEqual(result.stderr, b'')
        data = json.loads(result.stdout)
        self.assertEqual(max(data['width'], data['height']), 392)
        self.assertEqual(len(base64.b64decode(data['field'], validate=True)), data['width'] * data['height'])
        self.assertGreater(data['inferenceMs'], 0)
        self.assertGreaterEqual(data['elapsedMs'], data['inferenceMs'])
        self.assertGreater(data['coverage'], 0)
        self.assertLess(data['coverage'], 1)
        self.assertEqual(Image.open(io.BytesIO(base64.b64decode(data['texture']))).format, 'WEBP')


if __name__ == '__main__':
    unittest.main()
