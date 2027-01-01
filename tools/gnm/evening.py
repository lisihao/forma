"""Bias-cut satin dress, narrow straps and pumps in GNM's neutral bind space.
A complete fitted bodice is always present. Hosiery uses the leg topology,
which ends under the skirt and is never displayed as exposed skin.
"""
import numpy as np
from scipy.interpolate import PchipInterpolator, CubicSpline
from scipy.spatial import cKDTree
from bake import smooth
import style
from limb_field import chart, landmark, ridge, unbend

PI = np.pi
SATIN = [235,216,187]
PATENT = [33,26,24]
HARDWARE = [198,149,76]
PITCH = .563
DRESS_COLUMNS = 96
STATIONS = np.r_[613,614.5,617,621,np.linspace(648,1288,45),1294,1302,1311,1322,1330,1334,1336,1338]
DRESS_ROWS = len(STATIONS)


def dress(mesh,body):
    # Pattern stations in millimetres, from the double hem up to the neckline.
    # Tailored ease changes independently of the skeleton. A twisted waist
    # gather creates true relief and gives the satin a grain direction.
    stations=np.array([
        [613,205,125,24],[644,205,125,24],[672,209,121,23],
        [724,204,119,21],[780,202,122,17],[836,197,126,12],
        [886,187,133,13],[931,178,140,23],[982,166,131,28],
        [1033,145,110,33],[1092,119,92,35],[1123,126,97,34],
        [1162,135,105,30],[1194,145,117,28],[1223,158,128,32],
        [1247,166,131,33],[1274,171,129,29],[1306,174,118,18],
        [1338,168,105,9]],float)
    n=DRESS_COLUMNS
    h=STATIONS
    a,y=style.grid(h,n)
    a-=PI
    u,v=np.sin(a),np.cos(a)
    front=np.clip(v,0,1)
    outer=smooth(1251,1338,y)
    plunge=29.*np.abs(u)**5 + 54.*np.exp(-(u/.4)**2)*front**3+39.*np.maximum(-v,0)
    y=y-outer*plunge
    rx,rz,offset=PchipInterpolator(stations[:,0],stations[:,1:])(y).transpose(2,0,1)
    ruche=np.exp(-((y-1062)/104)**2)
    drape=np.exp(-((y-772)/159)**2)
    # Bias cut: a few broad, low ridges fan down from the side gathering.
    # Do not imprint pore-scale surface detail on the garment geometry.
    pleat=.94*np.cos(a*7+(y-700)*.004)+.39*np.cos(a*10-y*.007)
    delta=(.55+ruche*.41+drape*2.85)*pleat
    delta+=ruche*(2.*np.cos((y-1000)*.063+2.3*u+1.3*v)+1.1*np.sin(y*.046+u*3.7))
    delta+=front**2*outer*1.31*np.cos(.072*y+u*u*5.4)
    delta[:4]+=np.array([-.2,1.7,1.8,-.15])[:,None]
    delta[-4:]+=np.array([0,2.8,3.1,-2.5])[:,None]
    # Slightly squared arcs hug both sides over the bust, naturally round
    # again below the high waist. The upper edge is fully opaque.
    x=(rx+delta)*u
    z=offset+(rz+delta)*v
    z+=front*(9.*smooth(1130,1205,y)*np.exp(-((abs(u)-.55)/.23)**2))
    z+=front*13*outer
    # A small amount of hem ease clears whichever thigh leads the stride.
    z+=front*12*smooth(830,648,y)
    y+=3.2*np.sin(4*a+1.3)*drape+1.3*np.sin(8*a)*drape
    pos=np.stack([x,y,z],-1)*.001
    coords=np.stack([(a+PI)/(2*PI), (y-630)/710,np.ones_like(a)],2)
    w=style.torso(h*.001)
    # Waist to hem follows the pelvis with a small amount of thigh motion.
    hip=smooth(1.072,.914,h*.001)
    w*=1-hip[:,None]
    w[:,0]+=hip
    w=np.repeat(w,n,axis=0)
    w[:,4]=0
    gain=smooth(870,628,y.ravel())*.83
    w[:,0]-=gain
    w[:,56]+=gain*smooth(92,-92,x.ravel())
    w[:,60]+=gain*smooth(-92,92,x.ravel())
    p=np.arange((len(h)-1)*n).reshape(len(h)-1,n)
    b=np.roll(p,-1,axis=1)
    tri=np.stack([p,b,p+n,b,b+n,p+n],-1).reshape(-1,3)
    mesh.add(pos,tri,SATIN,w,coords.reshape(-1,3))
    # Straps run over the clavicle and down the back. Project each section
    # to the underlying shoulder and bridge the last centimetre into fabric.
    select=(body[:,1]>1.267)&(body[:,1]<1.47)&(abs(body[:,0])<.16)
    samples=body[select]
    tree=cKDTree(samples)
    for side in [-1,1]:
        frontId=np.argmin(abs(a[-1]-side*.6))
        backId=np.argmin(abs(a[-1]-side*(PI-.6)))
        targets=np.array([[.097,1.356,.092],[.102,1.392,.062],[.106,1.428,.025],
                          [.105,1.447,-.01],[.102,1.43,-.052],[.097,1.39,-.075],
                          [.091,1.337,-.086]])
        targets[:,0]*=side
        d,k=tree.query(targets,k=7)
        f=1/(.00005+d*d)
        anchors=np.einsum('ij,ijk->ik',f/f.sum(1,keepdims=True),samples[k])
        anchors+=np.array([[0,.083,1],[0,.45,.96],[.2*side,.83,.7],[0,1,.08],
                           [0,.9,-.67],[0,.64,-1],[0,.25,-1]])*.0035
        ends=np.stack([pos[-3,frontId],pos[-3,backId]])
        line=np.vstack([ends[0],anchors,ends[1]])
        arc=np.r_[0,np.linalg.norm(np.diff(line,axis=0),axis=1).cumsum()]
        path=CubicSpline(arc,line)(np.linspace(0,arc[-1],46))
        d=np.gradient(path,axis=0)
        d/=np.maximum(1.e-6,np.linalg.norm(d,axis=1,keepdims=True))
        normal=np.cross(d,[1.,0.,0.])
        normal/=np.maximum(1.e-6,np.linalg.norm(normal,axis=1,keepdims=True))
        phi=np.arange(8)*2*PI/8
        points=path[:,None,:]+normal[:,None,:]*np.cos(phi)[None,:,None]*.0015
        points[:,:,0]+=.0054*np.sin(phi)
        style.sheet(mesh,points,SATIN,3)
        style.oval(mesh,ends[0]+[0,.003,.001],[.0055,.004,.003],HARDWARE,3,10,6)


