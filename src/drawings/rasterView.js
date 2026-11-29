// View maths for PDF pages and images. "World" is the page before the user
// rotates it (width x height); the screen shows it rotated, scaled and moved.

export function rotatePoint(p, rotation, width, height) {
  if (rotation === 90) return { x: height - p.y, y: p.x };
  if (rotation === 180) return { x: width - p.x, y: height - p.y };
  if (rotation === 270) return { x: p.y, y: width - p.x };
  return { x: p.x, y: p.y };
}

export function unrotatePoint(p, rotation, width, height) {
  if (rotation === 90) return { x: p.y, y: height - p.x };
  if (rotation === 180) return { x: width - p.x, y: height - p.y };
  if (rotation === 270) return { x: width - p.y, y: p.x };
  return { x: p.x, y: p.y };
}

export function toScreen(view, size, p) {
  const r = rotatePoint(p, view.rotation, size.width, size.height);
  return { x: view.tx + r.x * view.scale, y: view.ty + r.y * view.scale };
}

export function toWorld(view, size, p) {
  const r = { x: (p.x - view.tx) / view.scale, y: (p.y - view.ty) / view.scale };
  return unrotatePoint(r, view.rotation, size.width, size.height);
}

export function fitView(size, box, rotation = 0) {
  const turned = rotation % 180 !== 0;
  const w = turned ? size.height : size.width, h = turned ? size.width : size.height;
  const scale = Math.min(box.width / w, box.height / h) * 0.95 || 1;
  return { scale, rotation, tx: (box.width - w * scale) / 2, ty: (box.height - h * scale) / 2 };
}

/** Zoom by `factor` keeping the screen point `at` still. */
export function zoomAt(view, factor, at) {
  const scale = Math.min(200, Math.max(0.01, view.scale * factor));
  const k = scale / view.scale;
  return { ...view, scale, tx: at.x - (at.x - view.tx) * k, ty: at.y - (at.y - view.ty) * k };
}
