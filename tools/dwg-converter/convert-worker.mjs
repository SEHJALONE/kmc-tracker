// SPDX-License-Identifier: GPL-3.0-or-later
// Converts one DWG to DXF with GNU LibreDWG. Runs in its own thread so a damaged
// file cannot take the converter down.

import { parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { LibreDwg } from '@mlightcad/libredwg-web';

const wasm = fileURLToPath(new URL('./node_modules/@mlightcad/libredwg-web/wasm', import.meta.url));

const library = await LibreDwg.create(wasm.replace(/\\/g, '/'));
const input = workerData;
const output = library.dwg_write_dxf(input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength));
if (!output) throw new Error('LibreDWG could not read this drawing.');
const copy = new Uint8Array(output); // detach from the converter's own memory
parentPort.postMessage(copy, [copy.buffer]);
