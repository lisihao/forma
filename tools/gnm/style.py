"""Lin's wardrobe. Lofted garments follow the GNM pivots and weights.

All dimensions are in metres. The same outfit is used at every viewing angle.
"""
import numpy as np
from scipy.spatial import cKDTree

PI = np.pi
TAU = PI * 2
sin, cos = np.sin, np.cos
cream = np.array([219, 204, 178])
slate = np.array([61, 55, 51])
umber = np.array([71, 42, 32])
gold = np.array([223, 174, 100])


def blend(a, b, x):
    t = np.clip((x-a)/(b-a), 0., 1.)
    return t*t*(3-2*t)


def bind(n, values):
    w = np.zeros((n, 64), np.float32)
    for k, v in values.items():
        w[:, k] = v
    return w / w.sum(axis=1, keepdims=True)


def sheet(mesh, pos, color, weights, reverse=False, close=True, fabric=None):
    h, w = pos.shape[:2]
    a = np.arange((h-1)*w).reshape(h-1, w)
    b = np.roll(a, -1, axis=1)
    if not close:
        a, b = a[:,:-1], b[:,:-1]
    faces = np.stack([a, b, a+w, b, b+w, a+w], axis=-1).reshape(-1, 3)
    if reverse:
        faces = faces[:,::-1]
    rgb = np.broadcast_to(color, pos.shape).reshape(-1, 3)
    if not isinstance(weights, int):
        weights = np.repeat(weights, w, axis=0)
    uv = None
    if fabric is not None:
        u, v, weight = np.broadcast_arrays(*fabric)
        uv = np.stack(((1254+u)/2278, v/1536, weight), axis=-1).reshape(-1,3)
    mesh.add(pos, faces, rgb, weights, uv=uv)


def grid(h, n):
    return np.meshgrid(np.arange(n)*TAU/n, h)


def oval(mesh, p, radii, color, bone, n=16, m=9):
    a, v = grid(np.linspace(-PI/2, PI/2, m), n)
    pos = np.stack([sin(a)*cos(v), sin(v), cos(a)*cos(v)], axis=-1)
    sheet(mesh, pos*radii + p, color, bone)


def thread(mesh, points, radius, rgb, bone, n=6):
    p = np.asarray(points)
    axis = np.gradient(p, axis=0)
    axis /= np.maximum(1.e-8, np.linalg.norm(axis, axis=1, keepdims=True))
    v = np.cross(axis, [0., 0., 1.])
    if np.min(np.linalg.norm(v, axis=1)) < .03:
        v = np.cross(axis, [1., 0., 0.])
    v /= np.maximum(1.e-8, np.linalg.norm(v, axis=1, keepdims=True))
    w = np.cross(axis, v)
    a, r = grid(np.broadcast_to(radius, (len(p),)), n)
    pos = p[:,None,:] + (sin(a)[...,None]*v[:,None,:]+cos(a)[...,None]*w[:,None,:])*r[...,None]
    sheet(mesh, pos, rgb, bone)


def rings(mesh, rows, rgb, bone, n=64, wrinkle=0., rib=0., texture=None):
    profile = np.asarray(rows)*.001
    a, y = grid(profile[:,0], n)
    x, z, offset = (f[:, None] for f in profile[:,1:].T)
    t = (y-y.min()) / max(.001, y.max()-y.min())
    fold = (.65*sin(a*9+y*22) + .42*sin(13*a-y*11) + .45*sin(5*a-y*12))*wrinkle
    drape = sin(37*t+4*sin(a*3-t*9))*wrinkle*np.square(1-t)*1.6
    r = (1+fold+drape+rib*cos(a*n/2))
    pos = np.stack([sin(a)*x*r, y, cos(a)*z*r+offset], axis=-1)
    tint = np.clip(1+fold*4+drape*1.8+rib*cos(a*n/2)*7, .76, 1.08)
    fabric = None
    if texture=='knit':
        # Piecewise projection follows collar and waist landmarks in the
        # wardrobe reference. Back and side surfaces blend to base knit.
        v = np.interp(y,[1.014,1.029,1.047,1.093,1.225,1.31,1.37,1.414,1.438,1.462],
                      [567,565,554,516,415,365,319,306,291,262])
        half = np.interp(v,[260,287,306,321,390,425,508,560,568],
                         [40,49,113,126,117,111,94,99,88])
        fabric = 507+sin(a)*half, v, .86*blend(-.12,.52,cos(a))
    if texture=='yoke':
        v = np.interp(y,[.797,.84,.88,.94,.985,1.011,1.033],[788,753,713,659,617,608,605])
        half = np.interp(v,[600,621,657,718,774],[95,99,122,132,138])
        fabric = 506+sin(a)*half, v, .91*blend(-.08,.42,cos(a))
    sheet(mesh, pos, tint[...,None]*rgb, bone if isinstance(bone, int) else bone(profile[:,0]),fabric=fabric)


