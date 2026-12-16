// People's names shown with capital letters everywhere: "amani kigozi" and
// "AMANI KIGOZI" read "Amani Kigozi". Words already in mixed case ("McDonald") are
// left as typed, and so are mock and test accounts. The server applies the
// same rule when an account is created or renamed (properName_ in
// tools/mail-relay/Code-with-email.gs).

const MOCK_RE = /\b(test|tester|demo|mock|dummy|sample|example)\b/i;

export const isMockName = (name = '', username = '') => MOCK_RE.test(String(name || '')) || MOCK_RE.test(String(username || ''));

const capWord = w => {
  if (!/[a-z]/i.test(w)) return w;
  const lower = w === w.toLowerCase();
  const upper = w === w.toUpperCase() && /[A-Z].*[A-Z]/.test(w);
  if (!lower && !upper) return w;
  return w.toLowerCase().replace(/(^|[-'.])([a-z])/g, (m, a, b) => a + b.toUpperCase());
};

export function properName(name, username = '') {
  if (name == null) return name;
  const raw = String(name);
  if (!raw.trim() || isMockName(raw, username)) return raw;
  return raw.replace(/\s+/g, ' ').trim().split(' ').map(capWord).join(' ');
}
