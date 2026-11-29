// Serves the built website to this computer only. Used inside the package.

import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.pdf': 'application/pdf', '.ttf': 'font/ttf',
  '.wasm': 'application/wasm', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

/** The file for a web address, or null. Never anything outside `root`. */
export function resolveFile(root, url) {
  let path;
  try { path = decodeURIComponent(String(url).split('?')[0].split('#')[0]); } catch { return null; }
  const base = resolve(root);
  if (path === '/ncr' || path.startsWith('/ncr/')) path = '/ncr.html';
  const file = resolve(join(base, path));
  if (file !== base && !file.startsWith(base + sep)) return null;
  if (existsSync(file) && statSync(file).isFile()) return file;
  // Addresses without an extension are pages of the app.
  return extname(path) ? null : join(base, 'index.html');
}

export function serve(root, port) {
  const server = createServer((request, response) => {
    const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(request.headers.host || '');
    const file = local && resolveFile(root, request.url);
    if (!file) { response.writeHead(local ? 404 : 403); response.end(); return; }
    response.writeHead(200, {
      'Content-Type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    createReadStream(file).on('error', () => response.destroy()).pipe(response);
  });
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => done(server));
  });
}
