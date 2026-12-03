# DWG converter (separate program)

Turns DWG files into DXF with [GNU LibreDWG](https://www.gnu.org/software/libredwg/),
through the `@mlightcad/libredwg-web` build of it. Free of charge. No AutoCAD needed.

## Use

Once, on the computer of whoever uploads drawings:

```powershell
npm.cmd install
```

Each time, double-click **Start DWG converter** in this folder and leave its
window open while uploading (or run `npm.cmd start` here).

Then open a DWG in Station Drawings. It is converted and shown as DXF.

## Licence: keep it separate

LibreDWG is licensed under the
[GNU GPL version 3 or later](https://www.gnu.org/licenses/gpl-3.0.html), and so is
the code in this folder.

- Using it inside the company is free and needs nothing further.
- **Do not import it, or anything in this folder, into the website (`src/`).**
  That would send GPL code to every visitor's browser and bring GPL conditions
  for the website.
- If this converter is ever given to someone outside the company, give them its
  source and these licence terms with it.

## Limits

- Listens on this computer only (`127.0.0.1:5199`). Nothing is stored or sent out.
- Up to 50 MB per drawing.
- LibreDWG does not read everything AutoCAD writes. **Check each converted drawing
  against a trusted PDF or print before anyone works from it.**
