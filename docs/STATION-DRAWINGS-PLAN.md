# Station Drawings: build plan

Branch: `feature/station-drawings` (not merged or deployed until tested).
Written 2026-11-28. Status: **viewer, measuring and DWG conversion built (phases 1
and 2). No server storage or tracker links yet.**

## Where things stand

Updated 2026-11-29.

- Viewer: PDF, DXF and images; tabs and split view; touch, pen and mouse pan and
  pinch; adjustable zoom speed; layer isolate; text selection; distance, angle,
  area, radius and calibration.
- One display unit for every drawing, converted through millimetres.
- **Accuracy:** a DXF measurement between snapped points (end, crossing, centre,
  midpoint, quadrant) is computed from the file's own coordinates and shown to
  0.01 mm or finer. Anything else, including all PDF and image measurements, is
  marked ≈. 0.01 mm is not achievable by hand on a PDF.
- **Who:** only supervisors, directors and admins can open or download. This is
  enforced on screen only until there is server storage; the server must repeat
  the check.
- **DWG:** opening a DWG sends it to `tools/dwg-converter`, a separate program on
  the uploader's computer using GNU LibreDWG (free). No LibreDWG code is in the
  website.
- **Saved copies:** the converted DXF is kept encrypted in that browser, names
  included, so the same DWG is not converted twice. Only permitted roles see the
  list. This deters casual access; it does not stop a technical user of that
  computer. Copies are per computer, so other screens do not see them.
- The converter makes no PDF, so the DXF limits below apply unless a PDF comes
  from the drawing's author.
- **Exactness:** between defined points or parallel lines, a DXF distance equals
  the file's geometry (checked against dimensions up to 32 m on a real layout).
  Where two different points are too close to tell apart on screen, the viewer
  says so and marks the value approximate.
- **Calibration** (PDF, images): supervisor and above, saved per file in that
  browser.
- **Uploader PC:** `tools/start-station-drawings.cmd`. Do not use the development
  server there: `/drawings.html` skips sign-in.
- **CAD Engineer** (`cadeng`): a main or additional role; may upload, download and
  calibrate. The live server needs no change; its email label does
  (`tools/mail-relay/Mail.gs`) if role names in emails should read well.
- **General users** open drawings from the Saved list on that computer, measure,
  and save their own measurements (per person, per drawing, in that browser).
  Everything a permitted person opens is now kept in Saved, not only DWGs.
- **Ortho** (button, `O` or `F8`): horizontal and vertical only.
- **Package:** `npx vite build`, then
  `node tools/package/build-package.mjs <folder>` makes a zip that runs without
  installation or admin rights. Rebuild it after any change. Keep it out of Git.
  Server-side report building does not work from the package.
- **Library (2026-11-29):** only a CAD Engineer has the Station Drawings tab. They
  upload many at once, assign to projects (bus and other), bus models and
  stations, add notes, publish measurements. A running task shows "View
  drawings" for its project, model and station. This replaces the earlier rule
  that supervisors, directors and admins could upload and download.
- **Where it is stored:** this browser only, until the server is switched on:
  1. In the Apps Script project add `tools/mail-relay/Drawings.gs` as a file.
  2. Add the `drawing` line in `doPost` (see `Code-with-email.gs`). Merge by hand:
     do not paste over newer changes.
  3. Run `setupDrawings` once and approve Drive access. Deploy a new version of
     the existing deployment.
  4. Set `DRAWINGS_ON_SERVER = true` in `src/drawings/library.js`, rebuild.
  Never switch step 4 on before step 3: an old script could write junk rows.
  Drawings already on a computer are not moved up; upload them again.
- The viewer uses the published DXF format and open-source libraries.
- Limits: DXF dashed lines show solid and leaders are missing; PDF text cannot be
  matched to PDF layers; ellipses and splines cannot be snapped to.
- Not yet tried: a real touch monitor, the signed-in Home screen card, engineers
  checking values against real drawings.

## Goal

From the live tracker, a signed-in user opens the drawings for a station and can:

- view PDF and DWG/DXF drawings inside the app;
- zoom, pan and fit to screen;
- measure distance, angle and area;
- keep several drawings open (tabs, or 2 to 4 side by side).

## Rules that apply to every phase

1. **No drawing file ever goes into this repository.** It is public. This includes
   `public/`, test fixtures and screenshots.
2. **Drawing records never go into the main tracker sheet or the `Catalog` tab.**
   Both are readable by anyone with the link.
3. **The server checks the session on every drawing request.** Hiding a button is
   not access control.
4. **The branch does not write to live data** while it is being tested.

## Design

### File formats

| Format | How it is shown |
|---|---|
| PDF | `pdfjs-dist` (Apache-2.0) |
| DXF | `dxf-viewer` (MPL-2.0), or its parser with our own renderer if fidelity is poor |
| PNG / JPG | Plain image layer |
| DWG | Kept as the master file, **converted to DXF before upload** and viewed as DXF |

Why DWG is converted and not read in the browser:

| Option | Cost or catch |
|---|---|
| **LibreDWG as a separate program (chosen)** | Free. Must be running when a new DWG is opened; check each conversion |
| LibreDWG in the browser (`@mlightcad/libredwg-web`) | GPL-3.0: the app shipped with it would need to meet GPL terms |
| MLightCAD commercial DWG parser | Vendor lists USD 3,000 once, then USD 1,500 a year for upgrades |
| ODA File Converter | ODA states non-members may use it for non-commercial purposes only. **Do not use** |

Conversion is done by whoever holds a commercial CAD licence ("Save As DXF" and
plot to PDF). An open-source converter (LibreDWG, run as a separate program) is the
fallback, not yet set up.

The viewer takes a parsed drawing, so a direct DWG reader can be added later
without changing the rest.

### Storage and access

- Files: a **private** Google Drive folder owned by the company's account.
- Records: a `Drawings` tab in the **private** sheet.

| Field | Notes |
|---|---|
| `drawing_id` | |
| `station_code` | Normalised with `canonicalStationCode` |
| `models` | KDC / EVS / KEC, optionally bus size. A station's work differs by model |
| `number`, `title`, `revision` | As on the title block |
| `status` | `draft`, `current`, `superseded` |
| `owner` | KMC, or the supplier or partner who owns it |
| `classification` | Who may see it |
| `view_file_id`, `source_file_id` | DXF or PDF shown; DWG master |
| `sha256` | Detects a changed or wrong file |
| `uploaded_by/at`, `approved_by/at` | |

- Apps Script actions: `listDrawings`, `getDrawingFile`, `saveDrawing`,
  `approveDrawing`, `retireDrawing`. Each verifies the session.
- Upload and approve: new permission held by named engineering users, and the
  uploader cannot approve their own drawing.
- Shop floor users see `current` drawings only.
- Every open is logged (who, which drawing and revision, when).
- Size limit: start at 10 MB per file. Apps Script returns files as base64, so
  large files will be slow. If testing shows this is unusable, move files to
  private object storage with short-lived links.

### Screens

- **Line Tracker:** a badge on stations that have drawings. Click or tap opens
  them, filtered to the model of the bus at that station. (Stations only have a
  hover tooltip today.)
- **Travel Card:** a "Drawings" button for the selected station.
- **Viewer:** full screen, touch pinch-zoom, tabs, split view, revision and
  status always visible, layer on/off for DXF.
- **Admin:** upload, assign to stations, approve, supersede.

The viewer and its libraries load only when opened, so the tracker does not get
slower.

### Measuring

- **DXF:** snap to end, mid, centre and intersection points; distance, angle,
  radius, area. Units come from the file; if it has none, the user must pick them.
  Measure in model space; paper-space layouts are view only at first.
- **PDF and images:** the user calibrates first by clicking two points and typing
  the known length. Calibration is per page and is not guessed.
- Every result is labelled **"Reference only. Use the dimension on the drawing."**

## Phases

Day figures are rough estimates of build time, not including waiting for
approvals or for drawings.

| Phase | Work | Done when | Days |
|---|---|---|---|
| 0. Proof of fidelity | Open 10 to 15 real DWG-to-DXF and PDF drawings in the candidate libraries | Engineers agree text, dimensions, hatches and line types are right, or we change library | 2 |
| 1. Viewer | PDF, DXF, images; zoom, pan, tabs, split; opens local files only, no server | Works on a desktop and a shop-floor tablet | 4 |
| 2. Measuring | Snapping, calibration, units | Measured values match 20 known dimensions within agreed tolerance | 3 |
| 3. Test backend | Separate TEST Apps Script, sheet and folder; upload, approve, retrieve, log | Access tests pass, including direct requests with no or wrong session | 4 |
| 4. Tracker integration | Badges, Travel Card button, admin screens | A user can go from a live station to its drawing in two taps | 3 |
| 5. Pilot | One line, one bus model, real users | Exit checks below | 1 to 2 weeks of use |

### Testing setup (needed before phase 3)

The live Apps Script address is written into several files, so a preview build of
this branch would **write to live data**. First move it to one setting
(`VITE_API_URL`, defaulting to the live address) and point preview builds at a
TEST copy of the script with its own sheets and users.

Adding Drive access to the script means the account owner must authorise it again
before the new version works. Deploy to TEST first.

### Exit checks before merging

- Legal and ownership items cleared by KMC (tracked outside this repository).
- No drawing reachable without a valid session.
- A superseded revision cannot be opened from a station.
- Acceptable load time on the shop-floor network (agree the number in phase 0).
- `npm run test:run` and `npm run build` pass.

## Decisions needed

1. DWG: convert to DXF (recommended), or pay for direct DWG reading.
2. Which line and bus model to pilot.
3. Who uploads and who approves.
4. Whether drawings may be downloaded or printed (default: no download button;
   note this cannot stop screenshots).
5. Whether drawings must work offline (default: no, so old revisions are not left
   on devices).

## Needed from the team

- 10 to 15 representative drawings (DWG, their DXF export and PDF), kept outside
  the repository.
- A list of which drawing belongs to which station and model.
