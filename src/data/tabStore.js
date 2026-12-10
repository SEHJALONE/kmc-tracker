// Every browser tab is its own sign-in. Who is signed in (session, username,
// role, stations, name) used to sit in localStorage, which all tabs share: a
// second account signed in on another tab took over the first tab too, with
// its running activities. These keys now live in the tab's own sessionStorage.
//
// localStorage keeps a copy of the last sign-in, used only when a new tab opens
// (and only when that sign-in was "Keep me signed in"), so a new tab still
// starts signed in. After that each tab goes its own way.
//
// The rest of the app keeps calling localStorage as before: this installs once,
// first thing in main.jsx, and redirects only the account keys.

export const ACCOUNT_KEYS = [
  'kmc_session', 'kmc_auth', 'kmc_username', 'kmc_role', 'kmc_roles',
  'kmc_assigned_station', 'kmc_assigned_stations', 'kmc_assigned_lines', 'kmc_can_access_tracker',
  'kmc_landing', 'kmc_ncr_domain',
];
const isAccountKey = k => ACCOUNT_KEYS.includes(k) || /^kmc_user_/.test(String(k));
const READY = 'kmc_tab_ready';

export function installTabStore(ls, ss) {
  if (!ls || !ss) return false;
  const proto = Object.getPrototypeOf(ls);
  if (proto.__kmcTabStore) return false;
  const real = { get: proto.getItem, set: proto.setItem, remove: proto.removeItem, key: proto.key };

  // A new tab starts as the last remembered sign-in, if there is one.
  try {
    if (!real.get.call(ss, READY)) {
      if (real.get.call(ls, 'kmc_session')) {
        for (let i = 0; i < ls.length; i++) {
          const k = real.key.call(ls, i);
          if (isAccountKey(k)) real.set.call(ss, k, real.get.call(ls, k));
        }
      }
      real.set.call(ss, READY, '1');
    }
  } catch { /* storage blocked: nothing to share anyway */ }

  proto.getItem = function (k) {
    return this === ls && isAccountKey(k) ? real.get.call(ss, k) : real.get.call(this, k);
  };
  proto.setItem = function (k, v) {
    if (this === ls && isAccountKey(k)) { real.set.call(ss, k, v); try { real.set.call(ls, k, v); } catch { /* copy only */ } return; }
    return real.set.call(this, k, v);
  };
  proto.removeItem = function (k) {
    if (this === ls && isAccountKey(k)) { real.remove.call(ss, k); real.remove.call(ls, k); return; }
    return real.remove.call(this, k);
  };
  proto.__kmcTabStore = true;
  return true;
}

if (typeof window !== 'undefined') {
  try { installTabStore(window.localStorage, window.sessionStorage); } catch { /* no storage */ }
}
