// @vitest-environment node
// The website's server library talking to the real Drawings.gs script, run
// against fake Google services: upload, assign, read back, open.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadScripts } from './gsHarness';
import { localLibrary, matchesTask, moveToServer, serverLibrary } from '../drawings/library';
import { newKey } from '../drawings/savedDrawings';
import { readiness } from '../../scripts/check-drawings-server.mjs';

const read = f => readFileSync(resolve(__dirname, '../../tools/mail-relay', f), 'utf8');
const SCRIPT = [read('Code-with-email.gs'), read('Mail.gs')];

let env;
const send = async (_url, { body }) => {
  const answer = await env.call(Object.fromEntries(body));
  return { json: async () => answer };
};
function signedIn(username, role, roles = []) {
  const { sandbox } = env;
  const sheet = sandbox.getOrCreate(sandbox.privateSs_(), 'DynamicUsers', ['username', 'password', 'role', 'roles']);
  sheet.appendRow([username, 'x', role, JSON.stringify(roles)]);
  const session = sandbox.issueSession_(username, role, 1);
  return serverLibrary(send, () => session);
}
const memory = () => {
  const map = new Map();
  return { get: async id => map.get(id), put: async r => { map.set(r.id, r); }, remove: async id => { map.delete(id); }, list: async () => [...map.values()] };
};

// A drawing a few hundred kilobytes long, like a real DXF.
const DXF = Array.from({ length: 20000 }, (_, i) => `0\nLINE\n10\n${i}.25\n20\n${i}.75\n`).join('');

describe('website and drawing server together', () => {
  beforeEach(() => { env = loadScripts([...SCRIPT, read('Drawings.gs')]); });

  it('takes a drawing from the CAD Engineer to a person at the station, intact', async () => {
    const cad = signedIn('cad', 'user', ['cadeng']);
    const floor = signedIn('op', 'user');
    const added = await cad.add(new File([DXF], 'frame.dxf'));
    await cad.update(added.id, {
      projects: ['100 Bus Project'], stations: ['W01-02'], models: [], notes: 'Weld first',
      measurements: [{ type: 'distance', page: 0, points: [{ x: 0, y: 0 }, { x: 13000, y: 0 }] }],
    });

    const task = { project: '100 Bus Project', busModel: '12m KDC', stationCode: 'W01-02' };
    const [found] = (await floor.list()).filter(r => matchesTask(r, task));
    expect(found).toMatchObject({ name: 'frame.dxf', notes: 'Weld first', size: DXF.length });
    expect(found.measurements[0].points[1].x).toBe(13000);
    expect(await (await floor.file(found)).text()).toBe(DXF);
    await expect(floor.remove(found.id)).rejects.toThrow(/CAD Engineer/);
  });

  it('sends drawings compressed', async () => {
    let sent = 0;
    const cad = signedIn('cad', 'cadeng');
    const measured = serverLibrary(async (url, options) => {
      sent = Math.max(sent, options.body.toString().length);
      return send(url, options);
    }, () => env.sandbox.issueSession_('cad', 'cadeng', 1));
    await measured.add(new File([DXF], 'big.dxf'));
    expect(sent).toBeLessThan(DXF.length / 3);
    expect(await cad.list()).toHaveLength(1);
  });

  it('moves drawings saved on a computer up to the server, with their assignment', async () => {
    const key = await newKey();
    const local = localLibrary(memory(), async () => key);
    const kept = await local.add(new File(['PLATE'], 'plate.dxf'));
    await local.update(kept.id, { projects: ['P'], stations: ['W01-01'], notes: 'n', measurements: [{ type: 'distance' }] });
    const server = signedIn('cad', 'cadeng');

    expect(await moveToServer(local, server)).toEqual({ moved: 1, failed: [] });
    expect(await local.list()).toEqual([]);
    const [there] = await server.list();
    expect(there).toMatchObject({ name: 'plate.dxf', projects: ['P'], stations: ['W01-01'], notes: 'n' });
    expect(there.measurements).toHaveLength(1);
  });

  it('keeps the local copy of anything that could not be moved', async () => {
    const key = await newKey();
    const local = localLibrary(memory(), async () => key);
    await local.add(new File(['PLATE'], 'plate.dxf'));
    const result = await moveToServer(local, signedIn('op', 'user'));
    expect(result.moved).toBe(0);
    expect(result.failed[0]).toMatch(/plate\.dxf: Only a CAD Engineer/);
    expect(await local.list()).toHaveLength(1);
  });

  it('does not overwrite a drawing that is already on the server', async () => {
    const key = await newKey();
    const local = localLibrary(memory(), async () => key);
    await local.add(new File(['OLD'], 'plate.dxf'));
    const server = signedIn('cad', 'cadeng');
    await server.add(new File(['NEW'], 'Plate.dxf'));
    const result = await moveToServer(local, server);
    expect(result.failed[0]).toMatch(/already on the server/);
    expect(await (await server.file((await server.list())[0])).text()).toBe('NEW');
  });
});

describe('readiness check', () => {
  const probe = () => env.call({ action: 'drawingList', session: 'check' });

  it('tells a script without the drawings file from one with it', async () => {
    env = loadScripts(SCRIPT);
    expect(readiness(await probe())).toBe('missing');
    env = loadScripts([...SCRIPT, read('Drawings.gs')]);
    expect(readiness(await probe())).toBe('ready');
    expect(readiness({ status: 'ok' })).toBe('unknown');
  });
});

describe('server library without a sign-in', () => {
  it('does not contact the server', async () => {
    let asked = false;
    const lib = serverLibrary(async () => { asked = true; }, () => null);
    await expect(lib.list()).rejects.toThrow(/sign in/);
    expect(asked).toBe(false);
  });
});

