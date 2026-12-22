//! Conservative distance bound for a lathed, hollow ceramic vessel. Profile is
//! [base radius, belly radius, lip radius, belly height fraction, radial wall].
//! The lip is a deformed round cross-section and the flat bottom is wall thick.
use crate::math::V;

#[inline(always)]
fn radius(y: f32, h: f32, p: [f32; 5]) -> f32 {
    let t = (y / h).clamp(0.0, 1.0);
    let (a, b, x) = if t <= p[3] {
        (p[0], p[1], t / p[3])
    } else {
        (p[1], p[2], (t - p[3]) / (1.0 - p[3]))
    };
    a + (b - a) * x * x * (3.0 - 2.0 * x)
}

/// Conservative signed distance lower bound in metres; inputs are local to the
/// bounding box centre. Negative is clay, positive is air. Invalid inputs return infinity.
#[inline(always)]
pub fn distance(q: V, half: V, p: [f32; 5]) -> f32 {
    if ![q.x, q.y, q.z, half.x, half.y, half.z]
        .iter()
        .all(|x| x.is_finite())
        || !p.iter().all(|x| x.is_finite())
        || half.x <= 0.0
        || half.y <= 0.0
        || half.z <= 0.0
        || p[0] <= p[4]
        || p[2] <= p[4]
        || p[4] <= 0.0
        || p[1] < p[0]
        || p[1] < p[2]
        || p[3] <= 0.0
        || p[3] >= 1.0
        || p[4] >= 2.0 * half.y
        || p[1] > half.x.min(half.z)
    {
        return f32::INFINITY;
    }
    let h = 2.0 * half.y;
    let y = q.y + half.y;
    let r = (q.x * q.x + q.z * q.z).sqrt();
    let slope = (1.5 * (p[1] - p[0]) / (h * p[3])).max(1.5 * (p[1] - p[2]) / (h * (1.0 - p[3])));
    let safe = (1.0 + slope * slope).sqrt();
    let rr = radius(y, h, p);
    let seam = h - p[4] * 0.5;
    // Intersection of the outer solid with the vertical slab, minus cavity.
    let outer = ((r - rr) / safe).max(-y).max(y - seam);
    let cavity = ((r - (rr - p[4])) / safe).max(p[4] - y);
    let body = outer.max(-cavity);
    // Radius follows the same profile throughout the rim; the extra factor is
    // a global Lipschitz bound for the 2D deformation, preserving safe steps.
    let rim_r = p[4] * 0.5;
    let rim = (((r - (rr - rim_r)).powi(2) + (y - seam).powi(2)).sqrt() - rim_r) / (1.0 + slope);
    body.min(rim)
}
