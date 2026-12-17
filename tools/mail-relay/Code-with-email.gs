const TRACKER_SHEET_ID = "1npt7Tf2yFVZxb93wsFxj3SGLuTLFMVc2GQBTdaMw_es";
const TRACKER_TAB_NAME = "Travel Card Data";

// ── Authentication ────────────────────────────────────────────────────────────
// Admin actions (catalog, users, access requests) require a signed SESSION issued
// by login_ to an account whose role is in ADMIN_ROLES — the browser never holds
// a shared secret any more. One-time switch-over steps are in this document
// under "Sign-in hardening".
const ADMIN_ROLES = ["systemadmin", "useradmin"];
// The old shared token, kept ONLY so the currently-deployed site keeps working
// until the new site is live. Run disableLegacyToken() once after that.
const LEGACY_ADMIN_TOKEN = "kmcisgood";

// Every saveCatalog snapshots the outgoing (about-to-be-overwritten) catalog
// into this tab first, so a bad write is always recoverable without relying
// on Sheets' Version History. Snapshots are pruned to the most recent N.
const CATALOG_BACKUP_TAB = "Catalog_Backups";
const CATALOG_BACKUP_MAX = 20;

// ── Access Requests / Dynamic Users — PRIVATE spreadsheet ────────────────────
// These carry plaintext applicant/user passwords, so they live in a SEPARATE
// spreadsheet that is NOT shared "anyone with the link" (unlike the main
// tracker sheet). Apps Script can read/write it regardless of its own sharing
// settings because the script runs under the deploying account's authority.
// Create a new blank Google Sheet, leave its sharing at the default
// (owner-only), and paste its ID here.
const PRIVATE_SHEET_ID = "1TS2xV3kDIOlQ9W1-j-P9DExvt5lNZhLX6xeeuLX9BNA";

const ACCESS_REQUESTS_TAB = "AccessRequests";
const ACCESS_REQUESTS_HEADERS = [
  "id", "full_name", "email", "username", "department", "production_lines",
  "position", "password", "reason", "status", "submitted_at",
  "assigned_username", "assigned_role", "processed_at",
  // Applicant's own station picks (optional, JSON array of codes) — the
  // admin's Access Requests screen preselects these on open, and can still
  // add/remove before approving. Appended at the end, existing rows unaffected.
  "preferred_stations",
  // Applicant flagged interest in CEE (Cost Estimations Engineer) access —
  // a supplementary role granted independent of the primary role, same as
  // "preferred_stations" this is a hint the admin can act on or ignore.
  "cee_interest",
  // Applicant asked for Type Approvals (VIN register) access — another
  // supplementary role hint, written by name so older sheets gain the column.
  "type_approval_interest",
];

const DYNAMIC_USERS_TAB = "DynamicUsers";
const DYNAMIC_USERS_HEADERS = [
  "username", "password", "role", "domain", "landing", "full_name", "email",
  "department", "production_line", "production_lines", "position", "created_at",
  "assigned_station", "assigned_line", "assigned_lines", "assigned_stations",
  "can_access_tracker",
  // "roles" (plural) is a SUPPLEMENTARY list layered on top of "role" (the
  // primary/legacy field every existing role check still uses) — lets one
  // person hold more than one role, e.g. a supervisor who's also a Cost
  // Estimations Engineer, without touching any existing role === 'x' check
  // elsewhere in the app. Appended at the end so column positions for every
  // existing field stay unchanged for already-live user rows.
  "roles",
];

function privateSs_() {
  return SpreadsheetApp.openById(PRIVATE_SHEET_ID);
}

function doPost(e) {
  try {
    // ── Login (public — the password itself is the credential) ────────────────
    if (e && e.parameter && e.parameter.action === "login") {
      return login_(e.parameter.username, e.parameter.password, e.parameter.remember === "1");
    }
    // The website server asks who a session belongs to before it hands out data.
    if (e && e.parameter && e.parameter.action === "checkSession") return checkSession_(e.parameter);
    // Forgot password (public: the emailed code is the proof).
    if (e && e.parameter && e.parameter.action === "requestPasswordReset") return requestPasswordReset_(e.parameter);
    if (e && e.parameter && e.parameter.action === "resetPassword")        return resetPassword_(e.parameter);
    if (e && e.parameter && e.parameter.action === "submitPasswordHelp")   return submitPasswordHelp_(e.parameter);

    // ── Email (functions live in the separate Mail file — tools/mail-relay/Mail.gs) ──
    if (e && e.parameter && e.parameter.action === "sendReportEmail") return sendReportEmail_(e.parameter);
    // Daily/weekly report schedules saved from the site's email boxes (Mail.gs).
    // Nightly off-Google backup (SEHJALONE/kmc-data-backup) reads what this
    // script keeps outside the sheets. Needs the backup key, nothing else.
    if (e && e.parameter && e.parameter.action === "exportBackup") return exportBackup_(e.parameter);
    if (e && e.parameter && e.parameter.action === "saveReportSchedule")   return saveReportSchedule_(e.parameter);
    if (e && e.parameter && e.parameter.action === "listReportSchedules")  return listReportSchedules_(e.parameter);
    if (e && e.parameter && e.parameter.action === "cancelReportSchedule") return cancelReportSchedule_(e.parameter);
    if (e && e.parameter && e.parameter.action === "notifyApproved")  return notifyApproved_(e.parameter);
    // Approval request to the supervisors/managers who can review a Travel Card
    // that needs approval (no reports attached). Admin alerts for new access requests and the "access granted"
    // email are sent by submitAccessRequest_/updateAccessRequest_ themselves.
    if (e && e.parameter && e.parameter.action === "notifyCardSubmitted") return notifyCardSubmitted_(e.parameter);

    // ── Start/End Travel Card tasks (signed-in; see "Open tasks" below) ─────────
    // Station drawings (signed-in; see Drawings.gs).
    if (e && e.parameter && /^drawing[A-Z]/.test(String(e.parameter.action || ""))) return drawingsApi_(e.parameter);
    // Maintenance requests, work orders and machines (signed-in; see Maintenance.gs).
    if (e && e.parameter && /^maint[A-Z]/.test(String(e.parameter.action || ""))) return maintenanceApi_(e.parameter);
    // Staff list (Staff file): names for cards, account links, spelling fixes.
    if (e && e.parameter && /^staff[A-Z]/.test(String(e.parameter.action || ""))) return staffApi_(e.parameter);
    if (e && e.parameter && e.parameter.action === "saveTravelTask")  return saveTravelTask_(e.parameter);
    if (e && e.parameter && e.parameter.action === "listTravelTasks") return listTravelTasks_(e.parameter);
    // Supervisors watching their shops' open tasks (see listShopTasks_).
    if (e && e.parameter && e.parameter.action === "listShopTasks")   return listShopTasks_(e.parameter);

    // ── My account (signed-in; each person reads and edits only their own row) ──
    if (e && e.parameter && e.parameter.action === "getMyProfile")    return getMyProfile_(e.parameter);
    if (e && e.parameter && e.parameter.action === "updateMyProfile") return updateMyProfile_(e.parameter);
    // ── Signatures and Travel Card sign-offs (see "Signatures" below) ──────────
    // Plain form fields, no payload, so an older deployment rejects them harmlessly.
    if (e && e.parameter && e.parameter.action === "getMySignature")  return getMySignature_(e.parameter);
    if (e && e.parameter && e.parameter.action === "saveMySignature") return saveMySignature_(e.parameter);
    if (e && e.parameter && e.parameter.action === "setMySignPin")    return setMySignPin_(e.parameter);
    if (e && e.parameter && e.parameter.action === "getCardSignoff")  return getCardSignoff_(e.parameter);
    if (e && e.parameter && e.parameter.action === "signCard")        return signCard_(e.parameter);
    // Asking for more access (extra stations, another module), and the administrators' answer.
    if (e && e.parameter && e.parameter.action === "requestMoreAccess")          return requestMoreAccess_(e.parameter);
    if (e && e.parameter && e.parameter.action === "listAccessChangeRequests")   return listAccessChangeRequests_(e.parameter);
    if (e && e.parameter && e.parameter.action === "resolveAccessChangeRequest") return resolveAccessChangeRequest_(e.parameter);

    // ── VIN register (Type Approvals) and Machine Shop job orders ───────────────
    if (e && e.parameter && e.parameter.action === "uploadProjectVins")  return uploadProjectVins_(e.parameter);
    if (e && e.parameter && e.parameter.action === "listJobData")        return listJobData_(e.parameter);
    if (e && e.parameter && e.parameter.action === "jobReport")          return jobReport_(e.parameter);
    if (e && e.parameter && e.parameter.action === "saveJobOrder")       return saveJobOrder_(e.parameter);
    if (e && e.parameter && e.parameter.action === "assignJobMachines")  return assignJobMachines_(e.parameter);
    if (e && e.parameter && e.parameter.action === "saveCutList")        return saveCutList_(e.parameter);
    if (e && e.parameter && e.parameter.action === "saveJoMaterials")    return saveJoMaterials_(e.parameter);
    // Supervisors: delete a job order (with a reason) and comment on one.
    if (e && e.parameter && e.parameter.action === "deleteJobOrder")     return deleteJobOrder_(e.parameter);
    if (e && e.parameter && e.parameter.action === "commentJobOrder")    return commentJobOrder_(e.parameter);
    // Supervisors: approve a finished job order, or send it back.
    if (e && e.parameter && e.parameter.action === "reviewJobOrder")     return reviewJobOrder_(e.parameter);
    // Drawings on a job order: supervisors attach and remove, anyone signed in opens.
    if (e && e.parameter && e.parameter.action === "jobOrderUpload")     return jobOrderUpload_(e.parameter);
    if (e && e.parameter && e.parameter.action === "jobOrderFile")       return jobOrderFile_(e.parameter);
    if (e && e.parameter && e.parameter.action === "jobOrderRemoveFile") return jobOrderRemoveFile_(e.parameter);
    if (e && e.parameter && e.parameter.action === "jobOrderFileAccess") return jobOrderFileAccess_(e.parameter);
    // Other (non-bus) projects: the register of project IDs.
    if (e && e.parameter && e.parameter.action === "saveOtherProjects")  return saveOtherProjects_(e.parameter);

    // ── Access requests ─────────────────────────────────────────────────────────
    if (e && e.parameter && e.parameter.action === "submitAccessRequest") {
      return submitAccessRequest_(e.parameter.payload);
    }
    if (e && e.parameter && e.parameter.action === "listAccessRequests") {
      if (!isAdminRequest_(e.parameter)) return response({ status: "error", message: "unauthorized" });
      return listAccessRequests_();
    }
    if (e && e.parameter && e.parameter.action === "updateAccessRequest") {
      if (!isAdminRequest_(e.parameter)) return response({ status: "error", message: "unauthorized" });
      return updateAccessRequest_(e.parameter.payload);
    }
    if (e && e.parameter && e.parameter.action === "deleteAccessRequest") {
      if (!isAdminRequest_(e.parameter)) return response({ status: "error", message: "unauthorized" });
      return deleteAccessRequest_(e.parameter.id);
    }

    // ── Dynamic users ────────────────────────────────────────────────────────────
    if (e && e.parameter && e.parameter.action === "listDynamicUsers") {
      if (!isAdminRequest_(e.parameter)) return response({ status: "error", message: "unauthorized" });
      return listDynamicUsers_();
    }
    if (e && e.parameter && e.parameter.action === "createDynamicUser") {
      if (!isAdminRequest_(e.parameter)) return response({ status: "error", message: "unauthorized" });
      return createDynamicUser_(e.parameter.payload);
    }
    if (e && e.parameter && e.parameter.action === "updateDynamicUser") {
      if (!isAdminRequest_(e.parameter)) return response({ status: "error", message: "unauthorized" });
      return updateDynamicUser_(e.parameter.payload, verifySession_(e.parameter.session));
    }
    if (e && e.parameter && e.parameter.action === "deleteDynamicUser") {
      if (!isAdminRequest_(e.parameter)) return response({ status: "error", message: "unauthorized" });
      return deleteDynamicUser_(e.parameter.username);
    }

    // ── Catalog save branch (admin only) ──────────────────────────────────────
    if (e && e.parameter && e.parameter.action === "saveCatalog") {
      if (!isAdminRequest_(e.parameter)) {
        return response({ status: "error", message: "unauthorized" });
      }
      return saveCatalog_(e.parameter.payload);
    }

    // ── Catalog backup admin: list / restore ──────────────────────────────────
    if (e && e.parameter && e.parameter.action === "listCatalogBackups") {
      if (!isAdminRequest_(e.parameter)) {
        return response({ status: "error", message: "unauthorized" });
      }
      return listCatalogBackups_();
    }
    if (e && e.parameter && e.parameter.action === "restoreCatalogBackup") {
      if (!isAdminRequest_(e.parameter)) {
        return response({ status: "error", message: "unauthorized" });
      }
      return restoreCatalogBackup_(e.parameter.backupId);
    }

    // ── NCR Register (src/hooks/useNCRData.js sends action as a top-level
    // form param, same style as catalog/access actions) ───────────────────────
    if (e && e.parameter && (e.parameter.action === "saveNCR" || e.parameter.action === "updateNCR")) {
      const ncr = parsedOrEmpty_(e.parameter.payload);
      return saveGate_(e.parameter.action, e.parameter.session || ncr.session, ncr.ncrId, e.parameter.client)
        || (e.parameter.action === "saveNCR" ? saveNCR_(e.parameter.payload) : updateNCR_(e.parameter.payload));
    }

    // ── Station consumables (src/hooks/useStationConsumables.js) — plain form
    // params, no payload, so an older deployment rejects them harmlessly ────
    if (e && e.parameter && (e.parameter.action === "addStationConsumable" || e.parameter.action === "deleteStationConsumable")) {
      return saveGate_(e.parameter.action, e.parameter.session, e.parameter.code, e.parameter.client)
        || (e.parameter.action === "addStationConsumable" ? addStationConsumable_(e.parameter) : deleteStationConsumable_(e.parameter));
    }

    // Every other write (MOC, Handover, and future modules) sends its action
    // *inside* the payload JSON rather than as a top-level form param — parse
    // once and route on it before assuming this is a travel-card submission.
    const data = JSON.parse(e.parameter.payload);

    // The sign-in travels beside the payload (or inside it) and is never filed.
    const session = e.parameter.session || (data && data.session);
    const writer = data && payloadWriter_(data.action);
    if (writer) {
      delete data.session;
      return saveGate_(data.action, session, data.id || data.recordId, e.parameter.client) || writer(data);
    }

    // ── Submission edits — both a general user editing their own pending
    // card (requireStillPending + _fullEdit, rewrites activities/resources/
    // operators too) and a supervisor's review decision (reviewOnly, just
    // patches reviewer/approvalStatus/reviewDate/reviewComments) go through
    // the same action. See updateSubmission_ below.
    if (data && data.action === "updateSubmission") {
      return updateSubmission_(data, verifySession_(session));
    }

    // Only a real Travel Card may reach the writer below. Anything else (an
    // action this script does not know, such as an email action sent to an
    // older deployment, or an empty body) is refused. It used to be filed as a
    // blank Travel Card row, which polluted the submissions tab.
    if (!data || typeof data !== "object" || data.action) {
      return response({ status: "error", message: "unknown-action" });
    }
    if (!data.stationCode && !data.vin) {
      return response({ status: "error", message: "empty-submission" });
    }

    // ── Travel-card submission (existing, default) ────────────────────────────
    delete data.session;
    const refused = saveGate_("card", session, cardRecordId_(data.recordId), e.parameter.client);
    if (refused) return refused;
    const ss        = SpreadsheetApp.openById(TRACKER_SHEET_ID);
    const trackerSs = SpreadsheetApp.openById(TRACKER_SHEET_ID);
    ensureLegacyRepair_(); // one-time: label/move columns older versions left unlabelled
    // The site makes the record id (so a card can be reopened for editing the
    // moment it is filed). A resend of a card already on file is not filed twice:
    // checked and written under one lock, as a resend can arrive mid-write.
    const lock = LockService.getScriptLock(); lock.waitLock(30000);
    try {
      const clientId = cardRecordId_(data.recordId);
      if (clientId && submissionExists_(ss, clientId)) return response({ status: "ok", id: clientId, duplicate: true });
      const id       = clientId || Utilities.getUuid();

      writeSubmission(ss, data, id);
      writeActivities(ss, data, id);
      writeResources(ss, data, id);
      if (downtimeOf_(data).has) {
        writeOverrun(ss, data, id);
        writeOverrunCauses(ss, data, id);
      }
      writeOperators(ss, data, id);
      // A project unit card (charger, cabinet...) is not a bus: it has no place
      // in the bus project list or the bus tracker log.
      if (!isUnitCard_(data)) {
        writeProjects(ss, data);
        writeTrackerLog(trackerSs, data, id);
      }

      return response({ status: "ok", id });
    } finally {
      SpreadsheetApp.flush();   // the next holder of the lock must see these rows
      lock.releaseLock();
    }
  } catch (err) {
    return response({ status: "error", message: err.message });
  }
}

function doGet(e) {
  // The "Stop receiving this report" link in the daily report email (Mail.gs).
  if (e && e.parameter && e.parameter.action === "stopReport") return stopScheduledReport_(e.parameter);
  return response({ status: "ok", message: "KMC Travel Card endpoint is live." });
}

