"""Optional, explicit first-run setup for the LHM inference environment.

Only the user-provided directory is populated. No system packages are replaced.
The caller has already validated the licensed inputs and opt-in.
"""
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys

LHM_COMMIT = '4f88aaeb3629249fbbddb4d0784a06962d9e1338'
MINI_REVISION = 'b0a0a3fd046e078a8ee1f508be5ed50f18686329'
SOURCES = (
    'git+https://github.com/XPixelGroup/BasicSR.git@8d56e3a045f9fb3e1d8872f92ee4a4f07f886b0a',
    'git+https://github.com/facebookresearch/pytorch3d.git@3556b4c061c2e85faa53415a7db8fd00bfe523ad',
    'git+https://github.com/ashawkey/diff-gaussian-rasterization.git@8829d14f814fccdaf840b7b0f3021a616583c0a1',
    'git+https://github.com/camenduru/simple-knn.git@60f461f4a56b7967e5d8045bf92f8c33f36976d0',
)


def prepare(directory):
    if sys.platform != 'linux' or platform.machine() != 'x86_64':
        raise RuntimeError('Setup requires Linux x86_64 and an NVIDIA GPU')
    for executable in ('git', 'g++', 'nvidia-smi', 'nvcc'):
        if not shutil.which(executable):
            raise RuntimeError(f'Missing {executable}; use the CUDA 12.1 development toolkit')
    subprocess.run(['nvidia-smi'], check=True)
    subprocess.run(['nvcc', '--version'], check=True)
    base = Path(directory).expanduser().resolve()
    if base.exists() and (not base.is_dir() or any(base.iterdir())):
        raise RuntimeError('Use a fresh --prepare directory, or run the installed Python with --lhm-dir and --model-dir')
    base.mkdir(parents=True, exist_ok=True)
    root, env, model = base / 'LHM', base / 'venv', base / 'LHM-MINI'
    # Put both uv and the managed Python in this workspace. The Colab kernel
    # (or the local base Python) retains its original package set.
    bootstrap = base / 'bootstrap'
    subprocess.run([sys.executable, '-m', 'pip', 'install', '--no-deps', '--target', str(bootstrap),
                    'uv==0.7.13'], check=True)
    uv_env = dict(os.environ, UV_PYTHON_INSTALL_DIR=str(base / 'python'), UV_CACHE_DIR=str(base / 'uv-cache'),
                  PYTHONPATH=str(bootstrap))
    uv = [sys.executable, '-m', 'uv']
    subprocess.run([*uv, 'venv', '--python', '3.10', str(env)], env=uv_env, check=True)
    py = str(env / 'bin/python')
    subprocess.run([*uv, 'pip', 'install', '--python', py, 'pip==24.3.1'], env=uv_env, check=True)
    subprocess.run(['git', 'clone', '--no-checkout', 'https://github.com/aigc3d/LHM.git', str(root)], check=True)
    subprocess.run(['git', '-C', str(root), 'checkout', '--detach', LHM_COMMIT], check=True)
    lock = Path(__file__).with_name('requirements-linux-cu121.txt')
    pip = [py, '-m', 'pip', 'install', '--no-deps', '--no-build-isolation']
    subprocess.run([*pip, 'setuptools==74.0.0', 'wheel==0.45.1', 'cython==3.0.11', 'numpy==1.23.0'], check=True)
    subprocess.run([*pip, '--index-url', 'https://pypi.org/simple',
                    '--extra-index-url', 'https://download.pytorch.org/whl/cu121', '-r', str(lock)], check=True)
    subprocess.run([*pip, 'chumpy==0.70', 'facexlib==0.3.0', 'gfpgan==1.3.8'], check=True)
    # Compile only for this runtime's GPU. Limiting compiler parallelism keeps
    # PyTorch3D from consuming all host RAM on a small Colab VM.
    arch = subprocess.check_output([py, '-c', "import torch; print('%d.%d' % torch.cuda.get_device_capability())"],
                                   text=True).strip()
    build = dict(os.environ, TORCH_CUDA_ARCH_LIST=arch, MAX_JOBS='2')
    for url in SOURCES:
        subprocess.run([*pip, url], env=build, check=True)
    subprocess.run([py, '-c',
                    "from huggingface_hub import snapshot_download; import sys; "
                    "snapshot_download('3DAIGC/LHM-MINI', revision=sys.argv[1], local_dir=sys.argv[2])",
                    MINI_REVISION, str(model)], check=True)
    return py, root, model
