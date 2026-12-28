import gzip
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import companion_export as exporter


class ExportTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(__file__).resolve().parents[3] / '.local/q4c1-cuda'
        self.root.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=self.root)
        self.joints = np.zeros((55, 3))
        self.joints[15, 1] = 1.5
        self.joints[17] = [.3, 1.2, 0]
        self.joints[19] = [.5, .9, 0]
        self.joints[21] = [.7, .7, 0]
        self.xyz = np.array([[0, -1, 0], [.3, 0, 0], [.7, .5, 0]], dtype=float)
        self.skin = np.zeros((3, 55))
        self.skin[0, 0] = 1
        self.skin[1, 17] = 1
        self.skin[2, 21] = .8

    def tearDown(self):
        self.temp.cleanup()

    def export(self):
        return exporter.export_companion(self.xyz, np.full((3, 1), .8), np.full((3, 3), .01),
            np.tile([1, 0, 0, 0], (3, 1)), np.full((3, 1, 3), .5), True,
            self.skin, self.joints, {'author': 'creator', 'license': 'self'}, self.temp.name)

    def test_spz_v2_and_rig_index_alignment(self):
        rig = self.export()
        raw = gzip.decompress((Path(self.temp.name) / 'companion.spz').read_bytes())
        self.assertEqual(raw[:4], b'NGSP')
        self.assertEqual(int.from_bytes(raw[4:8], 'little'), 2)
        self.assertEqual(int.from_bytes(raw[8:12], 'little'), 3)
        self.assertEqual(len(raw), 16 + 3 * 19)
        self.assertEqual(int.from_bytes(raw[19:22], 'little'), 0)
        self.assertEqual(rig['bones'][2]['weights'], [[1, 1, 1.0]])
        self.assertEqual(rig['bones'][4]['weights'], [[2, 1, .8]])
        self.assertEqual(rig['bones'][2]['pivot'], [.3, 2.2, 0])
        self.assertEqual(json.loads((Path(self.temp.name) / 'splat-rig.json').read_text()), rig)

    def test_sampling_keeps_weights_aligned(self):
        old = exporter.MAX_SPLATS
        try:
            exporter.MAX_SPLATS = 2
            rig = self.export()
            self.assertEqual(rig['count'], 2)
            self.assertEqual(rig['bones'][2]['weights'], [])
            self.assertEqual(rig['bones'][4]['weights'], [[1, 1, .8]])
        finally:
            exporter.MAX_SPLATS = old

    def test_pinned_lhm_field_adapter(self):
        # Synthetic tensors implement the public methods exercised by the upstream objects.
        class Tensor:
            device = 'cuda:0'
            def __init__(self, value): self.value = np.asarray(value)
            def detach(self): return self
            def float(self): return self
            def cpu(self): return self
            def numpy(self): return self.value
            def __getitem__(self, key): return Tensor(self.value[key])
        class Gaussian:
            xyz, opacity, scaling = Tensor(self.xyz), Tensor(np.ones((3, 1))), Tensor(np.ones((3, 3)))
            rotation, shs, use_rgb = Tensor(np.ones((3, 4))), Tensor(np.ones((3, 1, 3))), True
        class Body:
            skinning_weight = Tensor(self.skin)
            def get_zero_pose_human(inner, shape_param, device, face_offset, joint_offset):
                self.assertIs(shape_param, beta)
                self.assertEqual(device, 'cuda:0')
                self.assertIsNone(face_offset)
                self.assertIsNone(joint_offset)
                return Tensor(self.joints[None])
        beta = object()
        result = exporter.extract_lhm_output(Gaussian(), Body(), {'betas': beta})
        np.testing.assert_array_equal(result[0], self.xyz)
        np.testing.assert_array_equal(result[6], self.skin)
        np.testing.assert_array_equal(result[7], self.joints)

    def test_invalid_weights_fail_closed(self):
        self.skin[0, 0] = float('nan')
        with self.assertRaises(ValueError):
            self.export()
        self.assertFalse((Path(self.temp.name) / 'companion.spz').exists())


class NotebookTests(unittest.TestCase):
    def test_notebook_is_executable_and_contains_current_adapter(self):
        import ast
        base = Path(__file__).resolve().parents[1]
        notebook = json.loads((base / 'colab-lhm-companion.ipynb').read_text())
        self.assertEqual(notebook['nbformat'], 4)
        self.assertEqual(len({c['id'] for c in notebook['cells']}), len(notebook['cells']))
        source = '\n'.join(''.join(cell['source']) for cell in notebook['cells'] if cell['cell_type'] == 'code')
        for cell in notebook['cells']:
            if cell['cell_type'] == 'code':
                ast.parse(''.join(cell['source']))
        self.assertIn(repr((base / 'companion_export.py').read_text()), source)
        self.assertIn(repr((base / 'local-cuda-companion.py').read_text()), source)
        self.assertIn(repr((base / 'prepare_cuda.py').read_text()), source)
        self.assertIn(repr((base / 'worker-server.py').read_text()), source)
        self.assertIn('start_worker = False', source)
        self.assertIn('getpass(', source)
        for part in ('files.upload()', 'files.download(', 'snapshot_download', '--accept-licenses'):
            self.assertIn(part, source)
        lock = (base / 'requirements-linux-cu121.txt').read_text()
        self.assertIn(repr(lock), source)
        self.assertNotIn("root / 'requirements.txt'", source)
        entries = [line for line in lock.splitlines() if line and not line.startswith('#')]
        self.assertTrue(all('==' in line and ' @ ' not in line for line in entries))
        packages = [line.split('==', 1)[0].lower() for line in entries]
        self.assertEqual(len(packages), len(set(packages)))
        for name in ('ultralytics', 'sam2', 'tb-nightly', 'opencv-python'):
            self.assertNotIn(name, packages)
        for requirement in ('torch==2.3.0+cu121', 'torchvision==0.18.0+cu121', 'numpy==1.23.0', 'opencv-python-headless==4.10.0.84'):
            self.assertIn(requirement, lock.splitlines())
        self.assertIn('--no-deps', source)
        self.assertIn('feat/q4c1-splat-companion-hands-on', ''.join(notebook['cells'][0]['source']))

    def test_static_conversion_documentation_is_python(self):
        import ast
        base = Path(__file__).resolve().parents[1]
        doc = (base / 'README.md').read_text()
        code = doc.split('```python\n', 1)[1].split('\n```', 1)[0]
        ast.parse(code)
        self.assertIn('pack.version = 2', code)
        self.assertIn('250_000', code)


if __name__ == '__main__':
    unittest.main()