// ── Catalog: store JSON across chunked rows (50k char/cell limit) ────────────
function saveCatalog_(payload) {
  try { JSON.parse(payload); }
  catch (err) { return response({ status: "error", message: "bad-json" }); }

  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  let sh = ss.getSheetByName("Catalog");
  if (!sh) sh = ss.insertSheet("Catalog");

  backupCatalog_(ss, sh); // snapshot whatever is there NOW before it's overwritten

  sh.clear();
  sh.getRange("A1:B1").setValues([["key", "value"]]);

  // A cell that starts with = + - @ is read by Sheets as a formula (#ERROR!) and
  // a leading ' is dropped, which breaks the joined JSON. Station codes are full
  // of "-", so a chunk is never allowed to start with one of those characters.
  const CHUNK = 45000;
  const rows = [];
  for (let i = 0, n = 0; i < payload.length; n++) {
    let end = Math.min(i + CHUNK, payload.length);
    while (end < payload.length && end > i + 1 && /[=+\-@']/.test(payload.charAt(end))) end--;
    rows.push([n === 0 ? "catalog" : "catalog." + n, payload.slice(i, end)]);
    i = end;
  }
  if (rows.length) sh.getRange(2, 1, rows.length, 2).setValues(rows);
  return response({ status: "ok", chunks: rows.length });
}

// Copy the Catalog tab's current key/value rows into Catalog_Backups, tagged
// with an ISO timestamp backup_id, before they get overwritten. Skips empty/
// blank catalogs (nothing worth backing up) and prunes to the most recent
// CATALOG_BACKUP_MAX snapshots so the tab doesn't grow unbounded.
function backupCatalog_(ss, catalogSh) {
  const data = catalogSh.getDataRange().getValues(); // [[key,value], ...] incl. header
  const body = data.slice(1).filter(r => String(r[0]).trim() !== "" || String(r[1]).trim() !== "");
  if (!body.length) return; // nothing to back up (new/empty catalog)

  let bsh = ss.getSheetByName(CATALOG_BACKUP_TAB);
  if (!bsh) {
    bsh = ss.insertSheet(CATALOG_BACKUP_TAB);
    bsh.appendRow(["backup_id", "key", "value"]);
    const hdr = bsh.getRange(1, 1, 1, 3);
    hdr.setBackground("#1D9E75");
    hdr.setFontColor("#ffffff");
    hdr.setFontWeight("bold");
    bsh.setFrozenRows(1);
  }

  const backupId = new Date().toISOString();
  const rows = body.map(r => [backupId, r[0], r[1]]);
  bsh.getRange(bsh.getLastRow() + 1, 1, rows.length, 3).setValues(rows);

  pruneCatalogBackups_(bsh);
}

// Keep only the most recent CATALOG_BACKUP_MAX snapshots (grouped by backup_id).
function pruneCatalogBackups_(bsh) {
  const data = bsh.getDataRange().getValues();
  const ids = [...new Set(data.slice(1).map(r => r[0]))].sort(); // oldest → newest
  if (ids.length <= CATALOG_BACKUP_MAX) return;
  const drop = new Set(ids.slice(0, ids.length - CATALOG_BACKUP_MAX));
  const kept = [data[0]].concat(data.slice(1).filter(r => !drop.has(r[0])));
  bsh.clearContents();
  bsh.getRange(1, 1, kept.length, 3).setValues(kept);
}

// List available backup_ids, newest first — lets the admin UI show a picker.
function listCatalogBackups_() {
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const bsh = ss.getSheetByName(CATALOG_BACKUP_TAB);
  if (!bsh) return response({ status: "ok", backups: [] });
  const data = bsh.getDataRange().getValues();
  const ids = [...new Set(data.slice(1).map(r => r[0]))].sort().reverse();
  return response({ status: "ok", backups: ids });
}

// Restore the Catalog tab from a given backup_id snapshot. Does NOT delete
// the backup itself, so a bad restore can be undone by restoring again.
function restoreCatalogBackup_(backupId) {
  if (!backupId) return response({ status: "error", message: "missing-backup-id" });
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const bsh = ss.getSheetByName(CATALOG_BACKUP_TAB);
  if (!bsh) return response({ status: "error", message: "no-backups" });

  const data = bsh.getDataRange().getValues();
  const rows = data.slice(1).filter(r => r[0] === backupId).map(r => [r[1], r[2]]);
  if (!rows.length) return response({ status: "error", message: "backup-not-found" });

  let sh = ss.getSheetByName("Catalog");
  if (!sh) sh = ss.insertSheet("Catalog");
  backupCatalog_(ss, sh); // snapshot current state too, in case the restore itself needs undoing

  sh.clear();
  sh.getRange("A1:B1").setValues([["key", "value"]]);
  sh.getRange(2, 1, rows.length, 2).setValues(rows);
  return response({ status: "ok", restored: backupId, rows: rows.length });
}

// ── MOC Register — create + update ────────────────────────────────────────────
// Mirrors the shape src/hooks/useMOCData.js expects back out of the "moc" tab.
function saveMOC_(d) {
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const sh = getOrCreate(ss, "moc", [
    "moc_id", "timestamp", "requested_by", "department", "change_title",
    "change_type", "change_status", "expiry_date", "tier", "description",
    "justification", "potential_hazards", "safeguards_compromised",
    "associated_actions", "supervisor_name", "supervisor_date", "hod_name",
    "hod_date", "exec_name", "exec_date", "training_required",
    "procedures_update", "drawings_update", "pssr_completed", "pssr_date",
    "closure_comments", "closure_date", "status",
  ]);
  const id = Utilities.getUuid();
  sh.appendRow([
    id, d.timestamp || new Date().toISOString(), d.requestedBy || "", d.department || "",
    d.changeTitle || "", d.changeType || "", d.changeStatus || "", d.expiryDate || "",
    d.tier || "", d.description || "", d.justification || "", d.potentialHazards || "",
    d.safeguardsCompromised || "", d.associatedActions || "", d.supervisorName || "",
    d.supervisorDate || "", d.hodName || "", d.hodDate || "", d.execName || "",
    d.execDate || "", d.trainingRequired || "", d.proceduresUpdate || "",
    d.drawingsUpdate || "", d.pssrCompleted || "", d.pssrDate || "",
    d.closureComments || "", d.closureDate || "", d.status || "Pending Supervisor",
  ]);
  return response({ status: "ok", id });
}

// Patches only the fields present on the incoming payload — e.g. each
// approval stage sends just that stage's name/date + the new status.
function updateMOC_(d) {
  if (!d.id) return response({ status: "error", message: "missing-id" });
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const sh = ss.getSheetByName("moc");
  if (!sh) return response({ status: "error", message: "no-moc-sheet" });

  const data = sh.getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  const idCol = headers.indexOf("moc_id");
  if (idCol === -1) return response({ status: "error", message: "bad-sheet-shape" });

  const fieldMap = {
    status: "status", supervisorName: "supervisor_name", supervisorDate: "supervisor_date",
    hodName: "hod_name", hodDate: "hod_date", execName: "exec_name", execDate: "exec_date",
    trainingRequired: "training_required", proceduresUpdate: "procedures_update",
    drawingsUpdate: "drawings_update", pssrCompleted: "pssr_completed", pssrDate: "pssr_date",
    closureComments: "closure_comments", closureDate: "closure_date",
  };

  for (let i = 1; i < data.length; i++) {
    if (data[i][idCol] === d.id) {
      const rowNum = i + 1;
      Object.entries(fieldMap).forEach(([key, col]) => {
        if (d[key] !== undefined) {
          const colIdx = headers.indexOf(col);
          if (colIdx > -1) sh.getRange(rowNum, colIdx + 1).setValue(d[key]);
        }
      });
      return response({ status: "ok", id: d.id });
    }
  }
  return response({ status: "error", message: "moc-not-found" });
}

// ── NCR Register — create + update ────────────────────────────────────────────
// Column order matches the LIVE "ncrs" tab exactly (verified against real
// data) — do not reorder without also updating src/hooks/useNCRData.js's
// column-name matching.
const NCR_HEADERS = [
  "record_id", "ncr_id", "date", "domain", "type", "severity", "vin",
  "project", "station", "description", "root_cause", "corrective_action",
  "raised_by", "status", "due_date", "closed_date", "timestamp",
];

function saveNCR_(payload) {
  let d;
  try { d = JSON.parse(payload); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const sh = getOrCreate(ss, "ncrs", NCR_HEADERS);

  // Human-readable sequential ID: NCR-YYYY-NNN
  const year = new Date().getFullYear();
  const existingRows = Math.max(sh.getLastRow() - 1, 0);
  const ncrId = "NCR-" + year + "-" + String(existingRows + 1).padStart(3, "0");
  const recordId = Utilities.getUuid();
  const now = new Date().toISOString();

  sh.appendRow([
    recordId, ncrId, (now.slice(0, 10)), d.domain || "", d.ncrType || "",
    d.severity || "", d.vin || "", d.project || "", d.stationCode || "",
    d.description || "", d.rootCause || "", d.correctiveAction || "",
    d.raisedBy || "", d.status || "Open", d.dueDate || "", d.closedDate || "", now,
  ]);
  return response({ status: "ok", ncrId });
}

// Patches only the fields present on the payload, matched by ncr_id.
function updateNCR_(payload) {
  let d;
  try { d = JSON.parse(payload); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  if (!d.ncrId) return response({ status: "error", message: "missing-ncr-id" });
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const sh = ss.getSheetByName("ncrs");
  if (!sh) return response({ status: "error", message: "no-ncrs-sheet" });

  const data = sh.getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  const idCol = headers.indexOf("ncr_id");
  const fieldMap = {
    status: "status", correctiveAction: "corrective_action",
    dueDate: "due_date", closedDate: "closed_date",
  };

  for (let i = 1; i < data.length; i++) {
    if (data[i][idCol] === d.ncrId) {
      const rowNum = i + 1;
      Object.entries(fieldMap).forEach(([key, colName]) => {
        if (d[key] !== undefined) {
          const colIdx = headers.indexOf(colName);
          if (colIdx > -1) sh.getRange(rowNum, colIdx + 1).setValue(d[key]);
        }
      });
      return response({ status: "ok", ncrId: d.ncrId });
    }
  }
  return response({ status: "error", message: "ncr-not-found" });
}

// ── Machine Cost Database — machines + time-bounded rate history ─────────────
// Machines are soft-deleted (active:false) via updateMachine_, never removed,
// since a machine with rate history in "machine_rates" would otherwise be
// orphaned. Rates (machine/staff/energy) are append-only — editing a rate
// means adding a new row with a new valid_from, not overwriting the old one,
// so a rate change never retroactively rewrites past costing.
const MACHINE_HEADERS = [
  "record_id", "station_code", "activity", "machine_name", "active",
  "created_at", "created_by",
];
const MACHINE_RATE_HEADERS = [
  "record_id", "machine_id", "rate_ugx_per_hour", "valid_from", "valid_to",
  "created_at", "created_by",
];
const STAFF_RATE_HEADERS = [
  "record_id", "rate_ugx_per_hour", "valid_from", "valid_to", "created_at", "created_by",
];
const ENERGY_RATE_HEADERS = [
  "record_id", "rate_ugx_per_kwh", "valid_from", "valid_to", "created_at", "created_by",
];

function saveMachine_(d) {
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const sh = getOrCreate(ss, "machines", MACHINE_HEADERS);
  const id = Utilities.getUuid();
  const now = new Date().toISOString();
  sh.appendRow([
    id, d.stationCode || "", d.activity || "", d.machineName || "",
    "TRUE", now, d.createdBy || "",
  ]);
  return response({ status: "ok", id });
}

// Patches name/activity, or archives (active:false) — never a hard delete,
// so existing machine_rates rows always still resolve to a real machine.
function updateMachine_(d) {
  if (!d.id) return response({ status: "error", message: "missing-id" });
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const sh = ss.getSheetByName("machines");
  if (!sh) return response({ status: "error", message: "no-machines-sheet" });
  const data = sh.getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  const idCol = headers.indexOf("record_id");
  const fieldMap = { activity: "activity", machineName: "machine_name" };
  for (let i = 1; i < data.length; i++) {
    if (data[i][idCol] === d.id) {
      const rowNum = i + 1;
      Object.entries(fieldMap).forEach(([key, col]) => {
        if (d[key] !== undefined) {
          const colIdx = headers.indexOf(col);
          if (colIdx > -1) sh.getRange(rowNum, colIdx + 1).setValue(d[key]);
        }
      });
      if (d.active !== undefined) {
        const colIdx = headers.indexOf("active");
        if (colIdx > -1) sh.getRange(rowNum, colIdx + 1).setValue(d.active ? "TRUE" : "FALSE");
      }
      return response({ status: "ok", id: d.id });
    }
  }
  return response({ status: "error", message: "machine-not-found" });
}

function saveMachineRate_(d) {
  if (!d.machineId) return response({ status: "error", message: "missing-machine-id" });
  if (d.rate === undefined || d.rate === null || d.rate === "") {
    return response({ status: "error", message: "missing-rate" });
  }
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const sh = getOrCreate(ss, "machine_rates", MACHINE_RATE_HEADERS);
  const id = Utilities.getUuid();
  const now = new Date().toISOString();
  sh.appendRow([
    id, d.machineId, Number(d.rate), d.validFrom || now.slice(0, 10), d.validTo || "",
    now, d.createdBy || "",
  ]);
  return response({ status: "ok", id });
}

function saveStaffRate_(d) {
  if (d.rate === undefined || d.rate === null || d.rate === "") {
    return response({ status: "error", message: "missing-rate" });
  }
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const sh = getOrCreate(ss, "staff_rates", STAFF_RATE_HEADERS);
  const id = Utilities.getUuid();
  const now = new Date().toISOString();
  sh.appendRow([id, Number(d.rate), d.validFrom || now.slice(0, 10), d.validTo || "", now, d.createdBy || ""]);
  return response({ status: "ok", id });
}

function saveEnergyRate_(d) {
  if (d.rate === undefined || d.rate === null || d.rate === "") {
    return response({ status: "error", message: "missing-rate" });
  }
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const sh = getOrCreate(ss, "energy_rates", ENERGY_RATE_HEADERS);
  const id = Utilities.getUuid();
  const now = new Date().toISOString();
  sh.appendRow([id, Number(d.rate), d.validFrom || now.slice(0, 10), d.validTo || "", now, d.createdBy || ""]);
  return response({ status: "ok", id });
}

// ── Shift Handover — create + acknowledge ─────────────────────────────────────
// Column order matches src/hooks/useHandoverData.js's parseHandoverCSV column
// matching exactly. The "handovers" tab doesn't exist yet in the tracker
// sheet — it's created fresh here on first submission.
const HANDOVER_HEADERS = [
  "handover_id", "timestamp", "shift_date", "shift", "line",
  "outgoing_supervisor", "incoming_supervisor", "work_completed",
  "outstanding_work", "buses_in_progress", "safety_issues", "quality_issues",
  "equipment_status", "housekeeping", "actions_next_shift", "notes",
  "acknowledged_by", "acknowledged_date", "status",
];

function saveHandover_(d) {
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const sh = getOrCreate(ss, "handovers", HANDOVER_HEADERS);
  const id = Utilities.getUuid();
  sh.appendRow([
    id, d.timestamp || new Date().toISOString(), d.shiftDate || "", d.shift || "",
    d.line || "", d.outgoingSupervisor || "", d.incomingSupervisor || "",
    d.workCompleted || "", d.outstandingWork || "", d.busesInProgress || "",
    d.safetyIssues || "", d.qualityIssues || "", d.equipmentStatus || "",
    d.housekeeping || "", d.actionsNextShift || "", d.notes || "",
    "", "", d.status || "Open",
  ]);
  return response({ status: "ok", id });
}

// Patches only the fields present on the payload, matched by handover_id.
function updateHandover_(d) {
  if (!d.handoverId) return response({ status: "error", message: "missing-handover-id" });
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const sh = ss.getSheetByName("handovers");
  if (!sh) return response({ status: "error", message: "no-handovers-sheet" });

  const data = sh.getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  const idCol = headers.indexOf("handover_id");
  const fieldMap = {
    acknowledgedBy: "acknowledged_by", acknowledgedDate: "acknowledged_date",
    status: "status",
  };

  for (let i = 1; i < data.length; i++) {
    if (data[i][idCol] === d.handoverId) {
      const rowNum = i + 1;
      Object.entries(fieldMap).forEach(([key, colName]) => {
        if (d[key] !== undefined) {
          const colIdx = headers.indexOf(colName);
          if (colIdx > -1) sh.getRange(rowNum, colIdx + 1).setValue(d[key]);
        }
      });
      return response({ status: "ok", id: d.handoverId });
    }
  }
  return response({ status: "error", message: "handover-not-found" });
}

function writeTrackerLog(trackerSs, d, id) {
  const sh = trackerSs.getSheetByName(TRACKER_TAB_NAME);
  if (!sh) throw new Error('Tab "' + TRACKER_TAB_NAME + '" not found in tracker sheet.');

  const lastCol = Math.max(sh.getLastColumn(), 1);
  const headerValues = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  const headers = headerValues.map(h => String(h).toLowerCase().trim());

  function colIdx(candidates) {
    return headers.findIndex(h => candidates.some(c => h.includes(c)));
  }

  let vinCol       = colIdx(['vin']);
  let modelCol     = colIdx(['bus model', 'model']);
  let stationCol   = colIdx(['station code', 'station_code', 'stationcode']);
  let timestampCol = colIdx(['timestamp', 'time', 'date']);
  let designedCol  = colIdx(['designed time', 'designed_time', 'cycle time']);

  if ([vinCol, modelCol, stationCol, timestampCol].includes(-1)) {
    sh.getRange(1, 1, 1, 5).setValues([['Timestamp', 'VIN', 'Bus Model', 'Station Code', 'Designed Time (min)']]);
    const hdr = sh.getRange(1, 1, 1, 5);
    hdr.setBackground('#1D9E75');
    hdr.setFontColor('#ffffff');
    hdr.setFontWeight('bold');
    sh.setFrozenRows(1);
    timestampCol = 0; vinCol = 1; modelCol = 2; stationCol = 3; designedCol = 4;
  }

  if (designedCol === -1) {
    designedCol = sh.getLastColumn();
    sh.getRange(1, designedCol + 1).setValue('Designed Time (min)');
  }

  const rowWidth = Math.max(sh.getLastColumn(), designedCol + 1);
  const row = new Array(rowWidth).fill('');
  row[timestampCol] = d.clockOut || d.timestamp;
  row[vinCol]       = d.vin;
  row[modelCol]     = d.busModel;
  row[stationCol]   = d.stationCode;
  row[designedCol]  = Number(d.designedTime) || '';
  sh.appendRow(row);
}

// ── Header-aware writes ───────────────────────────────────────────────────────
// Rows are written by COLUMN NAME, not position. The live tabs were created by
// several script versions over time and their columns don't all match (e.g.
// "overruns" has no cause_delays/custom_causes, "activities" had no is_added),
// so positional appendRow() was landing values under the wrong headings. Any
// column a writer needs that the tab lacks is added to the end of row 1;
// columns the tab has but the writer doesn't fill are left blank.
function headerIndex_(sh, wanted) {
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim().toLowerCase());
  const missing = wanted.filter(w => headers.indexOf(w) === -1);
  if (missing.length) {
    // Never put a heading on an unlabelled column that already holds data —
    // that data came from an older layout and would be mislabelled (see
    // repairLegacyColumns). New columns go after the last used column instead.
    const lastRow = sh.getLastRow();
    let start = lastCol + 1;
    const firstBlank = headers.findIndex(h => h === "");
    if (firstBlank > -1) {
      const tail = lastRow > 1 ? sh.getRange(2, firstBlank + 1, lastRow - 1, lastCol - firstBlank).getValues() : [];
      const tailHasData = tail.some(r => r.some(v => v !== "" && v !== null));
      if (!tailHasData) start = firstBlank + 1;
    }
    sh.getRange(1, start, 1, missing.length).setValues([missing])
      .setBackground("#1D9E75").setFontColor("#ffffff").setFontWeight("bold");
    missing.forEach((m, i) => { headers[start - 1 + i] = m; });
  }
  return headers;
}

// One-time fix-up of columns earlier script versions wrote without headings.
// Runs automatically on the first submission after deploying (guarded by a
// script property) and is safe to run again by hand from the editor.
//  - activities: column H holds the is_added flag (8-column layout) under a
//    blank heading -> label it.
//  - overruns: the 14-column layout wrote corrective_action / comments into
//    unlabelled M / N while K / L are headed corrective_action / comments ->
//    move them under their headings (only where K / L are empty).
function repairLegacyColumns() {
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const log = [];

  const act = ss.getSheetByName("activities");
  if (act && act.getLastColumn() >= 8 && String(act.getRange(1, 8).getValue()).trim() === ""
      && String(act.getRange(1, 7).getValue()).trim().toLowerCase() === "status") {
    act.getRange(1, 8).setValue("is_added").setBackground("#1D9E75").setFontColor("#ffffff").setFontWeight("bold");
    log.push("activities: labelled column H is_added");
  }

  const ov = ss.getSheetByName("overruns");
  if (ov && ov.getLastColumn() >= 14 && ov.getLastRow() > 1) {
    const hdr = ov.getRange(1, 1, 1, 14).getValues()[0].map(h => String(h).trim().toLowerCase());
    if (hdr[10] === "corrective_action" && hdr[11] === "comments" && hdr[12] === "" && hdr[13] === "") {
      const rng = ov.getRange(2, 11, ov.getLastRow() - 1, 4);
      const vals = rng.getValues();
      let moved = 0;
      vals.forEach(r => {
        if (r[0] === "" && r[1] === "" && (r[2] !== "" || r[3] !== "")) { r[0] = r[2]; r[1] = r[3]; moved++; }
        r[2] = ""; r[3] = "";
      });
      rng.setValues(vals);
      log.push("overruns: moved corrective_action/comments into K/L on " + moved + " row(s)");
    }
  }
  PropertiesService.getScriptProperties().setProperty("legacy_columns_repaired_v1", new Date().toISOString());
  Logger.log(log.join("\n") || "nothing to repair");
  return log;
}
function ensureLegacyRepair_() {
  if (PropertiesService.getScriptProperties().getProperty("legacy_columns_repaired_v1")) return;
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    if (!PropertiesService.getScriptProperties().getProperty("legacy_columns_repaired_v1")) repairLegacyColumns();
  } finally { lock.releaseLock(); }
}
function appendRecords_(sh, headerList, records) {
  if (!records.length) return;
  const headers = headerIndex_(sh, headerList);
  const rows = records.map(rec => headers.map(h => (h in rec && rec[h] !== undefined && rec[h] !== null) ? rec[h] : ""));
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, headers.length).setValues(rows);
}

// The app renamed "overrun" to "downtime" (hasDowntime / downtime) in June
// 2026 while this script still only read hasOverrun / overrun, so from
// 2026-06-25 every downtime analysis was silently dropped and has_overrun was
// written "NO". Accept both names.
function downtimeOf_(d) {
  const has = d.hasDowntime !== undefined ? !!d.hasDowntime : !!d.hasOverrun;
  return { has: has, dt: d.downtime || d.overrun || {} };
}

const SUBMISSION_HEADERS = [
  "record_id","timestamp","bus_model","project","vin",
  "production_line","station","station_code",
  "hse_resources","clock_in","clock_out",
  "actual_time_min","gross_time_min","break_min","designed_time_min",
  "overrun_min","has_overrun",
  "ohs_issue","waste_generated",
  "reviewer","approval_status","review_date","review_comments",
  // Optional general-user pre-submit fields (comments + a rough delay-time
  // range) — see the "Additional notes" card in TravelCard.jsx page 1.
  "general_comments","unexpected_delay",
  // Who submitted it — lets "My Submissions"/edit find a user's own cards.
  "submitted_by",
  "work_days",
];
function cardRecordId_(v) {
  const s = String(v || "").trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) ? s.toLowerCase() : "";
}
function submissionExists_(ss, id) {
  const sh = ss.getSheetByName("submissions");
  if (!sh || sh.getLastRow() < 2) return false;
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).toLowerCase().trim());
  const c = headers.indexOf("record_id");
  if (c < 0) return false;
  return sh.getRange(2, c + 1, sh.getLastRow() - 1, 1).getValues().some(r => String(r[0]).toLowerCase() === id);
}

// A station code fixes its line: C01-xx is always Chassis Line 01, T01-xx
// always Trim Line, and so on. A card that arrives with a line that contradicts
// its station (an older app version, a stale line box) is filed under the
// station's own line. Same rule as src/utils/stationLine.js in the site.
var LINE_FAMILY_RULES_ = [
  [/^(C01-|CQ-01)/i, "Chassis Line 01"],
  [/^(C02-|CQ-02)/i, "Chassis Line 02"],
  [/^(T01|TQ)-/i, "Trim Line & Final Assembly"],
  [/^(W01|WQ)-/i, "Frame & Body Welding"],
  [/^(P\d{2}|PQ)-/i, "Paint Shop"],
  [/^B0[1-3]-/i, "Machine Shop"],
  [/^(B0[4-9]|B10)-/i, "Frame Parts Making"],
  [/^E\d{2}-/i, "Electrophoresis"],
  [/^Q\d{2}-/i, "Quality Inspection & Testing"],
];
var PER_MODEL_LINES_ = ["Frame & Body Welding", "Chassis Line 01", "Chassis Line 02", "Trim Line & Final Assembly"];
function lineFamilyOf_(code) {
  var c = String(code || "").split(":")[0].trim();
  for (var i = 0; i < LINE_FAMILY_RULES_.length; i++) if (LINE_FAMILY_RULES_[i][0].test(c)) return LINE_FAMILY_RULES_[i][1];
  return null;
}
function correctLine_(line, code, busModel) {
  var m = String(busModel || "");
  var kind = !m ? null : m.indexOf("KDC") > -1 ? "KDC" : m.indexOf("KEC") > -1 ? "KEC" : "EVS";
  var base = String(line || "").split(/\s+[—–-]\s+(?=(EVS|KDC|KEC)\s*$)/)[0].trim();
  var suffix = /—\s*(EVS|KDC|KEC)\s*$/.exec(String(line || ""));
  var family = lineFamilyOf_(code);
  if ((!family || base === family) && (!suffix || !kind || suffix[1] === kind)) return line;
  family = family || base;
  if (PER_MODEL_LINES_.indexOf(family) < 0 || !kind) return family;
  return family + " — " + kind;
}

// Cards for projects tracked unit by unit carry the project as "PU:<id> · <name>".
// They run on lines of their own, so their line is never "corrected" from the
// station code (E01-01 on a charger is not Electrophoresis).
function isUnitCard_(d) { return /^PU:/.test(String(d && d.project || "")); }

