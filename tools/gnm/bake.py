"""Bake a small dressed actor from Google's GNM Body v4.0 (Apache-2.0).

This is an offline conversion, not a runtime model dependency. The loaded
arrays use metres, Y up, character facing +Z. Lin is an original adult identity.
"""
from pathlib import Path
import argparse
import hashlib
import json
import struct

import numpy as np
from style import outfit, hair

MODEL = '262c7a3ff1a3b28926b3b251324a58c465eace7a8d1950c9da28f41db3556353'
EXPRESSIONS = ('blink', 'smile', 'open', 'brow', 'concern', 'purse')
ROOT = Path(__file__).resolve().parents[2]


def smooth(lo, hi, x):
    t = np.clip((x-lo)/(hi-lo), 0, 1)
    return t*t*(3-2*t)


def shape(m):
    identity = np.zeros(352, np.float32)
    identity[61:64] = [-1.53, 1.18, -.52]
    vertex = m['template_vertex_positions'].copy()
    joint = m['template_joint_positions'].copy()
    basis = m['vertex_identity_basis']
    # Choose an identity by fitting a few residual face dimensions. The
    # targets refer to the original topology, never to an actual person.
    groups = dict(zip(m['vertex_group_names'], m['vertex_groups']))
    initial = vertex + np.einsum('i,ijk->jk', identity[61:64], basis[61:64])
    x, y, z = initial.T
    face = (groups['skin_exterior'] > .5) & (y > 1.48) & (z > .04)
    target = np.zeros_like(initial)
    jaw = smooth(1.49, 1.525, y)*smooth(1.59, 1.54, y)
    target[:, 0] = -x*jaw*.066 - .13*x*groups['nose_region']
    target[:, 2] = -.003*groups['nose_region'] + .0015*groups['upper_lip']
    target[:, 1] = .0035*groups['chin_region']
    a = basis[161:261, face].reshape(100, -1).astype(np.float64)*1000
    b = target[face].ravel()*1000
    identity[161:261] = np.clip(np.linalg.solve(a@a.T + np.eye(100)*38, a@b), -2.0, 2.0)
    # The GNM linear identity stage also updates its eye pivots.
    nz = np.flatnonzero(identity)
    vertex += np.einsum('i,ijk->jk', identity[nz], basis[nz])
    joint += np.einsum('i,ijk->jk', identity[nz], m['joint_identity_basis'][nz])
    # Slightly widen the eyes, including their interior geometry and rims.
    # This last art-direction adjustment is separate from the PCA solve.
    for side, k in [(-1, 7), (1, 6)]:
        dx = vertex[:,0]-joint[k,0]
        dy = vertex[:,1]-joint[k,1]
        t = smooth(.028,.013,abs(dx))*smooth(.017,.005,abs(dy))*smooth(.082,.108,vertex[:,2])
        vertex[:,0] += dx*.124*t
        vertex[:,1] += (dy*.22+dx*.045*side)*t
    return vertex, joint, groups, identity


