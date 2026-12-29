import { Color, MathUtils, Object3D, Quaternion, Vector2, Vector3 } from 'three'
import type { expressionAt } from '../../src/plugins/actor-expression'

/**
 * Her eyes, brows, nose and mouth. The face shader draws them from curves, so they stay sharp at any distance and any resolution, and the lids
 * close smoothly instead of swapping pictures. Every place and size is measured on the turnaround drawing.
 *
 * The face is measured in millimetres seen from the front. An eye is measured from the middle of its iris, outer corner on the right.
 */
const EYE_X = 36.8,
  EYE_Y = 1489.2

type Line = number[][]
/** Edge of the opened eye: under the upper lashes, then along the lower lid back to the nose. */
const LID: Line = [
  [-14.8, -2.2],
  [-14.6, 0.0],
  [-13.3, 2.0],
  [-10.9, 3.9],
  [-7.8, 5.6],
  [-4.2, 7.1],
  [-0.2, 7.9],
  [4.3, 8.1],
  [8.7, 7.5],
  [13.2, 6.3],
  [16.8, 4.9],
  [19.7, 3.5],
]
const LOW: Line = [
  [19.7, 3.5],
  [18.7, 0.9],
  [17.9, -1.8],
  [16.2, -4.6],
  [14.1, -7.1],
  [11.4, -9.2],
  [8.3, -10.6],
  [4.3, -11.4],
  [-0.2, -11.8],
  [-4.6, -11.3],
  [-8.7, -9.8],
  [-11.8, -7.7],
  [-13.9, -4.9],
  [-14.8, -2.2],
]
/** Under edge of the lashes. By the nose it runs out to a point past the white. */
const UNDER: Line = [[-17.5, -1.0], [-15.7, 0.5], [-13.6, 2.2], ...LID.slice(3)]
/** Upper edge of the lashes, then round their outer point, down beside the eye and back up to its corner. */
const TOP: Line = [
  [-17.5, -0.8],
  [-15.2, 1.7],
  [-12.9, 4.1],
  [-10.4, 6.8],
  [-7.3, 8.9],
  [-3.3, 10.6],
  [0.7, 11.6],
  [5.2, 12.1],
  [9.6, 12.1],
  [13.2, 11.6],
  [16.3, 10.5],
  [19.0, 9.3],
  [22.1, 7.7],
  [25.9, 5.3],
]
const WING: Line = [
  [25.9, 5.3],
  [23.3, 3.2],
  [21.2, 0.7],
  [19.5, -2.1],
  [17.9, -4.5],
  [16.2, -6.1],
  [17.1, -3.8],
  [18.0, -1.6],
  [18.8, 0.9],
  [19.7, 3.5],
]
/** Two lashes that stand up outside, and the second stroke by the nose. */
const TUFTS: Line[] = [
  [
    [10.1, 11.1],
    [12.8, 11.6],
    [14.6, 12.4],
    [16.1, 13.8],
  ],
  [
    [15.4, 9.3],
    [17.7, 9.7],
    [19.6, 10.7],
    [21.4, 12.4],
  ],
  [
    [-8.4, 7.2],
    [-11.8, 5.5],
    [-14.6, 3.8],
    [-17.2, 2.4],
  ],
]
const CREASE: Line = [
  [5.6, 14.8],
  [1.6, 14.7],
  [-2.9, 14.2],
  [-6.9, 13.2],
  [-10.4, 12.0],
  [-13.4, 10.4],
  [-15.6, 8.9],
]
/** Half of each, since both halves of her face are alike. Her mouth is two short strokes. */
const BROW: Line = [
  [17.9, 1508.8],
  [21.4, 1510.0],
  [25.9, 1511.0],
  [30.4, 1511.9],
  [35.7, 1512.6],
  [41.1, 1513.1],
  [46.4, 1513.3],
  [51.8, 1513.2],
  [57.1, 1512.7],
  [60.7, 1512.3],
]
const MOUTH: Line = [
  [2.0, 1434.2],
  [4.0, 1434.5],
  [6.2, 1434.5],
  [8.5, 1434.2],
  [10.9, 1433.5],
]
/** Outline of the shade beside her nose. */
const NOSE: Line = [
  [0.0, 1466.6],
  [-1.4, 1465.7],
  [-3.2, 1462.9],
  [-3.8, 1460.7],
  [-2.2, 1458.7],
  [-0.7, 1457.6],
  [0.1, 1458.4],
  [0.2, 1462.5],
]

/**
 * Lines inside her ear, seen from the side, in millimetres forward and up from its middle: round the hollow, up the front of the folded rim to its peak,
 * down the back of it, and a small fold under the peak. The first two together, and the middle two, also enclose what is painted darker.
 */
