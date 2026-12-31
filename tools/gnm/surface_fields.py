"""Geometry-only ambient visibility and local thickness for the clothed mesh."""
import math
import numpy as np
from numba import njit
from scipy.spatial import cKDTree
from bake import smooth


@njit
def shadow_map(xy, depth, faces, resolution):
    z = np.full((resolution, resolution), -10., np.float32)
    for a,b,c in faces:
        x,y = xy[a]
        u,v = xy[b]
        s,t = xy[c]
        denom = (t-y)*(u-x)-(s-x)*(v-y)
        if abs(denom) < 1.e-8:
            continue
        for j in range(max(0,math.ceil(min(y,v,t))),min(resolution,math.floor(max(y,v,t))+1)):
            for i in range(max(0,math.ceil(min(x,u,s))),min(resolution,math.floor(max(x,u,s))+1)):
                w1 = ((t-y)*(i-x)-(s-x)*(j-y))/denom
                w2 = ((u-x)*(j-y)-(v-y)*(i-x))/denom
                if w1>=0 and w2>=0 and w1+w2<=1:
                    z[j,i] = max(z[j,i], depth[a]*(1.-w1-w2)+depth[b]*w1+depth[c]*w2)
    return z


def visibility(p, f, normals, count=36, res=768):
    # Cosine-weighted hemisphere integration. Sample the face at higher
    # spatial resolution than the whole outfit. Near occluders matter most.
    hit = np.zeros(len(p))
    energy = np.zeros(len(p))
    for i in range(count):
        a = math.pi*(3-math.sqrt(5))*i
        h = (2*i+1)/count-1
        r = math.sqrt(1-h*h)
        z = np.array([r*math.cos(a),h,r*math.sin(a)])
        x = np.array([-math.sin(a),0,math.cos(a)])
        uv = p@np.stack([x,np.cross(z,x)],1)
        scale = (res-5)/np.ptp(uv,axis=0).max()
        uv = (uv-uv.min(0))*scale + 2
        projected = p@z
        depth = shadow_map(uv, projected, f, res)
        xi,yi = np.rint(uv).astype(int).T
        gap = depth[yi,xi]-projected
        light = np.maximum(normals@z,0)
        hit += light*smooth(.85/scale,2.6/scale,gap)*smooth(.086,.023,gap)
        energy += light
    return np.clip(1.-hit/np.maximum(energy,1e-6),0.,1.)


def fields(p,faces,skin_ids,g):
    # Use the same orientation as the GNM face, with two-sided garments.
    n = np.zeros_like(p)
    a,b,c=p[faces].transpose(1,0,2)
    cross = np.cross(b-a,c-a)
    for corner in faces.T:
        np.add.at(n,corner,cross)
    n /= np.maximum(1.e-9,np.linalg.norm(n,axis=1,keepdims=True))
    # An inactive outfit must not leave an AO silhouette on exposed arms,
    # clavicles or hosiery in the other outfit.
    ao = np.ones(len(p))
    exposed_faces=faces[(faces<len(skin_ids)).all(1)]
    ao[:len(skin_ids)] = visibility(p[:len(skin_ids)],exposed_faces,n[:len(skin_ids)],res=1024)
    ids = np.flatnonzero(p[:len(skin_ids),1]>1.44)
    sub = np.full(len(p),-1)
    sub[ids]=np.arange(len(ids))
    f = sub[faces]
    f=f[(f>=0).all(1)]
    ao[ids] = visibility(p[ids],f,n[ids])
    # Local opposite-facing samples along the inward surface normal give
    # a physical thickness estimate. Blend a regional prior where open
    # geometry (nostrils, concha, lip seams) has no opposing sample.
    factor = np.full(len(p),.12,np.float32)
    face = np.flatnonzero(g['skin_exterior'][skin_ids]>.5)
    skin = p[face]
    tree = cKDTree(skin)
    local = np.full(len(face),.028)
    for depth in [.0015,.003,.0045,.006,.009,.013,.018,.025]:
        d,k = tree.query(skin-n[face]*depth,k=3)
        opposite = (n[face,None]*n[face[k]]).sum(-1)<-.22
        candidate = np.where(opposite & (d < depth*.5+.00045),depth+d,.028).min(1)
        local = np.minimum(local,candidate)
    thin = smooth(.024,.002,local)
    lip = g['lower_lip']+g['upper_lip']
    nose = g['nose_region']
    prior = (g['ears']*.67+lip*.69)[skin_ids]
    prior += nose[skin_ids]*smooth(.003,.012,abs(p[:len(skin_ids),0]))*.64
    factor[face] = np.clip(.14+thin*.65+prior[face]*.72,0,1)
    return ao,factor