def expressions(m, p, g):
    """Solve sparse artist targets in the actual 383-D expression space."""
    x, y, z = p.T*1000
    mirror = m['mirror_indices']
    upper = np.r_[20377:20389, 20389:20391]
    lower = np.r_[20365:20377]
    eyes = np.r_[upper, lower]
    lips = np.flatnonzero((g['upper_lip'] + g['lower_lip']) > .5)
    face = np.flatnonzero((g['skin_exterior'] > .5) & (y > 1480) & (z > 78))
    brows = np.flatnonzero((g['left_brow_region'] + g['right_brow_region'] +
                            g['middle_brow_region'] > .5) & (y > 1610))
    tooth = np.flatnonzero(g['lower_teeth_and_gums'] > .5)[::18]
    basis = m['expression_basis']
    results, metadata = [], {}
    for name in EXPRESSIONS:
        # Tikhonov regularization + low-weight neutral constraints anchor
        # unrelated areas. Targets are displacements, in millimetres.
        rows, targets = [], []

        def add(ids, dx=0., dy=0., dz=0., weight=1.):
            rows.append(basis[:, ids].reshape(383, -1).astype(np.float64)*1000*weight)
            targets.append(np.broadcast_arrays(np.zeros(len(ids)), dx, dy, dz)[1:])
            targets[-1] = np.stack(targets[-1], axis=-1).ravel()*weight
        add(face[::8], weight=.13)
        if name in ('blink', 'smile', 'brow', 'concern'):
            ids = np.r_[eyes, mirror[eyes]]
            t = np.clip((np.abs(x[ids])-18)/23, 0, 1)
            factor = np.sin(np.pi*t)
            if name == 'blink':
                line = 1596.8 + .75*t - .45*factor
                # Close the eyelid rings just over the cornea.
                add(ids, 0, line-y[ids], .68*factor, 3.7)
                add(brows, dy=-.4, weight=.45)
            elif name == 'smile':
                add(ids, dy=(1599.5-y[ids])*.25*factor+.9+.55*t, weight=1.8)
                add(brows, dy=.48+.65*(x[brows]<0), weight=.6)
            else:
                add(ids, dy=(y[ids]-1599)*(.14 if name == 'brow' else -.085), weight=1.1)
                t = np.clip(abs(x[brows])/55, 0, 1)
                add(brows, dx=0 if name == 'brow' else -np.sign(x[brows])*.85,
                    dy=4.7-2.5*t if name == 'brow' else 4.8-7.8*t, weight=1.2)
        if name in ('smile', 'open', 'purse', 'concern'):
            r = np.clip(abs(x[lips])/21, 0, 1)
            up = g['upper_lip'][lips] > .5
            if name == 'smile':
                add(lips, x[lips]*.27, (7.9+.55*np.sign(x[lips]))*r**1.65 + np.where(up, 2.15, -.45)*(1-r),
                    -3.6*r-.65, 1.45)
                cheeks = np.flatnonzero(g['left_cheek_region']+g['right_cheek_region'] > .5)
                add(cheeks, dy=3.8, dz=1.6, weight=.49)
            elif name == 'open':
                add(lips, -x[lips]*.05, np.where(up, .6-3.2*r, -11.2+7*r*r),
                    np.where(up, .2, -1.8)*(1-r), 1.35)
                add(tooth, dy=-8.7, dz=-1.65, weight=.75)
                add(np.flatnonzero(g['chin_region'] > .5)[::6], dy=-9., dz=-2.4, weight=.65)
            elif name == 'purse':
                add(lips, -x[lips]*.255, np.where(up, .7, -1.7)*(1-r), 4.6-r, 1.2)
            else:
                add(lips, x[lips]*-.02, -2.65*r**1.5, -.3, .8)
        a = np.concatenate(rows, axis=1)
        b = np.concatenate(targets)
        coeff = np.linalg.solve(a@a.T + 2.2*np.eye(383), a@b)
        active = np.flatnonzero(np.abs(coeff) > 1.e-5)
        delta = np.einsum('i,ijk->jk', coeff[active].astype(np.float32), basis[active])
        results.append(delta)
        metadata[name] = {'modes': int(len(active)), 'peakMm': round(float(abs(delta).max()*1000), 3)}
    return np.array(results), metadata


