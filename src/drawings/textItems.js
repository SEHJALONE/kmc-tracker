// Selectable text. Each item is {str, box: four corner points, layer}, in the
// same coordinates the measurements use.

/** MTEXT carries formatting codes; keep only what a person reads. */
export function cleanText(raw) {
  return String(raw ?? '')
    .replace(/\\\\/g, '\u0000')
    .replace(/\\P/g, '\n')
    .replace(/\\~/g, ' ')
    .replace(/\\S([^;^#/]*)[\^#/]([^;]*);/g, '$1/$2')
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[ACcfFHpQTW][^;\\{}]*;/g, '')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/(?<!\\)[{}]/g, '')
    .replace(/\\([{}])/g, '$1')
    .replace(/%%[cC]/g, 'Ø')
    .replace(/%%[dD]/g, '°')
    .replace(/%%[pP]/g, '±')
    .replace(/%%[uUoO]/g, '')
    .replace(/\u0000/g, '\\')
    .trim();
}

const CHAR_WIDTH = 0.65; // of the text height, a fair average

const boxAt = (anchor, rotation, left, bottom, width, height) => {
  const cos = Math.cos(rotation), sin = Math.sin(rotation);
  return [[left, bottom], [left + width, bottom], [left + width, bottom + height], [left, bottom + height]]
    .map(([x, y]) => ({ x: anchor.x + x * cos - y * sin, y: anchor.y + x * sin + y * cos }));
};

/** A single-line TEXT or ATTRIB entity, before any block placement. */
export function textBox(e) {
  const str = cleanText(e.text);
  const h = e.textHeight;
  if (!str || !h || !e.startPoint) return null;
  const width = str.length * h * CHAR_WIDTH * (e.xScale || 1);
  const anchor = (e.halign || e.valign) && e.endPoint ? e.endPoint : e.startPoint;
  const left = e.halign === 1 || e.halign === 4 ? -width / 2 : e.halign === 2 ? -width : 0;
  const bottom = e.valign === 2 || e.halign === 4 ? -h / 2 : e.valign === 3 ? -h : 0;
  return { str, box: boxAt(anchor, ((e.rotation || 0) * Math.PI) / 180, left, bottom, width, h) };
}

/** A paragraph (MTEXT) entity. */
export function mtextBox(e) {
  const str = cleanText(e.text);
  const h = e.height;
  if (!str || !h || !e.position) return null;
  const lines = str.split('\n');
  let width = Math.max(...lines.map(l => l.length)) * h * CHAR_WIDTH;
  if (e.width > 0) width = Math.min(width, e.width);
  const height = h * (1 + 1.6 * (lines.length - 1));
  const attach = e.attachmentPoint || 1; // 1..9: top-left to bottom-right
  const left = -width * (((attach - 1) % 3) / 2);
  const bottom = attach <= 3 ? -height : attach <= 6 ? -height / 2 : 0;
  const rotation = e.direction ? Math.atan2(e.direction.y, e.direction.x) : ((e.rotation || 0) * Math.PI) / 180;
  return { str, box: boxAt(e.position, rotation, left, bottom, width, height) };
}

/** A PDF.js text item, mapped to page coordinates by `viewport`. */
export function pdfTextBox(item, viewport) {
  const str = item.str?.trim();
  if (!str) return null;
  const [a, b, c, d, e, f] = item.transform;
  const along = Math.hypot(a, b) || 1, up = Math.hypot(c, d) || 1;
  const u = { x: a / along, y: b / along }, v = { x: c / up, y: d / up };
  const h = item.height || up;
  const point = (x, y) => {
    const [px, py] = viewport.convertToViewportPoint(e + u.x * x + v.x * y, f + u.y * x + v.y * y);
    return { x: px, y: py };
  };
  return { str, layer: '', box: [point(0, -0.2 * h), point(item.width, -0.2 * h), point(item.width, h), point(0, h)] };
}

function inside(p, polygon) {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

const centre = pts => ({ x: pts.reduce((t, p) => t + p.x, 0) / pts.length, y: pts.reduce((t, p) => t + p.y, 0) / pts.length });

/** Items under a tap. Works in screen pixels so the finger's reach is constant. */
export function textAt(items, toScreen, point, reach, hidden = new Set()) {
  let best = null, bestGap = Infinity;
  for (const item of items) {
    if (hidden.has(item.layer)) continue;
    const box = item.box.map(toScreen);
    const c = centre(box);
    const gap = Math.hypot(c.x - point.x, c.y - point.y);
    if (gap < bestGap && (inside(point, box) || gap <= reach)) { best = item; bestGap = gap; }
  }
  return best ? [best] : [];
}

/** Items whose middle is inside a dragged rectangle, in reading order. */
export function textInRect(items, toScreen, from, to, hidden = new Set()) {
  const [x0, x1] = [from.x, to.x].sort((a, b) => a - b);
  const [y0, y1] = [from.y, to.y].sort((a, b) => a - b);
  return items
    .filter(item => !hidden.has(item.layer))
    .map(item => ({ item, c: centre(item.box.map(toScreen)) }))
    .filter(({ c }) => c.x >= x0 && c.x <= x1 && c.y >= y0 && c.y <= y1)
    .sort((a, b) => (Math.abs(a.c.y - b.c.y) > 6 ? a.c.y - b.c.y : a.c.x - b.c.x))
    .map(({ item }) => item);
}
