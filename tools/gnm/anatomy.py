"""Weighted GNM identity and expression projection. All distances in metres.
The eyelid loops below are topology landmarks on the pinned Google Body 4.0,
ordered from nasal canthus to temporal canthus, not pixels of a portrait.
"""
import numpy as np
from bake import smooth

UPPER = np.r_[20388:20378:-1, 20377, 20378, 20389, 20390]
LOWER = np.r_[20365:20377, 20391]
REFLECTION = np.array([-1, 1, 1], np.float32)


def reflect(field, pairs):
    return (field + field[..., pairs, :] * REFLECTION) * np.float32(.5)


def paired_joints(model):
    names = model['joint_names'].tolist()
    def opposite(name):
        if name.startswith('left_'):
            return 'right_' + name[5:]
        if name.startswith('right_'):
            return 'left_' + name[6:]
        return name
    return np.array([names.index(opposite(s)) for s in names])


def identity_controls(model, p, j, g):
    """Solve all dials in one factorization of the full 352-mode system.

    The 53 overlapping masks are normalized for area. A weighted target on
    the face is not drowned out by the feet, hands or the dense dental mesh.
    Control joint and vertex rows use exactly the same coefficients.
    """
    basis = model['vertex_identity_basis']
    joint_basis = model['joint_identity_basis']
    source = np.concatenate((p, j))
    x, y, z = source.T
    r = abs(x)
    side = np.sign(x)
    skin = smooth(1.455,1.52,y)
    front = smooth(.046,.104,z) * skin
    ball = np.r_[g['eyes'], np.zeros(len(j),np.float32)]
    def region(name):
        v = g.get(name)
        if v is None:
            v = g['left_'+name] + g['right_'+name]
        return np.r_[np.clip(v,0,1), np.zeros(len(j),np.float32)]
    def zone(cx, cy, sx, sy):
        return np.exp(-((r-cx)/sx)**2 - ((y-cy)/sy)**2)
    def band(c,h):
        return np.exp(-((y-c)/h)**2)
    eyes = np.maximum(zone(.030,1.600,.025,.018)*smooth(.063,.107,z), ball)
    eyes[len(p)+6:len(p)+8] = 1
    lip = region('upper_lip') + region('lower_lip')
    cheek = .55*region('zygomatic_region')+.45*zone(.048,1.575,.032,.027)*front
    nose = region('nose_region')
    jaw = np.maximum(region('parotid_region')*.63,band(1.522,.042)*skin*smooth(.016,.057,z))
    chin = np.maximum(region('chin_region'),zone(.003,1.503,.035,.029)*front)
    brow = np.minimum(1,region('brow_region')+.7*region('middle_brow_region'))
    lips = np.maximum(lip,zone(.012,1.533,.023,.013)*front)
    sockets = region('orbital_region')
    torso = smooth(.24,.145,r) * smooth(.78,.93,y) * smooth(1.48,1.34,y)
    arm = smooth(.11,.22,r)*smooth(.82,1.04,y)
    designs = {}
    def add(name,dx=0,dy=0,dz=0):
        vectors = np.broadcast_arrays(x*0,dx,dy,dz)[1:]
        designs[name] = np.stack(vectors,axis=-1).astype(np.float32)
    add('faceWidth', x*skin*band(1.571,.087)*.129*(1-.65*eyes)*smooth(-.036,.056,z))
    add('faceLength',dy=.12*(y-1.604)*skin*smooth(1.658,1.587,y)*smooth(-.01,.08,z))
    add('cheekbones',side*cheek*.0085, .002*cheek,.0067*cheek)
    add('jawAngle',side*.011*jaw*smooth(.012,.049,r),-.003*jaw*smooth(.027,.058,r))
    add('chinLength',dy=-.009*chin)
    add('chinProjection',dz=.009*chin)
    add('noseBridge',dz=.0075*(.58*nose+.42*front)*zone(0,1.584,.012,.022))
    add('noseWidth',x*nose*band(1.563,.018)*.28)
    add('noseTip',dy=.005*nose*band(1.563,.015),dz=.0055*nose*band(1.567,.014))
    add('eyeSpacing',side*.0048*np.maximum(eyes,.86*sockets))
    add('eyeSize',(x-side*.030)*eyes*.21,(y-1.599)*eyes*.32,eyes*.0009)
    add('eyeTilt',dy=(r-.029)*.216*eyes*(1-ball))
    add('browArch',dy=brow*(.003+.005*smooth(.02,.046,r)),dz=brow*.003)
    add('lipVolume',dy=np.clip((y-1.533)/.005,-1,1)*lips*.0035,dz=lips*.0028)
    add('mouthWidth',x*lips*.23)
    # Skeleton and body PCA have very different physical units. A target
    # on a limb translates its entire distal chain, never just the surface.
    add('height',x*.028,y*.061,z*.017)
    add('shoulderWidth',side*.035*np.maximum(band(1.376,.071)*smooth(.036,.164,r),arm))
    add('waistCurve',-x*torso*band(1.067,.12)*.16,dz=-(z-.018)*torso*band(1.067,.12)*.12)
    add('hipWidth',x*band(.89,.155)*smooth(.31,.191,r)*.123,dz=z*band(.892,.14)*.085)
    add('posture',dy=(z-.02)*.081*smooth(.94,1.42,y),
        dz=-.049*smooth(.90,1.56,y)+.01*band(1.04,.12))
    add('legLength',dy=.055*smooth(.042,.921,y)-.032*smooth(.96,1.48,y))
    targets = np.array(list(designs.values()),dtype=np.float32)
    masks = model['vertex_groups']
    mass = masks.sum(1)
    coverage = (masks/np.sqrt(np.maximum(mass,1))[:,None]).sum(0)
    w = np.sqrt(np.clip(coverage/np.mean(coverage),.25,3.1))
    w *= np.where(g['eyes']>.5,.42,1.)
    w *= np.where((g['teeth']+g['gums']+g['tongue'])>.5,.28,1.)
    w *= np.where(g['hockey_mask']>.5,1.45,1.)
    w = np.r_[w,np.full(64,3.5,np.float32)]
    # Scale the columns by plausible parameter excursions before penalising
    # the coefficient norm. This is a soft prior, not a hand-coded morph.
    prior = np.r_[np.full(61,.062),np.ones(100),np.full(100,1.6),
                  np.full(80,.5),np.full(8,.42),np.ones(3)].astype(np.float32)
    def solve(points,modes,weights):
        a = (modes*1e3*weights[None,:,None]*prior[:,None,None]).reshape(352,-1)
        b = (points*1e3*weights[None,:,None]).reshape(len(points),-1)
        return a@a.T,a@b.T
    gram,right = solve(targets[:,:len(p)],basis,w[:len(p)])
    jj,jr = solve(targets[:,len(p):],joint_basis,w[len(p):])
    coefs = np.linalg.solve(gram.astype(np.float64)+jj+np.eye(352)*46.,right+jr).T
    coefs = coefs.astype(np.float32)*prior
    delta = (coefs@basis.reshape(352,-1)).reshape(len(targets),-1,3)
    joints = (coefs@joint_basis.reshape(352,-1)).reshape(len(targets),-1,3)
    delta = reflect(delta,model['mirror_indices'])
    joints = reflect(joints,paired_joints(model))
    # Match peak-to-peak motion to the intended scale within a safe range.
    for i,name in enumerate(designs):
        t = targets[i,:len(p)]
        region_ids = np.linalg.norm(t,axis=1)>np.max(np.linalg.norm(t,axis=1))*.42
        fraction = (t[region_ids]*delta[i,region_ids]).sum()/np.sum(t[region_ids]**2)
        gain = np.clip(.86/max(.15,fraction),.76,2.4)
        delta[i]*=gain
        joints[i]*=gain
        coefs[i]*=gain
    return list(designs),delta,joints,coefs


