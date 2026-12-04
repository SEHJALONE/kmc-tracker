// Which tracker tabs the website server hands out, and to whom. A tab that is
// not listed here is never served.
export const CARD_TABS = ['submissions', 'activities', 'resources', 'operators', 'overruns', 'overrun_causes'];
export const SIGNED_TABS = [...CARD_TABS, 'Catalog', 'Travel Card Data', 'handovers', 'ncrs', 'bus_sightings', 'projects', 'station_consumables'];
export const COST_TABS = ['machines', 'machine_rates', 'staff_rates', 'energy_rates'];

export const isListed = tab => SIGNED_TABS.includes(tab) || COST_TABS.includes(tab);

// Cost figures: system admins, Cost Estimation access, and the scoreboard
// account (its cost figures need them).
const seesCosts = u => u.role === 'systemadmin' || u.role === 'cee' || (u.roles || []).includes('cee') || u.landing === 'scoreboard';

export function canRead(user, tab) {
  if (!user || !isListed(tab)) return false;
  return COST_TABS.includes(tab) ? seesCosts(user) : true;
}
