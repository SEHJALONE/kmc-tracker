// Line icons for tabs and the maintenance screens (24 x 24, stroked).
const PATHS = {
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  back: 'M19 12H5M12 5l-7 7 7 7',
  tracker: 'M4 17h16M6 17V7h12v10M9 7V4h6v3M8 20h.01M16 20h.01M9 11h6',
  report: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6',
  dashboard: 'M3 17a9 9 0 1 1 18 0M12 17l4-5M3 17h18',
  request: 'M12 3a6 6 0 0 0-6 6c0 6-2 7-2 7h16s-2-1-2-7a6 6 0 0 0-6-6zM10 20a2 2 0 0 0 4 0',
  orders: 'M9 4h6v3H9zM9 5H6v16h12V5h-3M9 12h6M9 16h4',
  execute: 'M14.5 6.5a4 4 0 0 0 5 5L11 20a2.1 2.1 0 0 1-3-3zM14.5 6.5a4 4 0 0 1 4-3L16 6l2 2 2.5-2.5',
  equipment: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
  cut: 'M6 6a2.5 2.5 0 1 0 .01 0M6 13a2.5 2.5 0 1 0 .01 0M8 9.5L20 18M8 14.5L20 6',
  machines: 'M3 20V10l6 3V10l6 3V4h6v16zM7 17h.01M12 17h.01M17 17h.01',
  folder: 'M3 6h6l2 2h10v11H3z',
  history: 'M4 12a8 8 0 1 0 2.5-5.8M4 4v4h4M12 8v4l3 2',
  live: 'M12 12h.01M8 8a6 6 0 0 0 0 8M16 8a6 6 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14',
  review: 'M4 5h16v14H4zM8 12l3 3 5-6',
  check: 'M5 12l5 5 9-10',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  money: 'M3 6h18v12H3zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20a6 6 0 0 1 12 0M16 4a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3 6',
};

export default function TabIcon({ name, size = 20 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.9"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={PATHS[name] || PATHS.report} />
    </svg>
  );
}
