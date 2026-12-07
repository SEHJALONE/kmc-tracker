import { it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

// The live catalog Save all reads before writing; null = could not be read.
let liveCatalog = null;
vi.mock('../hooks/useCatalog', () => ({ readLiveCatalog: async () => liveCatalog }));
const { default: CatalogAdmin } = await import('../components/CatalogAdmin');

afterEach(() => { cleanup(); liveCatalog = null; });

function open(catalog = {}) {
  const out = { saved: null, saves: 0, closed: 0 };
  render(<CatalogAdmin catalog={catalog} catalogLoaded saveCatalog={async p => { out.saved = p; out.saves++; return { ok: true }; }}
    saving={false} listCatalogBackups={async () => ({ ok: true, backups: [] })} restoreCatalogBackup={async () => ({ ok: true })}
    initialTab="Travel Card" role="systemadmin" onClose={() => { out.closed++; }} />);
  return out;
}
// Pick a trim line and its first station, then type a new name.
function rename(name) {
  const [, lineSel] = screen.getAllByRole('combobox');
  const line = [...lineSel.querySelectorAll('option')].find(o => /Trim/.test(o.value)).value;
  fireEvent.change(lineSel, { target: { value: line } });
  const stationSel = screen.getAllByRole('combobox')[2];
  const code = stationSel.querySelectorAll('option')[1].value;
  fireEvent.change(stationSel, { target: { value: code } });
  fireEvent.change(screen.getByLabelText(/Name on the card/), { target: { value: name } });
  return { line, code };
}
const settle = () => new Promise(r => setTimeout(r, 50));

// Catalog Admin: a station rename reaches the saved catalog, closing with
// unsaved edits asks first, and Remove asks inside the page (no pop-up).
it('catalog admin: rename is saved, close asks first, remove asks in the page', async () => {
  const run = open();
  const [, lineSel] = screen.getAllByRole('combobox');
  fireEvent.change(lineSel, { target: { value: [...lineSel.querySelectorAll('option')].find(o => /Trim/.test(o.value)).value } });
  fireEvent.click(screen.getAllByTitle('Remove from this line')[0]);
  expect(screen.getByRole('alertdialog')).toBeTruthy();
  fireEvent.click(screen.getByText('Cancel'));
  const { line, code } = rename('My new name');
  expect(screen.getByLabelText(/Name on the card/).value).toBe('My new name');
  fireEvent.click(screen.getByText('Close'));
  expect(run.closed).toBe(0);
  expect(screen.getByText('You have changes that are not saved')).toBeTruthy();
  fireEvent.click(screen.getAllByText('Save all')[1]);
  await settle();
  expect(run.saved.tcLines[line].some(s => s === `${code}: My new name`)).toBe(true);
  expect(run.saved.keptProcessEdits).toEqual({});
  fireEvent.click(screen.getByText('Close'));
  expect(run.closed).toBe(1);
});

it('asks before saving over a catalog someone else saved meanwhile', async () => {
  const run = open({});
  liveCatalog = { tcLines: { 'Some line': ['X01-01: Theirs'] } };
  rename('Mine');
  fireEvent.click(screen.getByText('Save all'));
  await settle();
  expect(run.saves).toBe(0);
  expect(screen.getByText('Someone else saved the catalog while you had it open')).toBeTruthy();
  fireEvent.click(screen.getByText('Save anyway and replace their changes'));
  await settle();
  expect(run.saves).toBe(1);
});

it('saves straight away when the live catalog is the one it opened, VIN changes aside', async () => {
  const run = open({});
  liveCatalog = { projectVins: { 'New fleet': [{ vin: 'ZZZBUS00000000001', model: '12m EVS' }] } };
  rename('Mine');
  fireEvent.click(screen.getByText('Save all'));
  await settle();
  expect(run.saves).toBe(1);
  expect(run.saved.projectVins['New fleet']).toHaveLength(1);
});