def surface(p, j, g):
    """UVs are bound to neutral vertices; eyelids, jaw and eyeballs articulate separately."""
    x, y, z = p.T * 1000
    center = np.interp(y, [1485, 1534, 1560, 1600, 1640, 1710], [651, 649, 648, 643, 641, 631])
    u = center + x*np.interp(y, [1485, 1510, 1534, 1560, 1600, 1640],
                              [5.3, 5.57, 5.54, 5.27, 5.16, 5.18])
    v = np.interp(y, [1486, 1490, 1506, 1525, 1533.7, 1541, 1553, 1565, 1574, 1600, 1618, 1640, 1676, 1710],
                  [1098, 1074, 1029, 942, 886, 844, 782, 729, 671, 526, 434, 320, 126, 0])
    # Keep the synthetic portrait's iris off the eyelids. GNM's own iris
    # geometry has a separate real pivot, a dark limbal ring and a catchlight.
    for side, bone, cx in [(-1, 7, 491), (1, 6, 795)]:
        dx = side*x
        region = (dx > 10) & (dx < 55) & (abs(y-1599) < 23) & (z > 92)
        q = np.clip((dx-17.3)/24.6, 0, 1)
        weight = (smooth(10, 19, dx) * smooth(54, 40, dx) *
                  smooth(20, 3.8, np.abs(y-1599)) * region)
        u = u*(1-weight)+(cx + side*(q-.5)*145)*weight
        high = np.interp(dx, [16, 19, 21, 24, 28, 31, 35, 38, 41, 44],
                         [1597, 1597.7, 1599, 1601.3, 1603, 1603.2, 1602.6, 1601, 1598, 1598])
        low = np.interp(dx, [16, 19, 22, 28, 33, 38, 42], [1597, 1597, 1596, 1595, 1595, 1596, 1598])
        top = np.interp(q, [0, .1, .25, .43, .62, .8, 1], [548, 530, 511, 501, 500, 509, 534])
        bottom = np.interp(q, [0, .1, .32, .5, .75, 1], [551, 554, 558, 559, 555, 534])
        mapped = np.where(y > (low+high)/2, top - 2 - np.maximum(0,y-high)*5.5,
                          bottom + 2 + np.maximum(0,low-y)*4.7)
        v = v*(1-weight)+mapped*weight
    width = np.interp(v,[90,170,300,477,650,720,850,940,1030,1090],
                      [20,117,276,325,320,298,266,211,128,24])
    mix = (smooth(69, 106, z)*smooth(1486, 1503, y)*smooth(1673, 1655, y)*
           smooth(width,width-68,abs(u-center))*(g['skin_exterior'] > .5))
    uv = np.stack((u/1254, v/1254, mix), axis=1)
    rgb = np.full((len(p), 3), [219., 170., 149.])
    rgb += (np.sin(x*2.8 + y*.59)*.9)[:, None]
    rgb[(g['skin'] > .5) & (g['skin_exterior'] < .5)] = [64, 31, 23]
    rgb[g['mouth_sock'] > .5] = [52, 18, 19]
    rgb[g['gums'] > .5] = [161, 75, 73]
    rgb[g['tongue'] > .5] = [102, 32, 32]
    rgb[g['teeth'] > .5] = [210, 187, 170]
    rgb[g['scleras'] > .5] = [214, 194, 189]
    rgb[g['irises'] > .5] = [79, 47, 36]
    rgb[g['pupils'] > .5] = [24, 17, 17]
    for side, bone, cx in [(-1, 7, 491), (1, 6, 795)]:
        ids = (side*x > 0) & (g['eye_interiors'] > 0)
        off = p[ids]*1000-j[bone]*1000
        iris = g['irises'][ids] > .5
        uv[ids] = np.column_stack(((cx+off[:,0]*4.94)/1254, (527-off[:,1]*4.8)/1254,
                                  np.where(iris, 1., .0)))
        rgb[ids] *= (1.-.4*smooth(-2,5,off[:,1])-.24*smooth(6,13,abs(off[:,0])))[:,None]
    uv[:,0] *= 1254/2278
    uv[:,1] *= 1254/1536
    return rgb, uv


def lashes(mesh, p, mirror, delta):
    """Lid liner and tapered lashes inherit the adjacent GNM rim morphs."""
    rng = np.random.default_rng(18)
    upper = np.r_[20388:20378:-1,20377,20378,20389,20390]
    lower = np.r_[20365:20377,20391]
    for s in (1,-1):
        for lid, top in ((upper, True),(lower, False)):
            row = lid if s == 1 else mirror[lid]
            points, faces, color, changes = [], [], [], []
            for k in range(len(row)):
                t = k/(len(row)-1)
                height = (.00036+.00092*t) * (1 if top else -.35)
                for h in [0, 1]:
                    points.append(p[row[k]]+[s*.00006, height*h, .00113+h*.00071])
                    changes.append(delta[:,row[k]])
                    color.append([52,26,22] if top else [116,69,59])
                if k:
                    i = k*2
                    faces.extend([[i-2,i,i-1],[i-1,i,i+1]])
            for t in np.linspace(.04,.986,49 if top else 21):
                u = (len(row)-1)*t
                k, f = int(u), u-int(u)
                pos = (1-f)*p[row[k]]+f*p[row[k+1]]
                d = (1-f)*delta[:,row[k]]+f*delta[:,row[k+1]]
                root = len(points)
                length = (.0017+.0035*np.sin(2.27*t))*(.68+.43*rng.random())*(1 if top else .53)
                direction = rng.uniform(-.1,.1) + t*.94 - .2
                for l in [0,.36,.68,1]:
                    for sign in [-1,1]:
                        dx = s*direction*l*length + sign*.00014*(1-l*l)
                        dy = (.00032+length*(.15*l+.65*l*l))*(1 if top else -.75)
                        dz = .00145 + length*(l-.35*l*l)
                        points.append(pos+[dx,dy,dz])
                        move = d.copy()
                        if top:
                            move[0,1] -= l*length*.91
                        changes.append(move)
                        color.append([60+21*l,32+19*l,27+18*l])
                for i in range(root,root+6,2):
                    faces.extend([[i,i+2,i+1],[i+1,i+2,i+3]])
            mesh.add(points, faces, color, 5, morph=np.stack(changes,axis=1))