function writeSubmission(ss, d, id) {
  const sh = getOrCreate(ss, "submissions", SUBMISSION_HEADERS);
  const down = downtimeOf_(d);
  appendRecords_(sh, SUBMISSION_HEADERS, [{
    record_id: id, timestamp: d.timestamp, bus_model: d.busModel, project: d.project, vin: d.vin,
    production_line: isUnitCard_(d) ? d.line : correctLine_(d.line, d.stationCode, d.busModel), station: d.station, station_code: d.stationCode,
    hse_resources: d.hseResources || 0, clock_in: d.clockIn, clock_out: d.clockOut,
    actual_time_min: d.actualTime, gross_time_min: Number(d.grossTime) || "", break_min: Number(d.breakMinutes) || 0,
    designed_time_min: d.designedTime,
    overrun_min: down.has ? (d.actualTime - d.designedTime) : 0,
    has_overrun: down.has ? "YES" : "NO",
    ohs_issue: d.ohsIssue || "", waste_generated: d.wasteGenerated || "",
    reviewer: d.reviewer, approval_status: d.approvalStatus, review_date: d.reviewDate, review_comments: d.reviewComments || "",
    general_comments: d.generalComments || "",
    unexpected_delay: d.unexpectedDelay ? JSON.stringify(d.unexpectedDelay) : "",
    submitted_by: d.submittedBy || "",
    work_days: Array.isArray(d.workDays) && d.workDays.length ? JSON.stringify(d.workDays) : "",
  }]);
}

// time_min: optional minutes the activity took (Nov 2026), blank when not given.
const ACTIVITY_HEADERS = ["record_id","timestamp","station_code","vin","project","activity","status","is_added","time_min"];
function writeActivities(ss, d, id) {
  const sh = getOrCreate(ss, "activities", ACTIVITY_HEADERS);
  const statuses = d.activityStatuses || {};
  const added = d.addedActivities || [];
  const all = {};
  Object.keys(statuses).forEach(a => { all[a] = statuses[a]; });
  added.forEach(a => { if (!(a in all)) all[a] = ""; });
  appendRecords_(sh, ACTIVITY_HEADERS, Object.entries(all).map(([activity, status]) => ({
    record_id: id, timestamp: d.timestamp, station_code: d.stationCode, vin: d.vin, project: d.project,
    activity: activity, status: status || "not_set", is_added: added.indexOf(activity) > -1 ? "YES" : "NO",
    time_min: activityMinutes_(d.activityTimes, activity),
  })));
}
function activityMinutes_(times, activity) {
  const n = Number(times && times[activity]);
  return isFinite(n) && n > 0 ? n : "";
}

// is_removed: preset consumables the operator deliberately removed from the
// card (the live tab already had this column; nothing was filling it).
const RESOURCE_HEADERS = ["record_id","timestamp","station_code","vin","project","resource_name","quantity","is_other","is_removed"];
function writeResources(ss, d, id) {
  const sh = getOrCreate(ss, "resources", RESOURCE_HEADERS);
  const base = { record_id: id, timestamp: d.timestamp, station_code: d.stationCode, vin: d.vin, project: d.project };
  const recs = [];
  Object.entries(d.resourcesUsed || {}).forEach(([name, qty]) => {
    if (qty > 0) recs.push(Object.assign({}, base, { resource_name: name, quantity: qty, is_other: "NO", is_removed: "NO" }));
  });
  (d.otherResources || []).forEach(r => {
    recs.push(Object.assign({}, base, { resource_name: r.name, quantity: r.qty, is_other: "YES", is_removed: "NO" }));
  });
  (d.removedResources || []).forEach(name => {
    recs.push(Object.assign({}, base, { resource_name: name, quantity: 0, is_other: "NO", is_removed: "YES" }));
  });
  appendRecords_(sh, RESOURCE_HEADERS, recs);
}

// Root-cause analysis fields (RCA method, 5 whys, preventive action, evidence
// file name) are kept too — the evidence file itself is not: base64 photos
// exceed the 50,000-character cell limit.
const OVERRUN_HEADERS = [
  "record_id","timestamp","station_code","vin","project",
  "designed_min","actual_min","overrun_min",
  "root_causes","sub_causes","cause_delays","custom_causes",
  "corrective_action","comments",
  "rca_method","category","why_1","why_2","why_3","why_4","why_5","preventive_action","evidence_file",
];
function writeOverrun(ss, d, id) {
  const sh = getOrCreate(ss, "overruns", OVERRUN_HEADERS);
  const or = downtimeOf_(d).dt;
  appendRecords_(sh, OVERRUN_HEADERS, [{
    record_id: id, timestamp: d.timestamp, station_code: d.stationCode, vin: d.vin, project: d.project,
    designed_min: d.designedTime, actual_min: d.actualTime, overrun_min: d.actualTime - d.designedTime,
    root_causes: (or.selMs || []).join(", "),
    sub_causes: Object.entries(or.subCauses || {}).map(([m, s]) => `${m}: ${s}`).join(" | "),
    cause_delays: Object.entries(or.causeTimes || {}).map(([m, t]) => `${m}: ${t} min`).join(" | "),
    custom_causes: (or.customCauses || []).join(", "),
    corrective_action: or.correctiveAction || "", comments: or.comments || "",
    rca_method: or.rcaMethod || "", category: or.category || "",
    why_1: or.why1 || "", why_2: or.why2 || "", why_3: or.why3 || "", why_4: or.why4 || "", why_5: or.why5 || "",
    preventive_action: or.preventiveAction || "", evidence_file: or.attachmentName || "",
  }]);
}

// One row per cause — the analysis-friendly breakdown of where time was lost.
const OVERRUN_CAUSE_HEADERS = ["record_id","timestamp","station_code","vin","project","cause","is_custom","detail","delay_min"];
function writeOverrunCauses(ss, d, id) {
  const sh = getOrCreate(ss, "overrun_causes", OVERRUN_CAUSE_HEADERS);
  const or = downtimeOf_(d).dt;
  appendRecords_(sh, OVERRUN_CAUSE_HEADERS, (or.selMs || []).map(cause => {
    const delay = (or.causeTimes || {})[cause];
    return {
      record_id: id, timestamp: d.timestamp, station_code: d.stationCode, vin: d.vin, project: d.project,
      cause: cause,
      is_custom: (or.customCauses || []).indexOf(cause) > -1 ? "YES" : "NO",
      detail: (or.subCauses || {})[cause] || "",
      delay_min: (delay === undefined || delay === null || delay === "") ? "" : Number(delay),
    };
  }));
}

const OPERATOR_HEADERS = ["record_id","timestamp","station_code","vin","project","operator_name"];
function writeOperators(ss, d, id) {
  const sh = getOrCreate(ss, "operators", OPERATOR_HEADERS);
  appendRecords_(sh, OPERATOR_HEADERS, (d.operators || []).map(op => ({
    record_id: id, timestamp: d.timestamp, station_code: d.stationCode, vin: d.vin, project: d.project, operator_name: op,
  })));
}

function writeProjects(ss, d) {
  const sh = getOrCreate(ss, "projects", ["project","vin","bus_model","last_seen"]);
  const data = sh.getDataRange().getValues();
  const exists = data.some(r => r[0] === d.project && r[1] === d.vin);
  if (!exists) {
    sh.appendRow([d.project, d.vin, d.busModel, d.timestamp]);
  } else {
    for (let i = 1; i < data.length; i++) {
      if (data[i][0] === d.project && data[i][1] === d.vin) {
        sh.getRange(i + 1, 4).setValue(d.timestamp); break;
      }
    }
  }
}

// Patches an existing submission by record_id. Two callers, distinguished
// by which fields they send:
//  - PendingReviews.jsx (supervisor decision): reviewer/approvalStatus/
//    reviewDate/reviewComments only, no restriction on current status.
//  - TravelCard.jsx edit mode (general user correcting their own card):
//    sends `requireStillPending: true` (rejected once approval_status is
//    "approved" — pending_review/pending/rejected all still allow editing)
//    and `_fullEdit: true` (also rewrites this record's
//    activities/resources/operators rows — delete-then-rewrite, since those
//    are one-row-per-item tables with no stable per-item id to patch).
// Who may change a card (Nov 2026; it used to need no sign-in at all):
//  - reviewers (supervisor, manager, director, system/user admin): any card,
//    including the review decision;
//  - anyone else: only a card they filed (submitted_by is their full name or
//    username), only before it is approved, and never the review decision
//    itself; resubmitting may only put it back to "pending_review".
//  - Production Management ("prodmgmt", main or extra role): any card before it
//    is approved, to complete it, but never the review decision.
const CARD_REVIEW_ROLES = ["supervisor", "manager", "director", "systemadmin", "useradmin"];
function isProdMgmt_(actor) {
  return !!actor && (actor.role === "prodmgmt" || hasExtraRole_(actor.username, "prodmgmt"));
}
// A full edit deletes a card's rows and writes the ones sent. A screen that
// failed to load them sends none, so an edit that would replace existing
// activities or operators with nothing is refused. Returns the tab, or "".
function wouldErase_(ss, d) {
  const sending = {
    activities: Object.keys(d.activityStatuses || {}).length + (d.addedActivities || []).length,
    operators: (d.operators || []).length,
  };
  return Object.keys(sending).filter(function (tabName) {
    if (sending[tabName]) return false;
    const sh = ss.getSheetByName(tabName);
    return !!sh && sh.getDataRange().getValues().slice(1).some(function (r) { return String(r[0]) === String(d.recordId); });
  })[0] || "";
}

function updateSubmission_(d, actor) {
  if (!actor) return response({ status: "error", message: "unauthorized" });
  if (!d.recordId) return response({ status: "error", message: "missing-record-id" });
  d = Object.assign({}, d);
  delete d.session;
  if (d.line !== undefined && d.stationCode && !isUnitCard_(d)) d.line = correctLine_(d.line, d.stationCode, d.busModel);
  const isReviewer = CARD_REVIEW_ROLES.indexOf(actor.role) > -1;
  const completer = !isReviewer && isProdMgmt_(actor);
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const sh = ss.getSheetByName("submissions");
  if (!sh) return response({ status: "error", message: "no-sheet" });
  const data = sh.getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  const idCol = headers.indexOf("record_id");
  const statusCol = headers.indexOf("approval_status");

  const fieldMap = {
    busModel: "bus_model", project: "project", vin: "vin",
    line: "production_line", station: "station", stationCode: "station_code",
    hseResources: "hse_resources", clockIn: "clock_in", clockOut: "clock_out",
    actualTime: "actual_time_min", grossTime: "gross_time_min", breakMinutes: "break_min",
    designedTime: "designed_time_min",
    ohsIssue: "ohs_issue", wasteGenerated: "waste_generated",
    generalComments: "general_comments",
    reviewer: "reviewer", approvalStatus: "approval_status",
    reviewDate: "review_date", reviewComments: "review_comments",
  };

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idCol]) !== String(d.recordId)) continue;
    const rowNum = i + 1;

    // Edit stays open through every pre-approval state (pending_review,
    // and "pending"/needs-further-review or "rejected" from a first pass) —
    // it's specifically "approved" that locks it, per the requirement.
    if (d.requireStillPending || !isReviewer) {
      const current = String(data[i][statusCol] || "").toLowerCase();
      if (current === "approved") {
        return response({ status: "error", message: "already-approved" });
      }
    }
    if (!isReviewer) {
      const owner = String(data[i][headers.indexOf("submitted_by")] || "").trim().toLowerCase();
      const me = userRecord_(actor.username) || {};
      const names = [me.fullName, actor.username].map(function (n) { return String(n || "").trim().toLowerCase(); }).filter(Boolean);
      if (!completer && (!owner || names.indexOf(owner) < 0)) return response({ status: "error", message: "not-your-card" });
      // Production Management complete the card; its review status stays as it is.
      if (completer) delete d.approvalStatus;
      delete d.reviewer; delete d.reviewComments;
      if (d.reviewDate !== undefined && d.reviewDate !== "") delete d.reviewDate;
      if (d.approvalStatus !== undefined && d.approvalStatus !== "pending_review") delete d.approvalStatus;
    }

    // An approver may add their signature with their PIN. Checked BEFORE
    // anything is written, so a wrong PIN leaves the card exactly as it was.
    let signer = null;
    if (d.signPin) {
      if (!isReviewer || d.approvalStatus !== "approved") return response({ status: "error", message: "sign-needs-approval" });
      const checked = checkSignPin_(actor, d.signPin);
      if (checked.error) return response({ status: "error", message: checked.error });
      signer = checked.signature;
    }
    const statusAfter = String(d.approvalStatus !== undefined ? d.approvalStatus : data[i][statusCol] || "").toLowerCase();

    // Also checked before anything is written (see wouldErase_).
    if (d._fullEdit) {
      const lost = wouldErase_(ss, d);
      if (lost) return response({ status: "error", message: "would-erase-" + lost });
    }

    Object.entries(fieldMap).forEach(([key, colName]) => {
      if (d[key] !== undefined) {
        const colIdx = headers.indexOf(colName);
        if (colIdx > -1) sh.getRange(rowNum, colIdx + 1).setValue(d[key]);
      }
    });
    if (d.workDays !== undefined) {
      // Adds the column on sheets created before per-day hours existed.
      const wdCol = headerIndex_(sh, ["work_days"]).indexOf("work_days");
      if (wdCol > -1) sh.getRange(rowNum, wdCol + 1).setValue(Array.isArray(d.workDays) && d.workDays.length ? JSON.stringify(d.workDays) : "");
    }
    if (d.unexpectedDelay !== undefined) {
      const udCol = headers.indexOf("unexpected_delay");
      if (udCol > -1) sh.getRange(rowNum, udCol + 1).setValue(d.unexpectedDelay ? JSON.stringify(d.unexpectedDelay) : "");
    }

    if (d._fullEdit) {
      ["activities", "resources", "operators"].forEach(tabName => {
        const tsh = ss.getSheetByName(tabName);
        if (!tsh) return;
        const tdata = tsh.getDataRange().getValues();
        for (let j = tdata.length - 1; j >= 1; j--) {
          if (String(tdata[j][0]) === String(d.recordId)) tsh.deleteRow(j + 1);
        }
      });
      writeActivities(ss, d, d.recordId);
      writeResources(ss, d, d.recordId);
      writeOperators(ss, d, d.recordId);
    }

    // The sign-off follows the decision. A signature never survives a change
    // to the card it was put on.
    if (statusAfter !== "approved") {
      writeSignoff_(d.recordId, null);
    } else if (isReviewer && d.approvalStatus === "approved") {
      writeSignoff_(d.recordId, approvalRecord_(actor, signer));
    } else if (d._fullEdit) {
      const prior = readSignoff_(d.recordId);
      if (prior) writeSignoff_(d.recordId, Object.assign(prior, { signature: "", signed_at: "" }));
    }

    if (isReviewer && d.approvalStatus === "rejected") {
      try { mailCardRejected_(headers, data[i], d, actor); } catch (err) { Logger.log("Rejection email: " + (err && err.message || err)); }
    }

    return response({ status: "ok", recordId: d.recordId, signed: !!signer });
  }
  return response({ status: "error", message: "not-found" });
}

// ── Daily Activities Log (Bus Sightings) ──────────────────────────────────
// A supervisor's own, independently-entered record of "bus X was at station
// Y on day Z, roughly at time T" — deliberately separate from the
// submissions tab (which records completed station WORK, not sightings) so
// it can be used as an honest cross-check against Travel Card entries
// rather than just echoing them back. Multiple sightings per bus per day
// are expected as it moves through stations — this is a log, not a
// single "current position" record.
const BUS_SIGHTINGS_HEADERS = [
  "record_id", "date", "project", "vin", "bus_model",
  "line", "station", "station_code", "time",
  "logged_by", "created_at",
];
function saveBusSighting_(d) {
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const sh = getOrCreate(ss, "bus_sightings", BUS_SIGHTINGS_HEADERS);
  const id = Utilities.getUuid();
  sh.appendRow([
    id, d.date || today_(), d.project || "", d.vin || "", d.busModel || "",
    d.line || "", d.station || "", d.stationCode || "", d.time || "",
    d.loggedBy || "", new Date().toISOString(),
  ]);
  return response({ status: "ok", id });
}
function deleteBusSighting_(d) {
  if (!d.id) return response({ status: "error", message: "missing-id" });
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const sh = ss.getSheetByName("bus_sightings");
  if (!sh) return response({ status: "error", message: "no-sheet" });
  const data = sh.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(d.id)) {
      sh.deleteRow(i + 1);
      return response({ status: "ok" });
    }
  }
  return response({ status: "error", message: "not-found" });
}
function today_() { return new Date().toISOString().slice(0, 10); }

// ── Station consumables ────────────────────────────────────────────────────
// Custom consumables added on a travel card stay on that station for every
// later fill-in, on any device, until someone deletes them. One row per
// station + name; adding an existing name is a no-op.
const STATION_CONSUMABLES_HEADERS = ["station_code", "name", "added_by", "added_at"];
function normStationCode_(c) { return String(c || "").trim().toUpperCase().replace(/\s+/g, "-"); }
function addStationConsumable_(p) {
  const code = normStationCode_(p.code), name = String(p.name || "").trim();
  if (!code || !name) return response({ status: "error", message: "missing-code-or-name" });
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh = getOrCreate(SpreadsheetApp.openById(TRACKER_SHEET_ID), "station_consumables", STATION_CONSUMABLES_HEADERS);
    const data = sh.getDataRange().getValues();
    const exists = data.slice(1).some(r => normStationCode_(r[0]) === code && String(r[1]).trim().toLowerCase() === name.toLowerCase());
    if (!exists) sh.appendRow([code, name, String(p.by || ""), new Date().toISOString()]);
    return response({ status: "ok", added: !exists });
  } finally { lock.releaseLock(); }
}
function deleteStationConsumable_(p) {
  const code = normStationCode_(p.code), name = String(p.name || "").trim().toLowerCase();
  if (!code || !name) return response({ status: "error", message: "missing-code-or-name" });
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh = SpreadsheetApp.openById(TRACKER_SHEET_ID).getSheetByName("station_consumables");
    if (!sh) return response({ status: "ok", removed: 0 });
    const data = sh.getDataRange().getValues();
    let removed = 0;
    for (let i = data.length - 1; i >= 1; i--) {
      if (normStationCode_(data[i][0]) === code && String(data[i][1]).trim().toLowerCase() === name) { sh.deleteRow(i + 1); removed++; }
    }
    return response({ status: "ok", removed });
  } finally { lock.releaseLock(); }
}

// ── Password hashing (DynamicUsers only — AccessRequests intentionally stays
// plaintext, since the approval UI reads it once to relay the password to
// the applicant; see handleApprove() in src/components/AccessRequests.jsx).
// Format: "<salt>$<sha256 hex of salt+password>". Legacy rows created before
// this existed are still plain text; verifyPassword_ falls back to a direct
// compare for those and login_ migrates the row to a hash on next successful
// login, so no bulk migration pass is needed.
function hashPassword_(plain, salt) {
  salt = salt || Utilities.getUuid();
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + plain, Utilities.Charset.UTF_8);
  const hex = bytes.map(b => ("0" + (b & 0xFF).toString(16)).slice(-2)).join("");
  return salt + "$" + hex;
}
function isHashedPassword_(stored) {
  return typeof stored === "string" && /^[0-9a-f-]{36}\$[0-9a-f]{64}$/i.test(stored);
}
function verifyPassword_(plain, stored) {
  if (!stored) return false;
  if (isHashedPassword_(stored)) {
    return hashPassword_(plain, stored.split("$")[0]) === stored;
  }
  return stored === plain;
}

// ── Login — server-side credential check against the private sheet ──────────
// Never returns the password field, so no client ever receives it.
const LOGIN_MAX_FAILS = 5;          // wrong passwords allowed per username...
const LOGIN_LOCK_SECONDS = 600;     // ...before it is locked for this long
function login_(username, password, remember) {
  if (!username || !password) return response({ status: "error", message: "missing-credentials" });
  const cache = CacheService.getScriptCache();
  const failKey = "loginfail_" + String(username).toLowerCase().trim().slice(0, 60);
  if (Number(cache.get(failKey) || 0) >= LOGIN_MAX_FAILS) {
    return response({ status: "error", message: "too-many-attempts" });
  }
  const sh = getOrCreate(privateSs_(), DYNAMIC_USERS_TAB, DYNAMIC_USERS_HEADERS);
  const data = sh.getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  const col = name => headers.indexOf(name);
  const passwordCol = col("password");
  // People may sign in with their username or with the email on their account.
  const id = String(username).toLowerCase().trim();
  const byEmail = id.indexOf("@") > -1;
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const stored = row[passwordCol];
    const matches = byEmail
      ? String(row[col("email")] || "").toLowerCase().trim() === id
      : String(row[col("username")]).toLowerCase() === id;
    if (matches && verifyPassword_(password, String(stored))) {
      if (!isHashedPassword_(String(stored))) {
        sh.getRange(i + 1, passwordCol + 1).setValue(hashPassword_(password));
      }
      cache.remove(failKey);
      const user = dynamicUserRowToObject_(headers, row);
      user.photo = String(row[col("photo")] || "");   // own profile photo (never in user lists)
      // 30 days when "keep me signed in" is ticked, otherwise 12 hours.
      return response({ status: "ok", user, session: issueSession_(user.username, user.role, remember ? 30 * 24 : 12) });
    }
  }
  cache.put(failKey, String(Number(cache.get(failKey) || 0) + 1), LOGIN_LOCK_SECONDS);
  return response({ status: "error", message: "invalid-credentials" });
}

// ── Forgot password ───────────────────────────────────────────────────────────
// 1. requestPasswordReset (username or email) emails a 6-digit code to the email
//    on the account and answers { delivery: "email" }. When there is no
//    account or no email on it, it answers { delivery: "admin" } and the site
//    offers the help request (submitPasswordHelp) that goes to the system admin.
// 2. resetPassword (same username or email + code + new password) sets it.
// Codes last 15 minutes and allow 5 tries; 3 code emails per account AND
// destination address per hour (so a corrected address is served at once).
// Only emails that actually went out count. The last 3 codes stay good until
// they expire; changing the account's email ends the codes sent before it.
// Every request is noted in the private "mail_log" tab (never the code).
const RESET_TTL_SECONDS = 900;
const RESET_MAX_TRIES = 5;
const PASSWORD_MIN_LENGTH = 8;

