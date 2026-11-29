// Snapping for DXF drawings. Builds a flat list of lines, arcs and points from
// the parsed file (with blocks expanded) and finds the exact geometry near the
// cursor, so a measurement lands on the drawing and not on a guessed pixel.

import { mtextBox, textBox } from './textItems';

const TAU = Math.PI * 2;
const MAX_PRIMITIVES = 400000;
const MAX_BLOCK_DEPTH = 8;

const IDENTITY = [1, 0, 0, 1, 0, 0]; // x' = a x + c y + e,  y' = b x + d y + f
const apply = (m, p) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
const multiply = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

const norm = a => ((a % TAU) + TAU) % TAU;
const onCircle = (c, r, a) => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
/** Is angle `a` inside the counter-clockwise sweep starting at `start`? */
const inSweep = (a, start, sweep) => sweep >= TAU - 1e-9 || norm(a - start) <= sweep + 1e-9;

// Arcs, circles, polylines and inserts drawn "from behind" have a negative Z
// extrusion; their X axis is mirrored.
const mirrored = e => e.extrusionDirection && e.extrusionDirection.z < 0;
const MIRROR_X = [-1, 0, 0, 1, 0, 0];

export function buildSnapIndex(dxf) {
  const segments = [], arcs = [], points = [], texts = [];
  let truncated = false;
  const full = () => {
    if (segments.length + arcs.length + points.length < MAX_PRIMITIVES) return false;
    truncated = true;
    return true;
  };

  const addSegment = (m, p, q, layer) => {
    if (full()) return;
    segments.push({ a: apply(m, p), b: apply(m, q), layer });
  };

  const addArc = (m, center, radius, start, sweep, layer) => {
    if (full() || !(radius > 0)) return;
    const sx = Math.hypot(m[0], m[1]), sy = Math.hypot(m[2], m[3]);
    // A stretched circle is an ellipse: do not pretend it is still a circle.
    if (Math.abs(sx - sy) > 1e-6 * Math.max(sx, sy)) return;
    const c = apply(m, center);
    const flipped = m[0] * m[3] - m[1] * m[2] < 0;
    const from = apply(m, onCircle(center, radius, flipped ? start + sweep : start));
    arcs.push({ c, r: radius * sx, start: norm(Math.atan2(from.y - c.y, from.x - c.x)), sweep, layer });
  };

  // A polyline segment with a "bulge" is an arc: bulge = tan(included angle / 4).
  const addBulge = (m, p, q, bulge, layer) => {
    const dx = q.x - p.x, dy = q.y - p.y, chord = Math.hypot(dx, dy);
    if (!chord) return;
    if (!bulge) {
      addSegment(m, p, q, layer);
      return;
    }
    const offset = (chord * (1 - bulge * bulge)) / (4 * bulge);
    const c = { x: (p.x + q.x) / 2 - (dy / chord) * offset, y: (p.y + q.y) / 2 + (dx / chord) * offset };
    const radius = (chord * (1 + bulge * bulge)) / (4 * Math.abs(bulge));
    const first = bulge > 0 ? p : q;
    addArc(m, c, radius, Math.atan2(first.y - c.y, first.x - c.x), 4 * Math.atan(Math.abs(bulge)), layer);
  };

  const addText = (m, found, layer) => {
    if (found && texts.length < 50000) texts.push({ str: found.str, layer, box: found.box.map(q => apply(m, q)) });
  };

  // `textOnly`: a dimension's own lines are not geometry to snap to, but its number is text.
  const walk = (entities, matrix, parentLayer, depth, textOnly = false) => {
    for (const e of entities || []) {
      if (truncated) return;
      if (e.inPaperSpace || e.visible === false) continue;
      // Geometry on layer "0" inside a block takes the layer of the insert.
      const layer = parentLayer !== null && (!e.layer || e.layer === '0') ? parentLayer : (e.layer || '0');
      const ocs = mirrored(e) ? multiply(matrix, MIRROR_X) : matrix;
      if (textOnly && !['TEXT', 'MTEXT', 'INSERT'].includes(e.type)) continue;
      switch (e.type) {
        case 'TEXT':
        case 'ATTRIB':
          addText(ocs, textBox(e), layer);
          break;
        case 'MTEXT':
          addText(matrix, mtextBox(e), layer);
          break;
        case 'DIMENSION': {
          // The exact points the drawing measured between (linear and aligned).
          if (((e.dimensionType || 0) & 7) <= 1) {
            for (const q of [e.linearOrAngularPoint1, e.linearOrAngularPoint2]) {
              if (q && !full()) points.push({ p: apply(matrix, q), layer });
            }
          }
          const block = dxf.blocks?.[e.block];
          if (block && depth < MAX_BLOCK_DEPTH) walk(block.entities, matrix, layer, depth + 1, true);
          break;
        }
        case 'LINE':
          if (e.vertices?.length >= 2) addSegment(matrix, e.vertices[0], e.vertices[1], layer);
          break;
        case 'LWPOLYLINE':
        case 'POLYLINE': {
          if (e.isPolyfaceMesh || e.is3dPolygonMesh) break;
          const v = e.vertices || [];
          const last = e.shape ? v.length : v.length - 1;
          const m = e.is3dPolyline ? matrix : ocs;
          for (let i = 0; i < last; i++) addBulge(m, v[i], v[(i + 1) % v.length], v[i].bulge, layer);
          break;
        }
        case 'CIRCLE':
          if (e.center) addArc(ocs, e.center, e.radius, 0, TAU, layer);
          break;
        case 'ARC':
          if (e.center) addArc(ocs, e.center, e.radius, e.startAngle, norm(e.endAngle - e.startAngle) || TAU, layer);
          break;
        case 'POINT':
          if (e.position && !full()) points.push({ p: apply(matrix, e.position), layer });
          break;
        case 'INSERT': {
          const block = dxf.blocks?.[e.name];
          if (!block || !e.position || depth >= MAX_BLOCK_DEPTH) break;
          const rot = ((e.rotation || 0) * Math.PI) / 180;
          const cos = Math.cos(rot), sin = Math.sin(rot);
          const sx = e.xScale || 1, sy = e.yScale || 1;
          const base = block.position || { x: 0, y: 0 };
          const columns = Math.max(1, e.columnCount || 1), rows = Math.max(1, e.rowCount || 1);
          for (let col = 0; col < columns && !truncated; col++) {
            for (let row = 0; row < rows && !truncated; row++) {
              const ox = col * (e.columnSpacing || 0), oy = row * (e.rowSpacing || 0);
              const place = [cos, sin, -sin, cos,
                e.position.x + cos * ox - sin * oy, e.position.y + sin * ox + cos * oy];
              const local = multiply(place, [sx, 0, 0, sy, -sx * base.x, -sy * base.y]);
              walk(block.entities, multiply(ocs, local), layer, depth + 1, textOnly);
            }
          }
          break;
        }
        default:
          break;
      }
    }
  };

  walk(dxf?.entities, IDENTITY, null, 0);
  return { segments, arcs, points, texts, truncated };
}

