// Are the sheet and the report refused to someone who is not signed in?
// Only reads; writes nothing.   node scripts/check-closed.mjs
const SHEET = 'https://docs.google.com/spreadsheets/d/1npt7Tf2yFVZxb93wsFxj3SGLuTLFMVc2GQBTdaMw_es/gviz/tq?tqx=out:csv&headers=1&sheet=submissions';
const SITE = 'https://kmc-tracker.vercel.app';

async function check(name, url, refused) {
  try {
    const res = await fetch(url);
    const text = (await res.text()).slice(0, 300).trimStart();
    const verdict = refused(res.status, text) ? 'refused' : res.status === 200 ? 'STILL OPEN' : `unclear (answered ${res.status})`;
    console.log(`${verdict.padEnd(10)}  ${name}`);
    return verdict === 'refused';
  } catch (err) {
    console.log(`unclear     ${name} (could not connect: ${err.cause?.code || err.message})`);
    return false;
  }
}

const results = [
  await check('the sheet, read by link', SHEET, (status, text) => status === 401 || status === 403 || text.startsWith('<')),
  await check('/api/sheet without a sign-in', `${SITE}/api/sheet?tab=submissions`, status => status === 401),
  await check('/api/build-report without the key', `${SITE}/api/build-report?part=workbook`, status => status === 401),
];
const pass = results.every(Boolean);
console.log(pass ? '\nPASS: all three are refused.' : '\nFAIL: not all three are refused.');
process.exitCode = pass ? 0 : 1;
