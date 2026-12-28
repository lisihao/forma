"""Plan the first-run installs without running pip, a model or a CUDA compiler."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE))
import prepare_cuda


class PrepareTests(unittest.TestCase):
    def test_rights_and_platform_gates_precede_installations(self):
        with tempfile.TemporaryDirectory() as d:
            result = subprocess.run([sys.executable, str(BASE / 'local-cuda-companion.py'),
                                     '--prepare', d, '--image', 'test.png', '--assets-dir', d,
                                     '--output-dir', d, '--author', 'test', '--license', 'test'],
                                    capture_output=True, text=True, env={})
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('--accept-licenses', result.stderr)
            with patch.object(sys, 'platform', 'darwin'), patch.object(subprocess, 'run') as run:
                with self.assertRaisesRegex(RuntimeError, 'Linux'):
                    prepare_cuda.prepare(d)
                run.assert_not_called()
            self.assertEqual(list(Path(d).iterdir()), [])

    def test_only_pinned_setup_and_detected_architecture(self):
        with tempfile.TemporaryDirectory() as d, patch.object(sys, 'platform', 'linux'), \
                patch.object(prepare_cuda.platform, 'machine', return_value='x86_64'), \
                patch.object(prepare_cuda.shutil, 'which', return_value='/tools/local'), \
                patch.object(subprocess, 'run') as run, patch.object(subprocess, 'check_output', return_value='7.5\n'):
            py, root, model = prepare_cuda.prepare(d)
            self.assertEqual(Path(py), Path(d).resolve() / 'venv/bin/python')
            commands = [call.args[0] for call in run.call_args_list]
            self.assertIn(['git', '-C', str(root), 'checkout', '--detach', prepare_cuda.LHM_COMMIT], commands)
            self.assertEqual(commands[-1][-2:], [prepare_cuda.MINI_REVISION, str(model)])
            self.assertEqual(commands[-1][0], py)
            for url in prepare_cuda.SOURCES:
                self.assertRegex(url, r'@[a-f0-9]{40}$')
                builds = [c for c in run.call_args_list if url in c.args[0]]
                self.assertEqual(len(builds), 1)
                self.assertIn('--no-deps', builds[0].args[0])
                self.assertEqual(builds[0].kwargs['env']['TORCH_CUDA_ARCH_LIST'], '7.5')
            marker = Path(d) / 'retained'
            marker.write_text('existing')
            with self.assertRaisesRegex(RuntimeError, 'fresh'):
                prepare_cuda.prepare(d)
            self.assertEqual(marker.read_text(), 'existing')