# All sections share the same ankle frame as the runtime. Millimetres in
# the worn pose, +Z towards the toe. The throat removes the crown between
# the heel cup and the front of the vamp, leaving a continuous rolled rim.
ANKLE_Y = 144.
# length, half breadth, outsole, crown, angle from the side up to the edge
_LAST = np.array([
    [-46, 0, 82, 135, 90], [-43, 14, 81, 140, 90], [-41, 18, 81, 140, 90],
    [-36, 24, 80, 141, 71], [-26, 30, 79, 141, 56], [-13, 32, 77, 140, 38],
    [  1, 32, 73, 142, 22], [ 17, 31, 66, 130, 13], [ 35, 30, 54, 110, 11],
    [ 52, 30, 39,  91, 12], [ 69, 32, 23,  74, 17], [ 83, 35, 11,  62, 23],
    [ 97, 39,  3,  51, 31], [108, 41, .6,  44, 42], [114, 42, 0,  41, 56],
    [117, 42,  0,  40, 70], [118, 42,  0,  40, 90], [127, 41, 0,  39, 90],
    [142, 38, .6,  37, 90], [159, 32,  2,  33, 90], [177, 22, 5,  27, 90],
    [187, 14,  8,  23, 90], [192,  8, 10,  20, 90], [194,  0, 12,  16, 90],
],float)
_profile = PchipInterpolator(_LAST[:,0],_LAST[:,1:])
# Interpolate the square of the breadth near the ends for a rounded toe.
_breadth = PchipInterpolator(_LAST[:,0],_LAST[:,1]**2)
LINING = [15,12,14]


def shoe_rotation():
    c,s=np.cos(PITCH),np.sin(PITCH)
    return np.array([[1.,0,0],[0,c,-s],[0,s,c]])


def ankle_weight(height):
    # Spread flexion over the malleoli and the lower Achilles. The shoe
    # itself and the covered toes stay rigidly attached to the foot.
    return smooth(.163,.049,height)