function nearestOnSegment(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
  const t = len2 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return { x: a.x + t * dx, y: a.y + t * dy };
}

function segmentCross(s, t) {
  const rx = s.b.x - s.a.x, ry = s.b.y - s.a.y, qx = t.b.x - t.a.x, qy = t.b.y - t.a.y;
  const den = rx * qy - ry * qx;
  if (Math.abs(den) < 1e-12) return null;
  const u = ((t.a.x - s.a.x) * qy - (t.a.y - s.a.y) * qx) / den;
  const v = ((t.a.x - s.a.x) * ry - (t.a.y - s.a.y) * rx) / den;
  if (u < -1e-9 || u > 1 + 1e-9 || v < -1e-9 || v > 1 + 1e-9) return null;
  return { x: s.a.x + u * rx, y: s.a.y + u * ry };
}

function segmentArcCross(s, arc) {
  const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, fx = s.a.x - arc.c.x, fy = s.a.y - arc.c.y;
  const A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - arc.r * arc.r;
  const disc = B * B - 4 * A * C;
  if (!A || disc < 0) return [];
  const root = Math.sqrt(disc);
  return [(-B - root) / (2 * A), (-B + root) / (2 * A)]
    .filter(t => t >= -1e-9 && t <= 1 + 1e-9)
    .map(t => ({ x: s.a.x + t * dx, y: s.a.y + t * dy }))
    .filter(p => inSweep(Math.atan2(p.y - arc.c.y, p.x - arc.c.x), arc.start, arc.sweep));
}