// Accounts a username or email points at (an email can be on several accounts).
function accountsFor_(identifier) {
  const id = String(identifier || "").toLowerCase().trim();
  if (!id) return [];
  return allUsers_().filter(function (u) {
    return id.indexOf("@") > -1
      ? String(u.email || "").toLowerCase().trim() === id
      : String(u.username).toLowerCase() === id;
  });
}
function resetKey_(username) { return "pwreset_" + String(username).toLowerCase(); }
const RESET_SENDS_PER_HOUR = 3;
const MAIL_LOG_HEADERS = ["timestamp", "kind", "account", "outcome", "quota_left"];
function logMail_(kind, account, outcome) {
  try {
    getOrCreate(privateSs_(), "mail_log", MAIL_LOG_HEADERS)
      .appendRow([new Date().toISOString(), kind, String(account).slice(0, 100), String(outcome).slice(0, 200), MailApp.getRemainingDailyQuota()]);
  } catch (err) { Logger.log("mail_log: " + err); }
}
// The live codes of an account, dropped if they were sent to another address.
function resetEntry_(user) {
  let e = null;
  try { e = JSON.parse(CacheService.getScriptCache().get(resetKey_(user.username)) || "null"); } catch (err) { e = null; }
  if (!e || !Array.isArray(e.h)) return null;
  return e.to === String(user.email || "").toLowerCase().trim() ? e : null;
}
// "john.okello@gmail.com" → "j***o@gmail.com": enough to spot an old address.
function maskEmail_(email) {
  const at = email.indexOf("@");
  const name = email.slice(0, at);
  return name.charAt(0) + "***" + (name.length > 2 ? name.charAt(name.length - 1) : "") + email.slice(at);
}

function requestPasswordReset_(params) {
  const toAdmin = function (reason) { return response({ status: "ok", sent: false, delivery: "admin", reason: reason || "" }); };
  const accounts = accountsFor_(params.identifier);
  const typed = String(params.identifier || "").toLowerCase().trim();
  if (!accounts.length) { logMail_("password-code", typed, "no-account"); return toAdmin("no-account"); }
  const email = String(accounts[0].email || "").trim();
  if (!email || !MAIL_EMAIL_RE.test(email)) { logMail_("password-code", accounts[0].username, "no-email"); return toAdmin("no-email"); }
  const hint = typed.indexOf("@") > -1 ? "" : maskEmail_(email);
  const cache = CacheService.getScriptCache();
  const rateKey = "pwresetrate_" + typed + "|" + email.toLowerCase();
  const sentSoFar = Number(cache.get(rateKey) || 0);
  if (sentSoFar >= RESET_SENDS_PER_HOUR) {
    logMail_("password-code", accounts[0].username, "held-hourly-limit");
    return response({ status: "ok", sent: false, delivery: "email", note: "recent", from: MAIL_FROM, hint: hint });
  }

  // One code per account. When an email is on several accounts (shared admin
  // mailboxes), each account gets its own code in the same email, so whichever
  // account the person means can be reset with the email address alone.
  const lines = accounts.map(function (u) {
    const n = parseInt(Utilities.getUuid().replace(/-/g, "").slice(0, 8), 16) % 1000000;
    return { u: u, code: ("000000" + n).slice(-6) };
  });
  const codeBlock = function (x) {
    return (lines.length > 1 ? '<p style="color:#94a3b8;font-size:12px;margin:12px 0 2px;">Account <strong>' + mailEsc_(x.u.username) + "</strong>" + (x.u.fullName ? " (" + mailEsc_(x.u.fullName) + ")" : "") + "</p>" : "") +
      '<p style="font-family:monospace;font-size:28px;letter-spacing:.3em;color:#fff;margin:0;">' + x.code + "</p>";
  };
  const who = lines.length > 1
    ? "This email is on " + lines.length + " accounts. Use the code of the account you want to reset; each works only for its own account."
    : "use this code to set a new password for <strong>" + mailEsc_(lines[0].u.username) + "</strong>.";
  try {
    mailSend_({
      to: [email], urgent: true, subject: "[KMC Tracker] Your password reset code",
      html: mailCard_("#dc2626", "Password Reset", "KMC Bus Tracker · " + mailEsc_(mailKampalaNow_()),
        mailBox_('<p style="color:#94a3b8;font-size:13px;margin:0 0 12px;">Hi ' + mailEsc_(lines.length > 1 ? "there" : (lines[0].u.fullName || lines[0].u.username)) +
          ", " + who + " Codes expire in 15 minutes.</p>" + lines.map(codeBlock).join("") +
          '<p style="color:#64748b;font-size:11px;margin:12px 0 0;">If you did not ask for this, ignore this email; your password stays the same.</p>')),
    });
  } catch (err) {
    Logger.log("Password reset email failed: " + (err && err.message || err));
    logMail_("password-code", lines[0].u.username, "mail-failed: " + (err && err.message || err));
    return toAdmin("mail-failed");
  }
  lines.forEach(function (x) {
    const old = resetEntry_(x.u);
    const hashes = (old ? old.h : []).concat(sign_(x.u.username + "|" + x.code)).slice(-RESET_SENDS_PER_HOUR);
    cache.put(resetKey_(x.u.username), JSON.stringify({ h: hashes, t: old ? old.t : 0, to: String(x.u.email || "").toLowerCase().trim() }), RESET_TTL_SECONDS);
    logMail_("password-code", x.u.username, "sent");
  });
  cache.put(rateKey, String(sentSoFar + 1), 3600);
  return response({ status: "ok", sent: true, delivery: "email", from: MAIL_FROM, accounts: lines.length, hint: hint });
}

// Help request from the sign-in page when a reset code cannot be emailed: sent
// to the production mailbox (MAIL_FROM) with a link that opens the account in
// User Management, where a system admin can set a new password.
function submitPasswordHelp_(params) {
  const d = (function () { try { return JSON.parse(params.payload || "{}"); } catch (err) { return {}; } })();
  const clip = function (v, n) { return String(v == null ? "" : v).trim().slice(0, n); };
  const name = clip(d.fullName, 100), id = clip(d.identifier, 100), contact = clip(d.contact, 120), message = clip(d.message, 1000);
  if (!name || !id || !contact) return response({ status: "error", message: "missing-fields" });
  if (!mailRateOk_("pwhelp_" + id.toLowerCase(), 3) || !mailRateOk_("pwhelp_all", 30)) {
    return response({ status: "error", message: "too-many-requests" });
  }
  const accounts = accountsFor_(id);
  const e = function (v) { return mailEsc_(v || "—"); };
  const rows = [
    ["Name given", e(name)],
    ["Username / email given", e(id), "font-family:monospace;"],
    ["How to reach them", e(contact)],
    ["Matching account", accounts.length
      ? accounts.map(function (a) { return mailEsc_(a.username) + " (" + mailEsc_(a.fullName || "no name") + ", " + mailEsc_(a.role) + (a.email ? ", " + mailEsc_(a.email) : ", no email") + ")"; }).join("<br>")
      : "None found — check the spelling with them"],
  ];
  if (message) rows.push(["Message", e(message)]);
  const link = MAIL_APP_URL + (accounts.length === 1 ? "/?manage=" + encodeURIComponent(accounts[0].username) : "/?manage=");
  try {
    mailSend_({
      to: [MAIL_FROM], urgent: true, subject: "[KMC Tracker] Password help request — " + id,
      html: mailCard_("#dc2626", "Password Help Request", "KMC Bus Tracker · " + mailEsc_(mailKampalaNow_()),
        mailBox_('<p style="color:#94a3b8;font-size:13px;margin:0 0 14px;">Someone could not reset their password by email and asked the system admin for help.</p>' + mailTable_(rows)) +
        '<p style="color:#94a3b8;font-size:12px;">Confirm who they are, then set a new password for the account in User Management and tell them.</p>' +
        '<div style="text-align:center;margin:14px 0;"><a href="' + mailEsc_(link) + '" style="display:inline-block;background:#dc2626;color:#fff;font-weight:700;font-size:13px;text-decoration:none;padding:11px 20px;border-radius:6px;">Open this account in User Management →</a></div>'),
    });
  } catch (err) {
    return response({ status: "error", message: String(err && err.message || err).slice(0, 200) });
  }
  return response({ status: "ok" });
}

function resetPassword_(params) {
  const bad = response({ status: "error", message: "invalid-code" });
  const accounts = accountsFor_(params.identifier);
  if (!accounts.length) return bad;
  const pw = String(params.password || "");
  if (pw.length < PASSWORD_MIN_LENGTH) return response({ status: "error", message: "weak-password" });
  const cache = CacheService.getScriptCache();
  const code = String(params.code || "").trim();
  // The account whose code this is (an email can be on several accounts).
  let u = null;
  accounts.forEach(function (a) {
    if (u) return;
    const entry = resetEntry_(a);
    if (entry && entry.h.indexOf(sign_(a.username + "|" + code)) > -1) u = a;
  });
  if (!u) {
    accounts.forEach(function (a) {
      const entry = resetEntry_(a);
      if (!entry) return;
      entry.t = (entry.t || 0) + 1;
      if (entry.t >= RESET_MAX_TRIES) cache.remove(resetKey_(a.username));
      else cache.put(resetKey_(a.username), JSON.stringify(entry), RESET_TTL_SECONDS);
    });
    return bad;
  }
  cache.remove(resetKey_(u.username));
  const sh = privateSs_().getSheetByName(DYNAMIC_USERS_TAB);
  const data = sh.getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  const uCol = headers.indexOf("username"), pCol = headers.indexOf("password");
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][uCol]).toLowerCase() === String(u.username).toLowerCase()) {
      sh.getRange(i + 1, pCol + 1).setValue(hashPassword_(pw));
      break;
    }
  }
  // A forgotten password often comes after a lock-out: clear it.
  cache.remove("loginfail_" + String(u.username).toLowerCase().slice(0, 60));
  if (u.email) cache.remove("loginfail_" + String(u.email).toLowerCase().trim().slice(0, 60));
  return response({ status: "ok", username: u.username });
}

// ── Sessions ──────────────────────────────────────────────────────────────────
// Stateless signed token:  base64url(JSON{u,r,e}) + "." + base64url(HMAC-SHA256).
// The signing secret lives in Script Properties (created on first use) and never
// leaves the server. Every use re-checks that the user still exists with the same
// role, so deleting or demoting an account ends its sessions immediately.
function sessionSecret_() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty("session_secret");
  if (!secret) {
    const lock = LockService.getScriptLock(); lock.waitLock(10000);
    try {
      secret = props.getProperty("session_secret");
      if (!secret) {
        secret = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid();
        props.setProperty("session_secret", secret);
      }
    } finally { lock.releaseLock(); }
  }
  return secret;
}
function sign_(text) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, sessionSecret_()));
}
function issueSession_(username, role, hours) {
  const payload = Utilities.base64EncodeWebSafe(
    JSON.stringify({ u: username, r: role, e: Date.now() + hours * 3600 * 1000 }), Utilities.Charset.UTF_8);
  return payload + "." + sign_(payload);
}
function verifySession_(token) {
  try {
    if (!token || typeof token !== "string" || token.indexOf(".") < 1) return null;
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const good = sign_(parts[0]);
    if (good.length !== parts[1].length) return null;
    let diff = 0;
    for (let i = 0; i < good.length; i++) diff |= good.charCodeAt(i) ^ parts[1].charCodeAt(i);
    if (diff !== 0) return null;
    const p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString());
    if (!p || !p.u || Number(p.e) < Date.now()) return null;
    // The account must still exist and still hold the role the token claims.
    const sh = privateSs_().getSheetByName(DYNAMIC_USERS_TAB);
    if (!sh) return null;
    const data = sh.getDataRange().getValues();
    const headers = data[0].map(h => String(h).toLowerCase().trim());
    const uCol = headers.indexOf("username"), rCol = headers.indexOf("role");
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][uCol]).toLowerCase() === String(p.u).toLowerCase()) {
        return String(data[i][rCol] || "user") === p.r ? { username: data[i][uCol], role: p.r } : null;
      }
    }
    return null;
  } catch (err) { return null; }
}
// Only what is needed to decide what someone may see: no contact details.
function checkSession_(params) {
  const s = verifySession_(params && params.session);
  const u = s && userRecord_(s.username);
  if (!u) return response({ status: "error", message: "unauthorized" });
  return response({ status: "ok", user: { username: u.username, role: u.role, roles: u.roles, landing: u.landing } });
}
// ── Who may save ─────────────────────────────────────────────────────────────
// Every save is noted in the private "save_log" tab: when, who, what. Sign-in
// is only demanded once the switch is on (requireSignInForSaves).
const SAVE_LOG_TAB = "save_log";
const SAVE_LOG_HEADERS = ["timestamp", "username", "kind", "record_id", "client"];
const SAVE_LOG_KEEP = 5000;
const SIGHTING_ROLES = ["supervisor", "manager", "director", "systemadmin", "useradmin"];
// Kinds not listed here are open to any signed-in account.
function maySave_(kind, s) {
  if (/BusSighting$/.test(kind)) return SIGHTING_ROLES.indexOf(s.role) > -1;
  if (/^(saveMachine|updateMachine|saveMachineRate|saveStaffRate|saveEnergyRate)$/.test(kind)) {
    if (s.role === "systemadmin" || s.role === "cee") return true;
    const u = userRecord_(s.username);
    return !!u && u.roles.indexOf("cee") > -1;
  }
  return true;
}
// null when the save may go ahead, otherwise the refusal to send back.
function saveGate_(kind, session, recordId, client) {
  const s = verifySession_(session);
  if (PropertiesService.getScriptProperties().getProperty("require_signed_saves") === "1") {
    if (!s) return response({ status: "error", message: "unauthorized" });
    if (!maySave_(kind, s)) return response({ status: "error", message: "not-allowed" });
  }
  noteSave_(s ? s.username : "", kind, recordId, client);
  return null;
}
function noteSave_(username, kind, recordId, client) {
  try {
    // The id comes from the request, so nothing that could start a formula survives.
    const id = String(recordId || "").replace(/[^A-Za-z0-9_.: -]/g, "").replace(/^[^A-Za-z0-9]+/, "").slice(0, 80);
    const sh = getOrCreate(privateSs_(), SAVE_LOG_TAB, SAVE_LOG_HEADERS);
    const version = String(client || "").replace(/[^0-9]/g, "").slice(0, 4);   // empty: a page loaded before the site sent it
    sh.appendRow([new Date().toISOString(), username, kind, id, version]);
    while (sh.getLastRow() > SAVE_LOG_KEEP + 1) sh.deleteRow(2);
  } catch (err) { Logger.log("save_log: " + err); }   // never blocks a save
}
function payloadWriter_(action) {
  const writers = {
    saveMOC: saveMOC_, updateMOC: updateMOC_, saveHandover: saveHandover_, updateHandover: updateHandover_,
    saveMachine: saveMachine_, updateMachine: updateMachine_, saveMachineRate: saveMachineRate_,
    saveStaffRate: saveStaffRate_, saveEnergyRate: saveEnergyRate_,
    saveBusSighting: saveBusSighting_, deleteBusSighting: deleteBusSighting_,
  };
  return Object.prototype.hasOwnProperty.call(writers, action) ? writers[action] : null;
}
function parsedOrEmpty_(text) {
  try { return JSON.parse(text) || {}; } catch (err) { return {}; }
}
// Run from the editor once everyone is on the site that sends its sign-in.
function requireSignInForSaves() {
  PropertiesService.getScriptProperties().setProperty("require_signed_saves", "1");
  Logger.log("Saves now need a sign-in. allowUnsignedSaves() undoes this.");
}
function allowUnsignedSaves() {
  PropertiesService.getScriptProperties().deleteProperty("require_signed_saves");
  Logger.log("Unsigned saves are accepted again.");
}
function legacyTokenEnabled_() {
  return PropertiesService.getScriptProperties().getProperty("legacy_token_off") !== "1";
}
// True when the request carries a valid admin session (or, until you run
// disableLegacyToken(), the old shared token).
function isAdminRequest_(p) {
  const s = verifySession_(p && p.session);
  if (s && ADMIN_ROLES.indexOf(s.role) > -1) return true;
  return !!(p && p.token && legacyTokenEnabled_() && p.token === LEGACY_ADMIN_TOKEN);
}
// Run ONCE from the editor after the new site is live: the shared token stops working.
// ── Backup export ─────────────────────────────────────────────────────────────
// The nightly backup job copies the sheets itself (read-only service account);
// this hands it the data that lives only in this script's properties: the
// daily/weekly report schedules and the 07:00 report settings. Secrets
// (session and link-signing keys) are never exported: a restored script makes
// new ones, which only means people sign in again.
// SET UP: run setBackupKey() once from the editor and copy the key it logs into
// the backup repository's TRACKER_BACKUP_KEY secret.
const BACKUP_EXPORT_KEYS = ["report_schedules", "scheduled_report_to", "scheduled_report_active", "scheduled_report_subject"];

function setBackupKey() {
  const key = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  PropertiesService.getScriptProperties().setProperty("backup_key", key);
  Logger.log("Backup key (copy into the GitHub secret TRACKER_BACKUP_KEY): " + key);
}

function exportBackup_(params) {
  const props = PropertiesService.getScriptProperties();
  const want = props.getProperty("backup_key") || "";
  const got = String(params.key || "");
  let diff = want.length === got.length && want.length >= 32 ? 0 : 1;
  for (let i = 0; i < Math.min(want.length, got.length); i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  if (diff !== 0) return response({ status: "error", message: "unauthorized" });
  const out = {};
  BACKUP_EXPORT_KEYS.forEach(function (k) {
    const v = props.getProperty(k);
    if (v === null) return;
    try { out[k] = JSON.parse(v); } catch (err) { out[k] = v; }
  });
  return response({ status: "ok", exportedAt: new Date().toISOString(), properties: out });
}

function disableLegacyToken() {
  PropertiesService.getScriptProperties().setProperty("legacy_token_off", "1");
  Logger.log("Legacy shared admin token is now DISABLED.");
}

// Run ONCE from the editor. The old site had these accounts hard-coded with
// passwords published on GitHub. This creates them in the private sheet with NEW
// random passwords (stored hashed) and prints each password ONCE in the execution
// log — copy them out and hand them to the right people. Existing usernames are
// skipped, so it is safe to run again.
function seedBuiltInAccounts() {
  const accounts = [
    { username: "systemadmin", role: "systemadmin", fullName: "System Admin" },
    { username: "kmcadmin",    role: "useradmin",   fullName: "KMC Admin" },
    { username: "kmc",         role: "user" },
    { username: "kmc.super",   role: "supervisor",  roles: ["cee"] },
    { username: "kmc.parts",   role: "user", domain: "Parts & Materials" },
    { username: "kmc.process", role: "user", domain: "Process" },
    { username: "kmc.quality", role: "user", domain: "Quality" },
    { username: "kmc.prod",    role: "user", domain: "Production" },
    { username: "dpn.kmc",     role: "user", landing: "scoreboard" },
    { username: "kmc.cee",     role: "cee" },
  ];
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const lines = [];
  accounts.forEach(a => {
    let pw = "";
    while (pw.length < 16) {
      Utilities.getUuid().replace(/-/g, "").match(/../g).forEach(h => {
        const n = parseInt(h, 16);
        if (pw.length < 16 && n < alphabet.length * 4) pw += alphabet[n % alphabet.length];
      });
    }
    pw = pw.match(/.{4}/g).join("-");
    const res = JSON.parse(createDynamicUser_(JSON.stringify(Object.assign({}, a, { password: pw }))).getContent());
    lines.push(res.status === "ok" ? a.username + "  /  " + pw + "   (" + a.role + ")" : a.username + "  -> skipped (" + res.message + ")");
  });
  Logger.log("Copy these NOW — passwords are not stored anywhere readable:\n" + lines.join("\n"));
}

function dynamicUserRowToObject_(headers, row) {
  const col = name => row[headers.indexOf(name)];
  const jsonArr = v => { try { const p = JSON.parse(v || "[]"); return Array.isArray(p) ? p : []; } catch (e) { return []; } };
  return {
    username: col("username") || "",
    role: col("role") || "user",
    domain: col("domain") || null,
    landing: col("landing") || null,
    fullName: col("full_name") || "",
    email: col("email") || "",
    phone: String(col("phone") || ""),
    department: col("department") || "",
    productionLine: col("production_line") || "",
    productionLines: jsonArr(col("production_lines")),
    position: col("position") || "",
    createdAt: col("created_at") || "",
    assignedStation: col("assigned_station") || "",
    assignedLine: col("assigned_line") || null,
    assignedLines: jsonArr(col("assigned_lines")),
    assignedStations: jsonArr(col("assigned_stations")),
    // Missing/blank column = true (backward-compatible default for every
    // user created before this field existed) — only an explicit "NO" revokes.
    canAccessTracker: String(col("can_access_tracker") || "").toUpperCase() !== "NO",
    // Supplementary roles on top of the primary "role" field — see the
    // DYNAMIC_USERS_HEADERS comment.
    roles: jsonArr(col("roles")),
  };
}

// ── Access requests (private sheet, one row per applicant) ───────────────────
// Public endpoint (an applicant has no account yet), so it checks what it
// stores and says why when it refuses. The password is stored HASHED from the
// start: the admin never sees it, and the account is created from the hash.
function submitAccessRequest_(payload) {
  let d;
  try { d = JSON.parse(payload); } catch (err) { return response({ status: "error", message: "bad-json" }); }

  const username = String(d.username || "").trim().toLowerCase();
  if (!username || !String(d.fullName || "").trim() || String(d.email || "").indexOf("@") < 1 ||
      String(d.password || "").length < 8) {
    return response({ status: "error", message: "missing-fields" });
  }
  // A mistyped address is refused (with a suggestion) rather than stored: the
  // applicant would never get the approval email.
  const emailIssue = emailProblem_(d.email);
  if (emailIssue) return response({ status: "error", message: "bad-email", suggestion: emailIssue.suggestion || "" });

  // A form anyone can reach: cap how fast it can be filled.
  const cache = CacheService.getScriptCache();
  const hits = Number(cache.get("access_request_hits") || 0);
  if (hits >= 30) return response({ status: "error", message: "rate-limited" });
  cache.put("access_request_hits", String(hits + 1), 3600);

  const ss = privateSs_();
  const users = getOrCreate(ss, DYNAMIC_USERS_TAB, DYNAMIC_USERS_HEADERS).getDataRange().getValues();
  const userCol = users[0].map(h => String(h).toLowerCase().trim()).indexOf("username");
  for (let i = 1; i < users.length; i++) {
    if (String(users[i][userCol]).toLowerCase() === username) return response({ status: "error", message: "username-taken" });
  }

  const sh = getOrCreate(ss, ACCESS_REQUESTS_TAB, ACCESS_REQUESTS_HEADERS);
  const rows = sh.getDataRange().getValues();
  const head = rows[0].map(h => String(h).toLowerCase().trim());
  const nameCol = head.indexOf("username"), statusCol = head.indexOf("status");
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][nameCol]).toLowerCase() === username && String(rows[i][statusCol] || "pending") === "pending") {
      return response({ status: "error", message: "request-already-pending" });
    }
  }

  const id = Utilities.getUuid();
  appendRecords_(sh, ACCESS_REQUESTS_HEADERS, [{
    id: id, full_name: properName_(String(d.fullName).trim(), username), email: String(d.email).trim().toLowerCase(),
    username: username, department: d.department || "",
    production_lines: JSON.stringify(d.productionLines || []), position: d.position || "",
    password: hashPassword_(String(d.password)),
    reason: d.reason || "", status: "pending", submitted_at: new Date().toISOString(),
    preferred_stations: JSON.stringify(d.preferredStations || []),
    cee_interest: d.ceeInterest ? "YES" : "NO",
    type_approval_interest: d.typeApprovalInterest ? "YES" : "NO",
  }]);
  // Tell the administrators. The request is already stored, so a mail failure
  // (quota, no alias) never loses it; the reply says whether the alert went.
  let adminNotified = false;
  try { adminNotified = notifyAdminsOfRequest_(Object.assign({}, d, { username: username })); } catch (err) { adminNotified = false; }
  return response({ status: "ok", id, adminNotified: adminNotified });
}

