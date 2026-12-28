"""Convert LHM Gaussian tensors and its SMPL-X skinning data to Forma's bounded format.

The input is obtained from LHM's GaussianModel and SMPLXVoxelMeshModel at inference;
no model, template, photograph or restricted data is bundled here.
"""
import gzip
import json
import struct
from pathlib import Path

import numpy as np

MAX_SPLATS = 250_000
# Indices follow LHM's SMPLX_Mesh.joints_name. Unrepresented joints stay rigid.
BONES = (
    ('torso', 9, (0, 3, 6, 9)),
    ('head', 15, (12, 15, 22, 23, 24)),
    ('rightUpperArm', 17, (14, 17)),
    ('rightForearm', 19, (19,)),
    ('rightHand', 21, (21, *range(40, 55))),
)


def _array(value, shape, name):
    a = np.asarray(value, dtype=np.float64)
    if a.shape != shape or not np.isfinite(a).all():
        raise ValueError(f'{name}: expected finite shape {shape}, got {a.shape}')
    return a


def _runs(values):
    # Quantization bounds JSON size and still tracks the real LBS weights.
    q = np.rint(values * 255).astype(np.uint8)
    runs = []
    start = 0
    while start < len(q):
        end = start + 1
        while end < len(q) and q[end] == q[start]:
            end += 1
        if q[start]:
            runs.append([start, end - start, int(q[start]) / 255])
        start = end
    return runs


def extract_lhm_output(gs, body, smplx_params):
    """Read the exact fields used by the pinned LHM zero-pose export path."""
    weights = body.skinning_weight
    joints = body.get_zero_pose_human(smplx_params['betas'], device=weights.device,
                                      face_offset=None, joint_offset=None)[0]
    def cpu(tensor):
        return tensor.detach().float().cpu().numpy()
    return (cpu(gs.xyz), cpu(gs.opacity), cpu(gs.scaling), cpu(gs.rotation), cpu(gs.shs),
            gs.use_rgb, cpu(weights), cpu(joints))


def export_companion(xyz, opacity, scaling, rotation_wxyz, shs, use_rgb,
                     skinning_weight, joints, attribution, out_dir):
    xyz = np.asarray(xyz, dtype=np.float64)
    if xyz.ndim != 2 or xyz.shape[1] != 3 or not 0 < len(xyz) <= 10_000_000:
        raise ValueError('xyz must contain between 1 and 10000000 points')
    n = len(xyz)
    xyz = _array(xyz, (n, 3), 'xyz')
    opacity = _array(opacity, (n, 1), 'opacity')
    scaling = _array(scaling, (n, 3), 'scaling')
    rotation = _array(rotation_wxyz, (n, 4), 'rotation')
    shs = np.asarray(shs, dtype=np.float64)
    if shs.ndim != 3 or shs.shape[0] != n or shs.shape[2] != 3 or shs.shape[1] < 1 or not np.isfinite(shs).all():
        raise ValueError('shs must be finite [N, coefficients, 3]')
    skinning = _array(skinning_weight, (n, 55), 'skinning_weight')
    joints = _array(joints, (55, 3), 'joints')
    if np.any(scaling <= 0) or np.any(opacity < 0) or np.any(opacity > 1) or np.any(skinning < 0) or np.any(skinning > 1) or np.any(skinning.sum(axis=1) > 1.001):
        raise ValueError('invalid Gaussian scale, opacity, or skinning weights')
    if not isinstance(attribution, dict) or not all(isinstance(attribution.get(k), str) and attribution[k].strip() and len(attribution[k]) <= 500 for k in ('author', 'license')):
        raise ValueError('author and license are required')
    if set(attribution) - {'author', 'license', 'source'} or ('source' in attribution and (not isinstance(attribution['source'], str) or len(attribution['source']) > 2000)):
        raise ValueError('invalid attribution source')
    if joints[15, 1] <= joints[0, 1]:
        raise ValueError('expected LHM Y-up zero-pose joints')
    # Deterministic sampling preserves the exact same index selection for all attributes.
    ids = np.arange(n) if n <= MAX_SPLATS else np.linspace(0, n - 1, MAX_SPLATS, dtype=np.int64)
    xyz, opacity, scaling, rotation, shs, skinning = (a[ids] for a in (xyz, opacity, scaling, rotation, shs, skinning))
    count = len(ids)
    ground = float(xyz[:, 1].min())
    xyz[:, 1] -= ground
    joints = joints.copy()
    joints[:, 1] -= ground
    fixed = np.rint(xyz * 4096).astype(np.int64)
    if (np.abs(fixed) >= 2**23).any():
        raise ValueError('position outside SPZ v2 range')
    encoded = fixed & 0xffffff
    pos = np.stack((encoded & 255, (encoded >> 8) & 255, (encoded >> 16) & 255), axis=-1).astype(np.uint8)
    norm = np.linalg.norm(rotation, axis=1)
    if (norm < 1e-12).any():
        raise ValueError('zero quaternion')
    rotation = rotation / norm[:, None]
    rotation *= np.where(rotation[:, :1] < 0, -1, 1)
    # LHM uses wxyz; SPZ v2 stores xyz of normalized, positive-w quaternion.
    rot = np.clip(np.floor(rotation[:, 1:] * 127.5 + 128), 0, 255).astype(np.uint8)
    alpha = np.clip(np.floor(opacity * 255 + .5), 0, 255).astype(np.uint8)
    dc = (shs[:, 0, :] - .5) / 0.28209479177387814 if use_rgb else shs[:, 0, :]
    color = np.clip(np.floor((dc * .15 + .5) * 255 + .5), 0, 255).astype(np.uint8)
    scale = np.clip(np.floor((np.log(scaling) + 10) * 16 + .5), 0, 255).astype(np.uint8)
    header = struct.pack('<III4B', 0x5053474e, 2, count, 0, 12, 0, 0)
    packed = gzip.compress(header + pos.tobytes() + alpha.tobytes() + color.tobytes() + scale.tobytes() + rot.tobytes(), mtime=0)
    weights = np.stack([skinning[:, cols].sum(axis=1) for _, _, cols in BONES], axis=1)
    # Spark accepts four influences; keep strongest four per point.
    weakest = np.argmin(weights, axis=1)
    weights[np.arange(count), weakest] = 0
    bones = [{'name': name, 'pivot': joints[j].tolist(), 'weights': _runs(weights[:, i])}
             for i, (name, j, _) in enumerate(BONES)]
    # Palm is a joint-derived estimate, not an observed surface landmark.
    palm = joints[[21, 40, 43, 46, 49, 52]].mean(axis=0).tolist()
    rig = {'format': 'forma.splat-companion.v1', 'count': count, 'attribution': attribution, 'bones': bones, 'palm': palm}
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    (out / 'companion.spz').write_bytes(packed)
    (out / 'splat-rig.json').write_text(json.dumps(rig, separators=(',', ':'), allow_nan=False), encoding='utf-8')
    return rig
