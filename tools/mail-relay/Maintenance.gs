// ── Maintenance: requests, work orders, machines ─────────────────────────────
// Add this as its own file "Maintenance" in the Apps Script project, with the
// one "maint" line in doPost (see Code-with-email.gs), then run
// setupMaintenance() once in the editor and deploy a new version.
//
// Everything lives in the PRIVATE spreadsheet. Every request needs a signed
// session. Who may do what is decided here, not by what the screen shows.
// (The screen's copy of these rules is src/data/maintenance.js.)

var MAINT_TAB = "maintenance_jobs";
var MAINT_HEADERS = ["id", "status", "requester", "technician", "updated_at", "data", "approver_signature", "closer_signature"];
var MAINT_MACHINE_TAB = "maintenance_machines";
// A machine is known by its serial number, or by its name until it has one.
// That key is kept in the "id" column.
var MAINT_MACHINE_HEADERS = ["id", "workshop", "name", "make", "serial", "removed"];
var MAINT_SETTINGS_TAB = "maintenance_settings";
var MAINT_SETTINGS_HEADERS = ["updated_at", "updated_by", "settings"];
var MAINT_SELF_APPROVING = ["supervisor", "manager", "director", "systemadmin"];
var MAINT_URGENCIES = ["critical", "high", "medium", "low"];
var MAINT_WORK_TYPES = ["breakdown", "scheduled", "preventive"];
var MAINT_DEFAULTS = { hoursPerDay: 8, startHour: 8, workDays: [1, 2, 3, 4, 5], budgetMonthly: null, targets: {} };

function setupMaintenance() {
  maintSheet_(MAINT_TAB, MAINT_HEADERS);
  maintSheet_(MAINT_MACHINE_TAB, MAINT_MACHINE_HEADERS);
  maintSheet_(MAINT_SETTINGS_TAB, MAINT_SETTINGS_HEADERS);
}

function maintSheet_(name, headers) { return getOrCreate(privateSs_(), name, headers); }

