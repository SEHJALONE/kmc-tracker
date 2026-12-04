import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadScripts } from './gsHarness';

// Signatures, the signing PIN and Travel Card sign-offs. Runs the real Apps Script.
const CODE = readFileSync(resolve(__dirname, '../../tools/mail-relay/Code-with-email.gs'), 'utf8');
const MAIL = readFileSync(resolve(__dirname, '../../tools/mail-relay/Mail.gs'), 'utf8');
const ADMIN = { token: 'kmcisgood' };
const PW = 'Passw0rd-123';
const SIG = 'data:image/png;base64,' + 'iVBOR'.repeat(80);
const CARD = '11111111-2222-4333-8444-555555555555';

describe('signatures and sign-off', () => {
  let env, sup, sup2, op, op2;
  const login = async username => (await env.call({ action: 'login', username, password: PW })).session;
  const upload = (session, signature = SIG, currentPassword = PW) => env.call({ action: 'saveMySignature', session, signature, currentPassword });
  const setPin = (session, pin = '4821', currentPassword = PW) => env.call({ action: 'setMySignPin', session, pin, currentPassword });
  const signoff = async (session = sup) => env.call({ action: 'getCardSignoff', session, recordId: CARD });
  const review = (session, extra) => env.call({
    session,
    payload: JSON.stringify({ action: 'updateSubmission', recordId: CARD, reviewOnly: true, reviewer: 'Sue Super', approvalStatus: 'approved', reviewDate: '2026-11-28', ...extra }),
  });
  const file = (extra = {}) => env.call({
    payload: JSON.stringify({
      recordId: CARD, timestamp: '2026-11-28T08:00:00Z', busModel: '12m EVS', project: 'P', vin: 'KMC VIN 1', line: 'Trim Line',
      station: 'T01-01: X', stationCode: 'T01-01', operators: ['Op One'], submittedBy: 'Op One', approvalStatus: 'pending_review',
      activityStatuses: { A: 'complete' }, ...extra,
    }),
  });
  const status = () => {
    const [h, ...rows] = env.sheets.tracker.getSheetByName('submissions').rows;
    return rows[0][h.indexOf('approval_status')];
  };

  beforeEach(async () => {
    env = loadScripts([CODE, MAIL]);
    for (const u of [
      { username: 'sue', role: 'supervisor', fullName: 'Sue Super', email: 'sue@kmc.example' },
      { username: 'dan', role: 'director', fullName: 'Dan Director', email: 'dan@kmc.example' },
      { username: 'op.one', role: 'user', fullName: 'Op One', email: 'op1@kmc.example' },
      { username: 'op.two', role: 'user', fullName: 'Op Two', email: 'op2@kmc.example' },
    ]) expect((await env.call({ action: 'createDynamicUser', ...ADMIN, payload: JSON.stringify({ password: PW, ...u }) })).status).toBe('ok');
    [sup, sup2, op, op2] = [await login('sue'), await login('dan'), await login('op.one'), await login('op.two')];
  });

  it('lets supervisors and above upload a signature, nobody else', async () => {
    expect((await upload(op)).message).toBe('not-allowed');
    expect((await setPin(op)).message).toBe('not-allowed');
    expect((await upload(sup)).signature).toBe(SIG);
    expect((await upload(sup2)).status).toBe('ok');
    expect((await upload('forged.x')).message).toBe('unauthorized');
  });

  it('needs the account password and a picture, and a signature before a PIN', async () => {
    expect((await setPin(sup)).message).toBe('no-signature');
    expect((await upload(sup, SIG, 'wrong')).message).toBe('wrong-password');
    expect((await upload(sup, 'data:application/pdf;base64,AAAA')).message).toBe('bad-signature');
    expect((await upload(sup, 'data:image/png;base64,' + 'A'.repeat(46000))).message).toBe('bad-signature');
    await upload(sup);
    expect((await setPin(sup, '4821', 'wrong')).message).toBe('wrong-password');
    for (const bad of ['12', '12345', 'abcd']) expect((await setPin(sup, bad)).message).toBe('bad-pin');
    expect((await setPin(sup)).hasPin).toBe(true);
  });

  it('stores the PIN hashed, in the private sheet, and never hands it out', async () => {
    await upload(sup);
    await setPin(sup);
    const [headers, ...rows] = env.sheets.priv.getSheetByName('DynamicUsers').rows;
    const stored = String(rows.find(r => r[0] === 'sue')[headers.indexOf('pin_hash')]);
    expect(stored).toMatch(/^[0-9a-f-]{36}\$.{40,}$/);
    expect(stored.split('$')[1]).not.toContain('4821');
    const replies = [
      await env.call({ action: 'getMySignature', session: sup }),
      await env.call({ action: 'getMyProfile', session: sup }),
      await env.call({ action: 'listDynamicUsers', ...ADMIN }),
    ];
    expect(JSON.stringify(replies)).not.toContain(stored);
    expect(JSON.stringify(replies[2])).not.toContain('data:image');
  });

  it('removing the signature removes the PIN too', async () => {
    await upload(sup);
    await setPin(sup);
    expect(await upload(sup, '')).toMatchObject({ status: 'ok', signature: '', hasPin: false });
  });

  it('shows who filled a card, with the email, to its filer and to reviewers only', async () => {
    await file();
    expect((await signoff(op)).signoff).toEqual({ filledBy: { name: 'Op One', email: 'op1@kmc.example' }, approvedBy: null });
    expect((await signoff(sup)).status).toBe('ok');
    expect((await signoff(op2)).message).toBe('not-your-card');
    expect((await signoff('forged.x')).message).toBe('unauthorized');
  });

  it('approves without a signature when no PIN is entered', async () => {
    await file();
    expect(await review(sup)).toMatchObject({ status: 'ok', signed: false });
    expect((await signoff()).signoff.approvedBy).toMatchObject({ name: 'Sue Super', email: 'sue@kmc.example', signature: '' });
  });

  it('a wrong PIN changes nothing; the right PIN approves and signs', async () => {
    await file();
    await upload(sup);
    await setPin(sup);
    expect((await review(sup, { signPin: '0000' })).message).toBe('wrong-pin');
    expect(status()).toBe('pending_review');
    expect((await signoff()).signoff.approvedBy).toBeNull();
    expect(await review(sup, { signPin: '4821' })).toMatchObject({ status: 'ok', signed: true });
    expect(status()).toBe('approved');
    expect((await signoff(op)).signoff.approvedBy).toMatchObject({ name: 'Sue Super', signature: SIG });
    // Nothing about the signature or the emails is written to the public sheet.
    const publicSheets = JSON.stringify([...env.sheets.tracker.sheets.values()].map(s => s.rows));
    expect(publicSheets).not.toContain('data:image');
    expect(publicSheets).not.toContain('@kmc.example');
  });

  it('a signature cannot be requested without one set up, or by the card filer', async () => {
    await file();
    expect((await review(sup, { signPin: '4821' })).message).toBe('no-signature-pin');
    expect((await review(op, { signPin: '4821' })).message).toBe('sign-needs-approval');
    expect(status()).toBe('pending_review');
  });

  it('only the approver can add a signature later, with their own PIN', async () => {
    await file();
    for (const s of [sup, sup2]) { await upload(s); await setPin(s, s === sup ? '4821' : '9999'); }
    const sign = (session, pin) => env.call({ action: 'signCard', session, recordId: CARD, pin });
    expect((await sign(sup, '4821')).message).toBe('sign-needs-approval');
    await review(sup);
    expect((await sign(sup2, '9999')).message).toBe('not-the-approver');
    expect((await sign(op, '4821')).message).toBe('not-allowed');
    expect((await sign(sup, '9999')).message).toBe('wrong-pin');
    expect((await sign(sup, '4821')).signoff.approvedBy.signature).toBe(SIG);
  });

  it('a card filed already approved can be signed by the reviewer named on it', async () => {
    await file({ submittedBy: 'Sue Super', reviewer: 'Sue Super', approvalStatus: 'approved' });
    await upload(sup);
    await setPin(sup);
    expect((await signoff()).signoff.approvedBy).toMatchObject({ name: 'Sue Super', username: 'sue', signature: '' });
    expect((await env.call({ action: 'signCard', session: sup, recordId: CARD, pin: '4821' })).signoff.approvedBy.signature).toBe(SIG);
  });

  it('drops the signature when the card is sent back or corrected', async () => {
    await file();
    await upload(sup);
    await setPin(sup);
    await review(sup, { signPin: '4821' });
    await env.call({ session: sup2, payload: JSON.stringify({ action: 'updateSubmission', recordId: CARD, _fullEdit: true, vin: 'KMC VIN 2', stationCode: 'T01-01', operators: ['Op One'], activityStatuses: { A: 'complete' } }) });
    expect((await signoff()).signoff.approvedBy).toMatchObject({ name: 'Sue Super', signature: '' });
    await review(sup, { signPin: '4821' });
    await review(sup, { approvalStatus: 'rejected' });
    expect((await signoff()).signoff.approvedBy).toBeNull();
    expect(env.sheets.priv.getSheetByName('card_signoffs').rows).toHaveLength(1);
  });

  it('pauses after five wrong PINs and blocks the PIN after fifteen', async () => {
    await file();
    await upload(sup);
    await setPin(sup);
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 5; i++) expect((await review(sup, { signPin: '0000' })).message).toBe('wrong-pin');
      if (round < 2) {
        expect((await review(sup, { signPin: '4821' })).message).toBe('pin-locked');
        env.cache.delete('pinfail_sue');      // the 10-minute pause passes
      }
    }
    env.cache.delete('pinfail_sue');
    expect((await review(sup, { signPin: '4821' })).message).toBe('pin-blocked');
    expect((await env.call({ action: 'getMySignature', session: sup })).pinBlocked).toBe(true);
    await setPin(sup, '1357');
    expect((await review(sup, { signPin: '1357' })).signed).toBe(true);
  });
});
