"""Compile a clothed GNM 4.0 actor for the S0 actor-gnm-real extension.

python3 tools/gnm/compile-bg3-pack.py /path/to/gnm_body.npz --report report.json
Requires NumPy, SciPy and Numba. No training, downloads or external services.
The licence and source credit are in tools/gnm/LICENSE and the plugin NOTICE.
"""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import struct
import numpy as np
from scipy.spatial import cKDTree
from scipy.ndimage import gaussian_filter
import anatomy
import bake
from bake import smooth
import tailor
import evening
from surface_fields import fields


class Pack:
    """GNR1: JSON directory and aligned little-endian buffers; offsets
    are relative to the start of the binary payload after the directory."""
    def __init__(self):
        self.data = bytearray()
        self.tables = {}

    def put(self, name, a, dtype):
        self.data.extend(b'\0'*(-len(self.data) % 4))
        v = np.ascontiguousarray(a, dtype='<'+dtype)
        self.tables[name] = [len(self.data), v.size, dtype]
        self.data.extend(v.tobytes())

    def sparse(self, name, vectors, epsilon):
        # Run lengths cost two u16 per island. Merge 1-vertex gaps.
        scale = float(max(1e-7,np.abs(vectors).max()/32766.))
        active = np.flatnonzero(np.max(np.abs(vectors),axis=1)>=epsilon)
        if not len(active):
            raise ValueError('Empty channel: '+name)
        runs = np.split(active,np.flatnonzero(np.diff(active)>2)+1)
        ranges = [(int(r[0]),int(r[-1]-r[0]+1)) for r in runs]
        values = np.concatenate([vectors[i:i+n] for i,n in ranges])
        self.put(name+'.runs',ranges,'u2')
        self.put(name+'.xyz',np.rint(values/scale),'i2')
        return dict(name=name,scale=scale,count=len(values))

    def finish(self, **extra):
        header = json.dumps(dict(**extra,tables=self.tables),separators=(',',':')).encode()
        return b'GNR1'+struct.pack('<I',len(header))+header+b' '*(-len(header)%4)+self.data


def normalized_top4(w):
    keys = np.argsort(-w,axis=1,kind='stable')[:,:4]
    weights = np.take_along_axis(w,keys,axis=1)
    values = np.rint(255*weights/weights.sum(axis=1,keepdims=True)).astype(int)
    values[:,0] += 255-values.sum(axis=1)
    assert np.min(values)>=0 and np.max(values)<=255
    return keys,values


