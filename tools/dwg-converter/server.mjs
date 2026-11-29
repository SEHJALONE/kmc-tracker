// SPDX-License-Identifier: GPL-3.0-or-later
// A small converter that listens on this computer only. The tracker sends it a
// DWG and gets a DXF back. Nothing is stored and nothing leaves the computer.
//
//   npm start                       (in this folder, after "npm install")
//
// ALLOWED_ORIGINS adds web addresses that may use it, comma separated.

import { createServer } from 'node:http';
import { Worker } from 'node:worker_threads';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PORT = Number(process.env.PORT) || 5199;
export const MAX_BYTES = 50 * 1024 * 1024;
const TIMEOUT_MS = 2 * 60 * 1000;

const SITES = ['https://kmc-tracker.vercel.app', ...(process.env.ALLOWED_ORIGINS || '').split(',').filter(Boolean)];

/** Only the tracker (or a copy running on this computer) may use the converter. */
export function originAllowed(origin, sites = SITES) {
  if (!origin) return false;
  return sites.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

/** Refuses requests addressed to another name that merely points here. */
export const hostAllowed = host => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host || '');

/** Every DWG starts with its version code, for example AC1032. */
export const looksLikeDwg = bytes => /^(AC|MC)\d/.test(Buffer.from(bytes.subarray(0, 6)).toString('latin1'));

export function convert(bytes, timeout = TIMEOUT_MS) {
  return new Promise((done, fail) => {
    const worker = new Worker(new URL('./convert-worker.mjs', import.meta.url), { workerData: bytes, stdout: true });
    worker.stdout.resume(); // the library's own chatter is not needed
    const timer = setTimeout(() => { worker.terminate(); fail(new Error('Conversion took too long.')); }, timeout);
    worker.once('message', result => { clearTimeout(timer); done(result); });
    worker.once('error', error => { clearTimeout(timer); fail(error); });
    worker.once('exit', () => { clearTimeout(timer); fail(new Error('The converter stopped.')); });
  });
}

export function handler(request, response) {
  const origin = request.headers.origin;
  const reply = (status, body, type = 'text/plain; charset=utf-8') => {
    response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    response.end(body);
  };
  if (!hostAllowed(request.headers.host) || !originAllowed(origin)) return reply(403, 'Not allowed.');
  response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Vary', 'Origin');
  if (request.method === 'OPTIONS') {
    response.setHeader('Access-Control-Allow-Methods', 'POST');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    response.setHeader('Access-Control-Allow-Private-Network', 'true');
    return reply(204, '');
  }
  if (request.method !== 'POST' || request.url !== '/convert') return reply(404, 'Not found.');

  const chunks = [];
  let size = 0;
  request.on('data', chunk => {
    size += chunk.length;
    if (size <= MAX_BYTES) chunks.push(chunk);
  });
  request.on('end', async () => {
    if (size > MAX_BYTES) return reply(413, `The drawing is larger than ${MAX_BYTES / 1048576} MB.`);
    const bytes = new Uint8Array(Buffer.concat(chunks));
    if (!looksLikeDwg(bytes)) return reply(415, 'This is not a DWG file.');
    try {
      const dxf = await convert(bytes);
      console.log(`Converted ${size} bytes to ${dxf.length} bytes`);
      return reply(200, Buffer.from(dxf), 'application/dxf');
    } catch (error) {
      console.error(error.message);
      return reply(422, error.message);
    }
  });
  return undefined;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createServer(handler).listen(PORT, '127.0.0.1', () => {
    console.log(`DWG converter ready on http://127.0.0.1:${PORT}. Leave this window open. Ctrl+C stops it.`);
  });
}