// Same rules as src/utils/emailCheck.js (keep the two in step).
const EMAIL_TYPOS_ = {
  "gmial.com": "gmail.com", "gmal.com": "gmail.com", "gmai.com": "gmail.com", "gamil.com": "gmail.com",
  "gnail.com": "gmail.com", "gmaill.com": "gmail.com", "gmail.co": "gmail.com", "gmail.con": "gmail.com",
  "gmail.cm": "gmail.com", "gmail.om": "gmail.com", "gmail.comm": "gmail.com", "gmail.coom": "gmail.com",
  "gmailcom": "gmail.com", "yahooo.com": "yahoo.com", "yaho.com": "yahoo.com", "yahoo.con": "yahoo.com",
  "hotmial.com": "hotmail.com", "hotmail.con": "hotmail.com", "outlok.com": "outlook.com", "outlook.con": "outlook.com",
};
function emailProblem_(raw) {
  const email = String(raw || "").trim().toLowerCase();
  if (!email || /\s/.test(email)) return { message: "bad-email" };
  const at = email.lastIndexOf("@");
  const domain = at > 0 ? email.slice(at + 1) : "";
  if (EMAIL_TYPOS_[domain]) return { message: "bad-email", suggestion: email.slice(0, at) + "@" + EMAIL_TYPOS_[domain] };
  if (!/^[^@]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(email) || email.indexOf("..") > -1) return { message: "bad-email" };
  return null;
}

function listAccessRequests_() {
  const sh = getOrCreate(privateSs_(), ACCESS_REQUESTS_TAB, ACCESS_REQUESTS_HEADERS);
  const data = sh.getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  const col = (row, name) => row[headers.indexOf(name)];
  const jsonArr = v => { try { const p = JSON.parse(v || "[]"); return Array.isArray(p) ? p : []; } catch (e) { return []; } };
  const requests = data.slice(1).filter(r => col(r, "id")).map(r => {
    const productionLines = jsonArr(col(r, "production_lines"));
    return {
      id: col(r, "id"),
      fullName: col(r, "full_name") || "",
      email: col(r, "email") || "",
      username: col(r, "username") || "",
      department: col(r, "department") || "",
      productionLines,
      productionLine: productionLines[0] || "",
      position: col(r, "position") || "",
      password: col(r, "password") || "",
      preferredStations: jsonArr(col(r, "preferred_stations")),
      ceeInterest: col(r, "cee_interest") === "YES",
      typeApprovalInterest: col(r, "type_approval_interest") === "YES",
      reason: col(r, "reason") || "",
      status: col(r, "status") || "pending",
      submittedAt: col(r, "submitted_at") || "",
      assignedUsername: col(r, "assigned_username") || "",
      assignedRole: col(r, "assigned_role") || "",
      processedAt: col(r, "processed_at") || "",
    };
  });
  return response({ status: "ok", requests });
}

function updateAccessRequest_(payload) {
  let d;
  try { d = JSON.parse(payload); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  if (!d.id) return response({ status: "error", message: "missing-id" });
  const sh = privateSs_().getSheetByName(ACCESS_REQUESTS_TAB);
  if (!sh) return response({ status: "error", message: "no-sheet" });
  const data = sh.getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  const idCol = headers.indexOf("id");
  const fieldMap = { status: "status", assignedUsername: "assigned_username", assignedRole: "assigned_role", processedAt: "processed_at" };
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idCol]) === String(d.id)) {
      const rowNum = i + 1;
      const was = String(data[i][headers.indexOf("status")] || "pending");
      Object.entries(fieldMap).forEach(([key, colName]) => {
        if (d[key] !== undefined) {
          const colIdx = headers.indexOf(colName);
          if (colIdx > -1) sh.getRange(rowNum, colIdx + 1).setValue(d[key]);
        }
      });
      // First time it is marked approved: tell the applicant they can sign in.
      if (d.status === "approved" && was !== "approved") {
        const row = data[i], at = name => row[headers.indexOf(name)];
        let emailed = false, emailError = "";
        try {
          notifyApplicantApproved_({
            fullName: at("full_name"), email: at("email"),
            username: d.assignedUsername || at("username"), role: d.assignedRole || at("assigned_role"),
          });
          emailed = true;
        } catch (err) { emailError = String(err && err.message || err).slice(0, 300); }
        return response({ status: "ok", id: d.id, emailed: emailed, emailError: emailError, email: at("email") });
      }
      return response({ status: "ok", id: d.id });
    }
  }
  return response({ status: "error", message: "request-not-found" });
}

function deleteAccessRequest_(id) {
  if (!id) return response({ status: "error", message: "missing-id" });
  const sh = privateSs_().getSheetByName(ACCESS_REQUESTS_TAB);
  if (!sh) return response({ status: "error", message: "no-sheet" });
  const data = sh.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(id)) {
      sh.deleteRow(i + 1);
      return response({ status: "ok", id });
    }
  }
  return response({ status: "error", message: "request-not-found" });
}

// ── Dynamic users (private sheet, one row per user) ───────────────────────────
function listDynamicUsers_() {
  const sh = getOrCreate(privateSs_(), DYNAMIC_USERS_TAB, DYNAMIC_USERS_HEADERS);
  const data = sh.getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  const users = data.slice(1)
    .filter(r => r[headers.indexOf("username")])
    .map(r => dynamicUserRowToObject_(headers, r)); // never includes password
  return response({ status: "ok", users });
}

function createDynamicUser_(payload) {
  let u;
  try { u = JSON.parse(payload); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  if (!u.username || !u.password) return response({ status: "error", message: "missing-username-or-password" });
  const sh = getOrCreate(privateSs_(), DYNAMIC_USERS_TAB, DYNAMIC_USERS_HEADERS);
  const data = sh.getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  const usernameCol = headers.indexOf("username");
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][usernameCol]).toLowerCase() === u.username.toLowerCase()) {
      return response({ status: "error", message: "username-taken" });
    }
  }
  sh.appendRow([
    // A request already carries its password hashed; hash only a plain one.
    u.username, (isHashedPassword_(String(u.password)) ? String(u.password) : hashPassword_(u.password)), u.role || "user", u.domain || "", u.landing || "",
    u.fullName || "", u.email || "", u.department || "", u.productionLine || "",
    JSON.stringify(u.productionLines || []), u.position || "", u.createdAt || new Date().toISOString(),
    u.assignedStation || "", u.assignedLine || "",
    JSON.stringify(u.assignedLines || []), JSON.stringify(u.assignedStations || []),
    u.canAccessTracker === false ? "NO" : "YES",
    JSON.stringify(u.roles || []),
  ]);
  return response({ status: "ok", username: u.username });
}

// Patches only the fields present on the payload. `password` is only ever
// overwritten when explicitly included (a non-empty new password) — omitting
// it (the normal case) leaves the stored password untouched, since reads
// never send it back to any client.
// `newUsername` renames the account (system admin only); the old name is also
// replaced on that person's travel cards, open tasks and report schedules.
function updateDynamicUser_(payload, actor) {
  let d;
  try { d = JSON.parse(payload); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  if (!d.username) return response({ status: "error", message: "missing-username" });
  if (d.email !== undefined && d.email !== "" && !/^[^@\s<>(),;:"]+@[^@\s<>(),;:"]+\.[^@\s<>(),;:"]{2,}$/.test(String(d.email).trim())) {
    return response({ status: "error", message: "invalid-email" });
  }
  let newName = d.newUsername !== undefined ? String(d.newUsername).trim().toLowerCase() : "";
  if (newName === String(d.username).toLowerCase()) newName = "";
  if (newName) {
    if (!actor || actor.role !== "systemadmin") return response({ status: "error", message: "only-systemadmin-can-rename" });
    if (!/^[a-z0-9._-]{3,40}$/.test(newName)) return response({ status: "error", message: "invalid-username" });
  }
  const sh = privateSs_().getSheetByName(DYNAMIC_USERS_TAB);
  if (!sh) return response({ status: "error", message: "no-sheet" });
  const data = sh.getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  const usernameCol = headers.indexOf("username");

  const fieldMap = {
    role: "role", domain: "domain", landing: "landing",
    fullName: "full_name", email: "email", department: "department",
    productionLine: "production_line", position: "position",
    assignedStation: "assigned_station", assignedLine: "assigned_line",
  };
  const jsonFieldMap = { productionLines: "production_lines", assignedLines: "assigned_lines", assignedStations: "assigned_stations", roles: "roles" };
  const boolFieldMap = { canAccessTracker: "can_access_tracker" };

  if (newName && data.some(function (r, i) { return i > 0 && String(r[usernameCol]).toLowerCase() === newName; })) {
    return response({ status: "error", message: "username-taken" });
  }

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][usernameCol]).toLowerCase() === d.username.toLowerCase()) {
      const rowNum = i + 1;
      if (newName) {
        sh.getRange(rowNum, usernameCol + 1).setValue(newName);
        renameUserEverywhere_(String(data[i][usernameCol]), newName);
      }
      if (d.password !== undefined && d.password !== "") {
        const colIdx = headers.indexOf("password");
        if (colIdx > -1) sh.getRange(rowNum, colIdx + 1).setValue(hashPassword_(d.password));
      }
      Object.entries(fieldMap).forEach(([key, colName]) => {
        if (d[key] !== undefined && d[key] !== "") {
          const colIdx = headers.indexOf(colName);
          if (colIdx > -1) sh.getRange(rowNum, colIdx + 1).setValue(key === "fullName" ? properName_(d[key], d.username) : d[key]);
        }
      });
      Object.entries(jsonFieldMap).forEach(([key, colName]) => {
        if (d[key] !== undefined) {
          const colIdx = headers.indexOf(colName);
          if (colIdx > -1) sh.getRange(rowNum, colIdx + 1).setValue(JSON.stringify(d[key]));
        }
      });
      Object.entries(boolFieldMap).forEach(([key, colName]) => {
        if (d[key] !== undefined) {
          const colIdx = headers.indexOf(colName);
          if (colIdx > -1) sh.getRange(rowNum, colIdx + 1).setValue(d[key] === false ? "NO" : "YES");
        }
      });
      return response({ status: "ok", username: newName || d.username });
    }
  }
  return response({ status: "error", message: "user-not-found" });
}

// Replaces a renamed account's old username in the tracker sheet (travel cards'
// submitted_by, open tasks' owner) and in report schedules (createdBy).
function renameUserEverywhere_(oldName, newName) {
  const lower = String(oldName).toLowerCase();
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  [["submissions", "submitted_by"], [TRAVEL_TASKS_TAB, "owner"]].forEach(function (pair) {
    const sh = ss.getSheetByName(pair[0]);
    if (!sh) return;
    const data = sh.getDataRange().getValues();
    const c = data[0].map(function (h) { return String(h).toLowerCase().trim(); }).indexOf(pair[1]);
    if (c < 0) return;
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][c]).toLowerCase() === lower) sh.getRange(i + 1, c + 1).setValue(newName);
    }
  });
  const signoffs = privateSs_().getSheetByName(CARD_SIGNOFF_TAB);
  if (signoffs) {
    const data = signoffs.getDataRange().getValues();
    const c = data[0].map(function (h) { return String(h).toLowerCase().trim(); }).indexOf("approved_by_username");
    for (let i = 1; c > -1 && i < data.length; i++) {
      if (String(data[i][c]).toLowerCase() === lower) signoffs.getRange(i + 1, c + 1).setValue(newName);
    }
  }
  if (typeof reportSchedules_ === "function") {
    const list = reportSchedules_();
    let changed = false;
    list.forEach(function (x) { if (String(x.createdBy).toLowerCase() === lower) { x.createdBy = newName; changed = true; } });
    if (changed) saveReportSchedules_(list);
  }
}

function deleteDynamicUser_(username) {
  if (!username) return response({ status: "error", message: "missing-username" });
  const sh = privateSs_().getSheetByName(DYNAMIC_USERS_TAB);
  if (!sh) return response({ status: "error", message: "no-sheet" });
  const data = sh.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).toLowerCase() === String(username).toLowerCase()) {
      sh.deleteRow(i + 1);
      return response({ status: "ok", username });
    }
  }
  return response({ status: "error", message: "user-not-found" });
}

// ── My account (Settings page) ────────────────────────────────────────────────
// A signed-in person reads and edits ONLY their own row, and only these fields:
// full name, phone, email, profile photo and password. Role, stations and every
// other access right stay with the administrators (User Management).
// Changing the email or the password needs the current password: the email is
// where password-reset codes go, so a borrowed session must not be able to move it.
const PROFILE_PHOTO_MAX_CHARS = 40000;   // data URL; a Sheets cell holds 50,000
function myRow_(session, addColumns) {
  const sh = privateSs_().getSheetByName(DYNAMIC_USERS_TAB);
  if (!sh) return null;
  const headers = addColumns
    ? headerIndex_(sh, ["phone", "photo"])
    : sh.getDataRange().getValues()[0].map(h => String(h).toLowerCase().trim());
  const data = sh.getDataRange().getValues();
  const uCol = headers.indexOf("username");
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][uCol]).toLowerCase() === String(session.username).toLowerCase()) {
      return { sh: sh, headers: headers, row: data[i], rowNum: i + 1 };
    }
  }
  return null;
}
function myProfile_(headers, row) {
  const u = dynamicUserRowToObject_(headers, row);
  u.photo = String(row[headers.indexOf("photo")] || "");
  // Directors get tracker emails only when they ask for them (Mail.gs).
  if (u.role === "director") u.wantsEmail = directorWantsMail_(u.username);
  return u;
}

function getMyProfile_(params) {
  const s = verifySession_(params.session);
  if (!s) return response({ status: "error", message: "unauthorized" });
  const me = myRow_(s, false);
  if (!me) return response({ status: "error", message: "user-not-found" });
  return response({ status: "ok", user: myProfile_(me.headers, me.row) });
}

function updateMyProfile_(params) {
  const s = verifySession_(params.session);
  if (!s) return response({ status: "error", message: "unauthorized" });
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  if (!d || typeof d !== "object") return response({ status: "error", message: "bad-json" });

  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const me = myRow_(s, true);
    if (!me) return response({ status: "error", message: "user-not-found" });
    const cur = myProfile_(me.headers, me.row);
    const out = {};          // column name -> new value; nothing is written until every check passes
    let needsPassword = false;

    if (d.fullName !== undefined) {
      const name = properName_(String(d.fullName).replace(/\s+/g, " ").trim(), s.username);
      if (name.length < 2 || name.length > 80) return response({ status: "error", message: "bad-name" });
      if (name !== cur.fullName) out.full_name = name;
    }
    if (d.phone !== undefined) {
      const phone = String(d.phone).trim();
      if (phone && !/^\+?[0-9][0-9 ()-]{6,19}$/.test(phone)) return response({ status: "error", message: "bad-phone" });
      if (phone !== cur.phone) out.phone = phone;
    }
    if (d.email !== undefined) {
      const email = String(d.email).trim().toLowerCase();
      if (email !== String(cur.email).trim().toLowerCase()) {
        const issue = emailProblem_(email);
        if (issue) return response({ status: "error", message: "bad-email", suggestion: issue.suggestion || "" });
        out.email = email;
        needsPassword = true;
      }
    }
    if (d.newPassword !== undefined && d.newPassword !== "") {
      if (String(d.newPassword).length < PASSWORD_MIN_LENGTH) return response({ status: "error", message: "weak-password" });
      needsPassword = true;
    }
    // A director switching tracker emails on or off (kept in Script Properties).
    if (d.wantsEmail !== undefined && cur.role === "director") setDirectorWantsMail_(s.username, d.wantsEmail === true);
    if (d.photo !== undefined) {
      const photo = String(d.photo || "");
      if (photo && (photo.length > PROFILE_PHOTO_MAX_CHARS || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(photo))) {
        return response({ status: "error", message: "bad-photo" });
      }
      if (photo !== cur.photo) out.photo = photo;
    }

    if (needsPassword) {
      // Same lock-out as the sign-in page, so this cannot be used to guess a password.
      const cache = CacheService.getScriptCache();
      const failKey = "loginfail_" + String(s.username).toLowerCase().trim().slice(0, 60);
      if (Number(cache.get(failKey) || 0) >= LOGIN_MAX_FAILS) return response({ status: "error", message: "too-many-attempts" });
      const stored = String(me.row[me.headers.indexOf("password")] || "");
      if (!d.currentPassword || !verifyPassword_(String(d.currentPassword), stored)) {
        cache.put(failKey, String(Number(cache.get(failKey) || 0) + 1), LOGIN_LOCK_SECONDS);
        return response({ status: "error", message: "wrong-password" });
      }
      cache.remove(failKey);
      if (d.newPassword) out.password = hashPassword_(String(d.newPassword));
    }

    Object.keys(out).forEach(function (name) {
      const c = me.headers.indexOf(name);
      if (c < 0) return;
      const cell = me.sh.getRange(me.rowNum, c + 1);
      if (name === "phone") cell.setNumberFormat("@");   // keep "+256…" and leading zeros as typed
      cell.setValue(out[name]);
      me.row[c] = out[name];
    });
    const cards = out.full_name ? carryNameOnCards_(s.username, cur.fullName, out.full_name) : 0;
    return response({
      status: "ok", user: myProfile_(me.headers, me.row),
      changed: Object.keys(out).filter(function (k) { return k !== "password"; }), passwordChanged: !!out.password,
      cardsRenamed: Math.max(cards, 0), nameShared: cards < 0,
    });
  } finally { lock.releaseLock(); }
}

// Travel Cards record who filed them by FULL NAME (submissions.submitted_by) and
// "My cards" / My Submissions find a person's cards by that name. So when
// someone corrects their name, their filed cards and open tasks are carried
// along; otherwise they would drop out of that person's lists.
// Returns how many cards were updated, or -1 when another account has the same
// old name (the cards cannot be told apart, so nothing is touched).
function carryNameOnCards_(username, oldName, newName) {
  const was = String(oldName || "").trim();
  if (!was || was === newName) return 0;
  const me = String(username).toLowerCase();
  const shared = allUsers_().some(function (u) {
    return String(u.username).toLowerCase() !== me && String(u.fullName || "").trim().toLowerCase() === was.toLowerCase();
  });
  if (shared) return -1;
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  let count = 0;
  const cardsSh = ss.getSheetByName("submissions");
  if (cardsSh) {
    const data = cardsSh.getDataRange().getValues();
    const c = data[0].map(function (h) { return String(h).toLowerCase().trim(); }).indexOf("submitted_by");
    for (let i = 1; c > -1 && i < data.length; i++) {
      if (String(data[i][c]).trim() === was) { cardsSh.getRange(i + 1, c + 1).setValue(newName); count++; }
    }
  }
  const tasksSh = ss.getSheetByName(TRAVEL_TASKS_TAB);
  if (tasksSh) {
    const data = tasksSh.getDataRange().getValues();
    const headers = data[0].map(function (h) { return String(h).toLowerCase().trim(); });
    const oCol = headers.indexOf("owner"), nCol = headers.indexOf("owner_name");
    for (let i = 1; oCol > -1 && nCol > -1 && i < data.length; i++) {
      if (String(data[i][oCol]).toLowerCase() === me) tasksSh.getRange(i + 1, nCol + 1).setValue(newName);
    }
  }
  return count;
}

// ── Signatures and Travel Card sign-offs ──────────────────────────────────────
// Supervisors and above (CARD_REVIEW_ROLES) upload a signature and set a 4-digit
// PIN. The signature goes on a card only when its approver enters that PIN.
//
// Everything here lives in the PRIVATE sheet: the tracker sheet can be read by
// anyone with its link, so no signature, PIN or email address is written there.
const SIGNATURE_MAX_CHARS = 45000;       // data URL; a Sheets cell holds 50,000
const SIGN_PIN_MAX_FAILS = 5;            // wrong PINs before a 10-minute pause
const SIGN_PIN_BLOCK_AFTER = 15;         // wrong PINs in a row before the PIN must be set again
const CARD_SIGNOFF_TAB = "card_signoffs";
const CARD_SIGNOFF_HEADERS = ["record_id", "approved_by_username", "approved_by_name", "approved_by_email", "approved_at", "signature", "signed_at"];

// A 4-digit PIN has only 10,000 values, so a plain hash of it could be worked
// back. The hash is keyed with a secret that never leaves Script Properties.
function pinSecret_() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty("sign_pin_secret");
  if (!secret) {
    secret = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty("sign_pin_secret", secret);
  }
  return secret;
}
function hashPin_(pin, salt) {
  salt = salt || Utilities.getUuid();
  return salt + "$" + Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(salt + ":" + pin, pinSecret_()));
}

// The signed-in person's row, with the signature columns.
function signerRow_(session) {
  const sh = privateSs_().getSheetByName(DYNAMIC_USERS_TAB);
  if (!sh) return null;
  const headers = headerIndex_(sh, ["signature", "pin_hash", "pin_fails"]);
  const data = sh.getDataRange().getValues();
  const uCol = headers.indexOf("username");
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][uCol]).toLowerCase() !== String(session.username).toLowerCase()) continue;
    const row = data[i];
    return {
      get: function (name) { return String(row[headers.indexOf(name)] || ""); },
      set: function (name, value) { sh.getRange(i + 1, headers.indexOf(name) + 1).setValue(value); row[headers.indexOf(name)] = value; },
    };
  }
  return null;
}
function signatureState_(me, role) {
  return {
    canSign: CARD_REVIEW_ROLES.indexOf(role) > -1,
    signature: me.get("signature"),
    hasPin: !!me.get("pin_hash"),
    pinBlocked: Number(me.get("pin_fails")) >= SIGN_PIN_BLOCK_AFTER,
  };
}