const HOLLOW: Line = [
  [3.2, 6.2],
  [0.6, 6.3],
  [-1.6, 4.8],
  [-3.4, 1.6],
  [-4.4, -1.8],
  [-4.3, -5.4],
  [-2.9, -8.7],
  [-0.5, -11.3],
  [1.8, -12.3],
  [4.5, -12.9],
  [7.1, -14.5],
  [9.4, -16.5],
]
const RISE: Line = [
  [10.7, -12.1],
  [8.5, -9.8],
  [5.7, -7.1],
  [4.3, -4.8],
  [4.5, -2.7],
  [6.0, -0.3],
  [7.6, 2.1],
  [7.4, 4.9],
  [6.2, 8.5],
  [4.0, 12.2],
  [1.3, 15.6],
  [-1.8, 18.4],
]
const FALL: Line = [
  [-1.8, 18.4],
  [-4.5, 17.0],
  [-6.8, 14.3],
  [-8.5, 10.7],
  [-9.3, 7.1],
  [-9.2, 3.1],
  [-8.5, 0.0],
]
const FOLD: Line = [
  [2.7, 12.5],
  [1.5, 10.9],
  [-1.3, 9.9],
  [-3.8, 11.0],
  [-4.7, 13.0],
]
const EAR_Y = 1484.8

/** Points in each curve as the shader gets it, and where each starts in the list. */
const RIM = 16,
  TIP = 11,
  TUFT = 5,
  FINE = 8,
  LONG = 12,
  EAR = 22
const AT_LASH = RIM * 2,
  AT_TUFT = AT_LASH + RIM * 2 + TIP,
  AT_CREASE = AT_TUFT + TUFT * 3,
  AT_BROW = AT_CREASE + FINE,
  AT_MOUTH = AT_BROW + LONG,
  AT_NOSE = AT_MOUTH + FINE
const AT_HOLLOW = AT_NOSE + FINE,
  AT_RISE = AT_HOLLOW + EAR,
  AT_FALL = AT_RISE + EAR,
  AT_FOLD = AT_FALL + LONG,
  COUNT = AT_FOLD + FINE

/** A smooth line through the points, `t` from 0 to 1. */
function along(line: Line, t: number, out: Vector2): Vector2 {
  const s = Math.min(line.length - 1.0001, t * (line.length - 1)),
    i = Math.floor(s),
    f = s - i,
    b = line[i],
    c = line[i + 1]
  const a = i > 0 ? line[i - 1] : [2 * b[0] - c[0], 2 * b[1] - c[1]],
    d = i + 2 < line.length ? line[i + 2] : [2 * c[0] - b[0], 2 * c[1] - b[1]]
  const ease = (p: number, q: number, r: number, w: number): number =>
    q + 0.5 * f * (r - p + f * (2 * p - 5 * q + 4 * r - w + f * (3 * (q - r) + w - p)))
  return out.set(ease(a[0], b[0], c[0], d[0]), ease(a[1], b[1], c[1], d[1]))
}

function seam(x: number): number {
  return -7.6 + 0.018 * x * x
}

function vec(hex: number): string {
  return (
    'vec3(' +
    [16, 8, 0].map((s: number): string => (((hex >> s) & 255) / 255).toFixed(4)).join(', ') +
    ')'
  )
}

/**
 * `drawFace(skin, at, drawn)`: the skin with her features on it, in linear light. `drawn` tells how much of a spot is eye, brow or mouth.
 * The colours below are those on the screen in good light. The skin shader brightens skin by LIFT and features by LESS, which is taken off at the end.
 */