// Lower wins when several kinds of point are within reach.
const RANK = { end: 0, intersection: 1, centre: 2, midpoint: 3, quadrant: 4, nearest: 5 };

/**
 * The best point within `tol` of `p`, as {x, y, kind}, or null.
 * `hidden` is a Set of layer names that are switched off.
 */
export function findSnap(index, p, tol, hidden = new Set()) {
  let best = null;
  const seen = [];
  const offer = (q, kind, line) => {
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d > tol) return;
    seen.push({ x: q.x, y: q.y, kind, d });
    if (!best || RANK[kind] < RANK[best.kind] || (kind === best.kind && d < best.d)) {
      best = { x: q.x, y: q.y, kind, d, line };
    }
  };
  const nearSegments = [], nearArcs = [];

  for (const s of index.segments) {
    if (Math.min(s.a.x, s.b.x) - tol > p.x || Math.max(s.a.x, s.b.x) + tol < p.x) continue;
    if (Math.min(s.a.y, s.b.y) - tol > p.y || Math.max(s.a.y, s.b.y) + tol < p.y) continue;
    if (hidden.has(s.layer)) continue;
    const near = nearestOnSegment(p, s.a, s.b);
    if (Math.hypot(near.x - p.x, near.y - p.y) > tol) continue;
    offer(s.a, 'end');
    offer(s.b, 'end');
    offer({ x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 }, 'midpoint');
    offer(near, 'nearest', { a: s.a, b: s.b });
    if (nearSegments.length < 40) nearSegments.push(s);
  }

  for (const arc of index.arcs) {
    if (hidden.has(arc.layer)) continue;
    const d = Math.hypot(p.x - arc.c.x, p.y - arc.c.y);
    if (d <= tol) offer(arc.c, 'centre');
    if (Math.abs(d - arc.r) > tol) continue;
    if (arc.sweep < TAU - 1e-9) {
      offer(onCircle(arc.c, arc.r, arc.start), 'end');
      offer(onCircle(arc.c, arc.r, arc.start + arc.sweep), 'end');
      offer(onCircle(arc.c, arc.r, arc.start + arc.sweep / 2), 'midpoint');
    }
    for (let q = 0; q < 4; q++) {
      const a = (q * Math.PI) / 2;
      if (inSweep(a, arc.start, arc.sweep)) offer(onCircle(arc.c, arc.r, a), 'quadrant');
    }
    const angle = Math.atan2(p.y - arc.c.y, p.x - arc.c.x);
    if (inSweep(angle, arc.start, arc.sweep)) offer(onCircle(arc.c, arc.r, angle), 'nearest');
    if (nearArcs.length < 20) nearArcs.push(arc);
  }

  for (const point of index.points) {
    if (!hidden.has(point.layer)) offer(point.p, 'end');
  }

  for (let i = 0; i < nearSegments.length; i++) {
    for (let j = i + 1; j < nearSegments.length; j++) {
      const x = segmentCross(nearSegments[i], nearSegments[j]);
      if (x) offer(x, 'intersection');
    }
    for (const arc of nearArcs) {
      for (const x of segmentArcCross(nearSegments[i], arc)) offer(x, 'intersection');
    }
  }

  if (!best) return null;
  // A different point about as close to the cursor: the pick could be either.
  const crowded = seen.some(other => (other.kind === 'nearest') === (best.kind === 'nearest')
    && Math.hypot(other.x - best.x, other.y - best.y) > 1e-6
    && other.d - best.d < tol * 0.35);
  return {
    x: best.x, y: best.y, kind: best.kind,
    ...(best.line && !crowded && { line: best.line }),
    ...(crowded && { crowded: true }),
  };
}

/** The circle or arc whose line passes closest to `p`, within `tol`. */
export function findArc(index, p, tol, hidden = new Set()) {
  let best = null, bestGap = tol;
  for (const arc of index.arcs) {
    if (hidden.has(arc.layer)) continue;
    const gap = Math.abs(Math.hypot(p.x - arc.c.x, p.y - arc.c.y) - arc.r);
    if (gap > bestGap) continue;
    if (!inSweep(Math.atan2(p.y - arc.c.y, p.x - arc.c.x), arc.start, arc.sweep)) continue;
    best = arc;
    bestGap = gap;
  }
  return best;
}