def dressed(m,p,j,g):
    """The exposed GNM surface ends INSIDE neckline/cuffs. All covered skin
    is removed, including in the exported binary. Garments are full meshes."""
    x,y,z = p.T
    # Retain only shoulders above the evening bodice, arms, head, and the
    # leg sections covered by opaque hosiery. No exposed torso under either
    # outfit is present. Casual clothing also excludes the covered limbs.
    arm_weights=m['skinning_weights']
    arm=((arm_weights[9:32].sum(0)+arm_weights[33:56].sum(0))>.054)&(abs(x)>.133)&(y>.8)
    arm|=(abs(x)>.18)&(y>.80)&(y>1.33-(abs(x)-.168)*1.67)
    upper = (y>1.266)|arm
    stocking = y<.695
    mask = upper|stocking
    mask &= mask[m['mirror_indices']]
    cut = 1.337+.070*smooth(.002,.098,abs(x))+.053*smooth(.04,-.05,z)
    shared = (y>1.461)|((y>cut)&(abs(x)<.095))|((abs(x)>.474)&(y<1.065)&(y>.78))
    f = m['triangles']
    f = f[mask[f].all(1)]
    ids,faces = np.unique(f.ravel(),return_inverse=True)
    faces=faces.reshape(-1,3)
    exposed=p[ids].copy()
    tuck = smooth(1.535,1.481,exposed[:,1])*smooth(1.415,1.47,exposed[:,1])
    tuck*=smooth(.096,.056,exposed[:,2])
    exposed[:,0] *= 1-.102*tuck
    exposed[:,2] += (.013-exposed[:,2])*.083*tuck
    bodice = smooth(1.342,1.267,y[ids])*smooth(.202,.145,abs(x[ids]))
    exposed[:,2]*=1-.163*bodice
    exposed[:,0]*=1-.077*bodice
    # Taper the deltoid and upper arm about each humerus, with an eased
    # transition into the elbow. Preserve the actual wrist and hand rig.
    side=np.where(exposed[:,0]<0,9,33)
    humerus=j[side+1]-j[side]
    t=((exposed-j[side])*humerus).sum(1)/(humerus*humerus).sum(1)
    axis=j[side]+humerus*t[:,None]
    radial=exposed-axis
    attach=smooth(.122,.189,abs(exposed[:,0]))*smooth(.095,.061,np.linalg.norm(radial,axis=1))
    taper=attach*smooth(-.24,.18,t)*smooth(1.19,.58,t)
    exposed-=radial*(.147*taper[:,None])
    # Bring the masked leg ends inside the hem.
    exposed[:,0]*=1.-.082*smooth(.62,.705,y[ids])*stocking[ids]
    exposed[:,2]*=1.-.12*smooth(.62,.705,y[ids])*stocking[ids]
    # Keep the original, continuous skin topology through the instep and toes.
    foot = y[ids] < .163
    ankles = np.where(exposed[:,0]<0,58,62)
    exposed[foot],instep = evening.hose(exposed[foot],j[ankles[foot]])
    _,uv=bake.surface(p,j,g)
    uv=uv[ids]
    uv[:,:2]*=[2278/1254,1536/1254]
    # Separate hosiery material. Its existing UV/weight slots can carry the
    # metric dorsal chart without adding a texture or a new mesh stream.
    uv[stocking[ids]]=0
    uv[foot]=instep
    surface = np.zeros(len(p),np.int32)
    for name,k in [('eye_interiors',1),('eye_exteriors',2),('tongue',3),('gums',3),('teeth',4)]:
        surface[g[name]>.5]=k
    # All eye shells retain the coordinates of their own GNM optical axis.
    # Positive Y is up for this analytic map. W stores the tissue region.
    detail = np.clip((g['upper_lip']+g['lower_lip'])*.92+g['mouth_sock']*.07,0,1)[ids]
    detail=np.where(g['skin_exterior'][ids]>.5,.5+.5*detail,0)
    eye = g['eyes'][ids]>.5
    ocular = exposed[eye]-j[np.where(exposed[eye,0]>0,6,7)]
    uv[eye,:2]=np.clip(.5+ocular[:,:2]/.04,0,1)
    detail[eye]=(g['irises'][ids[eye]]+g['pupils'][ids[eye]])*.5
    uv[eye,2]=g['scleras'][ids[eye]]
    # The boundary of the gum meshes belongs to the gingiva.
    labels=surface[ids][faces].min(axis=1)
    labels[(labels==0)&(~shared[ids][faces].all(1))]=5
    labels[stocking[ids][faces].all(1)]=6
    parts = ['skin','eye','cornea','gums','teeth','shoulders','hosiery']
    batches = {name:[faces[labels==k]] for k,name in enumerate(parts)}
    mesh=tailor.outfit(p,j,m['skinning_weights'].T)
    old=len(mesh.parts)
    tags=evening.make(mesh,p,j)
    xyz,_,rgb,cloth_uv,indices,weights = [np.concatenate(a) for a in list(zip(*mesh.parts))[:6]]
    end=sum(len(part[0]) for part in mesh.parts[:old])
    cloth_uv[:end,0] = (cloth_uv[:end,0]*2278-1254)/1024
    grain=[]
    for ix,(points,tri,color,*_) in enumerate(mesh.parts):
        r,green,b=color.mean(0)
        name = ('brass' if r>175 and b<135 else 'knit' if r>175 else
                'jade' if green>r else 'slacks' if green>r*.8 else 'leather')
        if ix>=old:
            name=tags[ix-old]
        batches.setdefault(name,[]).append(tri+len(ids))
        grain.append(np.clip(color[:,0]/r*.75,.05,1))
    assert {'knit','slacks','leather'}.issubset(batches)
    target_indices=[]
    ranges=[]
    offset=0
    for name,tri in batches.items():
        block=np.concatenate(tri)
        if len(block):
            target_indices.append(block)
            ranges.append([name,offset,len(block)*3])
            offset+=len(block)*3
    # Transfer smooth identity deltas to garments using the uncut original
    # skin. Preserve authored cuff and belt attachment, redistributing only
    # a control joint's share amongst its GNM twist followers.
    orig=np.flatnonzero(g['skin_exterior']>.5)
    d,loc=cKDTree(p[orig]).query(xyz,k=16)
    nbr=orig[loc]
    influence=1/(d+.0025)**2
    influence/=influence.sum(1,keepdims=True)
    dw=m['deformation_rig/skinning_weights'].T
    cw=np.zeros((len(xyz),88),np.float32)
    np.put_along_axis(cw,indices,weights/255.,axis=1)
    control=m['deformation_rig/control_joint_indices']
    local = np.einsum('nk,nkj->nj',influence,dw[nbr])
    for k in np.unique(control[64:]):
        bones=np.r_[int(k),np.flatnonzero(control[64:]==k)+64]
        part=local[:,bones]
        valid=part.sum(1)>.008
        sub=part[valid]
        cw[np.ix_(valid,bones)] = cw[valid,k,None]*sub/sub.sum(1,keepdims=True)
    # The stocking inside a pump follows the last, with a smooth transition
    # to the original GNM lower-leg weights above the collar.
    body_weights=dw[ids].copy()
    weight=evening.ankle_weight(y[ids][foot])
    body_weights[foot]=0
    body_weights[foot,ankles[foot]]=weight
    body_weights[foot,ankles[foot]-1]=1-weight
    sk,sw=normalized_top4(np.concatenate([body_weights,cw]))
    return (ids,np.concatenate([exposed,xyz]),np.concatenate(target_indices),ranges,
        np.concatenate([uv,cloth_uv]),np.concatenate([detail,*grain]),sk,sw,nbr,influence)