export const FACE = `
#define LIFT 1.22
#define LESS 1.06
uniform vec2 uCurve[${COUNT}];
/** Way to the viewer across her face, right and up, and how far her lids are closed. */
uniform vec2 uSlant;
uniform vec2 uGaze;
uniform float uEyeShape;
uniform float uClosed;
/** How far she is seen from the side: 0 up to 18 degrees, then slowly up to 1 in profile, or -1 from her right. */
uniform float uSide;
/** 1 when she is seen from behind, where nothing of her face may peep past her temples. */
uniform float uBehind;
uniform vec3 uIris;
uniform float uMouthOpen;
float gPixel;

float cover(float d) { return clamp(0.5 - d / gPixel, 0.0, 1.0); }
float oval(vec2 p, vec2 size) {
    vec2 q = p / size;
    float k = length(q);
    return k < 0.01 ? -min(size.x, size.y) : k * (k - 1.0) / length(q / size);
}
/** Distance to a closed outline, negative inside. */
float outlined(vec2 p, int from, int count) {
    float d = 1.0e6, s = 1.0;
    vec2 b = uCurve[from + count - 1];
    for (int i = 0; i < count; i++) {
        vec2 a = uCurve[from + i], e = b - a, w = p - a, near = w - e * clamp(dot(w, e) / max(dot(e, e), 1.0e-6), 0.0, 1.0);
        d = min(d, dot(near, near));
        bool above = p.y >= a.y, below = p.y < b.y, left = e.x * w.y > e.y * w.x;
        if ((above && below && left) || (!above && !below && !left)) { s = -s; }
        b = a;
    }
    return s * sqrt(d);
}
/** Distance to a brush line that is wide.x across where it starts and wide.z where it ends. */
float brushed(vec2 p, int from, int count, vec3 wide) {
    float d = 1.0e6;
    for (int i = 0; i < count - 1; i++) {
        vec2 a = uCurve[from + i], e = uCurve[from + i + 1] - a, w = p - a;
        float h = clamp(dot(w, e) / max(dot(e, e), 1.0e-6), 0.0, 1.0), t = (float(i) + h) / float(count - 1);
        d = min(d, length(w - e * h) - 0.5 * mix(mix(wide.x, wide.y, t), mix(wide.y, wide.z, t), t));
    }
    return d;
}

/** A four-pointed glint. */
float star(vec2 p, float size) {
    vec2 a = abs(p) / size;
    return smoothstep(1.0, 0.0, sqrt(a.x) + sqrt(a.y)) + 0.6 * smoothstep(0.34, 0.0, length(a));
}

/** A short stroke that thins out from a to b. */
float lashlet(vec2 p, vec2 a, vec2 b, float wide) {
    vec2 e = b - a, w = p - a;
    float h = clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    return length(w - e * h) - 0.5 * wide * (1.0 - 0.7 * h);
}

/** The coloured part, in flat bands from deep blue under the lid to sky blue at the bottom. d is measured from its middle, right and up as the viewer
    sees it, edge is the distance to its rim, negative inside. */
vec3 irisColor(vec2 d, float edge, float far) {
    float soft = max(0.35, 0.7 * gPixel), xx = d.x * d.x;
    vec3 c = mix(${vec(0x43549f)}, ${vec(0x303f8c)}, smoothstep(1.0, 8.0, d.y));
    c = mix(c, ${vec(0x628fe2)}, smoothstep(-soft, soft, 0.1 - 0.018 * xx + 0.10 * d.x - d.y));
    c = mix(c, ${vec(0x8cc6f5)}, smoothstep(-soft, soft, -4.2 - 0.010 * xx - d.y));
    // Paler flecks either side under the pupil.
    c = mix(c, ${vec(0xc2ebff)}, 0.85 * smoothstep(soft + 0.2, -soft - 0.2, oval(vec2(abs(d.x) - 5.3, d.y + 5.7), vec2(1.7, 1.0))));
    // Light that came in through the dome gathers across from the viewer, so the bright pool swings the other way round than the lights on top.
    float x = d.x + clamp(uSlant.x, -1.0, 1.0) * 2.4;
    c = mix(c, ${vec(0xb4e2fd)}, smoothstep(soft + 0.4, -soft - 0.4, max(abs(x) - 3.4 - 0.45 * (-7.6 - d.y), d.y + 7.6)));
    // Tint the painted bands in display space while preserving their texture and highlights.
    vec3 tint = pow(max(uIris, vec3(0.0)), vec3(1.0 / 2.2));
    vec3 ratio = tint / vec3(0.546, 0.605, 0.811);
    c = clamp(c * mix(ratio, vec3(1.0), smoothstep(0.7, 0.96, c.g)), 0.0, 1.0);
    // A dark rim, and a little shade inside it.
    c = mix(c, ${vec(0x2a3c86)}, 0.55 * smoothstep(-3.2, -1.0, edge));
    c = mix(c, mix(${vec(0x12283c)}, ${vec(0x0d1230)}, smoothstep(-10.0, -4.0, d.y)), smoothstep(-1.25 - 0.6 * soft, -1.25 + 0.6 * soft, edge));
    // The pupil, a little lighter toward the bottom. On an eye seen from the side it fades.
    vec2 k = d - vec2(0.0, -0.6);
    float hole = oval(k, vec2(2.8, 3.6));
    vec3 deep = mix(${vec(0x1a1f3c)}, ${vec(0x33406b)}, smoothstep(1.5, -3.0, k.y) * smoothstep(-0.3, -1.1, hole));
    return mix(c, deep, smoothstep(soft, -soft, hole) * mix(1.0, 0.80, far));
}

vec3 drawEar(vec3 c, vec2 p) {
    // Round the front rim, where the side toward her head begins, its place on the drawing jumps.
    if (abs(p.x) > 20.0 || abs(p.y) > 26.0 || fwidth(p.x) > 9.0 * fwidth(p.y)) { return c; }
    float soft = max(0.35, gPixel), inner = outlined(p, ${AT_RISE}, ${EAR + LONG}), bowl = outlined(p, ${AT_HOLLOW}, ${EAR * 2}), fold = p.x + 1.3;
    c = mix(c, ${vec(0xf0bfb5)}, 0.85 * smoothstep(soft, -soft, inner) * smoothstep(-8.0, 3.0, p.x));
    c = mix(c, ${vec(0xe2aba4)}, smoothstep(soft, -soft, max(inner, 9.9 + 0.18 * fold * fold - p.y)));
    c = mix(c, ${vec(0xe2a7a0)}, smoothstep(soft, -soft, bowl));
    float line = min(brushed(p, ${AT_RISE}, ${EAR}, vec3(0.5, 1.2, 1.0)), brushed(p, ${AT_HOLLOW}, ${EAR}, vec3(0.6, 1.2, 0.4)));
    line = min(line, min(brushed(p, ${AT_FALL}, ${LONG}, vec3(1.0, 0.9, 0.1)), brushed(p, ${AT_FOLD}, ${FINE}, vec3(0.3, 0.8, 0.2))));
    return mix(c, ${vec(0x4f2620)}, 0.90 * cover(line));
}

vec3 drawFeatures(vec3 skin, vec2 at, out float drawn) {
    vec3 c = pow(max(skin * LIFT, vec3(0.0)), vec3(1.0 / 2.2));
    float pixel = 0.5 * (length(dFdx(at)) + length(dFdy(at))), side = at.x < 0.0 ? -1.0 : 1.0;
    drawn = 0.0;
    // Where the drawing ends her place on it jumps, and everything would smear into that seam.
    if (pixel > 15.0) { return skin; }
    vec2 half_ = vec2(abs(at.x), at.y);
    gPixel = max(pixel, 0.001);
    if (at.x > 200.0) { return pow(drawEar(c, vec2(at.x - 300.0, at.y - ${EAR_Y.toFixed(1)})), vec3(2.2)) / LIFT; }
    if (uBehind >= 1.0 || half_.x > 70.0 || at.y < 1425.0 || at.y > 1522.0) { return skin; }
    // From afar a line keeps the width of a pixel, or her mouth would fade away.
    float least = pixel * 0.9;

    // Beside her nose lies a leaf of shade, on the side away from the light, with a short stroke under it. As she turns it stays on the side that is seen.
    vec2 nose = vec2((at.x - 8.0 * clamp(uSlant.x, 0.0, 0.7)) / (1.0 + 0.8 * min(0.6, abs(uSlant.x))), at.y);
    float clear = 1.0 - smoothstep(1.06, 1.19, abs(uSlant.x));
    c = mix(c, ${vec(0xefbfb8)}, 0.95 * clear * smoothstep(0.35 + 0.5 * gPixel, -0.35 - 0.5 * gPixel, outlined(nose, ${AT_NOSE}, ${FINE})));
    c = mix(c, ${vec(0x57413a)}, 0.90 * clear * cover(lashlet(vec2(at.x - 8.0 * clamp(uSlant.x, 0.0, 0.7), at.y), vec2(-1.4, 1457.7), vec2(-0.2, 1455.0), 0.85)));
    // Her mouth fades between the two strokes.
    c = mix(c, ${vec(0xe9b7a9)}, 0.45 * smoothstep(1.0, 0.0, length((half_ - vec2(0.0, 1434.0)) / vec2(5.0, 1.2))));
    float mouth = cover(brushed(half_, ${AT_MOUTH}, ${FINE}, max(vec3(0.5, 1.35, 0.9), vec3(least)))) * smoothstep(1.4, 4.6, half_.x) * (1.0 - smoothstep(0.85, 1.15, -side * uSlant.x));
    c = mix(c, mix(${vec(0x7d5a50)}, ${vec(0x3d2925)}, smoothstep(3.0, 9.0, half_.x)), mouth);
    // Open between two copies of the original mouth curve: an articulated vector
    // shape follows the same smile and remains sharp under magnification.
    float mouthY = uCurve[${AT_MOUTH}].y;
    for (int i = 0; i < ${FINE - 1}; i++) {
        vec2 a = uCurve[${AT_MOUTH} + i], b = uCurve[${AT_MOUTH} + i + 1];
        float t = clamp((half_.x - a.x) / max(b.x - a.x, 0.001), 0.0, 1.0);
        mouthY = mix(mouthY, mix(a.y, b.y, t), step(a.x, half_.x));
    }
    float xMouth = half_.x / max(uCurve[${AT_MOUTH + FINE - 1}].x, 0.001);
    // The upper lip rises a little. Most of the movement is in the lower lip.
    // Keep a dark edge beneath the small, warmer crescent of the tongue.
    float voiced = clamp(uMouthOpen, 0.0, 1.0);
    float gap = 10.6 * voiced * pow(max(0.0, 1.0 - xMouth * xMouth), 0.7);
    float depth = mouthY - at.y;
    float boundary = max(abs(depth - 0.27 * gap) - 0.5 * gap, half_.x - uCurve[${AT_MOUTH + FINE - 1}].x);
    float insideMouth = cover(boundary) * smoothstep(0.02, 0.12, voiced) * (1.0 - smoothstep(0.85, 1.15, -side * uSlant.x));
    float tongue = cover(max(boundary + 0.68, 2.5 * voiced + 3.7 * xMouth * xMouth - depth));
    c = mix(c, mix(${vec(0x562e36)}, ${vec(0xc36b73)}, tongue * smoothstep(0.18, 0.42, voiced)), insideMouth);
    mouth = max(mouth, insideMouth);
    float aside = max(0.0, uSide * side), browed = 0.95 * cover(brushed(half_ - vec2(0.0, 3.2 * aside), ${AT_BROW}, ${LONG}, max(vec3(0.9, 3.0, 0.2), vec3(least, least, 0.2))));
    c = mix(c, ${vec(0x1f1817)}, browed);
    drawn = max(mouth, browed);

    vec2 p = vec2(half_.x - ${EYE_X.toFixed(1)}, at.y - ${EYE_Y.toFixed(1)});
    if (abs(p.x) > 34.0 + 3.0 * abs(uEyeShape) || p.y < -16.0 - 3.0 * abs(uEyeShape) || p.y > 22.0 + 5.0 * abs(uEyeShape)) { return pow(c, vec3(2.2)) / mix(LIFT, LESS, drawn); }
    // The eye farther from the viewer hides its inner lashes behind the bridge of the nose, and its outer ones reach round the side of her face.
    // On the nearer eye they end sooner until the cheek is pressed back, or her temple would draw them out into a spike.
    float far = smoothstep(0.35, 0.75, -side * uSlant.x), near = smoothstep(0.10, 0.50, side * uSlant.x) * (1.0 - aside);
    vec2 reach = vec2(p.x + (0.45 * near - 0.22 * far) * max(0.0, p.x - 17.0), p.y);
    float opening = outlined(p, 0, ${RIM * 2}), lash = outlined(reach, ${AT_LASH}, ${RIM * 2 + TIP});
    lash = min(lash, min(brushed(reach, ${AT_TUFT}, ${TUFT}, vec3(2.2, 1.4, 0.1)), brushed(reach, ${AT_TUFT + TUFT}, ${TUFT}, vec3(2.8, 1.5, 0.1))));
    lash = min(lash, 1.5 * far + brushed(p, ${AT_TUFT + TUFT * 2}, ${TUFT}, vec3(1.8, 1.4, 0.1)));

    // Toward the nose the white has no line and ends a little softly.
    float loose = 0.5 * smoothstep(-10.0, -14.0, p.x) * smoothstep(1.0, -3.0, p.y);
    float open = clamp(0.5 - opening / (gPixel + loose), 0.0, 1.0) * smoothstep(1.0, 0.86, uClosed);
    // The white is the whitest thing on her: a little blue against the warmth of her skin. Under the lid lies a band of grey shade with a clear edge.
    float brim = 1.4 + 0.10 * p.x - 0.0095 * p.x * p.x - 12.0 * uClosed + 4.4 * aside, soft = max(0.30, 0.7 * gPixel);
    vec3 ball = mix(${vec(0xfbfdff)}, ${vec(0xb9b8c8)}, smoothstep(-soft, soft, p.y - brim));
    float bright = 0.035;
    // The iris lies behind a clear dome, so it drifts toward whoever looks at her. The lights are reflections on the dome: they run across it as the view moves.
    // From the side it narrows to a slim oval, as eyes are drawn in profile.
    float slim = mix(1.0, 0.61 + 0.010 * clamp(p.y, -11.0, 8.0), aside);
    vec2 free = vec2(p.x * side / slim, p.y), deep = free - uSlant * vec2(1.1, 0.9) - uGaze * vec2(5.5, 4.5), front = deep - uSlant * vec2(3.2, 2.4);
    float edge = oval(deep - vec2(0.0, 1.4), vec2(10.4 * (1.0 + 0.08 * uEyeShape), 13.1 * (1.0 + 0.16 * uEyeShape))), inside = cover(edge);
    ball = mix(ball, irisColor(deep, edge, far), inside); bright *= 1.0 - inside;
    // Darkest right under the lashes. It is what makes the eye look set into her face.
    ball *= mix(vec3(1.0), vec3(0.70, 0.69, 0.76), smoothstep(-3.0, 2.0, p.y) * smoothstep(2.6, 0.0, lash));
    float spark = smoothstep(0.45, -0.45, oval(front - vec2(-6.3, 2.2), vec2(2.25, 1.85)));
    // Smaller ones sit near the rim and slide less, and each flares up from its own direction: that is what makes a wet eye glisten.
    vec2 mid = deep - uSlant * vec2(1.4, 1.0);
    float turn = uSlant.x * 5.2 + uSlant.y * 3.1;
    spark = max(spark, inside * (0.20 + 0.80 * pow(0.5 + 0.5 * sin(turn + 0.6), 2.0)) * smoothstep(0.35, -0.35, length(mid - vec2(5.6, -5.2)) - 1.15));
    spark = max(spark, inside * pow(0.5 + 0.5 * sin(turn * 1.4 + 2.6), 3.0) * smoothstep(0.3, -0.3, length(mid - vec2(-5.8, -4.6)) - 1.1));
    spark = max(spark, inside * pow(0.5 + 0.5 * sin(turn * 1.2 + 4.4), 3.0) * smoothstep(0.3, -0.3, length(mid - vec2(-3.0, -8.4)) - 0.95));
    // And the big one throws a glint when she is seen about 25 degrees from either side.
    float glint = sin(turn * 0.65); glint *= glint;
    spark = max(spark, min(1.0, 1.6 * glint * glint * star(front - vec2(-6.3, 2.2), 9.5)));
    ball = mix(ball, vec3(1.0), spark);
    gBright = max(bright, (0.35 + 0.35 * glint) * spark) * open;
    c = mix(c, ball, open);

    // The lower lid: a fine line, darkest under the iris and faint toward the nose, so that white never runs into skin; and three short lashes outside.
    float rim = 0.75, under = smoothstep(9.0, 5.0, abs(p.x - 0.5));
    float lower = cover(abs(opening - rim * 0.5) - max(rim * 0.5, 0.45 * gPixel)) * smoothstep(0.0, -3.0, p.y) * mix(0.22, 0.80, max(under, 0.7 * smoothstep(0.0, 9.0, p.x)));
    c = mix(c, mix(${vec(0xc78f80)}, ${vec(0x6f5148)}, under), lower * (1.0 - uClosed)); gBright *= 1.0 - lower;
    vec2 w = p - vec2(0.0, 3.0 * aside);
    if (uEyeShape != 0.0) { w = vec2(w.x / (1.0 + 0.08 * uEyeShape), (w.y + 1.5) / (1.0 + 0.20 * uEyeShape) - 1.5); }
    float ticks = min(lashlet(w, vec2(8.8, -10.8), vec2(10.0, -12.5), 1.35), min(lashlet(w, vec2(11.7, -9.4), vec2(13.5, -10.8), 1.25), lashlet(w, vec2(14.7, -6.9), vec2(16.3, -7.9), 1.1)));
    ticks = cover(ticks) * (1.0 - uClosed) * (1.0 - far);
    c = mix(c, ${vec(0x2c1d1b)}, ticks);
    c = mix(c, ${vec(0x5d413a)}, 0.90 * cover(brushed(p, ${AT_CREASE}, ${FINE}, max(vec3(0.3, 1.15, 0.3), vec3(0.3, least, 0.3)))));
    // Near black, a little warmer at the outer point.
    float lashes = cover(lash);
    gBright *= 1.0 - lashes;
    c = mix(c, mix(${vec(0x17131a)}, ${vec(0x2b1412)}, smoothstep(3.0, -4.0, p.y) * smoothstep(12.0, 17.0, p.x) * (1.0 - uClosed)), lashes);
    drawn = max(drawn, max(max(open, ticks), lashes));
    return pow(c, vec3(2.2)) / mix(LIFT, LESS, drawn);
}

vec3 drawFace(vec3 skin, vec2 at, out float drawn) {
    vec3 c = drawFeatures(skin, at, drawn);
    // From well to the side the far eye would show as a sliver past the bridge of her nose.
    float gone = at.x > 200.0 ? 0.0 : max(uBehind, smoothstep(0.74, 0.88, -sign(at.x) * uSide) * step(6.0, abs(at.x)));
    drawn *= 1.0 - gone; gBright *= 1.0 - gone;
    return mix(c, skin, gone);
}
`