def hose(points, pivots):
    '''Fit the complete GNM foot into the same last as the pump.

    The heel, metatarsals and toes are continuous with the shin. The last
    rolls the ball onto the footbed while the toe stays inside the vamp.
    '''
    raw=(points-pivots)*1000
    side=np.sign(pivots[:,0])
    x,y,z=raw.T
    h=points[:,1]*1000
    # Neutral foot stations, worn length, anatomical centre, sole and dorsal
    # height of the source cross section, then its fitted instep height.
    guide=np.array([
        [-53,-40, 1,17, 76,145],[-40,-35, 2,10, 80,145],[-21,-22, 4, 8, 80,145],
        [  0, -4, 3, 9, 80,145],[ 24, 19, 6,10, 84,141],[ 42, 37, 9,10, 87,126],
        [ 60, 54,14, 9, 71,107],[ 80, 72,18, 6, 61, 87],[100, 89,22, 5, 49, 65],
        [120,105,23, 5, 42, 46],[136,118,23, 4, 36, 36],[150,130,23, 3, 29, 30],
        [174,150,18, 2, 23, 24],[202,166, 9, 5, 22, 19],
    ],float)
    along,centre,bottom,top,dorsal=PchipInterpolator(guide[:,0],guide[:,1:])(np.clip(z,-53,202)).T
    w,base,crown,angle=_profile(along).T
    local=np.clip((h-bottom)/(top-bottom),0,1)
    # Smoothly preserve the ankle above the counter. Below it the whole
    # stocking is attached to the shoe, including the flexed toe joints.
    blend=smooth(145,53,h)
    lift=np.maximum(0,h-top)
    up=base+7+(dorsal-base-7)*local+lift
    u=(x-side*centre)*(.89-.11*smooth(30,105,along))
    # Fit the sides and roof with a clearance to the actual curved shell.
    arc=np.sin(np.radians(angle))
    v=np.clip((up-base-4)/(crown-base-4),0,1)
    cap=w*np.sqrt(np.maximum(.01,1-np.minimum(v,arc)**2))
    limit=np.maximum(.6,cap-2.35)
    # Soften the flanks rather than shearing them off at the edge of the last.
    fringe=np.maximum(1.,limit*.18)
    excess=np.maximum(0,abs(u)-limit+fringe)
    u-=np.sign(u)*(excess-fringe*np.tanh(excess/fringe))
    worn=np.stack([u,up-ANKLE_Y,along],1)
    target=raw+(worn-raw)*blend[:,None]
    # Fit anatomy in a mirror-consistent frame, before inverse skinning.
    # Stagger the malleoli and taper the Achilles into the heel counter.
    target[:,0]*=side
    for sign,centre in [(1,[25,-3,-6]),(-1,[-27,6,4])]:
        target[:,0]+=sign*2.9*landmark(target,centre,[9,11,12])
        target[:,0]-=sign*1.15*landmark(target,[centre[0],18,-17],[11,16,9])
    target[:,2]-=1.7*landmark(target,[0,22,-33],[7,22,9])
    coord,normal=chart(target,[0,0,0],[0,-1,1],[0,1,1])
    u,s,n=coord.T
    # Skin can rise only within the exposed saddle of the pump. In particular
    # the sole, toe box and contact patches retain their fitted coordinates.
    mask=smooth(-5,7,n)*smooth(11,38,s)*smooth(146,116,s)*smooth(28,17,abs(u))
    relief=(ridge(coord[:,:2],[[6,-6],[59,-8],[113,-13],[154,-17]],5.2,1.65)
            +ridge(coord[:,:2],[[18,1],[78,4],[149,12]],4.2,1.05)
            +ridge(coord[:,:2],[[43,5],[83,13],[147,22]],4.,.81)
            +landmark(coord,[-9,76,13],[13,17,14])*1.38)
    target+=normal*(relief*mask)[:,None]
    target[:,0]*=side
    atlas=np.stack([.5+u/96.,(s+40.)/220.,mask],1)
    # Invert the *same* lower-leg / ankle skin blend used at runtime. Simply
    # blending two inverse poses pinches the Achilles above the heel cup.
    return pivots+unbend(target,ankle_weight(points[:,1]),PITCH)*.001,atlas