// Always stored as text: serial numbers keep leading zeros, nothing is a formula.
function maintCell_(v) { return "'" + String(v == null ? "" : v); }
function maintRead_(v) { return String(v == null ? "" : v).replace(/^'/, ""); }
function maintText_(v, max) { return String(v == null ? "" : v).trim().slice(0, max || 200); }
function maintJson_(text, fallback) {
  try { return text ? JSON.parse(text) : fallback; } catch (err) { return fallback; }
}
function maintError_(message) { return response({ status: "error", message: message }); }

function maintHas_(user, role) { return !!user && (user.role === role || (user.roles || []).indexOf(role) > -1); }
function maintIsChief_(user) { return !!user && (user.role === "director" || user.role === "systemadmin" || maintHas_(user, "maintsup")); }
function maintIsTeam_(user) { return maintHas_(user, "mainttech") || maintHas_(user, "maintsup"); }

// May this person approve this request for the requester's line?
function maintCanApprove_(user, job) {
  if (!user || String(user.username).toLowerCase() === String(job.requester).toLowerCase()) return false;
  if (user.role === "director" || user.role === "systemadmin") return true;
  var stations = user.assignedStations || [], lines = user.assignedLines || [];
  var sameDept = !!job.department && String(user.department || "").toLowerCase() === job.department.toLowerCase();
  if (user.role === "supervisor") {
    if (!stations.length) return true;
    if (!job.stationCode) return sameDept;
    return stations.some(function (s) { return stationKey_(s) === stationKey_(job.stationCode); });
  }
  if (user.role === "manager") {
    if (!lines.length) return true;
    if (!job.lineId) return sameDept;
    return lines.indexOf(job.lineId) > -1;
  }
  return false;
}

function maintWorkOrderId_(jobs, now) {
  var d = new Date(now + 3 * 3600000);   // Kampala
  var prefix = ("0" + (d.getUTCMonth() + 1)).slice(-2) + ("0" + (d.getUTCFullYear() % 100)).slice(-2);
  var last = jobs.reduce(function (n, j) {
    return String(j.woId || "").indexOf(prefix) === 0 ? Math.max(n, Number(j.woId.slice(4)) || 0) : n;
  }, 0);
  return prefix + ("00" + (last + 1)).slice(-Math.max(3, String(last + 1).length));
}

function maintJobs_(sheet) {
  return sheet.getDataRange().getValues().slice(1).map(function (row, i) {
    var job = maintJson_(String(row[MAINT_HEADERS.indexOf("data")]), null);
    if (!job) return null;
    return { at: i + 2, job: job, approverSignature: String(row[6] || ""), closerSignature: String(row[7] || "") };
  }).filter(Boolean);
}

function maintWrite_(sheet, entry) {
  var job = entry.job;
  var text = JSON.stringify(job);
  if (text.length > 45000) throw new Error("Too much text to save. Shorten the descriptions.");
  var row = [maintCell_(job.id), job.status, maintCell_(job.requester), maintCell_(job.technician || ""), Date.now(), text,
    entry.approverSignature || "", entry.closerSignature || ""];
  if (entry.at) sheet.getRange(entry.at, 1, 1, row.length).setValues([row]);
  else sheet.appendRow(row);
}

function maintMachines_(sheet) {
  return sheet.getDataRange().getValues().slice(1)
    .filter(function (r) { return maintRead_(r[5]) !== "yes"; })
    .map(function (r) { return { id: maintRead_(r[0]), workshop: maintRead_(r[1]), name: maintRead_(r[2]), make: maintRead_(r[3]), serial: maintRead_(r[4]) }; });
}

function maintSettingsRead_() {
  var data = maintSheet_(MAINT_SETTINGS_TAB, MAINT_SETTINGS_HEADERS).getDataRange().getValues();
  var saved = data.length > 1 ? maintJson_(String(data[data.length - 1][2]), {}) : {};
  return Object.assign({}, MAINT_DEFAULTS, saved);
}

// What one person is sent about a job.
function maintView_(user, entry) {
  var job = Object.assign({}, entry.job);
  job.canApprove = !job.approvedAt && job.status !== "cancelled" && job.status !== "returned" && job.status !== "closed" && maintCanApprove_(user, job);
  job.approverSignature = entry.approverSignature;
  job.closerSignature = entry.closerSignature;
  return job;
}
function maintSees_(user, job) {
  var me = String(user.username).toLowerCase();
  return maintIsChief_(user) || String(job.requester).toLowerCase() === me ||
    String(job.technician || "").toLowerCase() === me || maintCanApprove_(user, job);
}

// Email never blocks the work: a used-up daily allowance only means no email.
function maintMail_(emails, subject, rows) {
  var to = emails.filter(function (e, i) { return e && MAIL_EMAIL_RE.test(e) && emails.indexOf(e) === i; });
  if (!to.length) return;
  try {
    mailSend_({
      to: [to[0]], bcc: to.slice(1), subject: "[KMC Maintenance] " + subject,
      html: mailCard_("#d97706", "Maintenance", mailEsc_(mailKampalaNow_()),
        mailBox_(mailTable_(rows.map(function (r) { return [r[0], mailEsc_(String(r[1] || "-").slice(0, 400))]; }))) + mailButton_("Open the tracker", "#10b981")),
    });
  } catch (err) { Logger.log("Maintenance email: " + (err && err.message || err)); }
}
function maintRows_(job) {
  return [["Machine", job.machineName + (job.machineId ? " (" + job.machineId + ")" : "")], ["Workshop", job.workshop],
    ["Urgency", job.urgency], ["Requested by", job.name], ["Problem", job.problem || (job.chips || []).join(", ")]]
    .concat(job.woId ? [["Work order", job.woId], ["Assigned to", job.technicianName]] : []);
}
function maintTellChiefs_(job) {
  maintMail_(allUsers_().filter(function (u) { return maintHas_(u, "maintsup"); }).map(function (u) { return u.email; }),
    (job.urgency === "critical" ? "CRITICAL request: " : "New request: ") + job.machineName, maintRows_(job));
}
function maintTellApprovers_(job) {
  maintMail_(allUsers_().filter(function (u) {
    var explicit = (u.role === "supervisor" && (u.assignedStations || []).length) || (u.role === "manager" && (u.assignedLines || []).length);
    return explicit && maintCanApprove_(u, job);
  }).map(function (u) { return u.email; }), "Approval needed: " + job.machineName, maintRows_(job));
}

// The request form's own fields, checked. Returns an error text or "".
function maintFill_(job, data) {
  var take = function (key, max) { if (data[key] !== undefined) job[key] = maintText_(data[key], max); };
  take("workshop", 60); take("machineId", 40); take("machineName", 120); take("stationCode", 30); take("station", 120);
  take("lineId", 30); take("custodian", 80); take("custodianDesignation", 80); take("problem", 2000);
  if (!job.department) take("department", 80);
  if (!job.designation) take("designation", 80);
  if (data.chips !== undefined) job.chips = [].concat(data.chips).slice(0, 12).map(function (c) { return maintText_(c, 60); }).filter(Boolean);
  if (data.urgency !== undefined) job.urgency = String(data.urgency);
  if (data.machineStopped !== undefined) job.machineStopped = !!data.machineStopped;
  if (job.urgency === "critical") job.machineStopped = true;
  if (!job.workshop) return "Choose the workshop.";
  if (!job.machineName) return "Choose the machine.";
  if (MAINT_URGENCIES.indexOf(job.urgency) < 0) return "Choose how urgent it is.";
  if (!job.problem && !(job.chips || []).length) return "Describe the problem.";
  return "";
}

// A new or resubmitted request: straight to maintenance, or to the supervisor first.
function maintSubmit_(user, job, now) {
  var auto = MAINT_SELF_APPROVING.indexOf(user.role) > -1 || maintHas_(user, "maintsup");   // the engineer runs maintenance
  job.approvedAt = auto ? now : 0;
  job.approvedBy = auto ? job.name : "";
  job.status = auto || job.urgency === "critical" ? "received" : "sent";
  job.receivedAt = job.status === "received" ? now : 0;
}

function maintenanceApi_(p) {
  var session = verifySession_(p.session);
  var user = session && userRecord_(session.username);
  if (!user) return maintError_("unauthorized");
  var chief = maintIsChief_(user);

  if (p.action === "maintList") {
    var entries = maintJobs_(maintSheet_(MAINT_TAB, MAINT_HEADERS));
    return response({
      status: "ok",
      me: { username: user.username, name: user.fullName || user.username, email: user.email || "", department: user.department || "",
        designation: user.position || "", stations: user.assignedStations || [] },
      jobs: entries.filter(function (e) { return maintSees_(user, e.job); }).map(function (e) { return maintView_(user, e); }),
      machines: maintMachines_(maintSheet_(MAINT_MACHINE_TAB, MAINT_MACHINE_HEADERS)),
      settings: maintSettingsRead_(),
      technicians: chief ? allUsers_().filter(maintIsTeam_).map(function (u) { return { username: u.username, name: u.fullName || u.username, designation: u.position || "" }; }) : [],
    });
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (p.action === "maintMachines") return chief ? maintChangeMachines_(p) : maintError_("not-allowed");
    if (p.action === "maintSettings") return chief ? maintSaveSettings_(user, p) : maintError_("not-allowed");

    var sheet = maintSheet_(MAINT_TAB, MAINT_HEADERS);
    var all = maintJobs_(sheet);
    var data = maintJson_(p.data, {});
    var now = Date.now();

    if (p.action === "maintCreate") {
      var job = {
        id: Utilities.getUuid(), requester: user.username, name: user.fullName || user.username, email: user.email || "",
        department: user.department || "", designation: user.position || "", requestedAt: now, history: [],
      };
      var wrong = maintFill_(job, data);
      if (wrong) return maintError_(wrong);
      maintSubmit_(user, job, now);
      maintNote_(job, user, "Sent", "", now);
      var created = { job: job };
      maintWrite_(sheet, created);
      if (job.status === "received") maintTellChiefs_(job);
      if (!job.approvedAt) maintTellApprovers_(job);
      return response({ status: "ok", job: maintView_(user, { job: job }) });
    }

    if (p.action !== "maintAct") return maintError_("Unknown maintenance action.");
    var entry = all.filter(function (e) { return e.job.id === String(p.id); })[0];
    if (!entry) return maintError_("That request no longer exists.");
    var problem = maintStep_(user, entry, String(p.act), data, all.map(function (e) { return e.job; }), now, p);
    if (problem) return maintError_(problem.message);
    maintWrite_(sheet, entry);
    if (entry.after) entry.after();
    return response({ status: "ok", job: maintView_(user, entry) });
  } catch (err) {
    return maintError_(String(err && err.message || err));
  } finally {
    lock.releaseLock();
  }
}

function maintNote_(job, user, what, comment, now) {
  job.history = (job.history || []).concat({ at: now, by: user.fullName || user.username, what: what, comment: comment || "" }).slice(-40);
}

// A PIN is optional: with one, the person's saved signature goes on the form.
function maintSignature_(user, params) {
  if (!params.signPin) return { signature: "" };
  var signed = checkSignPin_({ username: user.username, role: user.role }, params.signPin);
  return signed.error ? { error: signed.error } : signed;
}

// Applies one step to entry.job. Returns null when done, or {message}.
function maintStep_(user, entry, act, data, jobs, now, params) {
  var job = entry.job;
  var me = String(user.username).toLowerCase();
  var chief = maintIsChief_(user);
  var mine = String(job.requester).toLowerCase() === me;
  var assigned = String(job.technician || "").toLowerCase() === me;
  var approver = maintCanApprove_(user, job);
  var comment = maintText_(data.comment, 600);
  var no = { message: "not-allowed" }, stage = { message: "That is not possible at this stage." };
  var is = function () { return [].indexOf.call(arguments, job.status) > -1; };
  var note = function (what) { maintNote_(job, user, what, comment, now); return null; };

  if (act === "approve") {
    if (!approver) return no;
    if (job.approvedAt || is("returned", "cancelled", "closed")) return stage;
    var s = maintSignature_(user, params);
    if (s.error) return { message: s.error };
    entry.approverSignature = s.signature;
    job.approvedAt = now;
    job.approvedBy = user.fullName || user.username;
    if (job.status === "sent") {
      job.status = "received";
      job.receivedAt = now;
      entry.after = function () { maintTellChiefs_(job); };
    }
    return note("Approved");
  }
  if (act === "return") {
    if (!((approver && !job.approvedAt && is("sent", "received")) || (chief && is("sent", "received")))) return approver || chief ? stage : no;
    if (!comment) return { message: "Add a comment saying why." };
    job.status = "returned";
    job.comment = comment;
    entry.after = function () { maintMail_([job.email], "Your request was returned: " + job.machineName, maintRows_(job).concat([["Comment", comment]])); };
    return note("Returned");
  }
  if (act === "resubmit") {
    if (!mine) return no;
    if (!is("returned")) return stage;
    var wrong = maintFill_(job, data);
    if (wrong) return { message: wrong };
    job.comment = "";
    maintSubmit_(user, job, now);
    entry.approverSignature = "";
    entry.after = function () { if (job.status === "received") maintTellChiefs_(job); if (!job.approvedAt) maintTellApprovers_(job); };
    return note("Sent again");
  }
  if (act === "cancel") {
    if (!(chief || mine || approver)) return no;
    if (is("closed", "cancelled")) return stage;
    if (!chief && !(mine && is("sent", "returned", "received")) && !(approver && is("sent"))) return stage;
    if (!comment) return { message: "Add a comment saying why." };
    job.status = "cancelled";
    job.comment = comment;
    return note("Cancelled");
  }
  if (act === "order") {
    if (!chief) return no;
    if (!is("received", "ordered")) return stage;
    var tech = userRecord_(maintText_(data.technician, 60));
    if (!tech || !maintIsTeam_(tech)) return { message: "That person is not in the maintenance team." };
    if (MAINT_WORK_TYPES.indexOf(data.workType) < 0) return { message: "Choose the type of work." };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data.dateNeeded || ""))) return { message: "Give the date the work is needed." };
    if (!maintText_(data.typeOfIssue)) return { message: "Choose the type of issue." };
    job.woId = job.woId || maintWorkOrderId_(jobs, now);
    job.orderedAt = job.orderedAt || now;
    job.orderedBy = user.fullName || user.username;
    job.technician = tech.username;
    job.technicianName = tech.fullName || tech.username;
    job.technicianDesignation = tech.position || "";
    job.typeOfIssue = maintText_(data.typeOfIssue, 60);
    job.workType = data.workType;
    job.priority = MAINT_URGENCIES.indexOf(data.priority) > -1 ? data.priority : job.urgency;
    job.dateNeeded = data.dateNeeded;
    job.instructions = maintText_(data.instructions, 1000);
    if (data.machineStopped !== undefined) job.machineStopped = !!data.machineStopped;
    job.status = "ordered";
    entry.after = function () { maintMail_([tech.email], "Work order " + job.woId + ": " + job.machineName, maintRows_(job).concat([["Needed by", job.dateNeeded]])); };
    return note("Work order " + job.woId + " issued to " + job.technicianName);
  }
  if (act === "start" || act === "complete") {
    if (!(assigned || chief)) return no;
    if (!is(act === "start" ? "ordered" : "repairing")) return stage;
    if (act === "start") {
      job.status = "repairing";
      job.startedAt = job.startedAt || now;
      return note("Repair started");
    }
    var done = maintText_(data.workDone, 3000);
    if (!done) return { message: "Describe the work done." };
    job.workDone = done;
    job.incomplete = maintText_(data.incomplete, 1500);
    job.tools = maintText_(data.tools, 800);
    job.remarks = maintText_(data.remarks, 1500);
    job.safetyIncident = !!data.safetyIncident;
    job.spares = [].concat(data.spares || []).slice(0, 40).map(function (r) {
      return { description: maintText_(r.description, 160), qty: Math.max(0, Number(r.qty) || 0), price: Math.max(0, Number(r.price) || 0) };
    }).filter(function (r) { return r.description; });
    job.completedAt = now;
    job.completedBy = user.fullName || user.username;
    job.status = "completed";
    return note("Work completed");
  }
  if (act === "sendback") {
    if (!chief) return no;
    if (!is("completed")) return stage;
    if (!comment) return { message: "Add a comment saying why." };
    job.status = "repairing";
    job.completedAt = 0;
    job.comment = comment;
    return note("Sent back");
  }
  if (act === "close") {
    if (!chief) return no;
    if (!is("completed")) return stage;
    var sig = maintSignature_(user, params);
    if (sig.error) return { message: sig.error };
    entry.closerSignature = sig.signature;
    job.status = "closed";
    job.closedAt = now;
    job.closedBy = user.fullName || user.username;
    job.comment = "";
    entry.after = function () { maintMail_([job.email], "Completed: " + job.machineName, maintRows_(job).concat([["Work done", job.workDone]])); };
    return note("Approved and closed");
  }
  return { message: "Unknown maintenance step." };
}

