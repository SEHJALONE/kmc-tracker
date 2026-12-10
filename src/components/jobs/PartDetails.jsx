import { makeItem } from '../../data/jobOrders';

// The parts of an other-project job order, the way the shop describes them:
// name, part code (from the drawing, or made up on saving when left blank),
// quantity, material (mild steel, brass, automotive steel) and dimensions
// (800x460x70 mm, Ø20 mm). Dimensions are the item's "spec", so parts of the
// same size share a machine choice later on.
const cell = { width: '100%', padding: '7px 9px', borderRadius: 8, border: '1px solid var(--input-border)', background: 'var(--input-bg)', color: 'var(--text-primary)', fontSize: 13, boxSizing: 'border-box', fontFamily: 'inherit' };

export const MATERIAL_SUGGESTIONS = ['Mild steel', 'Stainless steel', 'Automotive steel', 'Aluminium', 'Brass', 'Copper', 'Galvanised steel', 'Plastic', 'Rubber'];

// Blank part codes get one from the project: "PRJ-003-P01", "PRJ-003-P02", ...
export function fillPartCodes(items, projectId) {
  const taken = new Set(items.map(it => it.code).filter(Boolean));
  let n = 0;
  return items.map(it => {
    if (it.code) return it;
    let code;
    do { n += 1; code = `${projectId}-P${String(n).padStart(2, '0')}`; } while (taken.has(code));
    taken.add(code);
    return { ...it, code };
  });
}

export default function PartDetails({ items, onChange, optional = false }) {
  const set = (i, changes) => onChange(items.map((it, x) => (x === i ? { ...it, ...changes } : it)));
  const add = () => onChange([...items, makeItem({ qty: 1, material: items[items.length - 1]?.material || '' })]);
  return (
    <div className="kmc-panel" style={{ padding: '14px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
        <div className="kmc-label">Part details{optional ? ' (optional)' : ''} · {items.length} part{items.length === 1 ? '' : 's'}</div>
        <span style={{ flex: 1 }} />
        <button type="button" className="kmc-btn" onClick={add}>+ Add a part</button>
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 10 }}>
        Leave the code blank for a part we designed: one is made from the project when the job order is saved.
      </div>
      {items.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="kmc-table" style={{ minWidth: 640 }}>
            <thead><tr><th>#</th><th>Name</th><th>Code (part number)</th><th>Qty</th><th>Material</th><th>Dimensions</th><th /></tr></thead>
            <tbody>
              {items.map((it, i) => (
                <tr key={it.id}>
                  <td>{i + 1}</td>
                  <td><input aria-label={`Part ${i + 1} name`} style={cell} value={it.name} placeholder="e.g. Height sensor bracket" onChange={e => set(i, { name: e.target.value })} /></td>
                  <td><input aria-label={`Part ${i + 1} code`} style={cell} value={it.code} placeholder="Blank = auto" onChange={e => set(i, { code: e.target.value })} /></td>
                  <td><input aria-label={`Part ${i + 1} quantity`} style={{ ...cell, width: 70 }} type="number" min="1" value={it.qty || ''} onChange={e => set(i, { qty: Number(e.target.value) || 0 })} /></td>
                  <td>
                    <input aria-label={`Part ${i + 1} material`} style={cell} list="part-materials" value={it.material} placeholder="e.g. Mild steel" onChange={e => set(i, { material: e.target.value })} />
                  </td>
                  <td><input aria-label={`Part ${i + 1} dimensions`} style={cell} value={it.spec} placeholder="e.g. 800x460x70 mm, Ø20 mm" onChange={e => set(i, { spec: e.target.value })} /></td>
                  <td><button type="button" className="kmc-btn sm ghost" aria-label={`Remove part ${i + 1}`} onClick={() => onChange(items.filter((_, x) => x !== i))}>×</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <datalist id="part-materials">{MATERIAL_SUGGESTIONS.map(m => <option key={m} value={m} />)}</datalist>
        </div>
      )}
    </div>
  );
}
