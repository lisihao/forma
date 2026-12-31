"""Retarget Forma's existing knit and boots to the fitted GNM avatar.

The slacks are two panels below the inseam, with a shared front/back seam
above it. A combined top avoids intersecting the legacy rigid trouser yoke.
"""
import numpy as np
from scipy.spatial import cKDTree
from bake import Builder, smooth
import style


def slacks(mesh, part, side):
    xyz,_,rgb,uv,indices,weights,_ = part
    size=48
    # Start on the inner leg and go around via the front crease.
    order=((np.arange(size)-12)*side)%size
    def rows(data):
        return data.reshape(-1,size,data.shape[-1])[:,order]
    pos, colors, tex = rows(xyz),rows(rgb),rows(uv)
    binding=np.zeros((len(xyz),64),np.float32)
    np.put_along_axis(binding,indices,weights/255.,axis=1)
    binding=rows(binding)
    keep=pos[:,0,1]<.78
    vertices,albedo,atlas,palette = [list(a[keep]) for a in (pos,colors,tex,binding)]
    edge=6
    u=np.arange(size)
    # The two half-waists meet on the midsagittal plane. Both panels share
    # the same torso weights here, including the row just above the inseam.
    t=np.clip((u-edge)/(size-edge*2),0,1)*np.pi
    arc=np.minimum(np.minimum(u,size-u)/edge,1)
    end=np.sin(arc*np.pi/2)
    h0=len(vertices)
    for k,(y,width,depth,centre) in enumerate([
        (794,195,108,16),(808,193,111,14),(835,191,115,10),(859,189,121,7),
        (879,188,123,5),(905,181,121,7),(947,170,115,10),(985,150,103,14),
        (1008,140,94,16),(1024,134,89,17),(1033,128,87,17)]):
        blend=smooth(778,872,y)
        # Soft, continuous transition into the long leg creases.
        x=width*np.sin(t)
        z=centre+depth*np.cos(t)*end
        ease=np.cos(u*2*np.pi/size)
        tau=np.sin(u*2*np.pi/size)
        x=(1-blend)*width*.5*(1-ease)+blend*x
        z=(1-blend)*(centre+depth*tau)+blend*z
        if k==0:
            x[0]=0.
        if y>=808:
            x[edge]=x[-edge]=0.
        if k==1:
            z[edge]=83
            z[-edge]=-55
        fold=(np.cos(23*t+2*y*.001)*.51+np.sin(14*t)*.21+
              np.maximum(np.cos(4.2*(t-.51)),0.)**21)*np.sin(t)
        z+=2.5*fold
        heights=np.full(size,float(y))
        if k==0:
            heights+=np.maximum(0.,ease)**6*11
        vertices.append(np.stack([side*x,heights,z],axis=1)*.001)
        albedo.append(style.slate*(1+.046*fold)[:,None])
        center=514+side*x*.65
        v=603+(1034-y)*.86
        atlas.append(np.stack([(1254+center)/2278,np.full(size,v/1536),
                               smooth(.25,.85,np.cos(t))*.7],axis=1))
        spine=smooth(919,1034,y)
        leg=np.minimum(1.,x/45.)*(1.-smooth(763,897,y))
        hip=60 if side>0 else 56
        palette.append(style.bind(size,{0:(1.-leg)*(1.-spine),1:spine,hip:leg}))
    tris=[]
    for i in range(len(vertices)-1):
        for k in range(size):
            if i>=h0+1 and not edge<=k<size-edge:
                continue
            a=i*size+k
            b=i*size+(k+1)%size
            tris.extend([(a,b,a+size),(b,b+size,a+size)])
    f=np.array(tris)
    mesh.add(np.concatenate(vertices),f if side>0 else f[:,::-1],
             np.concatenate(albedo),np.concatenate(palette),np.concatenate(atlas))


