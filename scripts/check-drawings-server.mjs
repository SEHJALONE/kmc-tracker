// Is the station drawing server installed on the live script?
//
//   node scripts/check-drawings-server.mjs
//
// It asks for the drawing list with a made-up session. That is refused before
// anything is read or written, and how it is refused says which code is live.

import { readFileSync } from 'node:fs';

const config = readFileSync(new URL('../src/data/catalogConfig.js', import.meta.url), 'utf8');
const url = process.argv[2] || config.match(/https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec/)?.[0];

/** What the server's answer means. */
export function readiness(answer) {
  const message = String(answer?.message || '');
  if (answer?.status === 'error' && /sign in/i.test(message)) return 'ready';
  if (/drawingsApi_ is not defined/.test(message)) return 'missing';
  return 'unknown';
}

const TEXT = {
  ready: 'READY: Drawings.gs is deployed. The website can be switched to server storage.',
  missing: 'NOT YET: the script has the hook but no Drawings file in the deployed version.',
  unknown: 'UNCLEAR: do not switch the website on.',
};

if (process.argv[1]?.endsWith('check-drawings-server.mjs')) {
  try {
    const response = await fetch(url, { method: 'POST', body: new URLSearchParams({ action: 'drawingList', session: 'check' }) });
    const answer = await response.json();
    const state = readiness(answer);
    console.log(TEXT[state]);
    if (state === 'unknown') console.log(`The server said: ${JSON.stringify(answer).slice(0, 200)}`);
    process.exitCode = state === 'ready' ? 0 : 1;
  } catch (error) {
    console.log(`Could not reach the server: ${error.message}`);
    process.exitCode = 2;
  }
}
