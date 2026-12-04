import { useEffect, useRef, useState } from 'react';

// A single still tap on the drawing hides the phone controls; the next one
// brings them back. Drags, pinches and double taps (zoom) are left alone.
const STILL = 12;      // pixels a finger may wander
const WAIT = 340;      // longer than the double tap window

export default function useTapToHide(enabled) {
  const [bare, setBare] = useState(false);
  const down = useRef(null);
  const fingers = useRef(0);
  const timer = useRef(null);
  useEffect(() => { if (!enabled) { clearTimeout(timer.current); setBare(false); } }, [enabled]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const onPointerDown = e => {
    fingers.current += 1;
    const second = timer.current !== null;
    clearTimeout(timer.current);
    timer.current = null;
    const onControl = e.target.closest?.('.dw-pop, button, input, textarea');
    down.current = fingers.current > 1 || second || onControl ? null : { x: e.clientX, y: e.clientY, at: Date.now() };
  };
  const onPointerUp = e => {
    fingers.current = Math.max(0, fingers.current - 1);
    const from = down.current;
    down.current = null;
    if (!enabled || !from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > STILL || Date.now() - from.at > 500) return;
    timer.current = setTimeout(() => { timer.current = null; setBare(b => !b); }, WAIT);
  };
  const onPointerCancel = () => { fingers.current = 0; down.current = null; };

  return { bare, onPointerDownCapture: onPointerDown, onPointerUpCapture: onPointerUp, onPointerCancelCapture: onPointerCancel };
}
