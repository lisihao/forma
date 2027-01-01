"""Local metric surface primitives. Positions and widths use millimetres."""
import numpy as np
from scipy.interpolate import PchipInterpolator


def chart(points, origin, along, outward):
    """Orthonormal coordinates (across, along, depth) in the fitted pose."""
    t = np.array(along, dtype=float)
    n = np.array(outward, dtype=float)
    t /= np.linalg.norm(t)
    n -= np.dot(t, n)*t
    if np.linalg.norm(n) < 1.e-6:
        raise ValueError('Surface normal must not follow the limb axis')
    n /= np.linalg.norm(n)
    return (points-origin) @ np.stack([np.cross(n,t),t,n]).T, n


def landmark(points, centre, radii):
    """Ellipsoidal footprint. The caller supplies the signed displacement."""
    offset = (points-centre)/radii
    return np.exp(-.5*np.sum(offset**2,axis=-1))


def ridge(uv, knots, sigma, height):
    """A smooth, tapered path. Each knot is (longitudinal, lateral) in mm."""
    s,u = np.asarray(knots, dtype=float).T
    x,y = uv.T
    centre = PchipInterpolator(s,u)
    t = np.clip((y-s[0])/(s[-1]-s[0]),0,1)
    q = np.clip(y,s[0],s[-1])
    d = (x-centre(q))/np.sqrt(1+centre.derivative()(q)**2)
    return height*np.sin(np.pi*t)**2*np.exp(-.5*(d/sigma)**2)


def unbend(points, weight, pitch):
    """Inverse of the two-frame LBS map for a bend around local X."""
    c = 1+weight*(np.cos(pitch)-1)
    s = weight*np.sin(pitch)
    out = points.copy()
    y,z = points[:,1:].T
    out[:,1] = (c*y+s*z)/(c*c+s*s)
    out[:,2] = (c*z-s*y)/(c*c+s*s)
    return out
