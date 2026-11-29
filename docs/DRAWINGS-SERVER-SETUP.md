# Switching on server storage for station drawings

Until this is done, drawings are seen only on the computer that uploaded them.
Allow 15 minutes and do steps 1 to 4 in one sitting.

**Before you start.** Drawings will be stored in the Google account that owns the
live script, and anyone signed in to the tracker will be able to open them.
Make sure KMC is content with that, and upload nothing you may not share.

## Your part (in the Apps Script editor)

Open the project **Password masterdata** at script.google.com.

1. **Note the way back.** Deploy -> Manage deployments shows the current version
   (42 when this was written).
2. **Add the file.** Next to *Files* press **+ -> Script**, name it `Drawings`,
   delete what is in it and paste all of `tools/mail-relay/Drawings.gs`. Save.
   Do not change `Code.gs`: it already has the line that uses this file.
3. **Approve Drive access.** In the function list at the top choose
   `setupDrawings`, press **Run**, and allow the access Google asks for. This
   creates a private Drive folder and a `Drawings` tab in the private sheet.
   Until you approve, the script's timed emails can fail, so do not stop here.
4. **Deploy.** Deploy -> Manage deployments -> pencil -> Version: **New version**
   -> Deploy. Keep the same deployment so the address does not change.

Then sign in to the tracker. If sign-in fails, return to Manage deployments and
choose version 42 again.

## Then the website

5. Check the server is ready (reads nothing, writes nothing):

       node scripts/check-drawings-server.mjs

   It must say **READY**.
6. In `src/drawings/library.js` set `DRAWINGS_ON_SERVER = true`, test, build,
   commit and push. In this repository commit **without** a Co-Authored-By line,
   or Vercel blocks the deployment.
7. On each computer where drawings were already uploaded, the CAD Engineer opens
   **Station Drawings** and presses **Move to the server**.

## Check it worked

- Upload and assign a drawing on one computer.
- On a phone or another computer, start a task for that project and station:
  **View drawings (1)** should appear and open.

## Limits

- One file up to about 20 MB after compression (DXF shrinks a lot; PDFs and
  photos do not).
- Each opening downloads the drawing again, so large drawings are slow on a weak
  network.
- The Google account's storage is shared with everything else it holds.
- Removing a drawing moves its file to the Drive bin.
