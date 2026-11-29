// Builds a folder and zip that run Station Drawings on a Windows PC without
// installing anything or needing admin rights.
//
//   npx vite build
//   node tools/package/build-package.mjs <output folder>

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const NAME = 'StationDrawings';

if (!process.argv[2]) throw new Error('Say where to put the package: build-package.mjs <output folder>');
const out = resolve(process.argv[2]);
const target = join(out, NAME);

const need = (path, hint) => { if (!existsSync(path)) throw new Error(`Missing ${path}. ${hint}`); return path; };
const site = need(join(repo, 'dist', 'index.html'), 'Run "npx vite build" first.') && join(repo, 'dist');
const converter = join(repo, 'tools', 'dwg-converter');
need(join(converter, 'node_modules'), 'Run "npm install" in tools/dwg-converter first.');
const nodeLicence = need(join(dirname(process.execPath), 'LICENSE'), 'Run this with a standard Node.js download.');

rmSync(target, { recursive: true, force: true });
mkdirSync(join(target, 'runtime'), { recursive: true });

cpSync(site, join(target, 'app', 'site'), { recursive: true });
cpSync(join(repo, 'tools', 'package', 'serve.mjs'), join(target, 'app', 'serve.mjs'));
cpSync(join(repo, 'tools', 'package', 'start.mjs'), join(target, 'start.mjs'));
for (const file of ['server.mjs', 'convert-worker.mjs', 'package.json', 'README.md', 'node_modules']) {
  cpSync(join(converter, file), join(target, 'converter', file), { recursive: true });
}
cpSync(process.execPath, join(target, 'runtime', 'node.exe'));
cpSync(nodeLicence, join(target, 'runtime', 'NODE-LICENSE.txt'));

const crlf = lines => lines.join('\r\n') + '\r\n';
writeFileSync(join(target, 'Start Station Drawings.cmd'), crlf([
  '@echo off',
  'title Station Drawings - leave this window open',
  '"%~dp0runtime\\node.exe" "%~dp0start.mjs"',
  'pause',
]));
writeFileSync(join(target, 'READ ME FIRST.txt'), crlf([
  'STATION DRAWINGS',
  '',
  'No installation and no admin rights needed.',
  '',
  '1. Right-click the zip, choose "Extract All", and pick a folder such as Documents.',
  '2. Open the StationDrawings folder and double-click "Start Station Drawings".',
  '   If Windows says it protected your PC: "More info", then "Run anyway".',
  '3. Chrome opens. Sign in with your own account (internet needed).',
  '4. Open "Station Drawings". If Chrome asks to reach this computer or the local',
  '   network, allow it: that is how DWG files are converted.',
  '5. Keep the black window open while you work. Close it to stop.',
  '',
  'Saved drawings and measurements stay in Chrome on this computer only.',
  'Sign-in uses the LIVE tracker: anything entered elsewhere in it is real.',
  '',
  'FOR KMC USE ONLY. The converter folder uses GNU LibreDWG, licensed under the',
  'GNU GPL version 3 or later (https://www.gnu.org/licenses/gpl-3.0.html).',
  'Its source: https://www.gnu.org/software/libredwg/ and',
  'https://github.com/mlightcad/libredwg-web . If this package is ever given to',
  'anyone outside the company, the source and licence must go with it.',
]));

const zip = join(out, `${NAME}.zip`);
rmSync(zip, { force: true });
// Windows' own tar writes zip files; Git's tar on PATH does not.
const tar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
execFileSync(tar, ['-a', '-c', '-f', zip, '-C', out, NAME]);
console.log(`Package: ${zip} (${Math.round(statSync(zip).size / 1048576)} MB)`);
