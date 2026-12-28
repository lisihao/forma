/**
 * Finer drawing on her hair: strand lines, dark wedges, pale bands and the blue inner side, traced from the turnaround. See `toon` in ../toon.ts for what
 * the two functions get.
 *
 * models/hair.ts leaves this in the model: uv.y is the height in metres; uv.x is ten times the kind of strand (0 curtain, 1 fringe, 2 locks, 3 cap, 4 blue
 * strands under it; 5 more on their inner side) plus 5 plus a place across. On the curtain that place runs from -1.8, its edge on her right, to 1.8; on the
 * fringe it is decimetres from her middle; on a lock it is -1 at the edge toward her face and 1 at the other. The colour holds how far across its strand a
 * spot is, half the strand's width, and how far down its free part.
 */

/** Pale patches: from and to across, heights in millimetres of the upper edge at one end, in the middle and at the other end, then the same of the lower edge. */
const CROWN = [
  [1.253, 1.326, 1630, 1634, 1637, 1617, 1623, 1629],
  [1.161, 1.227, 1633, 1634, 1642, 1626, 1620, 1625],
  [0.947, 1.161, 1657, 1645, 1633, 1629, 1629, 1626],
  [0.866, 0.99, 1622, 1642, 1656, 1620, 1629, 1630],
  [0.797, 0.866, 1649, 1642, 1650, 1633, 1631, 1638],
  [0.582, 0.705, 1642, 1630, 1625, 1618, 1613, 1604],
  [0.427, 0.571, 1617, 1618, 1634, 1604, 1610, 1612],
  [0.32, 0.407, 1613, 1613, 1620, 1604, 1604, 1607],
  [0.243, 0.283, 1621, 1618, 1617, 1602, 1594, 1590],
  [0.038, 0.221, 1604, 1607, 1617, 1593, 1598, 1590],
  [-0.019, 0.026, 1610, 1605, 1604, 1589, 1593, 1593],
  [-0.247, -0.103, 1612, 1605, 1607, 1593, 1597, 1594],
  [-0.341, -0.285, 1613, 1618, 1622, 1596, 1602, 1609],
  [-0.548, -0.349, 1633, 1614, 1612, 1609, 1605, 1596],
  [-0.725, -0.587, 1644, 1638, 1630, 1625, 1621, 1617],
  [-1.326, -1.253, 1637, 1634, 1630, 1629, 1623, 1617],
  [-1.227, -1.161, 1642, 1634, 1633, 1625, 1620, 1626],
  [-1.161, -0.947, 1633, 1645, 1657, 1626, 1629, 1629],
  [-0.99, -0.866, 1656, 1642, 1622, 1630, 1629, 1620],
]
const MIDDLE = [
  [1.027, 1.1, 1550, 1566, 1572, 1540, 1548, 1562],
  [0.829, 1.006, 1545, 1549, 1558, 1538, 1541, 1550],
  [0.688, 0.733, 1558, 1554, 1546, 1524, 1520, 1522],
  [0.586, 0.685, 1533, 1534, 1545, 1518, 1525, 1524],
  [0.428, 0.457, 1530, 1536, 1530, 1514, 1510, 1516],
  [0.358, 0.422, 1512, 1518, 1526, 1508, 1514, 1514],
  [-0.33, -0.296, 1524, 1528, 1522, 1511, 1506, 1512],
  [-0.443, -0.414, 1525, 1530, 1525, 1512, 1508, 1514],
  [-0.667, -0.516, 1542, 1529, 1525, 1522, 1518, 1514],
  [-0.694, -0.668, 1538, 1542, 1538, 1525, 1520, 1525],
  [-1.1, -1.027, 1572, 1566, 1550, 1562, 1548, 1540],
  [-1.006, -0.829, 1558, 1549, 1545, 1550, 1541, 1538],
]
const LOW = [
  [1.252, 1.7, 1327, 1316, 1312, 1303, 1303, 1297],
  [0.983, 1.251, 1312, 1307, 1303, 1292, 1297, 1288],
  [0.617, 0.865, 1290, 1293, 1314, 1268, 1281, 1277],
  [0.296, 0.382, 1297, 1290, 1277, 1240, 1246, 1259],
  [0.051, 0.244, 1261, 1263, 1279, 1241, 1252, 1242],
  [-0.175, 0.051, 1269, 1257, 1258, 1242, 1234, 1244],
  [-0.277, -0.216, 1272, 1281, 1288, 1250, 1237, 1247],
  [-0.68, -0.496, 1294, 1279, 1285, 1271, 1268, 1253],
  [-0.772, -0.703, 1281, 1299, 1310, 1266, 1268, 1274],
  [-1.164, -0.984, 1307, 1299, 1310, 1290, 1270, 1288],
  [-1.462, -1.157, 1277, 1303, 1321, 1272, 1285, 1292],
]
const BROW = [
  [-0.28, -0.16, 1633, 1629, 1630, 1607, 1614, 1607],
  [-0.128, 0.048, 1631, 1625, 1626, 1605, 1611, 1609],
  [0.056, 0.176, 1626, 1627, 1633, 1611, 1612, 1604],
  [0.28, 0.433, 1629, 1629, 1638, 1625, 1613, 1610],
  [0.384, 0.505, 1644, 1633, 1625, 1634, 1625, 1617],
  [-0.593, -0.4, 1625, 1636, 1634, 1618, 1621, 1611],
  [-0.417, -0.368, 1625, 1625, 1627, 1616, 1618, 1621],
]
const LOCK = [
  [-0.9, 0.15, 1648, 1636, 1634, 1632, 1625, 1612],
  [0.15, 0.9, 1638, 1638, 1650, 1624, 1628, 1626],
]

