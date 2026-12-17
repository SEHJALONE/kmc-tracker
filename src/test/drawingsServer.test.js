// Runs the real drawing server script against fake Google services.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadScripts } from './gsHarness';

const read = f => readFileSync(resolve(__dirname, '../../tools/mail-relay', f), 'utf8');
const SOURCES = [read('Code-with-email.gs'), read('Mail.gs'), read('Drawings.gs')];

let env, cad, floor;

function account(username, role, roles = []) {
  const { sandbox } = env;
  const sheet = sandbox.getOrCreate(sandbox.privateSs_(), 'DynamicUsers', ['username', 'password', 'role', 'roles']);
  sheet.appendRow([username, 'x', role, JSON.stringify(roles)]);
  return sandbox.issueSession_(username, role, 1);
}

const upload = (session, name = 'bracket.dxf', data = Buffer.from('gzipped').toString('base64')) =>
  env.call({ action: 'drawingUpload', session, name, size: '7', data });

describe('drawing server', () => {
  beforeEach(() => {
    env = loadScripts(SOURCES);
    cad = account('cad.one', 'user', ['cadeng']);
    floor = account('op.one', 'user');
  });

  it('needs a session', async () => {
    expect((await env.call({ action: 'drawingList', session: 'nope' })).status).toBe('error');
  });

  it('lets only a CAD Engineer upload, change or remove', async () => {
    expect((await upload(floor)).message).toMatch(/CAD Engineer/);
    const { drawing } = await upload(cad);
    for (const action of ['drawingUpdate', 'drawingRemove']) {
      expect((await env.call({ action, session: floor, id: drawing.id, changes: '{}' })).status).toBe('error');
    }
  });

  it('stores assignment, notes and measurements that everyone signed in can read', async () => {
    const { drawing } = await upload(cad);
    const changes = { projects: ['100 Bus Project'], stations: ['W01-01'], notes: '=HYPERLINK("x")', measurements: [{ type: 'distance' }] };
    await env.call({ action: 'drawingUpdate', session: cad, id: drawing.id, changes: JSON.stringify(changes) });
    const [seen] = (await env.call({ action: 'drawingList', session: floor })).drawings;
    expect(seen.projects).toEqual(['100 Bus Project']);
    expect(seen.measurements).toEqual([{ type: 'distance' }]);
    expect(seen.notes.startsWith("'=")).toBe(true);   // never a live formula
    const file = await env.call({ action: 'drawingFile', session: floor, id: drawing.id });
    expect(Buffer.from(file.data, 'base64').toString()).toBe('gzipped');
  });

  it('replaces a drawing of the same name but keeps where it is assigned', async () => {
    const first = (await upload(cad)).drawing;
    await env.call({ action: 'drawingUpdate', session: cad, id: first.id, changes: JSON.stringify({ stations: ['W01-01'], measurements: [1] }) });
    const second = (await upload(cad)).drawing;
    expect(second.id).toBe(first.id);
    expect(second.stations).toEqual(['W01-01']);
    expect(second.measurements).toEqual([]);
  });

  it('lets operators download by default, and the CAD Engineer switch that off', async () => {
    // A sheet made before the download column existed.
    const { sandbox } = env;
    sandbox.getOrCreate(sandbox.privateSs_(), 'Drawings', sandbox.DRAWINGS_HEADERS.slice(0, -1));
    const { drawing } = await upload(cad);
    expect(drawing.download).toBe(true);
    await env.call({ action: 'drawingUpdate', session: cad, id: drawing.id, changes: JSON.stringify({ download: false }) });
    expect((await env.call({ action: 'drawingList', session: floor })).drawings[0].download).toBe(false);
    expect((await env.call({ action: 'drawingFile', session: floor, id: drawing.id })).status).toBe('ok');   // still viewable
    await env.call({ action: 'drawingUpdate', session: cad, id: drawing.id, changes: JSON.stringify({ download: true }) });
    expect((await env.call({ action: 'drawingList', session: floor })).drawings[0].download).toBe(true);
  });

  it('refuses other file types and removed drawings', async () => {
    expect((await upload(cad, 'virus.exe')).status).toBe('error');
    const { drawing } = await upload(cad);
    await env.call({ action: 'drawingRemove', session: cad, id: drawing.id });
    expect((await env.call({ action: 'drawingList', session: floor })).drawings).toEqual([]);
    expect((await env.call({ action: 'drawingFile', session: floor, id: drawing.id })).status).toBe('error');
  });
});