def neckline(mesh,part,body):
    # Replace the old high collar with an open, shaped crew-neck. Fit the
    # band to actual clavicle points on this identity, then loft the knit
    # from the lower bodice. The rolled edge turns inwards into the neckline.
    xyz,_,rgb,uv,indices,w,_=part
    n=144
    rows=xyz.reshape(-1,n,3)
    low=np.sum(rows[:,0,1]<1.29)
    a=np.arange(n)*np.pi*2/n
    u,v=np.sin(a),np.cos(a)
    front=np.maximum(v,0.)
    x,y,z=body.T
    keep=(abs(x)<.157)&(y>1.32)&(y<1.46)
    target=np.stack([.097*u,1.434-.078*front**2-.018*np.minimum(v,0)**2,
                      -.013+v*(.069+.035*front)],1)
    q=body[keep]
    distance,index=cKDTree(q).query(target,k=12)
    weight=1/(distance**2+.000045)
    target=np.einsum('ij,ijk->ik',weight/weight.sum(1,keepdims=True),q[index])
    # Smooth the fabric edge, retaining the fitted shoulder slope.
    for _ in range(5):
        target=(2*target+np.roll(target,1,axis=0)+np.roll(target,-1,axis=0))*.25
    normal=np.stack([u*.42,.41+.62*u*u,v],1)
    target+=normal*.002
    target[:,1]-=.010*u**6
    top=np.stack([.199*u,1.398-.086*front**2-.032*np.minimum(v,0)**2,
                 .003+.094*v+.022*front**2],1)
    top[:,1]-=.004*u**4
    knot=[*rows[:low]]
    for t in (.25,.5,.75,1.):
        middle=(1-t)*rows[low-1]+t*top
        middle[:,0]+=.008*u*np.sin(t*np.pi)
        middle[:,2]+=.007*v*np.sin(t*np.pi)
        knot.append(middle)
    for t in (.14,.34,.52,.71,.83,.90,.95,1.):
        middle=top*(1-t)+target*t
        middle[:,1]+=.016*np.sin(t*np.pi)*u**2
        middle+=normal*(.0038*np.sin(t*np.pi))
        knot.append(middle)
    for a1,a2 in ((.002,0),(.005,.002),(.006,.003),(.004,.006),(.002,.006),(-.003,.006)):
        lip=target+normal*(a1+.00051*np.sin(58*a))[:,None]
        lip[:,0]-=u*a2
        lip[:,1]+=a2*front
        lip[:,2]-=v*a2*.43
        knot.append(lip)
    coordinates=np.stack(knot)
    rows=len(knot)
    grain=(1.+.019*np.sin(21*a)+.011*np.sin(53*a))
    color=np.broadcast_to(grain[None,:,None]*style.cream,coordinates.shape).copy()
    color[:low]=rgb.reshape(-1,n,3)[:low]
    color[-7:]*=1.04
    lookup=np.zeros_like(coordinates)
    lookup[:low]=uv.reshape(-1,n,3)[:low]
    # Fade the lower-bodice weave smoothly before the ribbed band.
    for i in range(low,rows):
        lookup[i]=lookup[low-1]
        lookup[i,:,1]-=(i-low+1)*.0014
        lookup[i,:,2]*=smooth(low+6,low,i)
    binding=style.torso(coordinates[:,:,1].reshape(-1)).astype(np.float32)
    a=np.arange(n*(rows-1)).reshape(-1,n)
    b=np.roll(a,-1,axis=1)
    faces=np.stack([a,b,a+n,b,b+n,a+n],axis=-1).reshape(-1,3)
    mesh.add(coordinates,faces,color.reshape(-1,3),binding,lookup.reshape(-1,3))


def outfit(body,j,weights):
    raw=Builder()
    style.outfit(raw,body,j,weights)
    mesh=Builder()
    offset=0
    for part in raw.parts:
        xyz,faces,rgb,uv,indices,w,_=part
        faces=faces-offset
        offset+=len(xyz)
        x,y,z=xyz.T
        if y.min()>1. and y.max()>1.45:
            if y.min()<1.1:
                neckline(mesh,part,body)
            continue
        if y.min()<.1 and y.max()>.8:
            slacks(mesh,part,1 if np.mean(x)>0 else -1)
            continue
        if .79<y.min()<.8 and y.max()>1:
            continue
        if .98<y.min()<1.01 and 1.40<y.max()<1.44:
            # Only the sleeve cap, never the torso's shoulder line.
            fall=smooth(1.28,1.39,y)
            x*=1.-.068*fall
            y-=.018*fall
        if 1.42<y.min()<1.44:
            y+=.007*smooth(1.43,1.46,y)
        binding=np.zeros((len(xyz),64),np.float32)
        np.put_along_axis(binding,indices,w/255.,axis=1)
        mesh.add(xyz,faces,rgb,binding,uv)
    return mesh