def skull_field(p,g):
    # A radial guide field extracted from the actual scalp, sampled in the
    # same ellipsoidal coordinates used by the strand groom. Store radii in
    # units of 1/10,000. Exclude ears and facial cavities from the fit.
    mask=(g['skin_exterior']>.5)&(p[:,1]>1.492)&(g['ears']<.5)
    scaled=(p[mask]-[0,1.6,.034])/[.078,.110,.098]
    size=np.linalg.norm(scaled,axis=1)
    tree=cKDTree(scaled/size[:,None])
    theta,phi=np.meshgrid(np.arange(144)*2*np.pi/144,np.arange(85)*np.pi/100)
    guides=np.stack([np.sin(theta)*np.sin(phi),np.cos(phi),np.cos(theta)*np.sin(phi)],axis=-1)
    distance,index=tree.query(guides,k=9)
    weight=1/(distance**2+.00073)
    length=(size[index]*weight).sum(2)/weight.sum(2)
    return np.rint(np.clip(length,.876,1.12)*1e4)


def index_stream(faces):
    # Corner predictor across adjacent pairs of triangles. No simplification,
    # vertex reordering or change to the exact tear/skin landmark indices.
    src=faces.astype(np.int32).ravel()
    d=src-np.pad(src[:-6],(6,0))
    encoded=bytearray()
    for value in ((d<<1)^(d>>31)).tolist():
        while value>=128:
            encoded.append(128|(value&127))
            value>>=7
        encoded.append(value)
    return np.frombuffer(encoded,np.uint8)


