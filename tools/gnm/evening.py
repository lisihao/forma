"""Bias-cut satin dress, narrow straps and pumps in GNM's neutral bind space.
A complete fitted bodice is always present. Hosiery uses the leg topology,
which ends under the skirt and is never displayed as exposed skin.
"""
import numpy as np
from scipy.interpolate import PchipInterpolator, CubicSpline
from scipy.spatial import cKDTree
from bake import smooth
import style

PI = np.pi
SATIN = [235,216,187]
PATENT = [33,26,24]
HARDWARE = [198,149,76]
PITCH = .576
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


def pumps(mesh,j,side):
    # Draft genuine stiletto geometry in the worn pose. Inverse-pitch the
    # pattern into bind space. The rig re-applies ankle pitch at dressing.
    ankle=58 if side<0 else 62
    pivot=j[ankle]
    co,si=np.cos(PITCH),np.sin(PITCH)
    def to_rest(points):
        local=points*.001-[0.,.144,0.]
        return pivot+local@np.array([[1,0,0],[0,co,-si],[0,si,co]])
    pattern=np.array([
        [-44,5,72,153],[-41,22,71,154],[-30,30,70,146],[-13,33,70,126],
        [5,34,66,104],[26,32,56,87],[53,30,36,67],[75,32,18,53],
        [98,39,6,42],[116,45,3,45],[138,45,2,49],[154,39,2,43],
        [179,27,4,36],[202,15,7,26],[223,3,12,18],[224,.2,14,15]],float)
    t,along=style.grid(np.linspace(-44,224,34),26)
    width,base,vamp=PchipInterpolator(pattern[:,0],pattern[:,1:])(along[:,0]).T
    high=smooth(-.35,.64,np.cos(t))
    p=np.stack([np.sin(t)*width[:,None],base[:,None]+high*(vamp-base)[:,None],along],-1)
    p[:,:,1]+=(np.maximum(0.,np.cos(t))*5.)*smooth(93,157,along)
    style.sheet(mesh,to_rest(p),PATENT,ankle,reverse=True)
    # Outsole, heel stem and a small metal heel tip.
    angle,z=style.grid(np.linspace(-43,223,31),28)
    w,b,_=PchipInterpolator(pattern[:,0],pattern[:,1:])(z[:,0]).T
    rim=np.stack([np.sin(angle)*(w[:,None]+.8),b[:,None]+np.cos(angle)*3.5,z],-1)
    style.sheet(mesh,to_rest(rim),PATENT,ankle,reverse=True)
    for seq,color in [([(1,3.4),(6,3.4),(29,4.1),(52,5.9),(64,11),(68,17),(72,22)],PATENT),
                      ([(0,3.5),(3,3.7),(5,3.6)],HARDWARE)]:
        h,rad=np.array(seq).T
        a,y=style.grid(h,18)
        pole=np.stack([np.sin(a)*rad[:,None],y,np.cos(a)*rad[:,None]-12-y*.1],axis=-1)
        style.sheet(mesh,to_rest(pole),color,ankle)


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
        tags.append('shoeMetal' if mesh.parts[k][2][0,0]==HARDWARE[0] else 'patent')
    return tags
