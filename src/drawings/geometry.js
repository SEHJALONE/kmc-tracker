// Pure measuring maths for the drawing viewer. Points are {x, y} in a drawing's
// own coordinates (DXF units, or PDF/image page units before calibration).
// Every length goes through millimetres, so all drawings read the same way.

export const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

/** Angle at `vertex` between the two arms, in degrees, 0 to 180. */
export function angleAt(a, vertex, b) {
  const ux = a.x - vertex.x, uy = a.y - vertex.y;
  const vx = b.x - vertex.x, vy = b.y - vertex.y;
  const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
  if (!lu || !lv) return 0;
  const cos = Math.min(1, Math.max(-1, (ux * vx + uy * vy) / (lu * lv)));
  return (Math.acos(cos) * 180) / Math.PI;
}

/** Area of a closed outline (shoelace). Self-crossing outlines are not meaningful. */
export function polygonArea(pts) {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    // Offsets from the first point keep precision far from the drawing's origin.
    const p = pts[i], q = pts[(i + 1) % pts.length], o = pts[0];
    sum += (p.x - o.x) * (q.y - o.y) - (q.x - o.x) * (p.y - o.y);
  }
  return Math.abs(sum) / 2;
}

export function perimeter(pts) {
  return pts.reduce((total, p, i) => total + distance(p, pts[(i + 1) % pts.length]), 0);
}

export const MM_PER = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };
export const UNIT_CHOICES = Object.keys(MM_PER);

// Decimal places that resolve 0.01 mm or finer in each unit.
export const DECIMALS = { mm: 2, cm: 3, m: 5, in: 4, ft: 5 };
const AREA_DECIMALS = { mm: 2, cm: 4, m: 8, in: 5, ft: 7 };

// AutoCAD's $INSUNITS codes that a workshop drawing could plausibly use.
const INSUNITS = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm' };
export const unitFromInsunits = code => INSUNITS[code] || '';

/**
 * Calibration for pictures and PDFs: two points and the real length between
 * them give millimetres per page unit. Null when that cannot give a scale.
 */
export function calibrationFrom(a, b, realLength, unit) {
  const measured = distance(a, b);
  const real = Number(realLength);
  if (!measured || !Number.isFinite(real) || real <= 0 || !MM_PER[unit]) return null;
  return { mmPerUnit: (real * MM_PER[unit]) / measured };
}

/**
 * Text for one finished measurement.
 * `mmPerUnit` converts drawing coordinates to millimetres (null = not known).
 * `unit` is what to show. A measurement that is not `exact` (not taken on the
 * drawing's own geometry) is marked with ≈ and shows one decimal place fewer,
 * so it does not claim precision it does not have.
 */
export function describeMeasurement(m, mmPerUnit, unit = 'mm') {
  const mark = m.exact ? '' : '≈ ';
  if (m.type === 'angle') return `${mark}${angleAt(...m.points).toFixed(m.exact ? 2 : 1)}°`;
  if (!mmPerUnit) return '';
  const k = mmPerUnit / MM_PER[unit];
  const places = DECIMALS[unit] - (m.exact ? 0 : 1);
  const length = value => (value * k).toFixed(places);
  if (m.type === 'distance') return `${mark}${length(distance(m.points[0], m.points[1]))} ${unit}`;
  if (m.type === 'radius') return `${mark}R ${length(m.radius)} ${unit} · Ø ${length(2 * m.radius)} ${unit}`;
  if (m.type === 'area') {
    const area = (polygonArea(m.points) * k * k).toFixed(AREA_DECIMALS[unit] - (m.exact ? 0 : 1));
    return `${mark}${area} ${unit}² · perimeter ${length(perimeter(m.points))} ${unit}`;
  }
  return '';
}

// Snaps that land on a point the file itself defines. "nearest" is on a line but
// where along it depends on the hand, so it counts as approximate.
const EXACT_SNAPS = new Set(['end', 'intersection', 'centre', 'midpoint', 'quadrant']);
export const isExactSnap = kind => EXACT_SNAPS.has(kind);

/** How many clicks complete each tool; area is open-ended. */
export const CLICKS_NEEDED = { distance: 2, angle: 3, radius: 1, calibrate: 2 };

// --- Distances taken from lines, not from where the hand happened to land ---

export const DIRECTIONS = ['free', 'horizontal', 'vertical'];

// Lines count as parallel (or level, or upright) only when they truly are.
const STRAIGHT = 1e-7;

const unitVector = ({ a, b }) => {
  const length = distance(a, b) || 1;
  return { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
};

/** The point on the (endless) line square across from `p`. */
export function footOnLine(p, line) {
  const u = unitVector(line);
  const t = (p.x - line.a.x) * u.x + (p.y - line.a.y) * u.y;
  return { x: line.a.x + u.x * t, y: line.a.y + u.y * t };
}

/**
 * Two picks become a distance. Each pick is {x, y, exact, line?}, where `line`
 * is the drawn line it landed on when it is not a defined point. `reach` is how
 * far, in drawing units, a pick may be moved to stand square to the other.
 * Returns {points, exact}.
 */
export function resolveDistance(first, second, direction = 'free', reach = 0) {
  const plain = p => ({ x: p.x, y: p.y });

  if (direction !== 'free') {
    const across = direction === 'horizontal';
    // A point on an upright line has an exact x wherever it is on it, and so on.
    const known = p => p.exact || (!!p.line && Math.abs(unitVector(p.line)[across ? 'x' : 'y']) < STRAIGHT);
    const end = across ? { x: second.x, y: first.y } : { x: first.x, y: second.y };
    return { points: [plain(first), end], exact: known(first) && known(second) };
  }

  if (first.exact && second.exact) return { points: [plain(first), plain(second)], exact: true };

  // Line to parallel line: the distance between them, square across.
  if (!first.exact && !second.exact && first.line && second.line) {
    const u = unitVector(first.line), v = unitVector(second.line);
    if (Math.abs(u.x * v.y - u.y * v.x) < STRAIGHT) {
      const foot = footOnLine(first, second.line);
      if (distance(first, foot) > 1e-6) return { points: [plain(first), foot], exact: true };
    }
  }

  // Defined point to line: square onto the line, if that is where the pick was.
  const [point, other] = first.exact ? [first, second] : [second, first];
  if (point.exact && other.line) {
    const foot = footOnLine(point, other.line);
    if (distance(other, foot) <= reach) {
      return { points: first.exact ? [plain(point), foot] : [foot, plain(point)], exact: true };
    }
  }

  return { points: [plain(first), plain(second)], exact: false };
}

// --- Ortho: horizontal and vertical only ---

const lineLies = (p, axis) => !!p.line && Math.abs(unitVector(p.line)[axis]) < STRAIGHT;

/** Which way an ortho distance runs between two picks. */
export function orthoDirection(first, second) {
  // A pick on an upright line can only mean a horizontal distance, and so on.
  if (lineLies(first, 'x') || lineLies(second, 'x')) return 'horizontal';
  if (lineLies(first, 'y') || lineLies(second, 'y')) return 'vertical';
  return Math.abs(second.x - first.x) >= Math.abs(second.y - first.y) ? 'horizontal' : 'vertical';
}

/** `next`, moved level with or square above `previous`: for areas and drafts. */
export function orthoPoint(previous, next) {
  const across = Math.abs(next.x - previous.x) >= Math.abs(next.y - previous.y);
  return {
    x: across ? next.x : previous.x,
    y: across ? previous.y : next.y,
    exact: !!previous.exact && (!!next.exact || lineLies(next, across ? 'x' : 'y')),
  };
}