function getMySignature_(params) {
  const s = verifySession_(params.session);
  if (!s) return response({ status: "error", message: "unauthorized" });
  const me = signerRow_(s);
  if (!me) return response({ status: "error", message: "user-not-found" });
  return response(Object.assign({ status: "ok" }, signatureState_(me, s.role)));
}

// Replacing a signature or a PIN needs the account password, so someone at an
// unattended signed-in computer cannot set their own PIN and sign as you.
// Same lock-out as the sign-in page.
function passwordProblem_(username, me, given) {
  const cache = CacheService.getScriptCache();
  const failKey = "loginfail_" + String(username).toLowerCase().trim().slice(0, 60);
  if (Number(cache.get(failKey) || 0) >= LOGIN_MAX_FAILS) return "too-many-attempts";
  if (!given || !verifyPassword_(String(given), me.get("password"))) {
    cache.put(failKey, String(Number(cache.get(failKey) || 0) + 1), LOGIN_LOCK_SECONDS);
    return "wrong-password";
  }
  cache.remove(failKey);
  return "";
}

// An empty signature removes both the signature and the PIN.
function saveMySignature_(params) {
  const s = verifySession_(params.session);
  if (!s) return response({ status: "error", message: "unauthorized" });
  if (CARD_REVIEW_ROLES.indexOf(s.role) < 0) return response({ status: "error", message: "not-allowed" });
  const image = String(params.signature || "");
  if (image && (image.length > SIGNATURE_MAX_CHARS || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+\/=]+$/.test(image))) {
    return response({ status: "error", message: "bad-signature" });
  }
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const me = signerRow_(s);
    if (!me) return response({ status: "error", message: "user-not-found" });
    const problem = passwordProblem_(s.username, me, params.currentPassword);
    if (problem) return response({ status: "error", message: problem });
    me.set("signature", image);
    if (!image) { me.set("pin_hash", ""); me.set("pin_fails", ""); }
    return response(Object.assign({ status: "ok" }, signatureState_(me, s.role)));
  } finally { lock.releaseLock(); }
}

function setMySignPin_(params) {
  const s = verifySession_(params.session);
  if (!s) return response({ status: "error", message: "unauthorized" });
  if (CARD_REVIEW_ROLES.indexOf(s.role) < 0) return response({ status: "error", message: "not-allowed" });
  const pin = String(params.pin || "");
  if (!/^\d{4}$/.test(pin)) return response({ status: "error", message: "bad-pin" });
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const me = signerRow_(s);
    if (!me) return response({ status: "error", message: "user-not-found" });
    if (!me.get("signature")) return response({ status: "error", message: "no-signature" });
    const problem = passwordProblem_(s.username, me, params.currentPassword);
    if (problem) return response({ status: "error", message: problem });
    me.set("pin_hash", hashPin_(pin));
    me.set("pin_fails", "");
    CacheService.getScriptCache().remove("pinfail_" + String(s.username).toLowerCase());
    return response(Object.assign({ status: "ok" }, signatureState_(me, s.role)));
  } finally { lock.releaseLock(); }
}

// { signature } when the PIN is right, otherwise { error }.
function checkSignPin_(actor, pin) {
  if (CARD_REVIEW_ROLES.indexOf(actor.role) < 0) return { error: "not-allowed" };
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const me = signerRow_(actor);
    if (!me) return { error: "user-not-found" };
    const signature = me.get("signature"), stored = me.get("pin_hash");
    if (!signature || !stored) return { error: "no-signature-pin" };
    const fails = Number(me.get("pin_fails")) || 0;
    if (fails >= SIGN_PIN_BLOCK_AFTER) return { error: "pin-blocked" };
    const cache = CacheService.getScriptCache();
    const key = "pinfail_" + String(actor.username).toLowerCase();
    if (Number(cache.get(key) || 0) >= SIGN_PIN_MAX_FAILS) return { error: "pin-locked" };
    if (hashPin_(String(pin), stored.split("$")[0]) !== stored) {
      cache.put(key, String(Number(cache.get(key) || 0) + 1), LOGIN_LOCK_SECONDS);
      me.set("pin_fails", fails + 1);
      return { error: "wrong-pin" };
    }
    cache.remove(key);
    if (fails) me.set("pin_fails", "");
    return { signature: signature };
  } finally { lock.releaseLock(); }
}

function signoffSheet_() { return getOrCreate(privateSs_(), CARD_SIGNOFF_TAB, CARD_SIGNOFF_HEADERS); }
function readSignoff_(recordId) {
  const data = signoffSheet_().getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  for (let i = data.length - 1; i >= 1; i--) {
    if (String(data[i][headers.indexOf("record_id")]) !== String(recordId)) continue;
    const out = {};
    headers.forEach(function (h, c) { out[h] = data[i][c] instanceof Date ? data[i][c].toISOString() : String(data[i][c] || ""); });
    return out;
  }
  return null;
}
// Replaces the card's sign-off record; null removes it.
function writeSignoff_(recordId, record) {
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh = signoffSheet_();
    const data = sh.getDataRange().getValues();
    const idCol = data[0].map(h => String(h).toLowerCase().trim()).indexOf("record_id");
    for (let i = data.length - 1; i >= 1; i--) {
      if (String(data[i][idCol]) === String(recordId)) sh.deleteRow(i + 1);
    }
    if (record) appendRecords_(sh, CARD_SIGNOFF_HEADERS, [Object.assign({}, record, { record_id: recordId })]);
  } finally { lock.releaseLock(); }
}
function approvalRecord_(actor, signature) {
  const me = userRecord_(actor.username) || {};
  const now = new Date().toISOString();
  return {
    approved_by_username: actor.username, approved_by_name: me.fullName || actor.username,
    approved_by_email: me.email || "", approved_at: now,
    signature: signature || "", signed_at: signature ? now : "",
  };
}

// The account a card's free-text name points to: a username, or a full name
// only one account has. Never a guess between two people.
// People's names with capital letters: "amani kigozi" and "AMANI KIGOZI" become
// "Amani Kigozi". Words already in mixed case ("McDonald") are left as typed, and
// so are mock and test accounts. Same rule as properName in src/utils/names.js.
const MOCK_NAME_RE_ = /\b(test|tester|demo|mock|dummy|sample|example)\b/i;
function properName_(name, username) {
  const raw = String(name == null ? "" : name).replace(/\s+/g, " ").trim();
  if (!raw || MOCK_NAME_RE_.test(raw) || MOCK_NAME_RE_.test(String(username || ""))) return raw;
  return raw.split(" ").map(function (w) {
    if (!/[a-z]/i.test(w)) return w;
    const lower = w === w.toLowerCase(), upper = w === w.toUpperCase() && /[A-Z].*[A-Z]/.test(w);
    if (!lower && !upper) return w;
    return w.toLowerCase().replace(/(^|[-'.])([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); });
  }).join(" ");
}

function accountNamed_(name) {
  const want = String(name || "").trim().toLowerCase();
  if (!want) return null;
  const users = allUsers_();
  const byUsername = users.filter(function (u) { return String(u.username).toLowerCase() === want; });
  if (byUsername.length) return byUsername[0];
  const byName = users.filter(function (u) { return String(u.fullName || "").trim().toLowerCase() === want; });
  return byName.length === 1 ? byName[0] : null;
}
function isMyName_(username, name) {
  const want = String(name || "").trim().toLowerCase();
  const me = userRecord_(username) || {};
  return !!want && [me.fullName, username].some(function (n) { return String(n || "").trim().toLowerCase() === want; });
}
function signoffCard_(recordId) {
  const sh = SpreadsheetApp.openById(TRACKER_SHEET_ID).getSheetByName("submissions");
  if (!sh || !recordId) return null;
  const data = sh.getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  const at = function (row, name) { return String(row[headers.indexOf(name)] || "").trim(); };
  for (let i = 1; i < data.length; i++) {
    if (at(data[i], "record_id") !== String(recordId)) continue;
    return { submittedBy: at(data[i], "submitted_by"), status: at(data[i], "approval_status").toLowerCase(), reviewer: at(data[i], "reviewer") };
  }
  return null;
}
function cardSignoff_(recordId, card) {
  const filler = accountNamed_(card.submittedBy);
  const out = {
    filledBy: { name: card.submittedBy, email: (filler && filler.email) || "" },
    approvedBy: null,
  };
  if (card.status !== "approved") return out;
  const record = readSignoff_(recordId);
  if (record) {
    out.approvedBy = {
      username: record.approved_by_username, name: record.approved_by_name, email: record.approved_by_email,
      approvedAt: record.approved_at, signature: record.signature, signedAt: record.signed_at,
    };
  } else if (card.reviewer) {
    // Approved before sign-offs existed, or filed already approved.
    const who = accountNamed_(card.reviewer);
    out.approvedBy = { username: (who && who.username) || "", name: card.reviewer, email: (who && who.email) || "", approvedAt: "", signature: "", signedAt: "" };
  }
  return out;
}

// Readable by reviewers and by the person who filed the card.
function getCardSignoff_(params) {
  const s = verifySession_(params.session);
  if (!s) return response({ status: "error", message: "unauthorized" });
  const card = signoffCard_(params.recordId);
  if (!card) return response({ status: "error", message: "not-found" });
  if (CARD_REVIEW_ROLES.indexOf(s.role) < 0 && !isProdMgmt_(s) && !isMyName_(s.username, card.submittedBy)) {
    return response({ status: "error", message: "not-your-card" });
  }
  return response({ status: "ok", signoff: cardSignoff_(params.recordId, card) });
}

// Adds the approver's signature to a card that is already approved: only by the
// person recorded (or named) as its approver.
function signCard_(params) {
  const s = verifySession_(params.session);
  if (!s) return response({ status: "error", message: "unauthorized" });
  if (CARD_REVIEW_ROLES.indexOf(s.role) < 0) return response({ status: "error", message: "not-allowed" });
  const card = signoffCard_(params.recordId);
  if (!card) return response({ status: "error", message: "not-found" });
  if (card.status !== "approved") return response({ status: "error", message: "sign-needs-approval" });
  const record = readSignoff_(params.recordId);
  const mine = record
    ? String(record.approved_by_username).toLowerCase() === String(s.username).toLowerCase()
    : isMyName_(s.username, card.reviewer);
  if (!mine) return response({ status: "error", message: "not-the-approver" });
  const checked = checkSignPin_(s, params.pin);
  if (checked.error) return response({ status: "error", message: checked.error });
  const fresh = approvalRecord_(s, checked.signature);
  if (record) fresh.approved_at = record.approved_at;
  writeSignoff_(params.recordId, fresh);
  return response({ status: "ok", signoff: cardSignoff_(params.recordId, card) });
}

// ── Requests for more access (signed-in people) ───────────────────────────────
// Someone who already has an account asks for more: extra stations, another
// module (Bus Tracker, Cost Estimation, VIN register), reviewing cards, or
// anything else in their own words. The request is only a note to the
// administrators: nothing about the account changes until an administrator
// edits it in User Management and marks the request done.
const ACCESS_CHANGE_TAB = "AccessChangeRequests";
const ACCESS_CHANGE_HEADERS = ["id", "username", "full_name", "email", "stations", "extras", "reason",
  "status", "submitted_at", "processed_at", "processed_by", "admin_note"];
const ACCESS_CHANGE_MAX_PENDING = 3;

function accessChangeRow_(headers, row) {
  const at = function (name) { const c = headers.indexOf(name); return c < 0 ? "" : row[c]; };
  const arr = function (v) { try { const p = JSON.parse(v || "[]"); return Array.isArray(p) ? p : []; } catch (err) { return []; } };
  const iso = function (v) { return v instanceof Date ? v.toISOString() : String(v || ""); };
  return {
    id: String(at("id") || ""), username: String(at("username") || ""), fullName: String(at("full_name") || ""),
    email: String(at("email") || ""), stations: arr(at("stations")), extras: arr(at("extras")), reason: String(at("reason") || ""),
    status: String(at("status") || "pending"), submittedAt: iso(at("submitted_at")), processedAt: iso(at("processed_at")),
    processedBy: String(at("processed_by") || ""), adminNote: String(at("admin_note") || ""),
  };
}
function accessChangeRows_() {
  const sh = privateSs_().getSheetByName(ACCESS_CHANGE_TAB);
  if (!sh) return { sh: null, headers: ACCESS_CHANGE_HEADERS, list: [] };
  const data = sh.getDataRange().getValues();
  const headers = data[0].map(function (h) { return String(h).toLowerCase().trim(); });
  return { sh: sh, headers: headers, list: data.slice(1).map(function (r) { return accessChangeRow_(headers, r); }) };
}

function requestMoreAccess_(params) {
  const s = verifySession_(params.session);
  if (!s) return response({ status: "error", message: "unauthorized" });
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  const clean = function (list, max) {
    return (Array.isArray(list) ? list : []).map(function (x) { return String(x).trim().slice(0, 60); })
      .filter(function (x, i, a) { return x && a.indexOf(x) === i; }).slice(0, max);
  };
  const stations = clean(d.stations, 80), extras = clean(d.extras, 10);
  const reason = String(d.reason || "").trim().slice(0, 1000);
  if (!stations.length && !extras.length && reason.length < 5) return response({ status: "error", message: "nothing-requested" });

  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  let rec;
  try {
    const mine = accessChangeRows_().list.filter(function (r) { return r.username.toLowerCase() === String(s.username).toLowerCase() && r.status === "pending"; });
    if (mine.length >= ACCESS_CHANGE_MAX_PENDING) return response({ status: "error", message: "too-many-pending" });
    const me = userRecord_(s.username) || {};
    rec = {
      id: Utilities.getUuid(), username: s.username, full_name: me.fullName || "", email: me.email || "",
      stations: JSON.stringify(stations), extras: JSON.stringify(extras), reason: reason,
      status: "pending", submitted_at: new Date().toISOString(), processed_at: "", processed_by: "", admin_note: "",
    };
    appendRecords_(getOrCreate(privateSs_(), ACCESS_CHANGE_TAB, ACCESS_CHANGE_HEADERS), ACCESS_CHANGE_HEADERS, [rec]);
  } finally { lock.releaseLock(); }

  let notified = false;
  try {
    const admins = typeof adminEmails_ === "function" ? adminEmails_() : [];
    if (admins.length && mailRateOk_("notifyAdmins_count", 20)) {
      const e = function (x) { return mailEsc_(String(x == null ? "" : x).slice(0, 500)); };
      mailSend_({
        to: [admins[0]], bcc: admins.slice(1),
        subject: "[KMC Tracker] More access requested - " + String(rec.full_name || rec.username).slice(0, 80),
        html: mailCard_("#dc2626", "Request for more access", "KMC Bus Tracker · " + mailEsc_(mailKampalaNow_()),
          mailBox_('<p style="color:#94a3b8;font-size:13px;margin:0 0 16px;">Someone who already has an account is asking for more access.</p>' +
            mailTable_([
              ["Name", e(rec.full_name || "-"), "font-weight:700;"],
              ["Username", e(rec.username), "font-family:monospace;"],
              ["Stations", e(stations.join(", ") || "-")],
              ["Also asked for", e(extras.join(", ") || "-")],
            ]) + (reason ? '<p style="color:#94a3b8;font-size:12px;margin:14px 0 0;">Reason: ' + e(reason) + "</p>" : "")) +
          '<p style="color:#a5b4fc;font-size:12px;">Open <strong>User Management</strong>, change the account, then mark the request done.</p>'),
      });
      notified = true;
    }
  } catch (err) { notified = false; }
  return response({ status: "ok", id: rec.id, adminNotified: notified });
}

// Administrators see every request; everyone else sees their own.
function listAccessChangeRequests_(params) {
  const s = verifySession_(params.session);
  if (!s) return response({ status: "error", message: "unauthorized" });
  const admin = ADMIN_ROLES.indexOf(s.role) > -1;
  const list = accessChangeRows_().list.filter(function (r) {
    return r.id && (admin || r.username.toLowerCase() === String(s.username).toLowerCase());
  }).sort(function (a, b) { return a.submittedAt < b.submittedAt ? 1 : -1; }).slice(0, 200);
  return response({ status: "ok", requests: list, admin: admin });
}

// An administrator closes a request as "done" (after editing the account in
// User Management) or "declined". This never changes the account itself.
function resolveAccessChangeRequest_(params) {
  const s = verifySession_(params.session);
  if (!s || ADMIN_ROLES.indexOf(s.role) < 0) return response({ status: "error", message: "unauthorized" });
  const status = String(params.status || "");
  if (["done", "declined"].indexOf(status) < 0) return response({ status: "error", message: "bad-status" });
  const rows = accessChangeRows_();
  if (!rows.sh) return response({ status: "error", message: "request-not-found" });
  const idCol = rows.headers.indexOf("id");
  const data = rows.sh.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idCol]) !== String(params.id)) continue;
    const set = function (name, v) { const c = rows.headers.indexOf(name); if (c > -1) rows.sh.getRange(i + 1, c + 1).setValue(v); };
    set("status", status); set("processed_at", new Date().toISOString()); set("processed_by", s.username);
    set("admin_note", String(params.note || "").slice(0, 500));
    return response({ status: "ok", id: String(params.id) });
  }
  return response({ status: "error", message: "request-not-found" });
}

// One account by username (never includes the password), or null.
function userRecord_(username) {
  const sh = privateSs_().getSheetByName(DYNAMIC_USERS_TAB);
  if (!sh || !username) return null;
  const data = sh.getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  const uCol = headers.indexOf("username");
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][uCol]).toLowerCase() === String(username).toLowerCase()) return dynamicUserRowToObject_(headers, data[i]);
  }
  return null;
}
function allUsers_() {
  const sh = privateSs_().getSheetByName(DYNAMIC_USERS_TAB);
  if (!sh) return [];
  const data = sh.getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  return data.slice(1).filter(r => r[headers.indexOf("username")]).map(r => dynamicUserRowToObject_(headers, r));
}

// ── Open tasks (Start/End Travel Card) ────────────────────────────────────────
// A task is a station job someone has STARTED and not yet closed. It lives here
// (not only in the browser) so it follows the person to another device and so
// runTravelTaskReminders (Mail file) can email them to close it: once at the
// expected end of the station time, then every 6 hours until it is closed.
const TRAVEL_TASKS_TAB = "travel_tasks";
const TRAVEL_TASK_HEADERS = [
  "task_id", "owner", "owner_name", "status", "started_at", "expected_end", "closed_at",
  "project", "bus_model", "vin", "production_line", "station", "station_code", "designed_min",
  "activities", "record_id", "reminder_count", "last_reminder_at", "updated_at",
  "job_order_id", "vins", "waste",
  // source "legacy": a past run filled in after the fact; note: who ran it.
  "source", "note",
];
const TRAVEL_TASK_STATUSES = ["open", "closed", "discarded"];

function travelTaskRow_(headers, row) {
  const at = name => row[headers.indexOf(name)];
  let activities = [];
  try { activities = JSON.parse(at("activities") || "[]"); } catch (err) { activities = []; }
  const iso = v => (v instanceof Date ? v.toISOString() : String(v || ""));
  return {
    id: String(at("task_id")), owner: String(at("owner") || ""), ownerName: String(at("owner_name") || ""),
    status: String(at("status") || "open"), startedAt: iso(at("started_at")), expectedEnd: iso(at("expected_end")),
    closedAt: iso(at("closed_at")), project: String(at("project") || ""), busModel: String(at("bus_model") || ""),
    vin: String(at("vin") || ""), line: String(at("production_line") || ""), station: String(at("station") || ""),
    stationCode: String(at("station_code") || ""), designedMin: Number(at("designed_min")) || 0,
    activities: Array.isArray(activities) ? activities : [], recordId: String(at("record_id") || ""),
    reminderCount: Number(at("reminder_count")) || 0, lastReminderAt: iso(at("last_reminder_at")),
    updatedAt: iso(at("updated_at")),
    jobOrderId: String(at("job_order_id") || ""), vins: (function () { try { const v = JSON.parse(at("vins") || "[]"); return Array.isArray(v) ? v : []; } catch (err) { return []; } })(),
    waste: (function () { try { const v = JSON.parse(at("waste") || "[]"); return Array.isArray(v) ? v : []; } catch (err) { return []; } })(),
    source: String(at("source") || ""), note: String(at("note") || ""),
  };
}

