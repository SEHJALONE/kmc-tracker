// SPDX-License-Identifier: GPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { handler, hostAllowed, looksLikeDwg, originAllowed } from './server.mjs';

test('only the tracker and this computer may use it', () => {
  assert.ok(originAllowed('http://localhost:5173'));
  assert.ok(originAllowed('https://kmc-tracker.vercel.app'));
  assert.ok(!originAllowed('https://example.com'));
  assert.ok(!originAllowed('http://localhost.example.com'));
  assert.ok(!originAllowed(undefined));
  assert.ok(hostAllowed('127.0.0.1:5199'));
  assert.ok(!hostAllowed('example.com:5199'));
});

test('recognises a DWG by its first bytes', () => {
  assert.ok(looksLikeDwg(new TextEncoder().encode('AC1032....')));
  assert.ok(!looksLikeDwg(new TextEncoder().encode('%PDF-1.6')));
});

test('answers requests safely', async () => {
  const server = createServer(handler);
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  const send = (origin, body) => new Promise((done, fail) => {
    const call = request({ port, host: '127.0.0.1', path: '/convert', method: 'POST', headers: { Origin: origin } }, res => {
      res.resume();
      res.on('end', () => done(res.statusCode));
    });
    call.on('error', fail);
    call.end(body);
  });
  assert.equal(await send('https://example.com', 'AC1032'), 403);
  assert.equal(await send('http://localhost:5173', 'not a drawing'), 415);
  assert.equal(await send('http://localhost:5173', 'AC1032 but damaged'), 422);
  server.close();
});
