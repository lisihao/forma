# Splat companion workshop (experimental)

**CUDA verification is pending.** Synthetic CPU tests cover SPZ encoding, index alignment, notebook assembly and the HTTP bridge. Colab installation, model inference, the appearance of an actual generated rig and GPU memory use have yet to be tested on T4, L4, A100, RTX 3090 or RTX 4090.

The intended path uses [LHM](https://github.com/aigc3d/LHM) at `4f88aaeb3629249fbbddb4d0784a06962d9e1338` and LHM-MINI model revision `b0a0a3fd046e078a8ee1f508be5ed50f18686329`. Its `infer_mesh` actually calls `infer_single_view` and `animation_infer_gs` and exports a Gaussian PLY. The adapter captures that Gaussian output and the SMPL-X-derived per-point `skinning_weight` and zero-pose joints, then writes a gzip SPZ v2 (`companion.spz`) and `splat-rig.json`. Sampling to 250,000 points preserves common point indices. The five bones are a lossy grouping of the upstream 55 joints, with at most four influences per point. The optional palm is an **estimate** from the wrist and five finger-root joints. No facial blendshape mapping is claimed. Colors use the DC term; higher-order spherical harmonics are not exported.

## Rights and assets

Use only a full-body photo you have permission to process, and supply truthful output attribution. You must separately obtain and comply with all applicable rights for SMPL-X, FLAME, Multi-HMR, the LHM auxiliary assets and every dependency. The LHM checkout itself contains [SMPL-X software with its own non-commercial license](https://github.com/aigc3d/LHM/blob/4f88aaeb3629249fbbddb4d0784a06962d9e1338/LHM/models/rendering/smplx/LICENSE). [SMPL-X requires registration and license agreement](https://smpl-x.is.tue.mpg.de/). Multi-HMR files in LHM state CC BY-NC-SA 4.0. The LHM [model card](https://github.com/aigc3d/LHM/blob/4f88aaeb3629249fbbddb4d0784a06962d9e1338/modelcard.md) describes its weights as CC BY-NC, a maintainer [subsequently stated Apache-2.0](https://github.com/aigc3d/LHM/issues/175), and the [LHM-MINI Hugging Face page](https://huggingface.co/3DAIGC/LHM-MINI) labels its license CC BY 4.0; resolve this discrepancy for your intended use. LHM's CUDA rasterizer has its own non-commercial research license. Commercial rights to one component do not grant rights to the others.

No photos, SMPL-X or FLAME data, third-party models, checkpoints, or source code are distributed here. Do not use an unexamined prior archive as proof of rights. Obtain the required assets yourself and place the entire LHM `pretrained_models` tree, including licensed `human_model_files` and `dense_sample_points/1_20000.ply`, in a directory you control. The adapter disables LHM's automatic prior/geometry downloads. Keep the directories used by the upstream inferrer, including `human_model_files/{flame,smplx,pose_estimate}`, `dense_sample_points`, `gagatracker/vgghead`, `voxel_grid` and `sapiens/pretrained/checkpoints`. Face restoration can download Real-ESRGAN and GFPGAN weights. LHM’s DINOv2 encoder downloads Meta weights when its Torch cache is empty; rembg can likewise download its segmentation weights. Review their terms and prepare those caches separately if needed. Pickle and PyTorch checkpoints must come from trusted sources.

## Colab

Open `colab-lhm-companion.ipynb` in Colab, select a GPU, run all cells, confirm the rights prompt, upload one permitted photo and your separately obtained LHM assets ZIP, and provide attribution. For a large archive, place it on the VM first and enter its path when prompted. You can also enter the path of an extracted `pretrained_models` directory. The ZIP may contain that directory or the contents of that directory, including `human_model_files` and `dense_sample_points`. The final, disabled-by-default cell can start a [local HTTP worker](worker.md) after successful inference. Delete the runtime when finished. The notebook keeps uploads and generated files in the Colab VM. The notebook creates a Python 3.10 virtual environment, checks for `nvcc`, installs the pinned Linux/CUDA runtime and four fixed source revisions, downloads the pinned LHM-MINI snapshot, runs the adapter, then offers both output files for download. It skips optional SAM2 and uses rembg instead. The dependency resolver has been exercised, but this setup, its CUDA extension builds and real inference remain untested.

## Dependency and license scope

[`requirements-linux-cu121.txt`](requirements-linux-cu121.txt) is a 107-package version lock resolved with `uv pip compile` for Linux x86_64, Python 3.10 and the PyTorch CUDA 12.1 index. It includes `torch==2.3.0+cu121`, `torchvision==0.18.0+cu121`, `xformers==0.0.26.post1`, NumPy 1.23.0 and OpenCV headless 4.10.0.84. These are version pins, not artifact hashes; a successful metadata resolution does not prove the wheels, CUDA toolkit, compiler or runtime will work together. Colab must provide a compatible CUDA 12.1 compiler; GPU/driver and memory availability vary.

The notebook installs BasicSR at the pinned source revision plus `gfpgan==1.3.8`, `facexlib==0.3.0` and `chumpy==0.70` separately with `--no-deps --no-build-isolation`. Their needed inference dependencies are included in the lock. This deliberately excludes BasicSR/GFPGAN's training `tb-nightly` and duplicate `opencv-python`, while rembg uses `opencv-python-headless`; a generic `pip check` will report the intentionally unsatisfied package metadata for those two distributions. It is not a training environment. An independent metadata-only resolution including the excluded distributions succeeded with 119 packages, but required both OpenCV variants and `tb-nightly`. BasicSR and chumpy metadata for that check came from their unmodified published source requirements; it did not build or run either package.

The selection was checked against the pinned [upstream requirements](https://github.com/aigc3d/LHM/blob/4f88aaeb3629249fbbddb4d0784a06962d9e1338/requirements.txt) and inference imports. Gradio, spaces, training discriminator's taming-transformers, lpips, Open3D, xatlas and GLTF export helpers are not installed. The upstream optional [SAM YOLO branch imports Ultralytics](https://github.com/aigc3d/LHM/blob/4f88aaeb3629249fbbddb4d0784a06962d9e1338/engine/SegmentAPI/SAM.py#L300-L304), which is AGPL; neither SAM2 nor Ultralytics is installed by this notebook, and the adapter chooses rembg. No AGPL package was identified in the checked direct dependencies. Metadata checks do not establish the licenses of all transitive components or vendored code.

Selected direct-package license declarations: Apache-2.0 (accelerate, BasicSR, Cython, decord, diffusers, facexlib, GFPGAN, gsplat, Hugging Face Hub, kornia, ModelScope, OpenCV, requests, timm, transformers, yapf); MIT (addict, chumpy, einops, filterpy, future, iopath, jaxtyping, ONNX Runtime, rembg, six, trimesh, typeguard, wheel); BSD-family (imageio, NumPy, OmegaConf, roma, SciPy, torch, torchvision, xformers); plus matplotlib's PSF license, Pillow's HPND, tqdm's MIT/MPL-2.0, lmdb's OpenLDAP-2.8, and plyfile's GPLv3+. The [SMPL-X package](https://pypi.org/project/smplx/0.1.28/) has a separate non-commercial research license. These summaries are not a substitute for the packages' terms. The [NVIDIA-derived LHM synthesizer](https://github.com/aigc3d/LHM/blob/4f88aaeb3629249fbbddb4d0784a06962d9e1338/LHM/models/rendering/synthesizer.py#L1-L5), SMPL-X/FLAME and rasterizer also have their own terms.

## Local entry point

The upstream [installation guide](https://github.com/aigc3d/LHM/blob/4f88aaeb3629249fbbddb4d0784a06962d9e1338/INSTALL.md) targets Linux, Python 3.10, PyTorch 2.3 and CUDA 11.8/12.1. Its installation includes CUDA extensions and separately licensed components. Its instructions are not a verified reproducible installation or a guarantee that the entire dependency closure is free of AGPL; assess dependencies before installing. For a first run from the repository root, prepare Linux x86_64, Python with pip, Git, g++, a compatible NVIDIA driver, the CUDA 12.1 toolkit (including nvcc) and your licensed asset directory. Review the downloads and terms above before enabling setup. Choose a new or empty directory outside the repository. This single command installs a private Python 3.10 environment, compiles for the detected GPU, downloads the pinned source and model snapshot, and runs the conversion.

```sh
python3 tools/splat-companion/local-cuda-companion.py \
  --prepare "$HOME/forma-lhm" --assets-dir /path/to/pretrained_models \
  --image /path/to/authorized-full-body.png --output-dir /path/to/output \
  --author 'Your attribution' --license 'Your output license' --accept-licenses
```

Setup writes `venv`, `LHM`, and `LHM-MINI` under the chosen directory. Package managers and models may also populate their user caches. A failed install leaves its directory for inspection. Subsequent images can use the installed interpreter at `$HOME/forma-lhm/venv/bin/python` with the existing directories below. The same command works with a separate compatible installation.

```sh
"$HOME/forma-lhm/venv/bin/python" tools/splat-companion/local-cuda-companion.py \
  --image /path/to/authorized-full-body.png --output-dir /path/to/output \
  --author 'Your attribution' --license 'Your output license' \
  --lhm-dir "$HOME/forma-lhm/LHM" --assets-dir /path/to/pretrained_models \
  --model-dir "$HOME/forma-lhm/LHM-MINI" --accept-licenses
```

`LHM_DIR`, `LHM_ASSETS_DIR`, `LHM_MODEL_DIR` and `LHM_ACCEPT_LICENSES=1` can instead provide the four corresponding options. The CLI checks the LHM checkout commit, selected asset paths, local model configuration and CUDA availability and stops on missing prerequisites. The local model directory is user-supplied: its revision is not independently verified by the CLI. The notebook and first-run setup download the pinned revision. Intermediate image and PLY files are created in a temporary directory inside `--output-dir` and removed on normal completion; an interrupted process can leave them behind. The input and generated assets remain sensitive user data.

## Static alternative: OpenPersonGS

[OpenPersonGS v0.2](https://github.com/justianbuilds/OpenPersonGS#quickstart) is a separate static workflow. It requires your own authorized turnaround generator, alpha-matte model and GPU environment; it does not create a Forma rig. Its documented refinement artifact is a Gaussian `model_v2.ply`, while its packaged HTML embeds KSplat rather than SPZ.

1. After preparing the separate [OpenPersonGS dependencies](https://github.com/justianbuilds/OpenPersonGS#option-b--run-the-cli-toolchain--offline-viewer-directly), initialize a project with your authorized photo:

   ```sh
   git clone https://github.com/justianbuilds/OpenPersonGS.git
   cd OpenPersonGS
   python3 scripts/project.py init /path/to/authorized-photo.png --scope auto --root projects/demo
   python3 scripts/prepare.py projects/demo/tools-v01
   ```

   Follow its [turnaround and calibration](https://github.com/justianbuilds/OpenPersonGS/blob/main/skills/portrait-3dgs/references/turnaround-and-base.md) and [refinement](https://github.com/justianbuilds/OpenPersonGS/blob/main/skills/portrait-3dgs/references/zone-surgery.md) stages to obtain `model_v2.ply`. This is not a one-command model reconstruction.
2. In a separate environment, [install Niantic's SPZ Python bindings](https://github.com/nianticlabs/spz#python-bindings). The following uses the [upstream PLY API](https://github.com/nianticlabs/spz/blob/main/src/python/README.md#converting-ply-to-spz) and explicitly writes v2, since Forma accepts gzip SPZ v1–3. It samples at most 250,000 points. The PLY loader normally assumes RDF; inspect the resulting orientation and use the actual source coordinate system if it differs.

```python
import numpy as np
import spz

unpack = spz.UnpackOptions()
unpack.to_coord = spz.CoordinateSystem.RUB
source = spz.load_splat_from_ply("model_v2.ply", unpack)
ids = np.linspace(0, source.num_points - 1, min(source.num_points, 250_000), dtype=np.int64)
cloud = spz.GaussianCloud()
cloud.sh_degree = source.sh_degree
cloud.antialiased = source.antialiased
cloud.positions = source.positions.reshape(-1, 3)[ids].flatten()
cloud.scales = source.scales.reshape(-1, 3)[ids].flatten()
cloud.rotations = source.rotations.reshape(-1, 4)[ids].flatten()
cloud.alphas = source.alphas[ids]
cloud.colors = source.colors.reshape(-1, 3)[ids].flatten()
if cloud.sh_degree:
    cloud.sh = source.sh.reshape(source.num_points, -1)[ids].flatten()
pack = spz.PackOptions()
pack.from_coord = spz.CoordinateSystem.RUB
pack.version = 2
if not spz.save_spz(cloud, pack, "openperson-static.spz"):
    raise RuntimeError("SPZ conversion failed")
```

3. Import `openperson-static.spz` in Forma as a static splat. No `splat-rig.json` is produced; it will not acquire articulated hands or expressions. This conversion has not been run here, and external tools and output licenses require separate review. Do not publish the upstream sample person or its photo.