// Create or update one task (matched on task_id). Only its owner (or an
// administrator) may change it.
function saveTravelTask_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  if (!d.id || !/^[\w-]{6,64}$/.test(String(d.id))) return response({ status: "error", message: "missing-id" });
  if (d.status && TRAVEL_TASK_STATUSES.indexOf(d.status) < 0) return response({ status: "error", message: "bad-status" });

  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh = getOrCreate(SpreadsheetApp.openById(TRACKER_SHEET_ID), TRAVEL_TASKS_TAB, TRAVEL_TASK_HEADERS);
    headerIndex_(sh, TRAVEL_TASK_HEADERS);   // adds columns new since the tab was made (waste)
    const data = sh.getDataRange().getValues();
    const headers = data[0].map(h => String(h).toLowerCase().trim());
    const idCol = headers.indexOf("task_id");
    const now = new Date().toISOString();
    const clip = (v, n) => String(v == null ? "" : v).slice(0, n || 300);
    const acts = JSON.stringify((Array.isArray(d.activities) ? d.activities : []).slice(0, 200).map(a => ({
      name: clip(a && a.name, 500), doneAt: clip(a && a.doneAt, 40), added: !!(a && a.added),
    })));
    // Machine Shop waste per specification: [{ spec, material, amount, unit }].
    const waste = JSON.stringify((Array.isArray(d.waste) ? d.waste : []).slice(0, 100).map(w => ({
      spec: clip(w && w.spec, 60), material: clip(w && w.material, 60), unit: clip(w && w.unit, 20),
      amount: w && w.amount !== "" && w.amount != null && Number(w.amount) >= 0 ? Number(w.amount) : "",
    })));

    for (let i = 1; i < data.length; i++) {
      if (String(data[i][idCol]) !== String(d.id)) continue;
      const cur = travelTaskRow_(headers, data[i]);
      if (cur.owner.toLowerCase() !== String(user.username).toLowerCase() && ADMIN_ROLES.indexOf(user.role) < 0) {
        return response({ status: "error", message: "not-your-task" });
      }
      const set = (name, v) => { const c = headers.indexOf(name); if (c > -1) sh.getRange(i + 1, c + 1).setValue(v); };
      if (d.status) set("status", d.status);
      if (d.status && d.status !== "open" && cur.status === "open") set("closed_at", clip(d.closedAt || now, 40));
      if (d.startedAt) set("started_at", clip(d.startedAt, 40));
      if (d.expectedEnd) set("expected_end", clip(d.expectedEnd, 40));
      if (d.activities) set("activities", acts);
      if (Array.isArray(d.waste)) set("waste", waste);
      if (d.recordId) set("record_id", clip(d.recordId, 80));
      set("updated_at", now);
      return response({ status: "ok", id: d.id });
    }

    // New task. A person may have several open at once.
    if (!d.stationCode || !d.startedAt) return response({ status: "error", message: "missing-fields" });
    const me = userRecord_(user.username);
    appendRecords_(sh, TRAVEL_TASK_HEADERS, [{
      task_id: clip(d.id, 64), owner: user.username, owner_name: clip((me && me.fullName) || d.ownerName || user.username, 120),
      status: d.status || "open", started_at: clip(d.startedAt, 40), expected_end: clip(d.expectedEnd, 40),
      closed_at: d.status && d.status !== "open" ? clip(d.closedAt || now, 40) : "", project: clip(d.project), bus_model: clip(d.busModel, 40), vin: clip(d.vin, 80),
      production_line: clip(d.line), station: clip(d.station), station_code: clip(d.stationCode, 40),
      designed_min: Number(d.designedMin) || 0, activities: acts, record_id: "",
      reminder_count: 0, last_reminder_at: "", updated_at: now,
      job_order_id: clip(d.jobOrderId, 40), vins: JSON.stringify((Array.isArray(d.vins) ? d.vins : []).slice(0, 200).map(v => clip(v, 20))),
      waste: waste, source: d.source === "legacy" ? "legacy" : "", note: clip(d.note, 300),
    }]);
    return response({ status: "ok", id: d.id, created: true });
  } finally { lock.releaseLock(); }
}

// The caller's own tasks: every open one plus those closed in the last 30 days.
function listTravelTasks_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  const sh = SpreadsheetApp.openById(TRACKER_SHEET_ID).getSheetByName(TRAVEL_TASKS_TAB);
  if (!sh) return response({ status: "ok", tasks: [] });
  const data = sh.getDataRange().getValues();
  const headers = data[0].map(h => String(h).toLowerCase().trim());
  const since = Date.now() - 30 * 24 * 3600 * 1000;
  const tasks = data.slice(1).map(r => travelTaskRow_(headers, r)).filter(t =>
    t.id && t.owner.toLowerCase() === String(user.username).toLowerCase() &&
    (t.status === "open" || new Date(t.closedAt || t.updatedAt).getTime() > since));
  return response({ status: "ok", tasks: tasks });
}

// ── Project VIN register (Type Approvals) ─────────────────────────────────────
// People with the "typeapproval" additional role (or an admin) upload a CSV of
// VINs for a bus project. The server merges it into the shared catalog's
// projectVins: VINs already on the project are left as they are (their bus
// model is filled in or corrected if the upload gives one), new ones are added,
// and VINs that belong to another project or are not valid are refused.
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

function readCatalogJson_() {
  const sh = SpreadsheetApp.openById(TRACKER_SHEET_ID).getSheetByName("Catalog");
  if (!sh) return {};
  const rows = sh.getDataRange().getValues().slice(1)
    .filter(function (r) { return /^catalog(\.\d+)?$/.test(String(r[0]).trim()); })
    .map(function (r) { const k = String(r[0]).trim(); return { i: k === "catalog" ? 0 : Number(k.split(".")[1]), v: String(r[1]) }; })
    .sort(function (a, b) { return a.i - b.i; });
  if (!rows.length) return {};
  try { return JSON.parse(rows.map(function (r) { return r.v; }).join("")) || {}; } catch (err) { return null; }
}

function hasExtraRole_(username, role) {
  const me = userRecord_(username);
  return !!(me && Array.isArray(me.roles) && me.roles.indexOf(role) > -1);
}

function uploadProjectVins_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  if (ADMIN_ROLES.indexOf(user.role) < 0 && !hasExtraRole_(user.username, "typeapproval")) {
    return response({ status: "error", message: "not-type-approvals" });
  }
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  const project = String(d.project || "").trim();
  if (!project) return response({ status: "error", message: "missing-project" });
  const rows = Array.isArray(d.rows) ? d.rows.slice(0, 2000) : [];

  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const cat = readCatalogJson_();
    if (cat === null) return response({ status: "error", message: "catalog-unreadable" });
    const known = (cat.projects || []).some(function (p) { return p && String(p.name).trim() === project; });
    if (!known) return response({ status: "error", message: "unknown-project" });
    cat.projectVins = cat.projectVins || {};
    const list = (cat.projectVins[project] || []).map(function (v) { return { vin: String(v.vin || "").toUpperCase(), model: v.model || "" }; });
    const elsewhere = {};
    Object.keys(cat.projectVins).forEach(function (p) {
      if (p === project) return;
      (cat.projectVins[p] || []).forEach(function (v) { elsewhere[String(v.vin || "").toUpperCase()] = p; });
    });
    const out = { added: [], existing: [], updated: [], otherProject: [], wrongProject: [], invalid: [], repeated: [] };
    const seen = {};
    rows.forEach(function (r) {
      const vin = String(r && r.vin || "").trim().toUpperCase().replace(/\s+/g, "");
      const rowProject = String(r && r.project || "").trim();
      const model = String(r && r.model || "").trim().slice(0, 40);
      if (!vin) return;
      if (rowProject && rowProject.toLowerCase() !== project.toLowerCase()) { out.wrongProject.push(vin); return; }
      if (!VIN_RE.test(vin)) { out.invalid.push(vin); return; }
      if (seen[vin]) { out.repeated.push(vin); return; }
      seen[vin] = true;
      if (elsewhere[vin]) { out.otherProject.push(vin + " (" + elsewhere[vin] + ")"); return; }
      const cur = list.filter(function (v) { return v.vin === vin; })[0];
      if (cur) {
        if (model && cur.model !== model) { cur.model = model; out.updated.push(vin); }
        else out.existing.push(vin);
        return;
      }
      list.push({ vin: vin, model: model });
      out.added.push(vin);
    });
    if (out.added.length || out.updated.length) {
      cat.projectVins[project] = list;
      const saved = JSON.parse(saveCatalog_(JSON.stringify(cat)).getContent());
      if (saved.status !== "ok") return response({ status: "error", message: "save-failed" });
    }
    return response({ status: "ok", project: project, total: list.length, result: out });
  } finally { lock.releaseLock(); }
}

// ── Machine Shop job orders ───────────────────────────────────────────────────
// A Machine Shop supervisor sets up a job order: project, bus model, VINs and
// the parts to cut (copied from that model's cut list, then edited). Operators
// pick a machine for each material specification (remembered for next time),
// then run each machine as a Start/End task whose activities are its parts.
const JOB_ORDERS_TAB = "job_orders";
const JOB_ORDER_HEADERS = ["id", "project", "bus_model", "vins", "status", "items", "spec_machines", "notes",
  "created_by", "created_by_name", "created_at", "updated_at",
  // Other (non-bus) projects and the supervisors' tools. kind: "bus" | "other";
  // line: Machine Shop | Paint Shop | Parts Making; activities: the steps of a
  // Paint Shop / Parts Making order; comments: supervisors' notes to the
  // operators; status "deleted" keeps the row with who, when and why.
  "kind", "line", "project_id", "title", "activities", "due_date", "comments", "legacy",
  "deleted_by", "deleted_at", "delete_reason",
  // Review once the work is done: a supervisor of the line approves it or
  // sends it back (review_status "approved" | "returned"; blank = not yet).
  "review_status", "reviewed_by", "reviewed_by_name", "reviewed_at", "review_note",
  // Drawings attached to the job order: [{ id, driveId, name, size, by, at }],
  // the files themselves gzipped in a private Drive folder.
  "files"];
const JO_LINES = ["Machine Shop", "Paint Shop", "Parts Making"];
const CUT_LISTS_TAB = "cut_lists";
const CUT_LIST_HEADERS = ["bus_model", "items", "updated_by", "updated_at"];
const JO_SETTINGS_TAB = "jo_settings";
const JO_CELL_MAX = 45000;

// The job-order lines a person works on, from their assigned stations and
// lines: Machine Shop (B01-B03, MACHINE), Parts Making (frame parts B04 and up,
// welding W..; BODY, FRAME) and Paint Shop (P.., PAINT). Same rule as the
// site's lineScope (src/data/jobOrders.js).
function joLineScope_(stations, lines) {
  const st = (stations || []).map(function (c) { return String(c).toUpperCase(); });
  const ln = lines || [];
  const out = [];
  if (st.some(function (c) { return /^B0[1-3]-/.test(c); }) || ln.indexOf("MACHINE") > -1) out.push("Machine Shop");
  if (st.some(function (c) { return /^(B0[4-9]|B1\d|W)/.test(c); }) || ln.indexOf("BODY") > -1 || ln.indexOf("FRAME") > -1) out.push("Parts Making");
  if (st.some(function (c) { return /^P/.test(c); }) || ln.indexOf("PAINT") > -1) out.push("Paint Shop");
  return out;
}
// The production line a station code belongs to (prefix rule), for counting
// how many lines someone oversees.
function joStationLine_(code) {
  const c = String(code || "").toUpperCase();
  if (/^B0[1-3]-/.test(c)) return "MACHINE";
  if (/^B/.test(c)) return "BODY";
  if (/^W/.test(c)) return "FRAME";
  if (/^E/.test(c)) return "ELECTRO";
  if (/^(C01|CQ-01)/.test(c)) return "CHASSIS1";
  if (/^(C02|CQ-02)/.test(c)) return "CHASSIS2";
  if (/^P/.test(c)) return "PAINT";
  if (/^T/.test(c)) return "TRIM";
  if (/^Q/.test(c)) return "QA";
  return c.split("-")[0];
}
// Admins, directors, and supervisors or managers who oversee more than one
// production line see job orders on every line (viewing only; changing them
// still needs that line, see manageLines_).
function seesAllJobLines_(role, stations, lines) {
  if (ADMIN_ROLES.indexOf(role) > -1 || role === "director") return true;
  if (["supervisor", "manager"].indexOf(role) < 0) return false;
  const seen = {};
  (stations || []).forEach(function (c) { if (c) seen[joStationLine_(c)] = true; });
  (lines || []).forEach(function (l) { if (l) seen[String(l)] = true; });
  return Object.keys(seen).length > 1;
}
function userLineScope_(user) {
  const me = userRecord_(user.username) || {};
  if (seesAllJobLines_(user.role, me.assignedStations, me.assignedLines)) return JO_LINES.slice();
  return joLineScope_(me.assignedStations, me.assignedLines);
}
// Lines whose job orders this person may set up, edit, comment on and delete.
function manageLines_(user) {
  if (!user) return [];
  if (ADMIN_ROLES.indexOf(user.role) > -1) return JO_LINES.slice();
  if (["supervisor", "manager", "director"].indexOf(user.role) < 0) return [];
  const me = userRecord_(user.username) || {};
  return joLineScope_(me.assignedStations, me.assignedLines);   // their own lines only
}
function canManageLine_(user, line) { return manageLines_(user).indexOf(line) > -1; }
// Supervisors, managers and directors given Other Projects access lead that work.
function leadsOtherProjects_(user) {
  if (!user || ["supervisor", "manager", "director"].indexOf(user.role) < 0) return false;
  return hasExtraRole_(user.username, "otherprojects") || hasExtraRole_(user.username, "projectsonly");
}
function canManageJobs_(user) { return canManageLine_(user, "Machine Shop"); }
const lineError_ = function (line) { return line === "Machine Shop" ? "not-machine-shop-supervisor" : "not-line-supervisor"; };

function otherProjects_() { const s = joSettingsGet_(); return Array.isArray(s.otherProjects) ? s.otherProjects : []; }

function joJson_(v, fallback) { try { const x = JSON.parse(v || ""); return x == null ? fallback : x; } catch (err) { return fallback; } }
const joClip_ = function (v, n) { return String(v == null ? "" : v).trim().slice(0, n || 200); };

// One cut-list / job-order line, tidied.
function joItem_(x, i) {
  x = x || {};
  return {
    id: joClip_(x.id || ("i" + i), 40), balloon: joClip_(x.balloon, 20), code: joClip_(x.code, 60), name: joClip_(x.name, 120),
    qty: Math.max(0, Math.min(100000, Number(x.qty) || 0)), spec: joClip_(x.spec, 60), remarks: joClip_(x.remarks, 300),
    length: joClip_(x.length, 30), mitre: joClip_(x.mitre, 60), material: joClip_(x.material, 60),
    groupNote: joClip_(x.groupNote, 200), vin: joClip_(x.vin, 20), cut: x.cut !== false,
  };
}

function joSettingsGet_() {
  const sh = SpreadsheetApp.openById(TRACKER_SHEET_ID).getSheetByName(JO_SETTINGS_TAB);
  const out = {};
  if (!sh) return out;
  sh.getDataRange().getValues().slice(1).forEach(function (r) { if (r[0]) out[String(r[0])] = joJson_(r[1], null); });
  return out;
}
function joSettingsSet_(key, value) {
  const sh = getOrCreate(SpreadsheetApp.openById(TRACKER_SHEET_ID), JO_SETTINGS_TAB, ["key", "value", "updated_at"]);
  const text = JSON.stringify(value);
  if (text.length > JO_CELL_MAX) throw new Error("too-big");
  const data = sh.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === key) { sh.getRange(i + 1, 2, 1, 2).setValues([[text, new Date().toISOString()]]); return; }
  }
  sh.appendRow([key, text, new Date().toISOString()]);
}

function jobOrderRow_(h, r) {
  const at = function (n) { return r[h.indexOf(n)]; };
  const iso = function (v) { return v instanceof Date ? v.toISOString() : String(v || ""); };
  return {
    id: String(at("id") || ""), project: String(at("project") || ""), busModel: String(at("bus_model") || ""),
    vins: joJson_(at("vins"), []), status: String(at("status") || "open"), items: joJson_(at("items"), []),
    specMachines: joJson_(at("spec_machines"), {}), notes: String(at("notes") || ""),
    createdBy: String(at("created_by") || ""), createdByName: String(at("created_by_name") || ""),
    createdAt: iso(at("created_at")), updatedAt: iso(at("updated_at")),
    kind: String(at("kind") || "") === "other" ? "other" : "bus", line: String(at("line") || "") || "Machine Shop",
    projectId: String(at("project_id") || ""), title: String(at("title") || ""), activities: joJson_(at("activities"), []),
    dueDate: iso(at("due_date")).slice(0, 10), comments: joJson_(at("comments"), []), legacy: String(at("legacy") || "") === "yes",
    deletedBy: String(at("deleted_by") || ""), deletedAt: iso(at("deleted_at")), deleteReason: String(at("delete_reason") || ""),
    reviewStatus: String(at("review_status") || ""), reviewedBy: String(at("reviewed_by") || ""),
    reviewedByName: String(at("reviewed_by_name") || ""), reviewedAt: iso(at("reviewed_at")), reviewNote: String(at("review_note") || ""),
    // The Drive file stays on the server: the site asks for a file by its id.
    files: joJson_(at("files"), []).map(function (f) { return { id: f.id, name: f.name, size: f.size, by: f.by, at: f.at, download: f.download !== false }; }),
  };
}

// One Paint Shop / Parts Making step, tidied.
function joActivity_(x, i) {
  x = x || {};
  return { id: joClip_(x.id || ("a" + i), 40), name: joClip_(x.name, 200), qty: x.qty === "" || x.qty == null ? "" : Math.max(0, Math.min(100000, Number(x.qty) || 0)),
    unit: joClip_(x.unit, 20), notes: joClip_(x.notes, 300) };
}

// The job_orders tab with every current column, and its rows.
function jobOrdersSheet_() {
  const sh = getOrCreate(SpreadsheetApp.openById(TRACKER_SHEET_ID), JOB_ORDERS_TAB, JOB_ORDER_HEADERS);
  headerIndex_(sh, JOB_ORDER_HEADERS);   // adds columns new since the tab was made
  const data = sh.getDataRange().getValues();
  return { sh: sh, data: data, h: data[0].map(function (x) { return String(x).toLowerCase().trim(); }) };
}
function findJobOrder_(t, id) {
  for (let i = 1; i < t.data.length; i++) {
    if (String(t.data[i][t.h.indexOf("id")]) === String(id)) return { row: i + 1, job: jobOrderRow_(t.h, t.data[i]) };
  }
  return null;
}

// Start/End tasks filed against job orders (machine runs), for the job
// tracker, the edit lock and reports. `ids`: only these job orders.
function jobRuns_(ss, ids) {
  const sh = ss.getSheetByName(TRAVEL_TASKS_TAB);
  if (!sh) return [];
  const data = sh.getDataRange().getValues();
  const h = data[0].map(function (x) { return String(x).toLowerCase().trim(); });
  if (h.indexOf("job_order_id") < 0) return [];
  // Runs on projects tracked unit by unit (job_order_id "PU:<project>") are
  // always returned: there is no job order row for them.
  return data.slice(1).map(function (r) { return travelTaskRow_(h, r); }).filter(function (t) {
    return t.id && t.jobOrderId && t.status !== "discarded" && (!ids || ids[t.jobOrderId] || String(t.jobOrderId).indexOf("PU:") === 0);
  }).map(function (t) {
    return { id: t.id, jobOrderId: t.jobOrderId, status: t.status, owner: t.owner, ownerName: t.ownerName,
      stationCode: t.stationCode, station: t.station, startedAt: t.startedAt, closedAt: t.closedAt, updatedAt: t.updatedAt,
      designedMin: t.designedMin, activities: t.activities, waste: t.waste, source: t.source, note: t.note,
      vin: t.vin, line: t.line, project: t.project };
  });
}

function listJobData_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const since = Date.now() - 60 * 24 * 3600 * 1000;
  let jobOrders = [];
  const jsh = ss.getSheetByName(JOB_ORDERS_TAB);
  if (jsh) {
    const data = jsh.getDataRange().getValues();
    const h = data[0].map(function (x) { return String(x).toLowerCase().trim(); });
    jobOrders = data.slice(1).map(function (r) { return jobOrderRow_(h, r); })
      .filter(function (j) { return j.id && (j.status === "open" || new Date(j.updatedAt).getTime() > since); });
  }
  const cutLists = {};
  const csh = ss.getSheetByName(CUT_LISTS_TAB);
  if (csh) {
    const data = csh.getDataRange().getValues();
    const h = data[0].map(function (x) { return String(x).toLowerCase().trim(); });
    data.slice(1).forEach(function (r) {
      const m = String(r[h.indexOf("bus_model")] || "");
      if (m) cutLists[m] = { items: joJson_(r[h.indexOf("items")], []), updatedBy: String(r[h.indexOf("updated_by")] || ""), updatedAt: String(r[h.indexOf("updated_at")] || "") };
    });
  }
  const s = joSettingsGet_();
  const ids = {};
  jobOrders.forEach(function (j) { ids[j.id] = true; });
  const manage = manageLines_(user);
  return response({ status: "ok", jobOrders: jobOrders, cutLists: cutLists, runs: jobRuns_(ss, ids),
    settings: { materials: s.materials || null, specMachines: s.specMachines || {} },
    otherProjects: Array.isArray(s.otherProjects) ? s.otherProjects : [],
    canManage: manage.indexOf("Machine Shop") > -1, manageLines: manage, scope: userLineScope_(user) });
}

// Machine Shop report for a period: the job orders worked on, set up or still
// open in it, with all their runs. The browser adds it up (buildJobReport).
function jobReport_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  const from = String(d.from || ""), to = String(d.to || "");
  if (!from || !to || !(from < to)) return response({ status: "error", message: "bad-period" });
  const ss = SpreadsheetApp.openById(TRACKER_SHEET_ID);
  const jsh = ss.getSheetByName(JOB_ORDERS_TAB);
  if (!jsh) return response({ status: "ok", jobOrders: [], runs: [] });
  const data = jsh.getDataRange().getValues();
  const h = data[0].map(function (x) { return String(x).toLowerCase().trim(); });
  const all = data.slice(1).map(function (r) { return jobOrderRow_(h, r); }).filter(function (j) { return j.id && j.createdAt < to; });
  const runs = jobRuns_(ss, null);
  const touched = {};
  runs.forEach(function (r) {
    if (r.startedAt < to && (r.status === "open" || (r.closedAt || r.updatedAt) >= from)) touched[r.jobOrderId] = true;
  });
  const jobOrders = all.filter(function (j) { return touched[j.id] || j.status === "open" || j.updatedAt >= from; });
  const ids = {};
  jobOrders.forEach(function (j) { ids[j.id] = true; });
  return response({ status: "ok", jobOrders: jobOrders, runs: runs.filter(function (r) { return ids[r.jobOrderId]; }) });
}

