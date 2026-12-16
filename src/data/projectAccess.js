// Who works on what: buses, other projects (chargers, cabinets and the like
// tracked unit by unit), or both. Set per account in User Management with two
// extra roles:
//   otherprojects  also works on other projects
//   projectsonly   works on other projects only: no bus work, no Bus Tracker
// Admins have both. Everyone else works on buses only, as before.
import { isUnitCardProject } from './projectUnits.js';

export const OTHER_PROJECTS_ROLE = 'otherprojects';
export const PROJECTS_ONLY_ROLE = 'projectsonly';
const ADMINS = ['systemadmin', 'useradmin'];

export function workAccess(role, roles = []) {
  const extra = Array.isArray(roles) ? roles : [];
  if (ADMINS.includes(role)) return { buses: true, projects: true, projectsOnly: false };
  const projectsOnly = extra.includes(PROJECTS_ONLY_ROLE);
  const projects = projectsOnly || extra.includes(OTHER_PROJECTS_ROLE);
  return { buses: !projectsOnly, projects, projectsOnly };
}

// The cards a reviewer looks at: bus cards for bus work, project unit cards
// for other-projects work.
export function cardInWorkScope(card, access) {
  const unit = isUnitCardProject(card?.project);
  return unit ? access.projects : access.buses;
}