/** Dark wedges: across and height where each begins, across and height where it ends, and how wide it is in its middle. */
const WEDGES = [
  [1.22, 1617, 1.138, 1554, 0.0255],
  [0.757, 1593, 0.633, 1484, 0.0255],
  [0.978, 1524, 1.384, 1426, 0.0195],
  [0.467, 1586, 0.512, 1496, 0.0246],
  [0.268, 1586, 0.269, 1524, 0.0205],
  [-0.282, 1604, -0.37, 1490, 0.0295],
  [0.781, 1538, 1.125, 1426, 0.0492],
  [0.533, 1470, 0.788, 1358, 0.0246],
  [-0.672, 1406, -0.857, 1314, 0.0246],
  [-0.4, 1458, -0.475, 1382, 0.0131],
  [0.466, 1382, 0.508, 1298, 0.0213],
  [-0.426, 1334, -0.399, 1242, 0.0164],
  [-0.272, 1233, -0.32, 1165, 0.024],
  [0.201, 1202, 0.204, 1117, 0.0262],
  [0.349, 1241, 0.392, 1165, 0.0225],
  [-1.088, 1255, -1.062, 1140, 0.03],
  [-0.515, 1255, -0.478, 1184, 0.015],
  [0.685, 1255, 0.561, 1140, 0.018],
  [-0.565, 1622, -0.858, 1426, 0.0738],
  [-1.22, 1617, -1.138, 1554, 0.0255],
  [-0.978, 1524, -1.384, 1426, 0.0195],
  [0.444, 1665, 0.165, 1685, 0.0295],
  [0.775, 1684, 0.603, 1690, 0.0197],
  [0.027, 1689, -0.253, 1681, 0.0197],
]
const BROW_WEDGES = [
  [0.339, 1590, 0.406, 1571, 0.006],
  [-0.595, 1605, -0.645, 1588, 0.007],
  [0.052, 1610, 0.069, 1584, 0.006],
  [-0.502, 1609, -0.579, 1587, 0.006],
  [-0.2, 1602, -0.17, 1572, 0.006],
  [0.17, 1600, 0.205, 1568, 0.006],
]
/** Fine streaks of light low on the locks. */
const STREAKS = [
  [-0.42, 1360, -0.4, 1338, 0.1],
  [-0.16, 1372, -0.14, 1336, 0.12],
  [0.06, 1366, 0.1, 1328, 0.14],
  [0.28, 1374, 0.3, 1342, 0.1],
  [0.5, 1358, 0.52, 1334, 0.08],
]