export type Features = {
  uCurve: { value: Vector2[] }
  uSlant: { value: Vector2 }
  uClosed: { value: number }
  uSide: { value: number }
  uAhead: { value: Vector3 }
  uMiddle: { value: Vector3 }
  uBehind: { value: number }
  uTurned: { value: number }
  uIris: { value: Color }
  uMouthOpen: { value: number }
  uGaze: { value: Vector2 }
  uEyeShape: { value: number }
}

/** The parts of her face that move. */
export class Face {
  readonly uniforms: Features = {
    uCurve: { value: [] },
    uSlant: { value: new Vector2() },
    uClosed: { value: 0 },
    uSide: { value: 0 },
    uAhead: { value: new Vector3() },
    uMiddle: { value: new Vector3() },
    uBehind: { value: 0 },
    uTurned: { value: 0 },
    uIris: { value: new Color('#8c9bcf') },
    uMouthOpen: { value: 0 },
    uGaze: { value: new Vector2() },
    uEyeShape: { value: 0 },
  }
  private readonly head: Object3D
  private readonly rest = new Quaternion()
  private readonly turn = new Quaternion()
  private readonly way = new Vector3()
  private readonly place = new Vector3()
  private readonly dot = new Vector2()
  private shown = 0
  private aside = 0
  private browUp = 0
  private browDown = 0
  private eyeWide = 0
  private eyeSquint = 0

