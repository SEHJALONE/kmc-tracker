// Small line icons drawn for this viewer (24 x 24, stroked).

const PATHS = {
  back: 'M15 5l-7 7 7 7',
  open: 'M3 7h6l2 2h10v10H3zM3 7v12',
  saved: 'M5 4h14v16l-7-4-7 4z',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  pan: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3',
  text: 'M5 6V4h14v2M12 4v16M9 20h6',
  zoomIn: 'M10.5 4a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM15.5 15.5L21 21M10.5 8v5M8 10.5h5',
  zoomOut: 'M10.5 4a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM15.5 15.5L21 21M8 10.5h5',
  fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5M8 8h8v8H8z',
  rotate: 'M19 12a7 7 0 11-2.5-5.4M19 3v5h-5',
  layers: 'M12 3l9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5',
  light: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
  dark: 'M20 14.5A8.5 8.5 0 019.5 4 8.5 8.5 0 1020 14.5z',
  full: 'M9 4H4v5M15 4h5v5M20 15v5h-5M4 15v5h5',
  one: 'M4 4h16v16H4z',
  two: 'M4 4h16v16H4zM12 4v16',
  four: 'M4 4h16v16H4zM12 4v16M4 12h16',
  distance: 'M4 6v12M20 6v12M4 12h16M7 9l-3 3 3 3M17 9l3 3-3 3',
  angle: 'M4 19h16M4 19L16 5M11 19a7 7 0 00-2.4-5.3',
  area: 'M5 8l7-4 7 5-2 10H7z',
  radius: 'M12 4a8 8 0 100 16 8 8 0 000-16zM12 12l5.7-5.7M11 12h2',
  calibrate: 'M3 9h18v6H3zM7 9v3M11 9v4M15 9v3M19 9v4',
  ortho: 'M5 4v15h15M5 14h5v5',
  snap: 'M6 4v8a6 6 0 0012 0V4h-4v8a2 2 0 01-4 0V4zM6 8h4M14 8h4',
  undo: 'M9 7L4 12l5 5M4 12h10a6 6 0 016 6',
  clear: 'M4 7h16M10 3h4M6 7l1 13h10l1-13M10 11v6M14 11v6',
  save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
};

export default function Icon({ name }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  );
}