def torso(y):
    t = blend(1.01, 1.14, y)
    b = blend(1.14, 1.30, y)
    n = blend(1.375, 1.492, y)
    return bind(len(y), {1: 1-t, 2: t*(1-b), 3: b*(1-n), 4: n})


def outfit(mesh, body, j, skin):
    # A fitted mock neck with a little ease gathered into the waistband.
    rows = [
        [1008,130,80,18], [1020,130,82,18], [1027,136,85,18], [1038,140,87,17],
        [1046,137,86,17], [1053,141,88,16], [1062,142,89,16], [1076,139,87,16],
        [1095,138,87,17], [1128,144,91,17], [1160,149,98,18], [1195,155,109,20],
        [1220,160,116,21], [1245,165,119,22], [1268,169,117,20], [1300,174,111,15],
        [1330,184,103,11], [1362,202,90,6], [1385,208,79,2], [1401,197,73,0],
        [1418,156,66,0], [1430,109,60,2], [1443,74,55,7], [1451,56,51,11],
        [1454,54,50,12], [1456,51,45,12]]
    # Use the chosen identity's torso measurements for ease at the waist.
    torso_points = body[(abs(body[:,1]-1.08)<.014) & (skin[:,1]+skin[:,2]>.72)]
    if len(torso_points):
        ease = np.clip(np.quantile(abs(torso_points[:,0]), .98)/.13, .94, 1.025)
        for row in rows:
            row[1] *= 1 + (ease-1)*np.clip((1260-row[0])/180, 0, 1)
    rings(mesh, rows, cream, torso, n=144, wrinkle=.008, rib=.0012,texture='knit')
    rings(mesh, [[1433,77,62,4],[1439,71,62,5],[1446,66,61,7],
                 [1454,62,59,9],[1460,61,56,12],[1464,59,55,14],[1465,49,45,15]],
          cream*.98, torso, 104, .003, .007,texture='knit')
    # Continuous high-waisted trouser yoke, espresso belt and hardware.
    def waist(y):
        t = blend(.926,1.035,y)
        return bind(len(y), {0:1-t, 1:t})
    rings(mesh, [[799,152,88,0],[823,179,106,1],[845,188,117,2],[872,188,122,4],
                 [904,181,120,6],[947,169,113,11],[985,149,101,14],
                 [1011,136,91,16],[1030,130,88,17],[1034,127,86,17]],
          slate, waist, 72, .005,texture='yoke')
    rings(mesh, [[995,146,98,15],[997,148,99,15],[1010,142,97,16],[1020,137,95,17],
                 [1023,134,92,17]], umber, waist)
    rings(mesh, [[1022,135,92,17],[1024,136,92,17],[1034,132,90,17],[1036,130,89,17]],
          slate*1.03, waist)
    for l in [-1,1]:
        thread(mesh, [[l*.022, .997,.114], [l*.022,1.011,.115], [l*.022,1.020,.114]], .0025,gold,1)
        thread(mesh, [[-.022,1.009+l*.011,.114], [0,1.009+l*.011,.116],
                      [.022,1.009+l*.011,.114]], .0023,gold,1)
    thread(mesh, [[-.022,1.01,.115],[0,1.01,.118],[.007,1.01,.117]],.0016,gold,1)
    # Small enamel pin, attached to the knit on the left chest.
    oval(mesh,[.107,1.321,.096],[.012,.012,.005],gold,3)
    oval(mesh,[.107,1.321,.099],[.008,.008,.004],[27,69,58],3)
    for side in [-1,1]:
        arm(mesh, j, side)
        trousers(mesh, j, side)
        shoe(mesh,j,side)