  /** Change the eye drawing around its centre before blink and view adjustments. */
  private shapeEye(p: Vector2): void {
    const shape = this.uniforms.uEyeShape.value
    p.x += p.x * 0.08 * shape
    p.y += (p.y + 1.5) * 0.2 * shape
  }

  /** Narrow to round, with zero restoring the original drawing. */
  setEyeShape(value: number): void {
    this.uniforms.uEyeShape.value = Number.isFinite(value) ? MathUtils.clamp(value, -1, 1) : 0
    this.close(this.uniforms.uClosed.value)
  }

  /** `body` must still stand as it was built. */
  constructor(head: Object3D, body: Object3D) {
    this.head = head
    body.updateMatrixWorld(true)
    head.getWorldQuaternion(this.rest).invert().multiply(body.getWorldQuaternion(this.turn))
    for (let i = 0; i < COUNT; i++) {
      this.uniforms.uCurve.value.push(new Vector2())
    }
    const still: [Line, number, number][] = [
      [NOSE, AT_NOSE, FINE],
      [HOLLOW, AT_HOLLOW, EAR],
      [RISE, AT_RISE, EAR],
      [FALL, AT_FALL, LONG],
      [FOLD, AT_FOLD, FINE],
    ]
    for (const [line, from, count] of still) {
      for (let i = 0; i < count; i++) {
        along(line, i / (count - 1), this.uniforms.uCurve.value[from + i])
      }
    }
    this.close(0)
  }

