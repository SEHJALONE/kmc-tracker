// ── Staff list: names to pick on Travel Cards, linked to accounts ────────────
// Add this as its own file "Staff" in the Apps Script project, with the one
// "staff" line in doPost (see Code-with-email.gs), and deploy a new version.
//
// The list lives in the PRIVATE spreadsheet (the code is public, so names and
// designations never go in it). Any signed-in person may read the names, to
// pick them on a card; only an administrator uploads the list, links accounts
// or corrects the spelling of names already filed on cards.
//
// Aliases are other spellings of the same person ("Amani Kigozi" for "Amani
// Kigozzi"). They let old cards count towards the right person, and the
// "fix" action rewrites them on the cards themselves, with a log to undo.

var STAFF_TAB = "staff_directory";
var STAFF_HEADERS = ["name", "department", "designation", "aliases", "username", "updated_at"];
var STAFF_FIX_LOG_TAB = "operator_name_fixes";
var STAFF_FIX_LOG_HEADERS = ["fixed_at", "fixed_by", "record_id", "old_name", "new_name"];
var STAFF_ADMIN_ROLES = ["systemadmin", "useradmin"];

// "Kigozi  Amani." -> "amani kigozi" (order kept) and its token-sorted key.
function staffNorm_(s) {
  return String(s == null ? "" : s).toLowerCase().replace(/\beng\.?\s+/g, "").replace(/[^a-z\s-]/g, " ").replace(/-/g, " ").replace(/\s+/g, " ").trim();
}
function staffKey_(s) { return staffNorm_(s).split(" ").filter(String).sort().join(" "); }

// "NAMATOVU-ACHENG RUTH" -> "Namatovu-Acheng Ruth"
function staffTitle_(s) {
  return String(s || "").toLowerCase().replace(/\s+/g, " ").trim().replace(/(^|[\s-])([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); });
}