def arm(mesh,j,side):
    k = 33 if side==1 else 9
    start, elbow, wrist = j[k:k+3]
    # Tailored sleeve with a ribbed cuff. Ring sections follow the A-pose.
    a = elbow-start
    b = wrist-elbow
    axis = (a+b)/np.linalg.norm(a+b)
    vx = np.cross(axis, [0,0,1.])
    vx /= np.linalg.norm(vx)
    vz = np.cross(vx, axis)

    def sleeve(rows, rgb, fold, n=40):
        h, radius = np.array(rows).T
        centre = start + a*np.minimum(h,1)[:,None] + b*np.maximum(h-1,0)[:,None]
        u, l = grid(h, n)
        t = sin(u*7 + l*7) + .4*cos(u*5 - l*3)
        wrinkle = (1+t*fold + .023*sin(l*37+4*cos(2*u+l*5))*fold/.025)
        v = (vx*sin(u)[...,None]+vz*cos(u)[...,None])
        p = centre[:,None,:] + v*(radius[:,None]*.001*wrinkle)[...,None]
        shoulder = blend(-.21,.20,h)
        joint = blend(.80,1.22,h)
        end = blend(1.88,2.14,h)
        w = bind(len(h), {k-1:1-shoulder,k:shoulder*(1-joint),k+1:joint*(1-end),k+2:end})
        v = np.interp(l,[-.235,-.12,0,.29,.46,.82,1,1.15,1.37,1.7,1.9,1.985],
                      [320,323,331,375,408,483,530,567,616,693,728,742])
        cx = np.interp(v,[320,359,417,492,546,581,665,734],
                       [365,358,356,341,327,313,276,249] if side==-1 else
                       [646,650,654,664,671,684,720,740])
        half = np.interp(v,[320,370,433,513,558,615,694,745],[8,24,26,26,29,26,18,13])
        fabric = cx-sin(u)*half, v, blend(-.10,.55,cos(u))*.84
        sheet(mesh,p,rgb*(1+2.7*(wrinkle-1))[...,None],w,fabric=fabric)
    sleeve([[-.199,1],[-.18,20],[-.145,37],[-.11,49],[-.054,57],[0,60],[.12,61],
            [.25,62],[.43,58],[.62,52],[.76,49],[.85,47],[.91,46],[.95,47],[1,45],
            [1.045,46],[1.1,47],[1.18,48],[1.30,46],[1.46,41],[1.63,37],
            [1.70,36],[1.755,35],[1.795,37],[1.834,35],[1.865,32],[1.93,31],[1.985,26]],cream,.013)
    sleeve([[1.83,34],[1.848,35],[1.97,32],[1.983,31],[1.985,25]],cream*.96,.002,64)
    if side == 1:
        sleeve([[1.885,35],[1.895,36],[1.93,35],[1.94,34]], gold,.001,36)


def trousers(mesh,j,side):
    k = 60 if side==1 else 56
    hip, knee, foot = j[k:k+3]
    # Each continuous leg includes a crease at the front and a formed hem.
    rows = np.array([
        [.042,53,58],[.072,66,75],[.081,69,76],[.09,69,76],[.101,68,75],
        [.122,69,74],[.147,66,72],[.18,65,72],[.24,64,71],[.29,64,71],
        [.35,63,72],[.405,64,72],[.44,64,73],[.458,64,73],[.475,65,74],
        [.495,66,76],[.52,69,78],[.566,72,82],[.614,76,88],[.658,81,93],
        [.712,86,99],[.765,90,104],[.803,94,107],[.837,94,110],
        [.859,94,111],[.887,90,111],[.912,84,102],[.94,76,88],[.96,65,76]])
    h, rx, rz = rows.T
    a, y = grid(h,48)
    x0 = np.interp(h, [foot[1],knee[1],hip[1],.96],
                   [foot[0],knee[0],hip[0],side*.075])[:,None]
    z0 = np.interp(h, [foot[1],knee[1],hip[1],.96],
                   [foot[2]+.008,knee[2],hip[2]-.007,.015])[:,None]
    folds = (.024*cos(6*a+1.3*sin(y*4)) + .014*sin(10*a+5*y) +
             .06*np.maximum(0,cos(a))**38 + .028*sin(110*y+3*sin(a*2+y*9))*np.exp(-((y-.119)/.045)**2))
    folds *= .94-.55*blend(.57,.96,y)
    p = np.stack([x0+rx[:,None]*.001*sin(a)*(1+folds), y,
                  z0+rz[:,None]*.001*cos(a)*(1+folds)], axis=-1)
    t = blend(.39,.55,h)
    b = blend(.78,.958,h)
    w = bind(len(h), {0:b, k:(1-b)*t,k+1:1-t})
    v = np.interp(y,[.04,.08,.118,.18,.29,.46,.625,.745,.837,.96],
                  [1450,1445,1402,1336,1255,1102,945,829,747,660])
    centre = np.interp(v,[690,821,915,1085,1244,1365,1450],
                       [429,430,428,422,421,420,421] if side==-1 else [582,582,578,580,584,584,585])
    half = np.interp(v, [690,755,852,1030,1240,1450],[51,65,64,54,46,40])
    fabric = centre+sin(a)*half, v, .88*blend(-.16,.46,cos(a))
    sheet(mesh,p,slate*(1+2*folds)[...,None],w,fabric=fabric)