  /** Close her lids, from 0 to 1. */
  close(k: number): void {
    const to = this.uniforms.uCurve.value,
      p = this.dot,
      smile = this.shown,
      aside = this.aside
    this.uniforms.uClosed.value = k
    // In profile the upper lid is drawn higher, most of all its outer corner, and hardly any white shows in front of the iris.
    const rise = (x: number): number => aside * (2.9 + (x > 4 ? 0.0125 : 0.006) * (x - 4) * (x - 4)),
      narrow = (x: number): number => 3.4 * aside * MathUtils.smoothstep(-x, 3, 13)
    for (let i = 0; i < RIM; i++) {
      const t = i / (RIM - 1)
      along(LID, t, p)
      this.shapeEye(p)
      p.y += rise(p.x) + 1.5 * this.eyeWide - 1.5 * this.eyeSquint
      p.x += narrow(p.x)
      p.y += (seam(p.x) - p.y) * k
      to[i].copy(p)
      along(UNDER, t, p)
      this.shapeEye(p)
      p.y += rise(p.x) + 1.5 * this.eyeWide - 1.5 * this.eyeSquint
      p.y += (seam(p.x) - p.y) * k
      to[AT_LASH + RIM * 2 + TIP - 1 - i].copy(p)
      // A smile lifts the lower lid a little.
      along(LOW, t, p)
      this.shapeEye(p)
      p.y +=
        1.1 * smile * MathUtils.smoothstep(-p.y, 2, 9) +
        MathUtils.lerp(
          3.4 * aside * MathUtils.smoothstep(p.x, -1, 13),
          rise(p.x),
          MathUtils.smoothstep(p.y, -5, 3),
        )
      p.x += narrow(p.x)
      p.y += (seam(p.x) - 0.1 - p.y) * k
      to[RIM + i].copy(p)
      along(TOP, t, p)
      this.shapeEye(p)
      p.y += rise(p.x) + 1.5 * this.eyeWide - 1.5 * this.eyeSquint
      p.y += (seam(p.x) + 0.3 + 3.2 * Math.sin(Math.PI * Math.pow(t, 1.25)) - p.y) * k
      to[AT_LASH + i].copy(p)
    }
    for (let i = 0; i < TIP; i++) {
      along(WING, i / (TIP - 1), p)
      this.shapeEye(p)
      p.y += rise(p.x)
      p.x += Math.max(0, 19.7 - p.x) * k
      p.y += (seam(p.x) - 0.2 - p.y) * k
      to[AT_LASH + RIM + i].copy(p)
    }
    for (let n = 0; n < TUFTS.length; n++) {
      for (let i = 0; i < TUFT; i++) {
        along(TUFTS[n], i / (TUFT - 1), p)
        this.shapeEye(p)
        p.y += rise(p.x) - (n < 2 ? 0.5 * i * aside : 0)
        p.y += (seam(p.x) + (n < 2 ? 1.0 + 0.5 * i : 1.7 - 0.4 * i) - p.y) * k
        to[AT_TUFT + TUFT * n + i].copy(p)
      }
    }
    // Her brows come down a little with the lids.
    for (let i = 0; i < LONG; i++) {
      along(BROW, i / (LONG - 1), p)
      p.y +=
        -1.2 * k +
        this.browUp * (2.8 - (1.8 * i) / (LONG - 1)) -
        this.browDown * (2.3 - (1.3 * i) / (LONG - 1))
      to[AT_BROW + i].copy(p)
    }
    for (let i = 0; i < FINE; i++) {
      const t = i / (FINE - 1)
      along(CREASE, t, p)
      this.shapeEye(p)
      p.y += rise(p.x) - 10 * k
      to[AT_CREASE + i].copy(p)
      // The corners of her mouth rise, and what was a flat stroke becomes the end of a smile.
      along(MOUTH, t, p)
      p.x += 1.2 * smile * t
      p.y += smile * (2.6 * t * t - 0.5)
      to[AT_MOUTH + i].copy(p)
    }
  }