function maintChangeMachines_(p) {
  var sheet = maintSheet_(MAINT_MACHINE_TAB, MAINT_MACHINE_HEADERS);
  var data = sheet.getDataRange().getValues();
  var rowOf = {};
  for (var i = 1; i < data.length; i++) rowOf[maintRead_(data[i][0])] = i + 1;
  if (p.op === "remove") {
    if (!rowOf[p.id]) return maintError_("That machine is not on the list.");
    sheet.getRange(rowOf[p.id], 6).setValue("yes");
    return response({ status: "ok" });
  }
  var list = maintJson_(p.machines, null);
  if (p.op !== "save" || !list || !list.length || list.length > 600) return maintError_("Nothing to save.");
  // Who holds each key now (removed machines free theirs).
  var holder = {};
  for (var h = 1; h < data.length; h++) {
    if (maintRead_(data[h][5]) !== "yes") holder[maintRead_(data[h][0]).toLowerCase()] = maintRead_(data[h][0]);
  }
  var rows = [], renamed = {};
  for (var m = 0; m < list.length; m++) {
    var x = list[m];
    var name = maintText_(x.name, 120), serial = maintText_(x.serial, 120), was = maintText_(x.was || x.id, 120);
    if (!name || !maintText_(x.workshop)) return maintError_("Every machine needs a workshop and a name.");
    var key = serial || name, low = key.toLowerCase();
    if (rowOf[was] === undefined) was = "";
    var taken = holder[low];
    if (taken !== undefined && taken !== was) {
      return maintError_((serial ? "Serial number " : "The name ") + key + " is already used by another machine."
        + (serial ? "" : " Add its serial number or make the name different."));
    }
    if (was) delete holder[was.toLowerCase()];
    holder[low] = key;
    if (was && was !== key) renamed[was] = key;
    rows.push({ was: was, cells: [key, x.workshop, name, x.make, serial, ""].map(function (v) { return maintCell_(maintText_(v, 120)); }) });
  }
  rows.forEach(function (r) {
    var at = rowOf[r.was] || rowOf[maintRead_(r.cells[0])];
    if (at) sheet.getRange(at, 1, 1, r.cells.length).setValues([r.cells]);
    else sheet.appendRow(r.cells);
    rowOf[maintRead_(r.cells[0])] = at || sheet.getLastRow();
  });
  // A machine that now has its serial keeps its history.
  if (Object.keys(renamed).length) {
    var jobs = maintSheet_(MAINT_TAB, MAINT_HEADERS);
    maintJobs_(jobs).forEach(function (entry) {
      if (renamed[entry.job.machineId] === undefined) return;
      entry.job.machineId = renamed[entry.job.machineId];
      maintWrite_(jobs, entry);
    });
  }
  return response({ status: "ok", saved: rows.length });
}

function maintSaveSettings_(user, p) {
  var given = maintJson_(p.settings, null);
  if (!given) return maintError_("Nothing to save.");
  var next = maintSettingsRead_();
  var number = function (v) { return v === "" || v === null || isNaN(Number(v)) ? null : Math.max(0, Number(v)); };
  if (given.hoursPerDay !== undefined) next.hoursPerDay = Math.min(24, number(given.hoursPerDay) || 8);
  if (given.startHour !== undefined) next.startHour = Math.min(23, number(given.startHour) || 0);
  if (given.workDays !== undefined) next.workDays = [].concat(given.workDays).map(Number).filter(function (d) { return d >= 0 && d <= 6; });
  if (given.budgetMonthly !== undefined) next.budgetMonthly = number(given.budgetMonthly);
  if (given.targets !== undefined) {
    next.targets = {};
    Object.keys(given.targets).slice(0, 20).forEach(function (k) {
      var n = number(given.targets[k]);
      if (n !== null) next.targets[k] = n;
    });
  }
  maintSheet_(MAINT_SETTINGS_TAB, MAINT_SETTINGS_HEADERS).appendRow([new Date().toISOString(), maintCell_(user.username), JSON.stringify(next)]);
  return response({ status: "ok", settings: next });
}