const list = (row: number[]): string => row.map((v) => v.toFixed(4)).join(', ')
const patches = (rows: number[][]): string =>
  rows.map((r) => `pale = max(pale, hairPatch(p, w, ${list(r)}));`).join('\n        ')
const wedges = (rows: number[][], to = 'dark'): string =>
  rows.map((r) => `${to} = max(${to}, wedge(p, w, ${list(r)}));`).join('\n        ')

export const PAINT = `
uniform vec3 uHair;
uniform vec3 uHighlight;
// How much of a spot \`w\` wide lies between \`a\` and \`b\`.
float within(float v, float a, float b, float w) { return clamp((min(v + 0.5 * w, b) - max(v - 0.5 * w, a)) / w, 0.0, 1.0); }
// Tips of fine hairs, no two alike.
float comb(float x) { float k = x * 14.0 + 0.4 * sin(x * 37.0), i = floor(k), f = fract(k), h = fract(sin(i * 91.7) * 437.5); return h * h * max(0.0, 1.0 - abs(f - 0.5) * 3.4); }
float hairPatch(vec2 p, vec2 w, float x0, float x1, float a, float b, float c, float d, float e, float f) {
    if (p.x < x0 - w.x || p.x > x1 + w.x) { return 0.0; }
    float t = clamp((p.x - x0) / (x1 - x0), 0.0, 1.0) * 2.0 - 1.0, k = pow(abs(t), 1.8);
    float top = mix(b, t < 0.0 ? a : c, k) + 5.0 * comb(p.x), low = mix(e, t < 0.0 ? d : f, k) - 5.0 * comb(p.x + 0.31);
    return within(p.x, x0, x1, w.x) * within(p.y, low, top, w.y);
}
float wedge(vec2 p, vec2 w, float x0, float y0, float x1, float y1, float wide) {
    float t = (p.y - y0) / (y1 - y0);
    if (t <= 0.0 || t >= 1.0) { return 0.0; }
    float x = mix(x0, x1, t), h = 2.0 * t * (1.0 - t) * wide;
    return within(p.x, x - h, x + h, w.x);
}
// A line through five points, each a height and a place across, from the top down.
float course(float y, vec2 a, vec2 b, vec2 c, vec2 d, vec2 e) {
    return y > b.x ? mix(b.y, a.y, clamp((y - b.x) / (a.x - b.x), 0.0, 1.0)) : y > c.x ? mix(c.y, b.y, (y - c.x) / (b.x - c.x)) : y > d.x ? mix(d.y, c.y, (y - d.x) / (c.x - d.x)) : mix(e.y, d.y, clamp((y - e.x) / (d.x - e.x), 0.0, 1.0));
}
vec3 decorate(vec3 base, float kind, out float drawn) {
    drawn = 0.0;
    float part = floor(vArt.x / 10.0), c = base.r * 50.0, wide = base.g * 2000.0, own = base.b * 50.0;
    vec2 at = vec2(vArt.x - part * 10.0 - 5.0, vArt.y * 1000.0), w = max(fwidth(at), vec2(1.0e-4)), p = at;
    float inside = (1.0 - abs(c)) * wide, fine = max(fwidth(inside), 1.0e-3), y = at.y;
    vec3 navy = mix(vec3(0.0385, 0.0490, 0.1180), vec3(0.0385, 0.0490, 0.1215), smoothstep(1520.0, 1260.0, y)), shade = vec3(0.0205, 0.0275, 0.0740), tint = vec3(0.0880, 0.1050, 0.2300), line = vec3(0.0050, 0.0060, 0.0160);
    float pale = 0.0, dark = 0.0, ink = 0.0;
    vec3 col = navy;
    // Where two strands part a line begins, thin at first.
    float edge = within(inside, -1.0, 0.95 * smoothstep(0.0, 0.15, own), fine) * smoothstep(0.0, 0.04, own);
    // The pale bands slide a little over her head as the eye rises.
    float slide = clamp(normalize(cameraPosition - vWorld).y, -0.6, 0.8) * 16.0;
    if (part == 0.0) {
        ${wedges(WEDGES)}
        // One sheet lies over the next in a V, and shades it.
        float l = course(y, vec2(1500.5, 0.252), vec2(1450.0, 0.229), vec2(1393.9, 0.172), vec2(1365.9, 0.106), vec2(1309.8, 0.000)), r = course(y, vec2(1490.1, -0.275), vec2(1450.0, -0.264), vec2(1418.0, -0.253), vec2(1385.9, -0.205), vec2(1333.9, -0.059));
        float hem = 1436.0 + (p.x > 0.007 ? (p.x - 0.007) * 309.9 : (0.007 - p.x) * 225.8) - 26.0 * max(0.0, 0.25 - abs(p.x - 0.007)) * abs(p.x - 0.007) * 16.0;
        float under = within(p.x, r, l, w.x) * within(y, 1310.0, hem, w.y);
        dark = max(dark, under * smoothstep(1372.0, 1418.0, y + 60.0 * abs(p.x)) * 1.12);
        ink = max(ink, max(within(p.x, l - 0.0055, l + 0.0055, w.x) * step(1310.0, y) * smoothstep(1500.0, 1455.0, y) * smoothstep(1310.0, 1335.0, y), within(p.x, r - 0.0050, r + 0.0050, w.x) * step(1334.0, y) * smoothstep(1495.0, 1455.0, y) * smoothstep(1334.0, 1355.0, y)));
        // Toward its point every strand darkens from its edges in.
        float left = 1.0 - pow(clamp((own + 0.20) / 1.02, 0.0, 1.0), 4.5);
        dark = max(dark, 0.92 * within(abs(c - 0.16 * sign(p.x) * step(0.1, abs(p.x)) * smoothstep(-0.2, 0.3, own)) * wide, left * wide, 1.0e4, fine));
        p.y -= slide;
        if (p.y > 1580.0) {
        ${patches(CROWN)}
        } else if (p.y > 1490.0) {
        ${patches(MIDDLE)}
        pale *= 0.50;
        } else if (p.y > 1225.0 && p.y < 1335.0) {
        ${patches(LOW)}
        pale *= 0.45;
        }
        pale *= 1.0 - 0.8 * dark;
    } else if (part == 1.0) {
        ${wedges(BROW_WEDGES)}
        edge *= step(abs(p.x), 0.72);
        // The locks shade it along their edge.
        dark = max(dark, 1.1 * within(abs(p.x), 0.145 + 0.0676 * sqrt(max(0.0, 1671.0 - y)) + 0.012 * max(0.0, y - 1671.0), 0.192 + 0.025 * smoothstep(1620.0, 1650.0, y) + 0.0591 * sqrt(max(0.0, 1675.0 - y)), w.x));
        // Each strand has a darker flank beside the one that lies over it.
        dark = max(dark, 0.8 * smoothstep(0.0, 0.04, own) * within((1.0 - c * sign(p.x)) * wide, -1.0, 3.0 * smoothstep(-0.02, 0.25, own) * smoothstep(1.0, 0.4, own), fine));
        p.y -= slide;
        ${patches(BROW)}
        pale *= 1.0 - dark;
    } else if (part == 2.0 && p.x < 1.5) {
        // At the crown it is one with the rest: only a short curved stroke shows where it begins.
        float root = within(y, 1683.0, 1697.0, w.y) * smoothstep(1682.0, 1689.0, y);
        edge = c < 0.0 ? within(inside, -1.0, 1.0, fine) * smoothstep(0.02, 0.05, own) : within(inside, -1.0, 1.0, fine) * max(root, smoothstep(0.10, 0.17, own));
        p.x = c;
        dark = max(dark, 0.8 * step(0.0, c) * smoothstep(1505.0, 1495.0, y) * within(inside, -1.0, 2.6 * smoothstep(1500.0, 1420.0, y) * smoothstep(1240.0, 1300.0, y), fine));
        float lit = 0.0;
        ${wedges(STREAKS, 'lit')}
        pale = 0.75 * lit;
        p.y -= slide;
        ${patches(LOCK)}
        pale *= 1.0 - dark;
    } else if (part == 3.0 || part == 6.0 || part == 8.0) {
        col = shade * 0.85;
        edge = 0.0;
    } else if (part > 3.5 && !(part == 7.0 && at.x > 1.5)) {
        // Her hair is blue on its inner side, darker up where little light comes in.
        col = mix(vec3(0.0500, 0.1230, 0.4700), vec3(0.0300, 0.0610, 0.2050), smoothstep(1440.0, 1490.0, y));
        col = mix(col, shade, part == 7.0 ? smoothstep(1452.0, 1470.0, y) : smoothstep(1510.0, 1535.0, y));
        float k = at.x * 6.0, i = floor(k), h = fract(sin(i * 57.3) * 311.7);
        ink = 0.85 * within(fract(k), 0.5, 0.5 + 0.055 * smoothstep(0.0, 40.0, y - 1100.0 - 160.0 * h) * step(0.45, h), max(fwidth(k), 1.0e-3));
        line = vec3(0.010, 0.022, 0.085);
    }
    col = mix(col, shade, min(1.0, dark));
    col = mix(col, tint, pale);
    vec3 original = mix(col, line, max(ink, edge));
    vec3 target = part > 3.5 && !(part == 7.0 && at.x > 1.5) ? uHighlight / vec3(0.050, 0.123, 0.470) : uHair / vec3(0.0385, 0.049, 0.118);
    return original * target;
}
vec3 finish(vec3 c, vec3 base, float kind, float lit, vec3 n, vec3 v) {
    // In the drawings her hair is almost flat: what lies in shade is only a little darker, and its rim is not lighter.
    float rim = smoothstep(0.60, 0.80, 1.0 - max(0.0, dot(n, v)));
    return c + base * (vec3(0.32, 0.32, 0.20) * (1.0 - lit) - 0.75 * (0.10 + 0.30 * lit) * rim) - vec3(0.014, 0.017, 0.025) * rim;
}
`
/**
 * Seen from the side her near cheek goes back (`cheek` in ../toon.ts), and the hair before it with it. Above the point in the alpha of its colour each place
 * holds how: plus one on her left; then twice the eighths of a millimetre it goes back; and 1024 for every millimetre it comes out toward the viewer, so that
 * it stays over what it covers.
 */
export const BEND = `
    float held = floor(color.a), near = max(0.0, uSide * (mod(held, 2.0) * 2.0 - 1.0)), moved = floor(held * 0.5);
    vPaint.a = color.a - held;
    // Seen from behind, the locks come straight toward the eye instead, which sees nothing of it: sideways, they would stand off her cheek there. Only their
    // roots stay over the edge of the fringe.
    float grown = length(uAhead), lock = step(2.0, mod(floor(uv.x / 10.0), 5.0)) * smoothstep(1.645, 1.570, uv.y);
    vec3 eye = normalize(cameraPosition - at.xyz) * grown, outward = mix(cross(vec3(0.0, 1.0, 0.0), uAhead) * sign(uSide), eye, lock * smoothstep(0.0, -0.22, dot(eye, uAhead) / (grown * grown)));
    at.xyz += near * (outward * floor(moved / 512.0) - uAhead * mod(moved, 512.0) / 8.0);
`
