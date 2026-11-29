// One set of mouse, pen and touch gestures for every kind of drawing.
//
//   One finger / mouse drag ...... pan
//   Two fingers .................. pinch to zoom and drag to pan, with any tool
//   Mouse wheel .................. zoom at the cursor
//   Double tap (pan tool) ........ zoom in there
//   Measuring with a finger ...... drag to aim (the marker sits above the
//                                  fingertip), lift to place the point
//
// `get()` returns the current handlers, so listeners are attached only once.

const MOVE_LIMIT = { mouse: 5, pen: 8, touch: 12 };
const DOUBLE_TAP_MS = 320;
export const AIM_OFFSET = 60; // pixels above the fingertip

export const DEFAULT_ZOOM_SPEED = 1;

export const wheelFactor = (deltaY, deltaMode, speed) => {
  const pixels = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  // A mouse notch is about 100 pixels: roughly 8% per notch at normal speed.
  return Math.exp(-Math.max(-300, Math.min(300, pixels)) * 0.0008 * speed);
};

export const pinchFactor = (before, after, speed) => (before > 0 && after > 0 ? (after / before) ** Math.min(speed, 3) : 1);

export const buttonFactor = speed => 1 + 0.2 * speed;

export function attachGestures(element, get) {
  const pointers = new Map(); // id -> {x, y}
  let start = null;           // first pointer of this gesture
  let mode = '';              // 'pan' | 'aim' | 'box' | 'pinch' | 'wait'
  let lastTap = null;

  const at = e => {
    const r = element.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const span = ([a, b]) => Math.hypot(a.x - b.x, a.y - b.y);
  const mid = ([a, b]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const aimPoint = p => ({ x: p.x, y: Math.max(0, p.y - AIM_OFFSET) });

  const down = e => {
    if (e.target.closest?.('.dw-pop')) return;
    const h = get();
    h.activate?.();
    try { element.setPointerCapture(e.pointerId); } catch { /* already gone */ }
    const p = at(e);
    pointers.set(e.pointerId, p);
    if (pointers.size >= 2) {
      mode = 'pinch';
      h.cancelAim?.();
      return;
    }
    start = { ...p, type: e.pointerType || 'mouse', button: e.button, moved: false };
    const tool = h.tool;
    if (e.button === 1 || e.button === 2 || tool === 'pan') mode = 'pan';
    else if (tool === 'text') mode = 'box';
    else if (start.type === 'touch') { mode = 'aim'; h.aim?.(aimPoint(p), 'touch'); }
    else mode = 'wait'; // mouse: a click places a point, a drag pans
  };

  const move = e => {
    const h = get();
    if (!pointers.has(e.pointerId)) {
      if (e.pointerType !== 'touch') h.hover?.(at(e), e.pointerType);
      return;
    }
    const previous = pointers.get(e.pointerId), next = at(e);
    const before = Array.from(pointers.values());
    pointers.set(e.pointerId, next);

    if (mode === 'pinch') {
      if (pointers.size < 2) return; // one finger lifted: wait for the other
      const after = Array.from(pointers.values());
      const m0 = mid(before), m1 = mid(after);
      h.panBy(m1.x - m0.x, m1.y - m0.y);
      h.zoomAt(pinchFactor(span(before), span(after), h.speed), m1);
      return;
    }
    if (!start) return;
    if (!start.moved && Math.hypot(next.x - start.x, next.y - start.y) > (MOVE_LIMIT[start.type] || 5)) {
      start.moved = true;
      if (mode === 'wait') mode = 'pan';
      // Include the distance travelled before the drag was recognised.
      if (mode === 'pan') { h.panBy(next.x - start.x, next.y - start.y); return; }
    }
    if (mode === 'aim') h.aim?.(aimPoint(next), 'touch');
    else if (mode === 'box' && start.moved) h.box?.(start, next);
    else if (mode === 'pan' && start.moved) h.panBy(next.x - previous.x, next.y - previous.y);
  };

  const up = e => {
    if (!pointers.has(e.pointerId)) return;
    const p = at(e);
    pointers.delete(e.pointerId);
    const h = get();
    const cancelled = e.type === 'pointercancel';
    if (mode === 'pinch') {
      if (!pointers.size) mode = '';
      return;
    }
    if (!start) return;
    if (cancelled) h.cancelAim?.();
    else if (mode === 'aim') h.place?.(aimPoint(p), 'touch');
    else if (mode === 'wait' && start.button === 0) h.place?.(p, start.type);
    else if (mode === 'box') {
      if (start.moved) h.boxEnd?.(start, p);
      else h.tapText?.(p, start.type);
    } else if (mode === 'pan' && !start.moved && h.tool === 'pan' && start.button === 0) {
      const now = e.timeStamp;
      if (lastTap && now - lastTap.time < DOUBLE_TAP_MS && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 40) {
        h.zoomAt(1 + 0.8 * h.speed, p);
        lastTap = null;
      } else {
        lastTap = { ...p, time: now };
      }
    }
    start = null;
    mode = '';
  };

  const leave = e => { if (e.pointerType !== 'touch' && !pointers.size) get().hover?.(null); };
  const wheel = e => {
    if (e.target.closest?.('.dw-pop')) return;
    e.preventDefault();
    const h = get();
    h.zoomAt(wheelFactor(e.deltaY, e.deltaMode, h.speed), at(e));
  };
  const menu = e => { if (!e.target.closest?.('.dw-pop')) e.preventDefault(); }; // long press

  const listeners = [
    ['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up],
    ['pointerleave', leave], ['contextmenu', menu],
  ];
  listeners.forEach(([name, fn]) => element.addEventListener(name, fn));
  element.addEventListener('wheel', wheel, { passive: false });
  return () => {
    listeners.forEach(([name, fn]) => element.removeEventListener(name, fn));
    element.removeEventListener('wheel', wheel);
  };
}
