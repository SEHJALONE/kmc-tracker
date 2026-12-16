// Every role in one list. A person may hold several. An account stores one main
// `role` and the rest in `roles`; this file turns the ticks into those two.
export const ROLES = [
  { value: 'user', label: 'General User', color: '#10b981', desc: 'Travel cards for their own stations' },
  { value: 'supervisor', label: 'Supervisor', color: '#f59e0b', desc: 'Reviews travel cards for assigned stations' },
  { value: 'director', label: 'Director', color: '#0ea5e9', desc: 'Reviews across all lines, sees all of Maintenance' },
  { value: 'useradmin', label: 'User Admin', color: '#a855f7', desc: 'Manages users, no system settings' },
  { value: 'maintsup', label: 'Maintenance Engineer', color: '#15803d', desc: 'Runs maintenance: all five tabs. No Travel Card unless another level is ticked' },
  { value: 'mainttech', label: 'Maintenance Technician', color: '#0e7490', desc: 'General user level, plus Work Order Execution' },
  { value: 'prodmgmt', label: 'Production Management', color: '#7a1417', desc: 'DPN Scoreboard, Shop Floor and Card Activity on every line. Completes cards, does not approve them' },
  { value: 'cee', label: 'Cost Estimations Engineer', color: '#0f766e', desc: 'Machines, rates and cost report' },
  { value: 'cadeng', label: 'CAD Engineer', color: '#0369a1', desc: 'Uploads and calibrates station drawings' },
  { value: 'typeapproval', label: 'Type Approvals', color: '#4338ca', desc: 'Uploads the VIN register' },
  { value: 'otherlines', label: 'Work on other lines', color: '#b45309', desc: "May pick another line's job orders" },
  { value: 'otherprojects', label: 'Other Projects', color: '#0f766e', desc: 'Also works on chargers, cabinets and other projects. With Supervisor or Manager: approves those cards' },
  { value: 'projectsonly', label: 'Other Projects only', color: '#334155', desc: 'Works on other projects only: no bus work and no Bus Tracker unless this is unticked' },
];

// The access levels: ticking one replaces another. Highest first.
// systemadmin and manager are not offered, but an account that has one keeps it.
const LEVELS = ['systemadmin', 'useradmin', 'director', 'manager', 'supervisor', 'user'];
const OWN_MAIN = ['maintsup', 'prodmgmt', 'cee', 'cadeng'];   // can be the main role without a level

export const roleLabel = value => ROLES.find(r => r.value === value)?.label
  || { systemadmin: 'System Admin', manager: 'Manager' }[value] || value;

export const heldRoles = user => [...new Set([user.role || 'user', ...(user.roles || [])])];

export function toggleRole(held, value) {
  if (held.includes(value)) return held.filter(r => r !== value);
  return [...(LEVELS.includes(value) ? held.filter(r => !LEVELS.includes(r)) : held), value];
}

export function splitRoles(held) {
  const role = LEVELS.find(r => held.includes(r)) || OWN_MAIN.find(r => held.includes(r)) || 'user';
  return { role, roles: held.filter(r => r !== role && !LEVELS.includes(r)) };
}

// A general user needs a station, except a technician, who works wherever the
// job is, and Production Management, who look after every line.
export const needsStation = held => splitRoles(held).role === 'user' && !held.includes('mainttech') && !held.includes('prodmgmt');

// A Maintenance Engineer or Production Management with no other level does not file Travel Cards.
export const usesTravelCard = role => role !== 'maintsup' && role !== 'prodmgmt';

// The levels that approve Travel Cards (the server's CARD_REVIEW_ROLES).
export const CARD_REVIEW_LEVELS = ['supervisor', 'manager', 'director', 'systemadmin', 'useradmin'];
export const canReviewCards = role => CARD_REVIEW_LEVELS.includes(role);

// Production Management: as the main role or ticked on top of another.
export const isProdMgmt = (role, roles = []) => role === 'prodmgmt' || (roles || []).includes('prodmgmt');

// The division picked on an access request suggests the roles to tick.
export function rolesForDivisions(units = []) {
  if (units.includes('Production Management')) return ['prodmgmt'];
  if (units.includes('Maintenance')) return ['user', 'mainttech'];
  return ['user'];
}
