// Starts everything in the package: the website, the DWG converter (a separate
// program) and the browser.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './app/serve.mjs';

const home = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.APP_PORT) || 5173;
const url = `http://localhost:${port}`;

try {
  await serve(join(home, 'app', 'site'), port);
} catch (error) {
  console.error(error.code === 'EADDRINUSE'
    ? `Station Drawings is already running (or something else uses port ${port}). Open ${url} in Chrome.`
    : error.message);
  process.exit(1);
}

const converter = spawn(process.execPath, [join(home, 'converter', 'server.mjs')], { stdio: 'inherit' });
converter.on('exit', code => { if (code) console.error('The DWG converter stopped. DWG files cannot be opened until you restart.'); });
process.on('exit', () => converter.kill());

console.log(`Station Drawings is running at ${url}\nKeep this window open while you work. Close it to stop.`);

if (!process.env.NO_OPEN) {
  const chrome = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .map(folder => join(folder, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    .find(existsSync);
  const [command, args] = chrome ? [chrome, [url]] : ['cmd', ['/c', 'start', '', url]];
  spawn(command, args, { detached: true, stdio: 'ignore' }).unref();
}