function staffSheet_() { return getOrCreate(privateSs_(), STAFF_TAB, STAFF_HEADERS); }
function staffCell_(v) { return String(v == null ? "" : v).replace(/^'/, "").trim(); }

function staffRead_() {
  var data = staffSheet_().getDataRange().getValues();
  return data.slice(1).filter(function (r) { return staffCell_(r[0]); }).map(function (r) {
    return {
      name: staffCell_(r[0]), department: staffCell_(r[1]), designation: staffCell_(r[2]),
      aliases: staffCell_(r[3]).split("|").map(function (a) { return a.trim(); }).filter(String),
      username: staffCell_(r[4]),
    };
  });
}

function staffWrite_(list) {
  var sh = staffSheet_();
  var now = new Date().toISOString();
  sh.clearContents();
  sh.appendRow(STAFF_HEADERS);
  if (!list.length) return;
  sh.getRange(2, 1, list.length, STAFF_HEADERS.length).setValues(list.map(function (p) {
    return ["'" + p.name, "'" + p.department, "'" + p.designation, "'" + p.aliases.join("|"), "'" + p.username, now];
  }));
}

// Each person's account: the one set by hand, else the account whose full
// name is this name (or one of its spellings), when exactly one account is.
function staffLinkAccounts_(list) {
  var byKey = {};
  allUsers_().forEach(function (u) {
    var k = staffKey_(u.fullName);
    if (!k) return;
    (byKey[k] = byKey[k] || []).push(u.username);
  });
  return list.map(function (p) {
    if (p.username) return Object.assign({}, p, { linked: "manual" });
    var keys = [p.name].concat(p.aliases).map(staffKey_);
    var found = [];
    keys.forEach(function (k) { (byKey[k] || []).forEach(function (u) { if (found.indexOf(u) < 0) found.push(u); }); });
    return Object.assign({}, p, { username: found.length === 1 ? found[0] : "", linked: found.length === 1 ? "auto" : "" });
  });
}

// spelling -> the list's own spelling, for every name and alias (ambiguous keys dropped)
function staffCanonicalMap_(list) {
  var map = {}, clash = {};
  list.forEach(function (p) {
    [p.name].concat(p.aliases).forEach(function (n) {
      var k = staffKey_(n);
      if (!k) return;
      if (map[k] && map[k] !== p.name) clash[k] = true;
      map[k] = p.name;
    });
  });
  Object.keys(clash).forEach(function (k) { delete map[k]; });
  return map;
}

function staffApi_(p) {
  var session = verifySession_(p.session);
  var user = session && userRecord_(session.username);
  if (!user) return response({ status: "error", message: "unauthorized" });
  var admin = STAFF_ADMIN_ROLES.indexOf(user.role) > -1;

  if (p.action === "staffList") {
    var list = staffLinkAccounts_(staffRead_());
    return response({
      status: "ok",
      // Everyone gets names, spellings and the linked account; the rest is for admins.
      staff: list.map(function (s) {
        return admin ? s : { name: s.name, department: s.department, aliases: s.aliases, username: s.username };
      }),
      accounts: admin ? allUsers_().map(function (u) { return { username: u.username, fullName: u.fullName || "" }; }) : [],
    });
  }

  // Anyone filing a card: full names that are nobody on the list join it.
  if (p.action === "staffAddNames") return staffAddNames_(user, p);

  if (!admin) return response({ status: "error", message: "not-allowed" });
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (p.action === "staffSave") return staffSave_(p);
    if (p.action === "staffFixNames") return staffFixNames_(user, p);
    return response({ status: "error", message: "Unknown staff action." });
  } finally {
    lock.releaseLock();
  }
}

// Names typed on cards that match nobody on the list (name or other
// spelling, word order free) are added with department STAFF_ADDED_DEPT.
// At most 20 per call; a name needs two words of two letters or more.
var STAFF_ADDED_DEPT = "Added from a card";
function staffAddNames_(user, p) {
  var given;
  try { given = JSON.parse(p.names || "[]"); } catch (e) { given = []; }
  if (!Array.isArray(given)) given = [];
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var list = staffRead_();
    var known = {};
    list.forEach(function (s) { [s.name].concat(s.aliases).forEach(function (n) { known[staffKey_(n)] = true; }); });
    var added = [];
    given.slice(0, 20).forEach(function (raw) {
      var name = staffTitle_(String(raw == null ? "" : raw).replace(/\s+/g, " ").trim().slice(0, 120));
      var words = staffNorm_(name).split(" ").filter(function (w) { return w.length > 1; });
      var k = staffKey_(name);
      if (words.length < 2 || !k || known[k]) return;
      known[k] = true;
      added.push({ name: name, department: STAFF_ADDED_DEPT, designation: "", aliases: [], username: "" });
    });
    if (!added.length) return response({ status: "ok", added: 0 });
    var out = list.concat(added).sort(function (a, b) { return a.name.localeCompare(b.name); });
    staffWrite_(out);
    return response({ status: "ok", added: added.length });
  } finally {
    lock.releaseLock();
  }
}

