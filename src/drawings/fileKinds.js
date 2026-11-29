// What the viewer can open, decided by file extension.

const KINDS = { pdf: 'pdf', dxf: 'dxf', png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', dwg: 'dwg' };

export const ACCEPT = Object.keys(KINDS).map(ext => `.${ext}`).join(',');

export function fileKind(name) {
  const ext = String(name || '').toLowerCase().split('.').pop();
  return KINDS[ext] || '';
}

export const MAX_OPEN = 8;
