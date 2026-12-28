#!/usr/bin/env python3
"""Run an independently installed LHM-MINI and export its actual Gaussian/SMPL-X output."""
import argparse
import importlib
import os
from pathlib import Path
import sys
import tempfile

from prepare_cuda import LHM_COMMIT, prepare


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--image', required=True)
    p.add_argument('--output-dir', required=True)
    p.add_argument('--author', required=True)
    p.add_argument('--license', required=True)
    p.add_argument('--source')
    p.add_argument('--prepare', metavar='NEW_DIR', help='Install a private CUDA environment and LHM-MINI before processing')
    p.add_argument('--lhm-dir', default=os.environ.get('LHM_DIR'))
    p.add_argument('--assets-dir', default=os.environ.get('LHM_ASSETS_DIR'), required=not os.environ.get('LHM_ASSETS_DIR'))
    p.add_argument('--model-dir', default=os.environ.get('LHM_MODEL_DIR'))
    p.add_argument('--accept-licenses', action='store_true', default=os.environ.get('LHM_ACCEPT_LICENSES') == '1', help='Confirm you have rights to the photo, SMPL-X/FLAME and all other assets and accept applicable terms')
    a = p.parse_args()
    if not a.accept_licenses:
        p.error('Review the README and obtain all necessary licenses before using --accept-licenses')
    image = Path(a.image).expanduser().resolve(strict=True)
    output = Path(a.output_dir).expanduser().resolve()
    assets = Path(a.assets_dir).expanduser().resolve(strict=True)
    import subprocess
    required_assets = ('dense_sample_points/1_20000.ply', 'human_model_files/flame/2019/generic_model.pkl',
                       'human_model_files/pose_estimate/multiHMR_896_L.pt', 'gagatracker/vgghead/vgg_heads_l.trcd',
                       'voxel_grid/human_prior_constrain.npz', 'voxel_grid/voxel_192.pth',
                       'sapiens/pretrained/checkpoints/sapiens_1b/sapiens_1b_epoch_173_torchscript.pt2')
    missing = [name for name in required_assets if not (assets / name).is_file()]
    if missing or not (assets / 'human_model_files/smplx').is_dir():
        raise RuntimeError('Missing licensed LHM assets: ' + ', '.join(missing or ['human_model_files/smplx']))
    if not image.is_file() or image.suffix.lower() not in ('.png', '.jpg', '.jpeg', '.webp'):
        p.error('Supply one PNG, JPEG or WebP full-body photo')
    if not a.author.strip() or len(a.author) > 500 or not a.license.strip() or len(a.license) > 500:
        p.error('Author and license must be nonempty and at most 500 characters each')
    if a.prepare:
        if a.lhm_dir or a.model_dir:
            p.error('Choose either --prepare or existing LHM and model directories')
        py, root, model = prepare(a.prepare)
        cmd = [py, str(Path(__file__).resolve()), '--image', str(image), '--output-dir', str(output),
               '--assets-dir', str(assets), '--lhm-dir', str(root), '--model-dir', str(model),
               '--author', a.author, '--license', a.license, '--accept-licenses']
        if a.source:
            cmd += ['--source', a.source]
        subprocess.run(cmd, check=True)
        return
    if not a.lhm_dir or not a.model_dir:
        p.error('Use --prepare NEW_DIR or specify --lhm-dir and --model-dir')
    root = Path(a.lhm_dir).expanduser().resolve(strict=True)
    model = Path(a.model_dir).expanduser().resolve(strict=True)
    commit = subprocess.check_output(['git', '-C', str(root), 'rev-parse', 'HEAD'], text=True).strip()
    if commit != LHM_COMMIT:
        raise RuntimeError(f'LHM checkout must be {LHM_COMMIT}, got {commit}')
    if not (model / 'config.json').is_file() and not (model / 'configuration.json').is_file():
        raise RuntimeError('model-dir must be the local LHM-MINI model snapshot')
    # Upstream model_download_utils tries pip installation on import. Refuse instead.
    for name in ('torch', 'huggingface_hub', 'modelscope', 'numpy', 'omegaconf', 'rembg'):
        try:
            importlib.import_module(name)
        except ImportError as exc:
            raise RuntimeError(f'Cannot import dependency {name}; install in your isolated LHM environment') from exc
    import torch
    if not torch.cuda.is_available():
        raise RuntimeError('NVIDIA CUDA is required')
    from companion_export import export_companion, extract_lhm_output
    sys.path.insert(0, str(root))
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.forma-lhm-', dir=output) as temp:
        work = Path(temp)
        from PIL import Image, ImageOps
        with Image.open(image) as source_image:
            if source_image.format not in ('JPEG', 'PNG', 'WEBP') or source_image.width * source_image.height > 40_000_000:
                raise ValueError('Expected a JPEG, PNG or WebP photo up to 40 megapixels')
            ImageOps.exif_transpose(source_image).convert('RGB').save(work / 'input.png')
        image = work / 'input.png'
        for name in ('LHM', 'engine', 'configs'):
            (work / name).symlink_to(root / name, target_is_directory=True)
        (work / 'pretrained_models').symlink_to(assets, target_is_directory=True)
        old = Path.cwd()
        os.chdir(work)
        try:
            from omegaconf import OmegaConf
            import LHM.runners.infer.human_lrm as upstream
            train = OmegaConf.load(str(root / 'configs/inference/human-lrm-mini.yaml'))
            cfg = OmegaConf.create({'model_name': str(model), 'source_size': train.dataset.source_image_res,
                                    'src_head_size': train.dataset.get('src_head_size', 112),
                                    'render_size': train.dataset.render_image.high, 'logger': 'INFO'})
            # The user provides all assets. Disable upstream's automatic prior/geometry downloads.
            upstream.parse_configs = lambda: (cfg, train)
            upstream.prior_check = lambda: None
            # Use the upstream rembg fallback consistently, even if SAM2 is installed.
            def use_rembg():
                raise ImportError('Forma uses the rembg preprocessing path')
            upstream.SAM2Seg = use_rembg
            runner = upstream.HumanLRMInferrer()
            if runner.parsingnet is None:
                from rembg import remove
                from PIL import Image
                import numpy as np
                def parsing(path):
                    rgba = np.asarray(remove(Image.open(path).convert('RGB')).convert('RGBA'))
                    return rgba[:, :, 3]
                runner.parsing = parsing
            pose = runner.pose_estimator(str(image))
            if not pose.is_full_body or pose.beta is None or getattr(pose, 'ratio', 0) <= 0.4:
                raise RuntimeError(f'LHM needs one unobstructed full-body subject: {pose.msg}')
            original = runner.model.animation_infer_gs
            captured = {}
            attribution = {'author': a.author, 'license': a.license}
            if a.source:
                attribution['source'] = a.source
            def save_real_output(gs_attrs, query_points, smplx_params):
                gs = original(gs_attrs, query_points, smplx_params)
                body = runner.model.renderer.smplx_model
                captured['data'] = extract_lhm_output(gs, body, smplx_params)
                return gs
            runner.model.animation_infer_gs = save_real_output
            with torch.no_grad():
                runner.infer_mesh(str(image), str(work), str(work), shape_param=pose.beta)
            if 'data' not in captured:
                raise RuntimeError('LHM did not return Gaussian output')
            export_companion(*captured['data'], attribution, output)
        finally:
            os.chdir(old)
    print(f'Created {output / "companion.spz"} and {output / "splat-rig.json"}')


if __name__ == '__main__':
    main()