// mode "replace": the uploaded list becomes the list (aliases and links of
// people kept on it are kept). mode "merge" (default): changes to some people.
function staffSave_(p) {
  var given;
  try { given = JSON.parse(p.staff || "[]"); } catch (e) { given = null; }
  if (!Array.isArray(given)) return response({ status: "error", message: "Nothing to save." });
  var clean = function (v, max) { return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max); };
  var incoming = given.slice(0, 2000).map(function (s) {
    var name = staffTitle_(clean(s.name, 120));
    return {
      name: name, department: clean(s.department, 80), designation: clean(s.designation, 120),
      aliases: [].concat(s.aliases || []).map(function (a) { return clean(a, 120); })
        .filter(function (a) { return a && staffKey_(a) !== staffKey_(name); }).slice(0, 30),
      keepAliases: s.aliases === undefined,
      username: clean(s.username, 60),
      keepUsername: s.username === undefined,
    };
  }).filter(function (s) { return s.name; });

  var current = staffRead_();
  var byKey = {};
  current.forEach(function (s) { byKey[staffKey_(s.name)] = s; });
  var replace = p.mode === "replace";
  // A new upload keeps the people added from cards who are not in it: an
  // administrator removes them, or adds them as someone's other spelling.
  var out = replace ? current.filter(function (s) { return s.department === STAFF_ADDED_DEPT; }) : current.slice();
  incoming.forEach(function (s) {
    var old = byKey[staffKey_(s.name)];
    var merged = {
      name: s.name, department: s.department || (old && old.department) || "", designation: s.designation || (old && old.designation) || "",
      // An upload adds to the spellings already kept; a change to one person sets them.
      aliases: (replace || s.keepAliases ? (old ? old.aliases : []) : []).concat(s.aliases).filter(function (a, i, all) {
        return all.map(staffKey_).indexOf(staffKey_(a)) === i;
      }),
      username: s.keepUsername ? (old ? old.username : "") : s.username,
    };
    if (old && out.indexOf(old) > -1) out[out.indexOf(old)] = merged;
    else out.push(merged);
  });
  // A name added from a card that is now someone's name or other spelling goes.
  var listed = {};
  out.forEach(function (s) { if (s.department !== STAFF_ADDED_DEPT) [s.name].concat(s.aliases).forEach(function (n) { listed[staffKey_(n)] = true; }); });
  out = out.filter(function (s) { return s.department !== STAFF_ADDED_DEPT || !listed[staffKey_(s.name)]; });
  if (p.remove) {
    var gone = [].concat(JSON.parse(p.remove)).map(staffKey_);
    out = out.filter(function (s) { return gone.indexOf(staffKey_(s.name)) < 0; });
  }
  out.sort(function (a, b) { return a.name.localeCompare(b.name); });
  staffWrite_(out);
  return response({ status: "ok", staff: staffLinkAccounts_(out) });
}

// Rewrites operator names on filed cards to the list's spelling. dryRun=1
// only counts. Every change is logged in the private spreadsheet; undo=1
// puts the logged names back.
function staffFixNames_(user, p) {
  var sh = SpreadsheetApp.openById(TRACKER_SHEET_ID).getSheetByName("operators");
  if (!sh) return response({ status: "ok", changes: [], changed: 0 });
  var data = sh.getDataRange().getValues();
  var head = data[0].map(function (h) { return String(h).toLowerCase().trim(); });
  var nameCol = head.indexOf("operator_name"), idCol = head.indexOf("record_id");
  if (nameCol < 0) return response({ status: "error", message: "The operators tab has no operator_name column." });
  var log = getOrCreate(privateSs_(), STAFF_FIX_LOG_TAB, STAFF_FIX_LOG_HEADERS);
  var now = new Date().toISOString();

  if (p.undo === "1") {
    var rows = log.getDataRange().getValues().slice(1);
    var back = {};   // record_id|new -> old, the latest fix
    rows.forEach(function (r) { if (staffCell_(r[3]) !== "UNDO") back[staffCell_(r[2]) + "|" + staffCell_(r[4])] = staffCell_(r[3]); });
    var undone = 0;
    for (var u = 1; u < data.length; u++) {
      var old = back[String(data[u][idCol]) + "|" + String(data[u][nameCol])];
      if (old === undefined) continue;
      sh.getRange(u + 1, nameCol + 1).setValue(old);
      undone++;
    }
    log.appendRow([now, "'" + user.username, "", "UNDO", String(undone)]);
    return response({ status: "ok", changed: undone });
  }

  var map = staffCanonicalMap_(staffRead_());
  var counts = {}, todo = [];
  for (var i = 1; i < data.length; i++) {
    var was = String(data[i][nameCol] || "").trim();
    var to = map[staffKey_(was)];
    if (!was || !to || was === to) continue;
    todo.push({ row: i + 1, id: String(data[i][idCol] || ""), was: was, to: to });
    var c = was + "\u0000" + to;
    counts[c] = (counts[c] || 0) + 1;
  }
  var changes = Object.keys(counts).map(function (c) { var x = c.split("\u0000"); return { from: x[0], to: x[1], cards: counts[c] }; })
    .sort(function (a, b) { return b.cards - a.cards; });
  if (p.dryRun === "1") return response({ status: "ok", changes: changes, changed: todo.length });

  todo.forEach(function (t) {
    sh.getRange(t.row, nameCol + 1).setValue(t.to);
    log.appendRow([now, "'" + user.username, "'" + t.id, "'" + t.was, "'" + t.to]);
  });
  return response({ status: "ok", changes: changes, changed: todo.length });
}