def shoe(mesh,j,side):
    k = 62 if side==1 else 58
    x, _, z = j[k]
    rows = np.array([[-55,18,52],[-48,31,77],[-32,37,91],[-17,39,105],[6,40,105],
                     [30,42,96],[64,43,78],[90,45,61],[130,46,48],[165,42,42],
                     [185,33,38],[200,23,33],[209,12,26],[211,1,20]])
    length, width, top = rows.T*.001
    a, d = grid(length,32)
    xx = x+sin(a)*width[:,None]+side*.065*d
    yy = .008+(.5+.5*cos(a))**1.9*top[:,None]
    sheet(mesh,np.stack([xx,yy,z+d],axis=-1),np.array([70,46,35]),k,True)
    sheet(mesh,np.stack([xx+sin(a)*.001,.009+.009*cos(a),z+d],axis=-1),
          np.array([39,28,23]),k,True)
    thread(mesh, [[x-.03,.067,z+.1], [x,.072,z+.103], [x+.03,.067,z+.1]], .003, gold,k)


def hair(mesh, body, j):
    # Loft a swept-back crown over the chosen GNM cranium. Each azimuth
    # starts at the hairline and runs to the part. Extra locks trace the bun.
    rng = np.random.default_rng(8)
    centre = np.array([0,1.604,.027])
    scale = np.array([.075,.102,.095])
    ring = body[(body[:,1]>1.494)&(abs(body[:,0])<.075)]
    unit = (ring-centre)/scale
    lengths = np.linalg.norm(unit,axis=1)
    tree = cKDTree(unit/lengths[:,None])
    a, f = grid(np.linspace(0.,1.,36), 224)
    front = np.abs((a+PI)%TAU-PI)/PI
    limit = np.interp(front, [0,.05,.125,.19,.24,.29,.33,.385,.427,.465,.55,.7,1.],
                      [.823,.805,.841,.955,1.05,1.155,1.206,1.38,1.656,1.418,1.608,2.14,2.39])
    limit += .006*sin(23*a)+.004*cos(41*a)
    phi = limit*(1-f)
    v = .4*sin(46*a+phi*6)+.35*sin(31*a+phi*4)+.25*sin(12*a+3*phi)
    ray = np.stack([sin(a)*sin(phi),cos(phi),cos(a)*sin(phi)],axis=-1)
    dist, ids = tree.query(ray,k=9)
    weights = 1/(dist**2+.001)
    root = (weights*lengths[ids]).sum(axis=-1)/weights.sum(axis=-1)
    root = np.clip(root,.885,1.09)
    radius = root + (.12+.018*v)*blend(0,.38,f)-.053*blend(.09,0,f)
    pos = centre + ray*scale*radius[...,None]
    pos[:,:,2] -= .015*f*f
    pos[:,:,1] += .008*f
    tint = .88 + v*.23 + .09*cos(a*70+phi*14) + .18*rng.random(a.shape)
    sheet(mesh,pos,np.array([46,31,26])*tint[...,None],5)
    fringe(mesh)
    # Raised low twist and crossing combed locks at the nape.
    oval(mesh,[0,1.569,-.078],[.064,.054,.054],[39,26,22],5,40,22)
    for i in range(14):
        t = np.linspace(.15,5.95,31)
        a0 = TAU*i/18
        r = .043+.011*sin(2*t+a0)
        path = np.stack([r*sin(t+a0),1.57+.83*r*cos(t+a0),-.085-.045*np.sqrt(1-(r/.064)**2)],axis=-1)
        thread(mesh, path,.003+.002*sin(t*.52), np.array([52,33,25])*(.72+.36*rng.random()),5,6)
    for s in [-1,1]:
        # Tapered loose temple strands, each following its own arc.
        for i in range(12):
            t = np.linspace(0,1,18)
            w = .003*rng.random()
            path = np.stack([s*(.05+.023*sin(t*2.21)+w+.0015*sin(t*4+i)),
                             1.671-(.095+.015*rng.random())*t+.004*cos(i),
                             .070-.017*t+.003*sin(t*5+i)+w],axis=-1)
            thread(mesh,path,(.00027+.00038*rng.random())*(1-t**3),
                   np.array([59,38,28])*(.65+.45*rng.random()), 5,4)
        # Discreet gold huggies and freshwater pearls.
        tip = np.array([s*.071,1.551,.037])
        oval(mesh,tip,[.0038,.0047,.0037],gold,5,12,8)
        oval(mesh,tip+[0,-.008,0],[.005,.0058,.005],[245,221,189],5,14,10)


