// ── Station drawings (shared library) ────────────────────────────────────────
// Add this as its own file "Drawings" in the Apps Script project, and the one
// "drawing" line in doPost (see Code-with-email.gs). It needs Drive access, so
// run setupDrawings() once in the editor and approve it before deploying.
//
// Records live in the PRIVATE spreadsheet; files (gzipped) in a private Drive
// folder. Every request needs a signed session. Anyone signed in may list and
// open; only a CAD Engineer may upload, change or remove.

var DRAWINGS_TAB = "Drawings";
var DRAWINGS_HEADERS = ["id", "name", "size", "file_id", "projects", "models", "stations", "notes",
  "measurements", "calibration", "file_unit", "uploaded_by", "updated_at", "removed",
  // "no": operators view it on the station but get no Download button.
  "download"];
var DRAWINGS_MAX_CHARS = 28 * 1024 * 1024;   // base64 of the gzipped file
var DRAWINGS_CELL = 45000;                   // a sheet cell holds 50,000

function setupDrawings() {
  drawingsFolder_();
  getOrCreate(privateSs_(), DRAWINGS_TAB, DRAWINGS_HEADERS);
}

function drawingsFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("drawings_folder");
  if (id) return DriveApp.getFolderById(id);
  var folder = DriveApp.createFolder("KMC Station Drawings (private)");
  props.setProperty("drawings_folder", folder.getId());
  return folder;
}

// CAD Engineer as the main role or one of the additional roles.
function isCadEngineer_(user) {
  if (!user) return false;
  if (user.role === "cadeng") return true;
  var data = privateSs_().getSheetByName(DYNAMIC_USERS_TAB).getDataRange().getValues();
  var headers = data[0].map(function (h) { return String(h).toLowerCase().trim(); });
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][headers.indexOf("username")]).toLowerCase() === String(user.username).toLowerCase()) {
      try { return JSON.parse(data[i][headers.indexOf("roles")] || "[]").indexOf("cadeng") > -1; }
      catch (err) { return false; }
    }
  }
  return false;
}

function drawingJson_(text, fallback) {
  try { return text ? JSON.parse(text) : fallback; } catch (err) { return fallback; }
}

function drawingRecord_(row) {
  var c = function (name) { return row[DRAWINGS_HEADERS.indexOf(name)]; };
  return {
    id: String(c("id")), name: String(c("name")), size: Number(c("size")) || 0,
    projects: drawingJson_(c("projects"), []), models: drawingJson_(c("models"), []),
    stations: drawingJson_(c("stations"), []), notes: String(c("notes") || ""),
    measurements: drawingJson_(c("measurements"), []), calibration: drawingJson_(c("calibration"), {}),
    fileUnit: String(c("file_unit") || ""), uploadedBy: String(c("uploaded_by") || ""),
    updatedAt: Number(c("updated_at")) || 0,
    download: String(c("download") || "") !== "no"
  };
}

// Text that a sheet would read as a formula is kept as text.
function drawingSafe_(value) {
  var s = String(value);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function drawingsApi_(p) {
  var user = verifySession_(p.session);
  if (!user) return response({ status: "error", message: "Please sign in again." });

  var sheet = getOrCreate(privateSs_(), DRAWINGS_TAB, DRAWINGS_HEADERS);
  // A sheet made before a column was added gets its heading.
  if (sheet.getLastColumn() < DRAWINGS_HEADERS.length) sheet.getRange(1, 1, 1, DRAWINGS_HEADERS.length).setValues([DRAWINGS_HEADERS]);
  var data = sheet.getDataRange().getValues();
  var col = function (name) { return DRAWINGS_HEADERS.indexOf(name); };
  var live = function (row) { return String(row[col("removed")] || "") !== "yes"; };
  var find = function (id) {
    for (var i = 1; i < data.length; i++) if (String(data[i][col("id")]) === String(id) && live(data[i])) return i;
    return -1;
  };

  if (p.action === "drawingList") {
    return response({ status: "ok", drawings: data.slice(1).filter(live).map(drawingRecord_) });
  }
  if (p.action === "drawingFile") {
    var at = find(p.id);
    if (at < 0) return response({ status: "error", message: "Drawing not found." });
    var bytes = DriveApp.getFileById(data[at][col("file_id")]).getBlob().getBytes();
    return response({ status: "ok", data: Utilities.base64Encode(bytes) });
  }

  // Everything below changes the library.
  if (!isCadEngineer_(user)) return response({ status: "error", message: "Only a CAD Engineer may change drawings." });

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    data = sheet.getDataRange().getValues();

    if (p.action === "drawingUpload") {
      var name = String(p.name || "").replace(/[\\\/]/g, " ").trim().slice(0, 160);
      if (!/\.(dxf|pdf|png|jpe?g|webp)$/i.test(name)) return response({ status: "error", message: "That file type is not accepted." });
      if (!p.data || p.data.length > DRAWINGS_MAX_CHARS) return response({ status: "error", message: "The drawing is too large for the server." });
      var file = drawingsFolder_().createFile(Utilities.newBlob(Utilities.base64Decode(p.data), "application/gzip", name + ".gz"));
      var existing = -1;
      for (var i = 1; i < data.length; i++) {
        if (live(data[i]) && String(data[i][col("name")]).toLowerCase() === name.toLowerCase()) existing = i;
      }
      var row = existing > -1 ? data[existing].slice() : DRAWINGS_HEADERS.map(function () { return ""; });
      if (existing > -1) DriveApp.getFileById(row[col("file_id")]).setTrashed(true);
      else row[col("id")] = Utilities.getUuid();
      row[col("name")] = drawingSafe_(name);
      row[col("size")] = Number(p.size) || 0;
      row[col("file_id")] = file.getId();
      row[col("measurements")] = "[]";   // taken on the old version
      row[col("calibration")] = "{}";
      row[col("uploaded_by")] = user.username;
      row[col("updated_at")] = Date.now();
      if (existing > -1) sheet.getRange(existing + 1, 1, 1, row.length).setValues([row]);
      else sheet.appendRow(row);
      return response({ status: "ok", drawing: drawingRecord_(row) });
    }

    var index = find(p.id);
    if (index < 0) return response({ status: "error", message: "Drawing not found." });
    var current = data[index].slice();

    if (p.action === "drawingRemove") {
      current[col("removed")] = "yes";
      DriveApp.getFileById(current[col("file_id")]).setTrashed(true);
    } else if (p.action === "drawingUpdate") {
      var changes = drawingJson_(p.changes, null);
      if (!changes) return response({ status: "error", message: "Nothing to change." });
      var columns = { projects: "projects", models: "models", stations: "stations", measurements: "measurements", calibration: "calibration" };
      for (var key in columns) {
        if (changes[key] === undefined) continue;
        var text = JSON.stringify(changes[key]);
        if (text.length > DRAWINGS_CELL) return response({ status: "error", message: "Too much to save in " + key + "." });
        current[col(columns[key])] = text;
      }
      if (changes.notes !== undefined) current[col("notes")] = drawingSafe_(String(changes.notes).slice(0, 4000));
      if (changes.fileUnit !== undefined) current[col("file_unit")] = drawingSafe_(String(changes.fileUnit).slice(0, 8));
      if (changes.download !== undefined) current[col("download")] = changes.download === false ? "no" : "yes";
      current[col("updated_at")] = Date.now();
    } else {
      return response({ status: "error", message: "Unknown drawing action." });
    }
    sheet.getRange(index + 1, 1, 1, current.length).setValues([current]);
    return response({ status: "ok", drawing: drawingRecord_(current) });
  } finally {
    lock.releaseLock();
  }
}
