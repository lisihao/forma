/**
 * Finer drawing on her upper body: folds and seams of the top, her midriff, the webbing of the harness, the seams of her gloves. See `toon` in ../toon.ts for what
 * the two functions get. `models/seams.ts` numbers the sheets: u is the sheet's number plus metres across, v metres up (on a strap or a glove: along it).
 *   0 and 1 front and back of the top, 2 and 3 of her skin, 4 back of a glove, 5 its palm, 6 shoulder straps, 7 belt
 * On her body a place is given in millimetres to her left and above her soles, in the pose she is built in.
 */
export const PAINT = `
/** How much of a spot the drawing puts in shade, whatever the light does. */
float gShade;
/** Which sheet a spot is on, below 0 for a plain one, the place on it in millimetres, and how many of them a pixel covers. */
float gSheet;
vec2 gAt;
float gPixel;

float inside(float edge) { return clamp(0.5 - edge / gPixel, 0.0, 1.0); }
/** A pen line, thinning to nothing at both ends. */
float stroke(vec2 a, vec2 b, float wide) {
    vec2 d = b - a; float t = clamp(dot(gAt - a, d) / dot(d, d), 0.0, 1.0), w = wide * 0.5 * sqrt(max(0.0, 4.0 * t * (1.0 - t)));
    return inside(distance(gAt, a + d * t) - w) * min(1.0, 2.0 * w / gPixel);
}
/** The same bent through a third point. */
float bow(vec2 a, vec2 m, vec2 b, float wide) {
    // Close enough for the shallow curves drawn here: how far off the chord the middle lies, spread as a parabola.
    vec2 d = b - a; float t = clamp(dot(gAt - a, d) / dot(d, d), 0.0, 1.0), w = wide * 0.5 * sqrt(max(0.0, 4.0 * t * (1.0 - t)));
    vec2 off = m - (a + b) * 0.5;
    off -= d * dot(off, d) / dot(d, d);
    return inside(distance(gAt, a + d * t + off * 4.0 * t * (1.0 - t)) - w) * min(1.0, 2.0 * w / gPixel);
}
float corner(vec2 a, vec2 b) { return (b.x - a.x) * (gAt.y - a.y) - (b.y - a.y) * (gAt.x - a.x); }
/** A patch with three straight sides, its corners given against the clock. */
float patch3(vec2 a, vec2 b, vec2 c) { return inside(-min(min(corner(a, b) / distance(a, b), corner(b, c) / distance(b, c)), corner(c, a) / distance(c, a))); }
float line(float d, float wide) { return inside(abs(d) - wide * 0.5) * min(1.0, wide / gPixel); }

vec3 drawTop(vec3 base) {
    float x = abs(gAt.x), behind = step(0.5, gSheet);
    // The yoke above her collar bones lies in the shade of her chin, and behind in that of her hair.
    float bones = 1375.0 + 5.0 * smoothstep(0.0, 12.0, x) + 7.0 * smoothstep(10.0, 26.0, x) + 5.0 * smoothstep(24.0, 66.0, x);
    gShade = max(gShade, inside(mix(bones, 1392.0 - 22.0 * smoothstep(105.0, 40.0, x), behind) - gAt.y));
    // Under the bust, in a slow wave that runs out toward her back.
    float wave = 1252.0 + 8.0 * exp(-pow((x - 45.0) / 26.0, 2.0)) - 10.0 * smoothstep(70.0, 98.0, x);
    gShade = max(gShade, inside(gAt.y - mix(wave, 1242.0 - 80.0 * smoothstep(96.0, 50.0, x), behind)));
    if (behind > 0.5) { return base; }
    // Pulled cloth: a dart on her breastbone, a flat fold across the bust.
    gShade = max(gShade, 0.70 * inside(max(gAt.y - 1321.5, 1310.0 + 0.55 * abs(gAt.x) - gAt.y)));
    gShade = max(gShade, 0.70 * bow(vec2(-38.0, 1264.5), vec2(-2.0, 1262.2), vec2(32.0, 1262.0), 6.0));
    float pen = max(bow(vec2(0.0, 1224.0), vec2(20.0, 1214.5), vec2(43.0, 1209.0), 1.5), bow(vec2(-14.0, 1231.0), vec2(4.0, 1225.5), vec2(20.0, 1222.0), 1.1));
    pen = max(pen, bow(vec2(-104.0, 1224.0), vec2(-6.0, 1200.0), vec2(106.0, 1226.0), 1.7));
    pen = max(pen, max(bow(vec2(-62.0, 1392.5), vec2(-38.0, 1392.0), vec2(-17.0, 1385.5), 1.3), bow(vec2(62.0, 1392.5), vec2(38.0, 1392.0), vec2(17.0, 1385.5), 1.3)));
    return mix(base, vec3(0.006, 0.007, 0.012), 0.9 * pen);
}

vec3 drawSkin(vec3 base) {
    if (gSheet > 2.5 || abs(gAt.x) > 150.0) { return base; }
    float x = gAt.x, y = gAt.y, ax = abs(x);
    vec3 warm = vec3(0.93, 0.76, 0.72), c = base;
    if (y < 1200.0 && ax < 130.0) {
        // Ribs under the belt, the line down her middle, and the folds where her legs begin.
        float ribs = max(patch3(vec2(-78.0, 1172.0), vec2(-64.0, 1126.0), vec2(-42.0, 1172.0)), patch3(vec2(34.0, 1172.0), vec2(74.0, 1130.0), vec2(70.0, 1172.0)));
        c *= mix(vec3(1.0), warm, 0.30 * ribs);
        c *= mix(vec3(1.0), warm, 0.55 * line(x + 1.0 + 0.8 * sin(y * 0.05), 2.4) * smoothstep(1134.0, 1158.0, y));
        float hip = inside(max(abs(ax - 72.0 + (y - 1020.0) * 0.26) - 7.0 * smoothstep(1046.0, 1016.0, y), y - 1046.0));
        c *= mix(vec3(1.0), warm, 0.50 * hip);
        // Navel: a slit, its left wall in shade.
        c *= mix(vec3(1.0), vec3(0.84, 0.60, 0.54), bow(vec2(-1.2, 1087.0), vec2(-1.4, 1074.0), vec2(-1.2, 1063.0), 4.6));
        c = mix(c, vec3(0.120, 0.040, 0.034), 0.90 * bow(vec2(-1.2, 1088.5), vec2(1.3, 1074.0), vec2(-1.4, 1061.5), 1.7));
        // The shade of the belt, following its edge round her.
        float deep = 31.0 + 77.0 * sqrt(max(0.0, 1.0 - (x * x) / 7750.0)), edge = 1168.5 - (108.0 - deep) * 0.065;
        gShade = max(gShade, inside(edge - 6.0 - 3.0 * smoothstep(20.0, 80.0, ax) - y));
    }
    // The light on the round of her shoulder.
    vec2 spot = vec2(ax, y) - vec2(136.5, 1378.0);
    spot = vec2(spot.x * 0.80 + spot.y * 0.60, -spot.x * 0.60 + spot.y * 0.80);
    float glint = max(inside(length(spot / vec2(1.0, 1.7)) - 2.3), inside(length(vec2(ax, y) - vec2(140.0, 1371.0)) - 1.0));
    gBright = max(gBright, 0.12 * glint);
    return mix(c, vec3(1.0), glint);
}

vec3 drawGlove(vec3 base) {
    // Across, first finger's side up, and out along the fingers.
    float z = gAt.x, x = gAt.y, pen = 0.0;
    if (gSheet < 4.5) {
        // Three darts on the back of the hand run out from between the knuckles.
        pen = max(pen, stroke(vec2(12.0, 34.0), vec2(14.2, 62.0), 1.1)); pen = max(pen, stroke(vec2(0.2, 32.0), vec2(0.0, 62.0), 1.1)); pen = max(pen, stroke(vec2(-11.4, 32.0), vec2(-13.6, 58.0), 1.1));
        pen = max(pen, line(x + 6.0, 0.9)); pen = max(pen, 0.7 * line(x + 9.0, 0.6));
    }
    return mix(base, base * 0.22, 0.85 * pen);
}

vec3 drawStrap(vec3 base) {
    float x = abs(gAt.x), y = gAt.y;
    // Woven ribs, which fade before they could flicker, and a seam along both edges.
    float weave = (0.5 + 0.5 * sin(y * 1.90)) * clamp(1.6 - gPixel * 1.6, 0.0, 1.0);
    vec3 c = base * mix(1.0, 0.80, weave * step(x, 7.6));
    return mix(c, base * 0.25, 0.8 * line(x - 8.3, 0.8));
}

vec3 drawBelt(vec3 base) {
    float x = gAt.x, y = gAt.y, pen = max(line(abs(y) - 11.6, 0.8), 0.0);
    // The long flap in the middle with its stitching, and the turned ends beside it.
    float flap = max(line(x + 49.0, 1.0), max(line(x + 53.0, 0.7), max(line(x - 14.0, 0.8), line(x - 34.0, 1.0)))) * step(abs(y), 11.6);
    float stitch = line(abs(y) - 8.8, 0.7) * step(-46.0, x) * step(x, 31.0) * step(0.45, fract(x / 3.4));
    vec3 c = base * mix(1.0, 1.13, step(-49.0, x) * step(x, 34.0) * step(abs(y), 11.6));
    return mix(mix(c, base * 0.22, 0.85 * max(pen, flap)), base * 2.2, 0.45 * stitch);
}

vec3 decorate(vec3 base, float kind, out float drawn) {
    drawn = 0.0; gShade = 0.0;
    gSheet = vArt.x < -0.5 ? -1.0 : floor(vArt.x + 0.5);
    gAt = vec2(vArt.x - gSheet, vArt.y) * 1000.0;
    gPixel = max(0.02, 0.7 * length(fwidth(vArt)) * 1000.0);
    if (gSheet < -0.5) { return base; }
    if (gSheet < 1.5) { return drawTop(base); }
    if (gSheet < 3.5) { return drawSkin(base); }
    if (gSheet < 5.5) { return drawGlove(base); }
    return gSheet < 6.5 ? drawStrap(base) : drawBelt(base);
}

vec3 finish(vec3 c, vec3 base, float kind, float lit, vec3 n, vec3 v) {
    float facing = max(0.0, dot(n, v));
    if (kind < 0.5) {
        // Cooler and a little darker than the paint, as she was drawn. Her waist is shaded along both sides, wherever she is seen from.
        float side = gSheet > 1.5 && abs(gAt.x) < 150.0 && gAt.y < 1200.0 ? 1.0 - smoothstep(0.46, 0.50, facing) : 0.0;
        c *= mix(vec3(0.80, 0.83, 0.89), vec3(0.956, 0.941, 0.979), lit);
        return c * mix(vec3(1.0), vec3(0.80, 0.65, 0.65), max(side, gShade) * lit);
    }
    float edge = smoothstep(0.60, 0.80, 1.0 - facing);
    if (gSheet > -0.5 && gSheet < 1.5) {
        // The top: one deep tone of shade, whether the light or the drawing puts it there, and a soft sheen where the cloth is lit and faces the viewer. It has less
        // of the thin rim of light than other black things: on cloth this tight that would ring every curve.
        float on = lit * (1.0 - gShade), open = fract(vPaint.a * 4.0);
        vec3 dim = vec3(0.40, 0.40, 0.46) * (0.90 + 0.14 * facing) * mix(1.0, 0.80, smoothstep(0.50, 0.08, open));
        return base * mix(dim, uKeyTint * (1.0 + 0.22 * smoothstep(0.55, 0.95, facing)), on) + edge * 0.25 * (base * (0.10 + 0.30 * on) + vec3(0.020, 0.024, 0.036));
    }
    // Other black cloth is shaded deeper than the coat and the trousers too.
    return c * mix(vec3(0.84, 0.82, 0.78), vec3(1.0), lit);
}
`