  /** Called by the host's pose tick; no private animation clock. */
  update(
    viewer: Object3D,
    expression: ReturnType<typeof expressionAt> | undefined,
    gaze: Vector2,
  ): void {
    const uniforms = this.uniforms
    uniforms.uMiddle.value.copy(this.head.getWorldPosition(this.place))
    viewer.getWorldPosition(this.way).sub(this.place).normalize()
    this.head.getWorldQuaternion(this.turn).multiply(this.rest).invert()
    this.way.applyQuaternion(this.turn)
    const angle = (Math.abs(Math.atan2(this.way.x, this.way.z)) * 180) / Math.PI
    uniforms.uTurned.value = MathUtils.smoothstep(angle, 36, 76)
    uniforms.uSide.value =
      Math.sign(this.way.x) *
      MathUtils.smoothstep(angle, 18, 90) *
      (1 - MathUtils.smoothstep(angle, 116, 168))
    uniforms.uBehind.value = MathUtils.smoothstep(angle, 122, 132)
    uniforms.uAhead.value
      .set(0, 0, 0.001 * this.head.getWorldScale(this.place).x)
      .applyQuaternion(this.turn.invert())
    const out = Math.max(0.45, this.way.z)
    uniforms.uSlant.value.set(
      MathUtils.clamp(this.way.x / out, -1.2, 1.2),
      MathUtils.clamp(this.way.y / out, -1, 1),
    )
    // Gaze moves the iris separately from the view-dependent dome reflections.
    uniforms.uGaze.value.set(MathUtils.clamp(gaze.x, -0.65, 0.65), MathUtils.clamp(gaze.y, -0.65, 0.65))
    this.shown = expression?.mouthSmile ?? 0
    this.browUp = expression?.browInnerUp ?? 0
    this.browDown = expression?.browDown ?? 0
    this.eyeWide = expression?.eyeWide ?? 0
    this.eyeSquint = expression?.eyeSquint ?? 0
    this.aside = Math.abs(uniforms.uSide.value)
    uniforms.uMouthOpen.value = MathUtils.clamp(expression?.jawOpen ?? 0, 0, 1)
    this.close(MathUtils.clamp(expression?.eyeBlink ?? 0, 0, 1))
  }
}