def fringe(mesh):
    """Asymmetric side part with overlapping, tapered curved locks."""
    from scipy.interpolate import CubicSpline
    rng = np.random.default_rng(25)
    # Millimetres in GNM's head frame. Sections turn back into the bun.
    main = [[-25,1684,86],[-12,1694,109],[13,1694,118],[40,1684,112],
            [59,1665,99],[72,1643,79],[78,1621,54],[80,1608,32],[81,1603,5],
            [75,1596,-22],[53,1574,-59],[24,1569,-85]]
    small = [[-19,1687,87],[-34,1688,105],[-50,1675,101],[-65,1659,90],
             [-76,1630,68],[-77,1613,41],[-82,1604,14],[-77,1594,-16],[-55,1572,-56],[-19,1568,-81]]
    for side, path in [(1,main),(-1,small)]:
        size = len(path)
        frame = CubicSpline(np.linspace(0,1,size),np.array(path)*.001)
        for i in range(7):
            t = np.linspace(0,1,35)
            p = frame(t)
            phase = (i-3)/3
            sweep = sin(t*PI)**.8
            p[:,1] += phase*(.018*sweep+.006)*np.maximum(.31,1-t*1.16) - .003*sweep
            p[:,2] += (.003*rng.random()-.004*phase)*sweep
            p[:,0] += side*(.001+.0015*cos(t*PI*4-i)) * sweep
            tangent = np.gradient(p,axis=0)
            tangent /= np.linalg.norm(tangent,axis=1,keepdims=True)
            outward = p-[0.,1.58,.027]
            right = np.cross(outward, tangent)
            right /= np.linalg.norm(right,axis=1,keepdims=True)
            front = np.cross(tangent, right)
            angle, f = grid(t, 16)
            width = (.0013+.0108*sin(f*PI)**.55)*(.67+.3*rng.random())*(.74 if i==0 else 1)
            depth = (.0016+.0032*sin(f*PI))*(.76+.24*rng.random())
            points = (p[:,None,:]+right[:,None,:]*(width*sin(angle))[...,None]
                      +front[:,None,:]*(depth*cos(angle))[...,None])
            tint = (.9+.32*rng.random())*(.93+.19*sin(angle*7+.5*sin(f*14))+.13*cos(f*21+i*.42))
            sheet(mesh,points,np.array([61,42,33])*tint[...,None],5,True)
        for i in range(13):
            t = np.linspace(.1,.87,22)
            p = frame(t)
            p[:,1] -= sin(t*PI)*(.014+.008*rng.random())*(1.16-t)
            p[:,2] += .004+.002*cos(t*16+i)
            p[:,0] += side*(.007+.004*cos(t*10+i))
            p[0] = frame(.067)
            p[-1] = frame(.91)
            thread(mesh,p,(.00015+.00014*rng.random())*sin(t*PI),
                   np.array([58,38,30])*(.67+.41*rng.random()),5,4)
