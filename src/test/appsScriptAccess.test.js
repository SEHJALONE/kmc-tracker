// Who is asking, and who may save. The website server asks the script who a
// session belongs to before it hands out any data.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadScripts } from './gsHarness';

const SOURCE = readFileSync(resolve(__dirname, '../../tools/mail-relay/Code-with-email.gs'), 'utf8');
const ADMIN = { token: 'kmcisgood' };

async function signedIn(env, username, role, extra = {}) {
  await env.call({ action: 'createDynamicUser', ...ADMIN, payload: JSON.stringify({ username, role, fullName: username, password: 'Passw0rd-123', ...extra }) });
  return (await env.call({ action: 'login', username, password: 'Passw0rd-123' })).session;
}

describe('asking who a session belongs to', () => {
  let env, op;
  beforeEach(async () => {
    env = loadScripts([SOURCE]);
    op = await signedIn(env, 'a.op', 'user');
  });

  it('says who a session belongs to', async () => {
    expect(await env.call({ action: 'checkSession', session: op }))
      .toEqual({ status: 'ok', user: { username: 'a.op', role: 'user', roles: [], landing: null } });
  });

  it('refuses a missing, forged or deleted-account session', async () => {
    for (const session of ['', 'forged.x']) {
      expect((await env.call({ action: 'checkSession', session })).message).toBe('unauthorized');
    }
    await env.call({ action: 'deleteDynamicUser', ...ADMIN, username: 'a.op' });
    expect((await env.call({ action: 'checkSession', session: op })).message).toBe('unauthorized');
  });
});