function saveJobOrder_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  const kind = d.kind === "other" ? "other" : "bus";
  const line = kind === "bus" ? "Machine Shop" : joClip_(d.line, 40);
  if (JO_LINES.indexOf(line) < 0) return response({ status: "error", message: "bad-line" });
  // Supervisors of the line set up job orders. Anyone on the line may file a
  // legacy one (an old job, filled in after the fact): it is saved closed.
  const legacy = !!d.legacy && !d.id;
  if (!canManageLine_(user, line) && !(legacy && (userLineScope_(user).indexOf(line) > -1 || ADMIN_ROLES.indexOf(user.role) > -1))) {
    return response({ status: "error", message: lineError_(line) });
  }
  let project = joClip_(d.project, 120);
  const busModel = kind === "bus" ? joClip_(d.busModel, 40) : "";
  const projectId = kind === "other" ? joClip_(d.projectId, 40).toUpperCase() : "";
  // Bus job orders: the VINs. Other projects: optionally one VIN or machine serial number.
  const vins = (Array.isArray(d.vins) ? d.vins : []).map(function (v) { return joClip_(v, kind === "bus" ? 20 : 40).toUpperCase(); })
    .filter(Boolean).slice(0, kind === "bus" ? 200 : 1);
  const items = (Array.isArray(d.items) ? d.items : []).slice(0, 400).map(joItem_);
  const activities = (Array.isArray(d.activities) ? d.activities : []).slice(0, 200).map(joActivity_).filter(function (a) { return a.name; });
  if (kind === "bus") {
    if (!project || !busModel) return response({ status: "error", message: "missing-project-or-model" });
    if (!vins.length) return response({ status: "error", message: "missing-vins" });
  } else {
    const p = otherProjects_().filter(function (x) { return String(x.id).toUpperCase() === projectId; })[0];
    if (!p) return response({ status: "error", message: "unknown-other-project" });
    project = p.name;
  }
  if (line === "Machine Shop" && !items.length) return response({ status: "error", message: "missing-items" });
  if (line !== "Machine Shop" && !activities.length) return response({ status: "error", message: "missing-activities" });
  const status = legacy ? "closed" : ["open", "closed"].indexOf(d.status) > -1 ? d.status : "open";
  const itemsText = JSON.stringify(items), actsText = JSON.stringify(activities);
  if (itemsText.length > JO_CELL_MAX || actsText.length > JO_CELL_MAX) return response({ status: "error", message: "too-many-items" });
  const now = new Date().toISOString();
  const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(d.dueDate || "")) ? String(d.dueDate) : "";

  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const t = jobOrdersSheet_();
    if (d.id) {
      const f = findJobOrder_(t, d.id);
      if (!f) return response({ status: "error", message: "job-order-not-found" });
      if (!canManageLine_(user, f.job.line)) return response({ status: "error", message: lineError_(f.job.line) });
      if (f.job.status === "deleted") return response({ status: "error", message: "job-order-deleted" });
      const set = function (n, v) { const c = t.h.indexOf(n); if (c > -1) t.sh.getRange(f.row, c + 1).setValue(v); };
      // Close / reopen only.
      if (d.statusOnly) { set("status", status); set("updated_at", now); return response({ status: "ok", id: String(d.id) }); }
      // Once work has run on it, the order stays as it was worked, except
      // when its reviewer corrects it (reviewEdit), which is noted on it.
      const only = {}; only[String(d.id)] = true;
      if (!d.reviewEdit && jobRuns_(SpreadsheetApp.openById(TRACKER_SHEET_ID), only).length) return response({ status: "error", message: "job-order-started" });
      if (d.reviewEdit) {
        const me = userRecord_(user.username) || {};
        const comments = (Array.isArray(f.job.comments) ? f.job.comments : []).concat([{
          by: user.username, byName: joClip_(me.fullName || user.username, 120), at: now, text: "Job order corrected during review.",
        }]).slice(-50);
        set("comments", JSON.stringify(comments));
      }
      set("project", project); set("bus_model", busModel); set("vins", JSON.stringify(vins)); set("status", status);
      set("items", itemsText); set("activities", actsText); set("notes", joClip_(d.notes, 500)); set("updated_at", now);
      set("project_id", projectId); set("title", joClip_(d.title, 200)); set("due_date", dueDate);
      if (d.specMachines && typeof d.specMachines === "object") set("spec_machines", JSON.stringify(d.specMachines));
      return response({ status: "ok", id: String(d.id) });
    }
    const stamp = new Date(Date.now() + 3 * 3600000).toISOString().slice(2, 10).replace(/-/g, "");   // yyMMdd, Kampala (UTC+3)
    const id = (kind === "other" ? "OP-" : "JO-") + stamp + "-" + Utilities.getUuid().replace(/-/g, "").slice(0, 4).toUpperCase();
    const me = userRecord_(user.username) || {};
    appendRecords_(t.sh, JOB_ORDER_HEADERS, [{
      id: id, project: project, bus_model: busModel, vins: JSON.stringify(vins), status: status, items: itemsText,
      spec_machines: JSON.stringify(d.specMachines && typeof d.specMachines === "object" ? d.specMachines : {}),
      notes: joClip_(d.notes, 500), created_by: user.username, created_by_name: joClip_(me.fullName || user.username, 120),
      created_at: now, updated_at: now, kind: kind, line: line, project_id: projectId, title: joClip_(d.title, 200),
      activities: actsText, due_date: dueDate, comments: "[]", legacy: legacy ? "yes" : "",
    }]);
    return response({ status: "ok", id: id });
  } finally { lock.releaseLock(); }
}

// A supervisor of the job order's line deletes it, giving a reason. The row
// stays (status "deleted", with who, when and why) so its runs keep their
// history; it no longer shows to operators.
function deleteJobOrder_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  const reason = joClip_(d.reason, 500);
  if (reason.length < 3) return response({ status: "error", message: "missing-reason" });
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const t = jobOrdersSheet_();
    const f = findJobOrder_(t, d.id);
    if (!f) return response({ status: "error", message: "job-order-not-found" });
    if (!canManageLine_(user, f.job.line)) return response({ status: "error", message: lineError_(f.job.line) });
    const now = new Date().toISOString();
    const set = function (n, v) { const c = t.h.indexOf(n); if (c > -1) t.sh.getRange(f.row, c + 1).setValue(v); };
    set("status", "deleted"); set("deleted_by", user.username); set("deleted_at", now); set("delete_reason", reason); set("updated_at", now);
    return response({ status: "ok", id: f.job.id });
  } finally { lock.releaseLock(); }
}

// A supervisor of the job order's line adds a comment for the operators.
function commentJobOrder_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  const text = joClip_(d.text, 1000);
  if (!text) return response({ status: "error", message: "missing-comment" });
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const t = jobOrdersSheet_();
    const f = findJobOrder_(t, d.id);
    if (!f) return response({ status: "error", message: "job-order-not-found" });
    if (!canManageLine_(user, f.job.line)) return response({ status: "error", message: lineError_(f.job.line) });
    const me = userRecord_(user.username) || {};
    const now = new Date().toISOString();
    const comments = (Array.isArray(f.job.comments) ? f.job.comments : []).concat([{
      by: user.username, byName: joClip_(me.fullName || user.username, 120), at: now, text: text,
    }]).slice(-50);
    t.sh.getRange(f.row, t.h.indexOf("comments") + 1).setValue(JSON.stringify(comments));
    t.sh.getRange(f.row, t.h.indexOf("updated_at") + 1).setValue(now);
    return response({ status: "ok", id: f.job.id, comments: comments });
  } finally { lock.releaseLock(); }
}

// Review of a job order once its work is done: a supervisor of its line (the
// one who did the work too) approves it, which closes it, or sends it back,
// which reopens it with the reason as a comment the operators see. Either can
// be changed later: an approved job order can still be sent back.
function reviewJobOrder_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  const decision = d.decision === "approve" ? "approved" : d.decision === "return" ? "returned" : "";
  if (!decision) return response({ status: "error", message: "bad-decision" });
  const note = joClip_(d.note, 1000);
  if (decision === "returned" && !note) return response({ status: "error", message: "missing-return-reason" });
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const t = jobOrdersSheet_();
    const f = findJobOrder_(t, d.id);
    if (!f) return response({ status: "error", message: "job-order-not-found" });
    if (f.job.status === "deleted") return response({ status: "error", message: "job-order-deleted" });
    if (!canManageLine_(user, f.job.line)) return response({ status: "error", message: lineError_(f.job.line) });
    const me = userRecord_(user.username) || {};
    const name = joClip_(me.fullName || user.username, 120);
    const now = new Date().toISOString();
    const set = function (n, v) { const c = t.h.indexOf(n); if (c > -1) t.sh.getRange(f.row, c + 1).setValue(v); };
    set("review_status", decision); set("reviewed_by", user.username); set("reviewed_by_name", name);
    set("reviewed_at", now); set("review_note", note);
    set("status", decision === "approved" ? "closed" : "open");
    const text = decision === "approved" ? "Approved" + (note ? ": " + note : ".") : "Sent back for changes: " + note;
    const comments = (Array.isArray(f.job.comments) ? f.job.comments : []).concat([{ by: user.username, byName: name, at: now, text: text }]).slice(-50);
    set("comments", JSON.stringify(comments));
    set("updated_at", now);
    return response({ status: "ok", id: f.job.id, reviewStatus: decision });
  } finally { lock.releaseLock(); }
}

// ── Drawings on job orders ───────────────────────────────────────────────────
// A supervisor of the job order's line attaches drawings (PDF, DXF, DWG,
// pictures) when setting it up or later; everyone signed in can open them,
// so operators have the drawing at the machine. Files arrive gzipped in base64.
var JO_FILE_TYPES = /\.(pdf|dxf|dwg|png|jpe?g|webp|svg|step|stp)$/i;
var JO_FILE_MAX_CHARS = 20 * 1024 * 1024;
var JO_FILE_MAX = 15;
function joFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("jo_files_folder");
  if (id) return DriveApp.getFolderById(id);
  var folder = DriveApp.createFolder("KMC Job Order Drawings (private)");
  props.setProperty("jo_files_folder", folder.getId());
  return folder;
}
function joFilesRaw_(t, f) { return joJson_(t.data[f.row - 1][t.h.indexOf("files")], []); }

function jobOrderUpload_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  const name = joClip_(String(d.name || "").replace(/[\\\/]/g, " "), 160);
  if (!JO_FILE_TYPES.test(name)) return response({ status: "error", message: "bad-file-type" });
  if (!d.data || String(d.data).length > JO_FILE_MAX_CHARS) return response({ status: "error", message: "file-too-large" });
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const t = jobOrdersSheet_();
    const f = findJobOrder_(t, d.id);
    if (!f) return response({ status: "error", message: "job-order-not-found" });
    if (f.job.status === "deleted") return response({ status: "error", message: "job-order-deleted" });
    if (!canManageLine_(user, f.job.line)) return response({ status: "error", message: lineError_(f.job.line) });
    const files = joFilesRaw_(t, f);
    if (files.length >= JO_FILE_MAX) return response({ status: "error", message: "too-many-files" });
    const stored = joFolder_().createFile(Utilities.newBlob(Utilities.base64Decode(String(d.data)), "application/gzip", f.job.id + "-" + name + ".gz"));
    const me = userRecord_(user.username) || {};
    files.push({ id: Utilities.getUuid(), driveId: stored.getId(), name: name, size: Number(d.size) || 0,
      by: joClip_(me.fullName || user.username, 120), at: new Date().toISOString(),
      // false: operators view it but get no Download button. Everyone may download for now.
      download: d.download !== false });
    t.sh.getRange(f.row, t.h.indexOf("files") + 1).setValue(JSON.stringify(files));
    return response({ status: "ok", id: f.job.id, files: files.length });
  } finally { lock.releaseLock(); }
}

function jobOrderFile_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  const t = jobOrdersSheet_();
  const f = findJobOrder_(t, d.id);
  if (!f) return response({ status: "error", message: "job-order-not-found" });
  const kept = joFilesRaw_(t, f).filter(function (x) { return x.id === String(d.file); })[0];
  if (!kept) return response({ status: "error", message: "file-not-found" });
  return response({ status: "ok", name: kept.name, data: Utilities.base64Encode(DriveApp.getFileById(kept.driveId).getBlob().getBytes()) });
}

// Lets operators download a file, or not (they can still view it).
function jobOrderFileAccess_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const t = jobOrdersSheet_();
    const f = findJobOrder_(t, d.id);
    if (!f) return response({ status: "error", message: "job-order-not-found" });
    if (!canManageLine_(user, f.job.line)) return response({ status: "error", message: lineError_(f.job.line) });
    const files = joFilesRaw_(t, f);
    const one = files.filter(function (x) { return x.id === String(d.file); })[0];
    if (!one) return response({ status: "error", message: "file-not-found" });
    one.download = d.download !== false;
    t.sh.getRange(f.row, t.h.indexOf("files") + 1).setValue(JSON.stringify(files));
    return response({ status: "ok", id: f.job.id });
  } finally { lock.releaseLock(); }
}

function jobOrderRemoveFile_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const t = jobOrdersSheet_();
    const f = findJobOrder_(t, d.id);
    if (!f) return response({ status: "error", message: "job-order-not-found" });
    if (!canManageLine_(user, f.job.line)) return response({ status: "error", message: lineError_(f.job.line) });
    const files = joFilesRaw_(t, f);
    const gone = files.filter(function (x) { return x.id === String(d.file); })[0];
    if (!gone) return response({ status: "error", message: "file-not-found" });
    try { DriveApp.getFileById(gone.driveId).setTrashed(true); } catch (err) { /* already gone */ }
    t.sh.getRange(f.row, t.h.indexOf("files") + 1).setValue(JSON.stringify(files.filter(function (x) { return x !== gone; })));
    return response({ status: "ok", id: f.job.id });
  } finally { lock.releaseLock(); }
}

// The register of other (non-bus) projects: { id, name, client, description,
// lines, active }. Rows are merged in by project ID (an upload never removes
// a project; send active: false to retire one). Supervisors of the Machine
// Shop, Paint Shop or Parts Making, and admins.
function saveOtherProjects_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  if (!manageLines_(user).length && !leadsOtherProjects_(user)) return response({ status: "error", message: "not-line-supervisor" });
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  const rows = Array.isArray(d.projects) ? d.projects.slice(0, 500) : [];
  const out = { added: [], updated: [], invalid: [], removed: [], inUse: [] };
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const list = otherProjects_().slice();
    const now = new Date().toISOString();
    rows.forEach(function (r) {
      r = r || {};
      const id = joClip_(r.id, 40).toUpperCase();
      // Deleting a project: refused while job orders are filed under it
      // (retire it instead). Filed Travel Cards stay as they are.
      if (r.remove === true) {
        if (projectHasJobOrders_(id)) { out.inUse.push(id); return; }
        const k = list.findIndex(function (p) { return String(p.id).toUpperCase() === id; });
        if (k > -1) { list.splice(k, 1); out.removed.push(id); }
        return;
      }
      const name = joClip_(r.name, 120);
      if (!/^[A-Z0-9][A-Z0-9._\/-]*$/.test(id) || !name) { out.invalid.push(id || name || "(blank)"); return; }
      const lines = (Array.isArray(r.lines) ? r.lines : []).filter(function (l) { return JO_LINES.indexOf(l) > -1; });
      // A project tracked unit by unit runs on lines of its own and may take no
      // job orders at all, so it keeps an empty list.
      const unitTracked = r.unitTracked === true;
      const rec = { id: id, name: name, client: joClip_(r.client, 120), description: joClip_(r.description, 500),
        lines: lines.length || unitTracked ? lines : JO_LINES.slice(), unitTracked: unitTracked, active: r.active !== false, updatedBy: user.username, updatedAt: now };
      // The KRA is kept when the row sent does not name one (a project saved
      // from the process editor must not lose the KRA it was uploaded under).
      if (r.kra !== undefined) rec.kra = joClip_(r.kra, 160);
      let k = -1;
      list.forEach(function (p, i) { if (String(p.id).toUpperCase() === id) k = i; });
      if (k > -1) { list[k] = Object.assign({}, list[k], rec); out.updated.push(id); }
      else { rec.createdBy = user.username; rec.createdAt = now; list.push(rec); out.added.push(id); }
    });
    if (out.added.length || out.updated.length || out.removed.length) joSettingsSet_("otherProjects", list);
    return response({ status: "ok", result: out, projects: list });
  } finally { lock.releaseLock(); }
}

// True when any job order (not deleted) is filed under the project.
function projectHasJobOrders_(id) {
  const sh = SpreadsheetApp.openById(TRACKER_SHEET_ID).getSheetByName(JOB_ORDERS_TAB);
  if (!sh) return false;
  const data = sh.getDataRange().getValues();
  const h = data[0].map(function (x) { return String(x).toLowerCase().trim(); });
  const pc = h.indexOf("project_id"), sc = h.indexOf("status");
  if (pc < 0) return false;
  return data.slice(1).some(function (r) { return String(r[pc]).toUpperCase() === id && String(r[sc] || "") !== "deleted"; });
}

// Operators choose which machine cuts each material specification. Saved on
// the job order and as the default for that bus model next time.
function assignJobMachines_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  const map = {};
  Object.keys(d.specMachines || {}).slice(0, 100).forEach(function (k) {
    const v = joClip_(d.specMachines[k], 40);
    if (v) map[joClip_(k, 60)] = v;
  });
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh = SpreadsheetApp.openById(TRACKER_SHEET_ID).getSheetByName(JOB_ORDERS_TAB);
    if (!sh) return response({ status: "error", message: "job-order-not-found" });
    const data = sh.getDataRange().getValues();
    const h = data[0].map(function (x) { return String(x).toLowerCase().trim(); });
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][h.indexOf("id")]) !== String(d.id)) continue;
      const job = jobOrderRow_(h, data[i]);
      const merged = Object.assign({}, job.specMachines, map);
      sh.getRange(i + 1, h.indexOf("spec_machines") + 1).setValue(JSON.stringify(merged));
      sh.getRange(i + 1, h.indexOf("updated_at") + 1).setValue(new Date().toISOString());
      const s = joSettingsGet_();
      const defaults = s.specMachines || {};
      const key = job.busModel || ("OP:" + job.projectId);
      Object.keys(map).forEach(function (spec) { defaults[key + "|" + spec] = map[spec]; });
      joSettingsSet_("specMachines", defaults);
      return response({ status: "ok", specMachines: merged });
    }
    return response({ status: "error", message: "job-order-not-found" });
  } finally { lock.releaseLock(); }
}

function saveCutList_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  if (!canManageJobs_(user)) return response({ status: "error", message: "not-machine-shop-supervisor" });
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  const busModel = joClip_(d.busModel, 60);   // a bus model, or "OP:<project id>" for an other project
  if (!busModel) return response({ status: "error", message: "missing-model" });
  const items = (Array.isArray(d.items) ? d.items : []).slice(0, 400).map(joItem_);
  const text = JSON.stringify(items);
  if (text.length > JO_CELL_MAX) return response({ status: "error", message: "too-many-items" });
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh = getOrCreate(SpreadsheetApp.openById(TRACKER_SHEET_ID), CUT_LISTS_TAB, CUT_LIST_HEADERS);
    const data = sh.getDataRange().getValues();
    const now = new Date().toISOString();
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]) === busModel) { sh.getRange(i + 1, 1, 1, 4).setValues([[busModel, text, user.username, now]]); return response({ status: "ok", items: items.length }); }
    }
    sh.appendRow([busModel, text, user.username, now]);
    return response({ status: "ok", items: items.length });
  } finally { lock.releaseLock(); }
}

function saveJoMaterials_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  if (!canManageJobs_(user)) return response({ status: "error", message: "not-machine-shop-supervisor" });
  let d;
  try { d = JSON.parse(params.payload || "{}"); } catch (err) { return response({ status: "error", message: "bad-json" }); }
  const seen = {};
  const materials = (Array.isArray(d.materials) ? d.materials : []).slice(0, 60).map(function (m) {
    return { name: joClip_(m && m.name, 60), machines: (Array.isArray(m && m.machines) ? m.machines : []).map(function (c) { return joClip_(c, 40); }).filter(Boolean).slice(0, 40) };
  }).filter(function (m) { const k = m.name.toLowerCase(); if (!m.name || seen[k]) return false; seen[k] = true; return true; });
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try { joSettingsSet_("materials", materials); } finally { lock.releaseLock(); }
  return response({ status: "ok", materials: materials });
}

// Supervisors, managers, directors and admins: every open Start/End task (and
// those closed in the last 12 hours), to watch the shop floor. The site shows
// each person the lines and stations they look after.
function listShopTasks_(params) {
  const user = verifySession_(params.session);
  if (!user) return response({ status: "error", message: "unauthorized" });
  if (["supervisor", "manager", "director"].indexOf(user.role) < 0 && ADMIN_ROLES.indexOf(user.role) < 0 && !isProdMgmt_(user)) {
    return response({ status: "error", message: "not-a-supervisor" });
  }
  const sh = SpreadsheetApp.openById(TRACKER_SHEET_ID).getSheetByName(TRAVEL_TASKS_TAB);
  if (!sh) return response({ status: "ok", tasks: [] });
  const data = sh.getDataRange().getValues();
  const h = data[0].map(function (x) { return String(x).toLowerCase().trim(); });
  const since = Date.now() - 12 * 3600 * 1000;
  const tasks = data.slice(1).map(function (r) { return travelTaskRow_(h, r); }).filter(function (t) {
    return t.id && (t.status === "open" || (t.status === "closed" && new Date(t.closedAt).getTime() > since));
  });
  return response({ status: "ok", tasks: tasks });
}

function getOrCreate(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(headers);
    const hdr = sh.getRange(1, 1, 1, headers.length);
    hdr.setBackground("#1D9E75");
    hdr.setFontColor("#ffffff");
    hdr.setFontWeight("bold");
    sh.setFrozenRows(1);
    sh.autoResizeColumns(1, headers.length);
  }
  return sh;
}

function response(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ── Test function (matches production: payload as a parameter) ────────────────
function testDoPost() {
  const fakeData = {
    timestamp: new Date().toISOString(),
    busModel: "12m KDC", project: "45 Bus Project", vin: "KMC TEST 001",
    line: "Frame & Body Welding", station: "W01-01: Six Parts Merging", stationCode: "W01-01",
    hseResources: 2, clockIn: new Date().toISOString(), clockOut: new Date().toISOString(),
    actualTime: 150, grossTime: 180, breakMinutes: 30, designedTime: 90, hasOverrun: true,
    activityStatuses: { "Six parts merging & initial alignment": "complete" },
    addedActivities: ["Extra re-alignment check"],
    resourcesUsed: { "Welding Wire ER70S-6 (kg)": "2" },
    otherResources: [], ohsIssue: null, wasteGenerated: "Metal offcuts",
    overrun: {
      selMs: ["Man", "Power outage"],
      subCauses: { "Man": "Skill gap / lack of training", "Power outage": "Grid failure" },
      causeTimes: { "Man": 30, "Power outage": 30 },
      customCauses: ["Power outage"],
      correctiveAction: "Reassigned senior welder", comments: "Test"
    },
    reviewer: "Test Reviewer", approvalStatus: "approved",
    reviewDate: new Date().toISOString().slice(0,10), reviewComments: ""
  };
  const result = doPost({ parameter: { payload: JSON.stringify(fakeData) } });
  Logger.log(result.getContent());
}