def pumps(mesh,j,side):
    ankle=58 if side<0 else 62
    rot=shoe_rotation()
    def rest(points):
        # Slight counter roll behind the heel and an inward curl at its lip.
        points=points.copy()
        y,z=points[...,1],points[...,2]
        points[...,2]+=smooth(8,-42,z)*(4.1*smooth(102,141,y)-1.6*np.exp(-((y-99)/16)**2))
        return j[ankle]+(points-[0,ANKLE_Y,0])@rot*.001

    # A pair of partial arches shares the centre seam only at the heel
    # counter and toe box. No face bridges the opening above the instep.
    z=np.unique(np.r_[_LAST[:,0],-45,-44,-40,-39,-37,-31,-19,
                      np.arange(4,110,7),111,115.5,117.7,122,133,149,166,182,190,193.5])
    width=np.sqrt(np.maximum(_breadth(z),0))
    _,base,top,angle=_profile(z).T
    arc=np.radians(angle)
    rows=len(z)
    def surface(x,y):
        return np.stack([x,y,np.broadcast_to(z[:,None],x.shape)],-1)
    a=arc[:,None]*np.linspace(0,1,9)
    shell=surface(width[:,None]*np.cos(a), (base+4)[:,None]+(top-base-4)[:,None]*np.sin(a))
    # Share the centre vertices at the closed part of the vamp, so its
    # normals flow across the toe rather than showing a seam in the leather.
    n=shell.shape[1]
    ix=np.arange(rows*n).reshape(rows,n)
    right=ix.copy()
    left=ix+ix.size
    closed=angle>=89.999
    left[closed,-1]=right[closed,-1]
    xyz=np.r_[shell.reshape(-1,3),shell.reshape(-1,3)*[-1,1,1]]
    def strip(k):
        a,b,c,d=k[:-1,:-1],k[:-1,1:],k[1:,:-1],k[1:,1:]
        return np.stack([a,b,c,b,d,c],-1).reshape(-1,3)
    tri=np.r_[strip(right),strip(left)[:,::-1]]
    used,inverse=np.unique(tri.ravel(),return_inverse=True)
    mesh.add(rest(xyz[used]),inverse.reshape(-1,3),PATENT,ankle)

    # Roll the topline back into a dark inner facing. Give the footbed and
    # thin outsole real thickness, with a small bevel along the lower edge.
    opening=(z>=-41)&(z<=118)
    lip=shell[opening,-1]
    inner=lip.copy()
    inner[:,0]*=.95
    inner[:,1]-=1.8
    inner[:,2]+=1.3-2.6*smooth(0,105,inner[:,2])
    lining=np.stack([lip,(lip+inner)/2+[0,.38,0],inner,inner-[0,4,0]],1)
    for sign in [-1,1]:
        style.sheet(mesh,rest(lining*[sign,1,1]),LINING,ankle,reverse=sign<0,close=False)
    x=np.array([0,.93,1.002,1.008,.94,0])
    y=np.array([0,0,1.1,3.65,5.25,5.25])
    edge=surface(width[:,None]*x,base[:,None]+y)
    for sign in [-1,1]:
        style.sheet(mesh,rest(edge*[sign,1,1]),LINING,ankle,reverse=sign<0,close=False)
    # A flared seat flows into the stem below the calcaneus, with a
    # short brass ferrule at the floor. Both landing patches share Y=0.
    for seq,color in [([(2,3.25),(8,3.3),(34,3.85),(58,5.2),(68,7.8),(74,12),(78,18),(82,23)],PATENT),
                      ([(0,3.25),(2.5,3.35),(3.4,3.3)],HARDWARE)]:
        h,rad=np.array(seq).T
        a,y=style.grid(h,16)
        pole=np.stack([np.sin(a)*rad[:,None],y,np.cos(a)*rad[:,None]-12-y*.112],-1)
        style.sheet(mesh,rest(pole),color,ankle)


def make(mesh,body,j):
    tags=[]
    n=len(mesh.parts)
    dress(mesh,body)
    for k in range(n,len(mesh.parts)):
        tags.append('shoeMetal' if mesh.parts[k][2][0,0]==HARDWARE[0] else 'satin')
    n=len(mesh.parts)
    for side in [-1,1]:
        pumps(mesh,j,side)
    for k in range(n,len(mesh.parts)):
        code=mesh.parts[k][2][0,0]
        tags.append('shoeMetal' if code==HARDWARE[0] else 'insole' if code==LINING[0] else 'patent')
    return tags
