// Who manages station drawings: the CAD Engineer, as a main or an added role.
// Everyone may view the drawings assigned to the station they are working at.
//
// This hides controls on screen. With server storage the server applies the
// same rule (tools/mail-relay/Drawings.gs).

export const CAD_ROLE = 'cadeng';

export const canManageDrawings = (role, roles = []) => role === CAD_ROLE || roles.includes(CAD_ROLE);

// Setting the scale of a PDF or image: supervisor or any higher rank, or CAD.
export const CALIBRATOR_ROLES = ['supervisor', 'manager', 'director', 'systemadmin', 'useradmin'];

export const canCalibrateDrawings = (role, roles = []) => CALIBRATOR_ROLES.includes(role) || canManageDrawings(role, roles);