def compile_pack(m):
    p,j,g,_=bake.shape(m)
    mi=m['mirror_indices']
    p=anatomy.reflect(p,mi)
    j=anatomy.reflect(j,anatomy.paired_joints(m))
    controls,delta,jd,coef=anatomy.identity_controls(m,p,j,g)
    expressions=anatomy.expression_controls(m,p,g)
    ids,xyz,faces,ranges,uv,detail,keys,weights,nbr,influence=dressed(m,p,j,g)
    ao,thin=fields(xyz,faces,ids,g)
    pack=Pack()
    assert len(xyz)<=65534 and faces.max()<len(xyz) and faces.min()>=0
    pack.put('scalp_radii',skull_field(p,g),'u2')
    # 31.25 micrometre steps. Offset Y so the dressed figure fits i16.
    quant=np.rint((xyz-[0,.9,0])*32000)
    assert abs(quant).max()<32768
    pack.put('position',quant,'i2')
    pack.put('triangle_deltas',index_stream(faces),'u1')
    pack.put('uv',np.rint(np.clip(uv[:,:2],0,1)*65535),'u2')
    pack.put('field',np.rint(np.clip(np.c_[ao,thin,uv[:,2],detail],0,1)*255),'u1')
    palette,binding=np.unique(keys,axis=0,return_inverse=True)
    pack.put('palette',palette,'u1')
    pack.put('indices',binding,'u2')
    pack.put('weights',weights[:,:3],'u1')
    pack.put('joints',j,'f4')
    pack.put('joint_delta',jd,'f4')
    source_to_pack=np.full(len(p),-1)
    source_to_pack[ids]=np.arange(len(ids))
    mirror=source_to_pack[mi[ids]]
    assert np.all(mirror>=0) and np.array_equal(mirror[mirror],np.arange(len(ids)))
    unique=np.flatnonzero(np.arange(len(ids))<=mirror)
    pack.put('pairs',np.column_stack([unique,mirror[unique]]),'u2')
    # Use the ankle translation for both halves of the fitted pair. Independent
    # nearest skin deltas would pull a rigid shoe apart when changing height.
    shoe=np.zeros(len(nbr),dtype=bool)
    for material,start,count in ranges:
        if material in ('patent','insole','shoeMetal'):
            shoe[faces.reshape(-1)[start:start+count]-len(ids)]=True
    shoe&=xyz[len(ids):,1]<.28
    shoe_bone=keys[len(ids):,0][shoe]
    inside=smooth(.178,.062,p[ids[unique],1])[:,None]
    attach=np.where(p[ids[unique],0]<0,58,62)
    dials=[]
    for i,name in enumerate(controls):
        shape=delta[i,ids[unique]].copy()
        if name in ('height','shoulderWidth','waistCurve','hipWidth','posture','legLength'):
            cloth = np.einsum('nk,nkj->nj',influence,delta[i,nbr])
            shape+=(jd[i,attach]-shape)*inside
            cloth[shoe]=jd[i,shoe_bone]
            # The silhouette needs the low-frequency fit of the body, not
            # individual nearest-neighbour changes across each silk panel.
            start,count=next((a,b) for k,a,b in ranges if k=='satin')
            sheet=np.unique(faces.reshape(-1)[start:start+count])[:evening.DRESS_ROWS*evening.DRESS_COLUMNS]-len(ids)
            panel=cloth[sheet].reshape(evening.DRESS_ROWS,evening.DRESS_COLUMNS,3)
            cloth[sheet]=gaussian_filter(panel,(1.2,1.55,0),mode=('nearest','wrap','nearest')).reshape(-1,3)
            shape=np.concatenate([shape,cloth])
        else:
            # Keep the jaw and neck transition, prune residual sub-mm hand
            # and shoulder noise of the facial fit. Joint deltas stay intact.
            shape*=smooth(1.436,1.47,p[ids[unique],1])[:,None]
        dials.append(pack.sparse(name,shape,.000016))
    expr=[]
    for name,v in expressions.items():
        head=v[ids].copy()
        head[p[ids,1]<1.45]=0
        expr.append(pack.sparse(name,head,.000023))
    def pair(ring):
        return [source_to_pack[k].tolist() for k in [ring,mi[ring]]]
    tip=int(np.argmin(np.linalg.norm(p[ids]-j[19],axis=1)))
    assert g['right_hand'][ids[tip]]>.5
    # Metadata for fitting generated hair to the actual deformed cranium.
    landmarks = np.array([[0,1.703,.024],[.076,1.615,.029],[0,1.62,-.057],
                          [0,1.65,.099],[.073,1.543,.025]])
    scalp=np.flatnonzero((g['skin_exterior'][ids]>.5)&(p[ids,1]>1.48))
    anchors = scalp[cKDTree(p[ids[scalp]]).query(landmarks)[1]]
    meta=dict(version=1,source=bake.MODEL,vertices=len(xyz),skin=len(ids),ranges=ranges,
              parents=m['joint_parent_indices'].tolist(),bones=m['deformation_rig/joint_names'].tolist(),
              control=m['deformation_rig/control_joint_indices'].tolist(),
              driver=m['deformation_rig/twist_driver_indices'].tolist(),
              fraction=m['deformation_rig/twist_fractions'].round(4).tolist(),
              upper=pair(anatomy.UPPER),lower=pair(anatomy.LOWER),fingertip=tip,
              scalp=anchors.tolist(),dials=dials,expressions=expr)
    binary=pack.finish(**meta)
    stats=dict(model='Google GNM Body 4.0',source=bake.MODEL,sourceVertices=len(p),sourceTriangles=len(m['triangles']),
          vertices=len(xyz),exposed=len(ids),garmentVertices=len(xyz)-len(ids),triangles=len(faces),
          boneCount=len(meta['bones']),twistWithInfluence=len(np.unique(keys[(weights>0)&(keys>=64)])),
          groupCount=len(g),identityDimensions=coef.shape[1],jointDelta=list(jd.shape),
          mirrorMaxErrorMm=float(np.abs(delta-delta[:,mi]*anatomy.REFLECTION).max()*1000),
          identityPeakMm={n:round(float(np.abs(d).max()*1e3),3) for n,d in zip(controls,delta)},
          expressionPoints={e['name']:e['count'] for e in expr},ranges=ranges,
          bytes=len(binary),gzipBytes=len(gzip.compress(binary,compresslevel=9,mtime=0)),
          sha256=hashlib.sha256(binary).hexdigest())
    assert stats['twistWithInfluence']==24
    return binary,stats


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('model',type=Path)
    parser.add_argument('--out',type=Path,default=bake.ROOT/'public/plugins/actor-gnm-real/gnm-bg3-pack.bin')
    parser.add_argument('--report',type=Path)
    args=parser.parse_args()
    if hashlib.sha256(args.model.read_bytes()).hexdigest()!=bake.MODEL:
        raise ValueError('Expected Google GNM v4_0/gnm_body.npz, refusing a different topology.')
    with np.load(args.model,allow_pickle=False) as model:
        binary,stats=compile_pack(model)
    print(json.dumps(stats,indent=2))
    if stats['bytes']>4_500_000 or stats['gzipBytes']>3_500_000:
        raise ValueError('Actor exceeds the GNR1 transfer budget')
    args.out.parent.mkdir(parents=True,exist_ok=True)
    args.out.write_bytes(binary)
    if args.report:
        args.report.write_text(json.dumps(stats,indent=2)+'\n')
