import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import TabIcon from './TabIcon';
import './tabbar.css';

// The tab bar every tabbed screen uses. On a PC it is a rail with a highlight
// that glides to the chosen tab and a small bus that drives along under it. On a
// phone it is a bar at the foot of the screen that can be tucked away.
//
// tabs: [{ id, label, short?, icon, badge? }]

const COLLAPSED = 'kmc_tabbar_collapsed';
const read = () => { try { return localStorage.getItem(COLLAPSED) === '1'; } catch { return false; } };

let bars = 0;   // bars on screen: the page keeps room for them at its foot

export default function TabBar({ tabs, value, onChange, label = 'Sections', className = '' }) {
  const [collapsed, setCollapsed] = useState(read);
  const rail = useRef(null);
  const [spot, setSpot] = useState({ x: 0, w: 0, back: false, moving: false });
  const current = tabs.find(t => t.id === value) || tabs[0];

  useEffect(() => {
    bars += 1;
    document.body.classList.add('has-tabbar');
    return () => { bars -= 1; if (!bars) document.body.classList.remove('has-tabbar', 'tabbar-collapsed'); };
  }, []);
  useEffect(() => {
    document.body.classList.toggle('tabbar-collapsed', collapsed);
    try { localStorage.setItem(COLLAPSED, collapsed ? '1' : '0'); } catch { /* not essential */ }
  }, [collapsed]);

  useLayoutEffect(() => {
    const measure = () => {
      const el = rail.current?.querySelector('[aria-selected="true"]');
      if (!el) return;
      setSpot(s => (s.x === el.offsetLeft && s.w === el.offsetWidth ? s
        : { x: el.offsetLeft, w: el.offsetWidth, back: el.offsetLeft < s.x, moving: s.w > 0 && el.offsetLeft !== s.x }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined' || !rail.current) return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(rail.current);
    return () => watch.disconnect();
  }, [value, tabs.length, collapsed]);

  useEffect(() => {
    if (!spot.moving) return undefined;
    const t = setTimeout(() => setSpot(s => ({ ...s, moving: false })), 800);
    return () => clearTimeout(t);
  }, [spot.x]);

  return (
    <nav className={`tb${collapsed ? ' tb-collapsed' : ''}${className ? ` ${className}` : ''}`} aria-label={label}>
      <button type="button" className="tb-handle" onClick={() => setCollapsed(c => !c)}
        aria-label={collapsed ? 'Show the tab bar' : 'Hide the tab bar'}>
        {collapsed && current && <><TabIcon name={current.icon} /><span>{current.short || current.label}</span></>}
        <TabIcon name={collapsed ? 'up' : 'down'} />
      </button>
      <div ref={rail} className="tb-rail" role="tablist">
        <span className="tb-pill" aria-hidden="true" style={{ width: spot.w, transform: `translateX(${spot.x}px)` }} />
        {tabs.map(t => (
          <button key={t.id} type="button" role="tab" className="tb-tab" aria-selected={t.id === value}
            aria-label={t.badge ? `${t.label}, ${t.badge}` : t.label}
            onClick={() => onChange(t.id)}>
            <TabIcon name={t.icon} />
            <span className="tb-long">{t.label}</span>
            <span className="tb-short">{t.short || t.label}</span>
            {t.badge ? <b className="tb-badge">{t.badge}</b> : null}
          </button>
        ))}
      </div>
      <div className="tb-road" aria-hidden="true">
        <span className={`tb-bus${spot.back ? ' back' : ''}${spot.moving ? ' moving' : ''}`}
          style={{ transform: `translateX(${Math.max(0, spot.x + spot.w / 2 - 22)}px)` }}>
          <svg viewBox="0 0 44 18" width="44" height="18">
            <rect x="1" y="1" width="41" height="13" rx="4" fill="#dc2626" />
            <path d="M6 4h6v5H6zM14 4h6v5h-6zM22 4h6v5h-6zM30 4h5v5h-5zM37 4h4l1 6h-5z" fill="#dbeafe" />
            <circle cx="10" cy="14" r="3.2" fill="#111827" stroke="#cbd5e1" />
            <circle cx="33" cy="14" r="3.2" fill="#111827" stroke="#cbd5e1" />
          </svg>
        </span>
      </div>
    </nav>
  );
}

const canAnimate = el => !!el?.animate && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// The page under the tabs. The old page leaves completely before the new one
// slides in from the side the chosen tab is on, so the two never overlap.
export function TabStage({ tabKey, index = 0, children }) {
  const el = useRef(null);
  const [shown, setShown] = useState({ key: tabKey, index });
  const held = useRef(children);
  const direction = useRef(1);
  const entered = useRef(tabKey);
  // Without animation support there is nothing to wait for.
  const instant = typeof Element === 'undefined' || !Element.prototype.animate;
  const showing = instant ? tabKey : shown.key;
  if (showing === tabKey) held.current = children;

  useEffect(() => {
    if (instant || shown.key === tabKey) return undefined;
    const node = el.current;
    direction.current = index >= shown.index ? 1 : -1;
    if (!canAnimate(node)) { setShown({ key: tabKey, index }); return undefined; }
    const out = node.animate(
      [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${-direction.current * 40}px) scale(.975)` }],
      { duration: 190, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' },
    );
    const t = setTimeout(() => setShown({ key: tabKey, index }), 200);
    return () => { clearTimeout(t); out.cancel(); };
  }, [tabKey, index]);

  useLayoutEffect(() => {
    if (entered.current === showing) return;
    entered.current = showing;
    const node = el.current;
    if (!canAnimate(node)) return;
    node.getAnimations?.().forEach(a => a.cancel());
    node.animate(
      [{ opacity: 0, transform: `translateX(${direction.current * 56}px) scale(.985)` }, { opacity: 1, transform: 'none' }],
      { duration: 420, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' },
    );
  }, [showing]);

  return (
    <div ref={el} className="tb-stage">
      <Fragment key={showing}>{held.current}</Fragment>
    </div>
  );
}