def expression_controls(model,p,g):
    """Weighted artist constraints for the v4 PCA (100 + 100 + 150 + 32 + 1)."""
    mirror = model['mirror_indices']
    basis = model['expression_basis']
    x,y,z = p.T*1000
    eyes = np.r_[UPPER,LOWER]
    rim = np.r_[eyes,mirror[eyes]]
    lips = g['upper_lip']+g['lower_lip']
    up = g['upper_lip']>.5
    brows = np.clip(g['left_brow_region']+g['right_brow_region']+g['middle_brow_region'],0,1)
    r = np.clip(abs(x)/21,0,1)
    mouth = lips+g['lower_teeth_and_gums']+g['tongue']+g['chin_region']
    cheek = g['left_cheek_region']+g['right_cheek_region']
    focus = np.maximum.reduce([mouth,cheek*.42,brows,g['hockey_mask']*.14,g['eye_sockets']*.35])
    focus[rim] = 3.4
    focus *= np.where(g['tongue']+g['lower_teeth_and_gums']>.5,.43,1.)
    records = {}
    def add(name,dx=0,dy=0,dz=0):
        records[name] = np.stack(np.broadcast_arrays(x*0,dx,dy,dz)[1:],axis=1)
    eye = np.clip(g['left_orbital_region']+g['right_orbital_region'],0,1)
    for sign,side in [(1,'L'),(-1,'R')]:
        half = (x*sign>0).astype(np.float32)
        line = 1596.65+.04*(abs(x)-29)
        close=np.zeros_like(x)
        close[rim] = line[rim]-y[rim]
        close[UPPER]-=.37
        close[mirror[UPPER]]-=.37
        add('blink'+side,dy=close*half,dz=(abs(close)*.23)*half)
        add('brow'+side,dy=4.7*brows*half,dz=.53*brows*half)
        add('smile'+side,dx=x*.235*lips*half,dy=(7*r**1.63+np.where(up,1.4,-.8)*(1-r))*lips*half+3.0*cheek*half,
            dz=-(.4+3.1*r)*lips*half+1.7*cheek*half)
        add('squint'+side,dy=-(y-1598)*eye*half*.48,dz=.71*eye*half)
    jaw=np.maximum.reduce([g['chin_region'],g['lower_teeth_and_gums'],g['tongue']])
    add('jawOpen',dx=-.045*x*lips,dy=np.where(up,1-3*r,-10.9+6*r*r)*lips-9.5*jaw,
        dz=-1.75*(jaw+g['lower_lip']))
    add('frown',dy=-4.5*lips*r**1.9,dx=-x*.065*lips)
    add('purse',dx=-x*.24*lips,dy=np.where(up,1.35,-1.63)*lips,dz=4.85*lips)
    add('browKnit',dx=-np.sign(x)*1.8*brows,dy=(3.1-6*np.minimum(abs(x)/54,1))*brows)
    add('browInner',dy=brows*4.6*(1-smooth(11,38,abs(x))))
    add('lipPress',dy=np.where(up,-.9,1.35)*lips,dz=-1.25*lips)
    add('lipRaise',dy=3.4*g['upper_lip']*(1-r*.63))
    add('lipLower',dy=-4.*g['lower_lip']*(1-r*.62))
    add('cheekRaise',dy=4.2*cheek,dz=2.6*cheek)
    for amount,name in [(1,'lookUp'),(-1,'lookDown')]:
        add(name,dy=amount*eye*1.76,dz=-.3*eye)
    add('wideEyes',dy=(y-1598)*eye*.23,dz=-.4*eye)
    used = np.flatnonzero(focus>.01)
    a = (basis[:,used]*1000.*focus[used][None,:,None]).reshape(383,-1).astype(np.float64)
    b = (np.asarray(list(records.values()))[:,used]*focus[used][None,:,None]).reshape(len(records),-1)
    coef = np.linalg.solve(a@a.T+np.eye(383)*2.3,a@b.T).T.astype(np.float32)
    delta = (coef@basis.reshape(383,-1)).reshape(len(records),-1,3)
    return dict(zip(records,delta)) | {'pupils_000':basis[model['expression_names'].tolist().index('pupils_000')]}