class Builder:
    def __init__(self):
        self.parts = []
        self.n = 0

    def add(self, xyz, faces, rgb, weights, uv=None, morph=None):
        xyz = np.array(xyz, np.float32).reshape(-1, 3)
        size = len(xyz)
        color = np.broadcast_to(rgb, (size, 3))
        tex = np.zeros_like(xyz) if uv is None else uv
        if isinstance(weights, int):
            w = np.zeros((size, 64), np.float32)
            w[:, weights] = 1
        else:
            w = np.broadcast_to(weights, (size, 64))
        keys = np.argsort(-w, axis=1, kind='stable')[:, :4]
        values = np.take_along_axis(w, keys, axis=1)
        values = np.rint(255*values/values.sum(axis=1,keepdims=True)).astype(int)
        values[:,0] += 255-values.sum(axis=1)
        self.parts.append((xyz, np.asarray(faces).reshape(-1, 3)+self.n, np.clip(color,0,255),
                           np.clip(tex,0,1), keys, values, morph))
        self.n += size

    def write(self, path, info):
        assert self.n <= 65535, f'Exceeded index budget: {self.n}'
        pos, faces, rgb, uv, inds, weights = [np.concatenate(p) for p in list(zip(*self.parts))[:6]]
        assert 0 <= faces.min() and faces.max() < self.n
        # Export sparse expression rows only on the exposed GNM vertices.
        delta = np.concatenate([a[-1] for a in self.parts if a[-1] is not None],axis=1)
        ids = np.flatnonzero(np.max(abs(delta), axis=(0,2)) > .000015)
        morphs = np.rint(delta[:,ids]*1.e6)
        assert abs(morphs).max() <= 32767 and np.isfinite(pos).all()
        info.update(vertices=self.n, triangles=len(faces), original=self.parts[0][0].shape[0],
                    active=len(ids), expressions=EXPRESSIONS)
        data = json.dumps(info, separators=(',', ':')).encode()
        with path.open('wb') as out:
            out.write(b'FGM1')
            out.write(struct.pack('<I', len(data)))
            out.write(data)
            for a, dtype in [(pos, '<f4'), (faces, '<u2'), (rgb, 'u1'), (np.rint(uv*65535), '<u2'),
                             (inds, 'u1'), (weights, 'u1'), (ids,'<u2'), (morphs, '<i2')]:
                out.write(b'\0' * ((-out.tell()) % 4))
                out.write(np.ascontiguousarray(a, dtype=dtype).tobytes())
        print(json.dumps({k: v for k, v in info.items() if k not in ('pivots','parents','names','identity')}))
        print(path.name, path.stat().st_size, hashlib.sha256(path.read_bytes()).hexdigest())


def bake(source, dest):
    if hashlib.sha256(source.read_bytes()).hexdigest() != MODEL:
        raise ValueError('Expected official google/gnm-v4 v4_0/gnm_body.npz')
    with np.load(source, allow_pickle=False) as m:
        p, j, groups, ident = shape(m)
        delta, modes = expressions(m, p, groups)
        rgb, uv = surface(p, j, groups)
        # Keep only the face, neck and hands. No hidden unclothed body is shipped.
        x, y, z = p.T
        mask = ((y > 1.47) | ((y > 1.447) & (abs(x) < .057)) |
                (((abs(x) > .474) & (y < 1.065)) & (y > .78))) & (groups['eye_exteriors'] < .5)
        f = m['triangles']
        f = f[mask[f].all(axis=1)]
        ids, faces = np.unique(f.ravel(), return_inverse=True)
        mesh = Builder()
        # Tuck the bottom ring inside the knit collar. The back of the neck
        # needs the same treatment as the front under head turns.
        exposed = p[ids].copy()
        tuck = smooth(1.486, 1.465, exposed[:, 1]) * smooth(1.42, 1.44, exposed[:, 1])
        exposed[:, 0] *= 1 - .18*tuck
        exposed[:, 2] += (.013 - exposed[:, 2])*.29*tuck
        mesh.add(exposed, faces, rgb[ids], m['skinning_weights'][:,ids].T,
                 uv[ids], delta[:,ids])
        lashes(mesh, p, m['mirror_indices'], delta)
        outfit(mesh, p, j, m['skinning_weights'].T)
        hair(mesh, p, j)
        info = dict(variant='GNM Body 4.0', source=MODEL, texture=[2278,1536],
                    pivots=j.tolist(), names=m['joint_names'].tolist(),
                    parents=m['joint_parent_indices'].tolist(),
                    identity=ident.round(6).tolist(), controls=modes)
        mesh.write(dest, info)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('model', type=Path)
    parser.add_argument('--out', type=Path, default=ROOT/'public/guide/lin.fgm')
    args = parser.parse_args()
    bake(args.model, args.out)
