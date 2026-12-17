import { describe, expect, it } from 'vitest';
import DxfParser from '../../node_modules/dxf-viewer/src/parser/DxfParser.js';
import {
  DECIMALS, MM_PER, UNIT_CHOICES, angleAt, calibrationFrom, describeMeasurement, distance, isExactSnap,
  orthoDirection, orthoPoint, polygonArea, resolveDistance, unitFromInsunits,
} from '../drawings/geometry';
import { buildSnapIndex, findArc, findSnap } from '../drawings/dxfSnap';
import { fitView, toScreen, toWorld, zoomAt } from '../drawings/rasterView';
import { fileKind } from '../drawings/fileKinds';
import { canCalibrateDrawings, canManageDrawings } from '../drawings/permissions';
import { resolveFile } from '../../tools/package/serve.mjs';
import { localLibrary, matchesTask } from '../drawings/library';
import { stationGroups } from '../drawings/stationOptions';
import { loadCalibration, saveCalibration } from '../drawings/calibrationStore';
import { hasUnsaved, loadAnnotations, saveAnnotations } from '../drawings/annotationStore';
import { dwgToDxf, dxfName } from '../drawings/dwgClient';
import { newKey, openDwg, sealedStore } from '../drawings/savedDrawings';
import { cleanText, mtextBox, textAt, textInRect } from '../drawings/textItems';
import { buttonFactor, pinchFactor, wheelFactor } from '../drawings/gestures';

const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];

describe('measuring maths', () => {
  it('measures angles and areas', () => {
    expect(angleAt({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 })).toBeCloseTo(90);
    expect(polygonArea(square)).toBe(100);
  });

  const line = (length, exact = true) => ({ type: 'distance', exact, points: [{ x: 0, y: 0 }, { x: length, y: 0 }] });

  it('converts the number, not just the label', () => {
    // A drawing made in inches, measured 10 units long.
    expect(describeMeasurement(line(10), MM_PER.in, 'in')).toBe('10.0000 in');
    expect(describeMeasurement(line(10), MM_PER.in, 'cm')).toBe('25.400 cm');
    expect(describeMeasurement(line(10), MM_PER.in, 'mm')).toBe('254.00 mm');
    expect(describeMeasurement(line(10), MM_PER.in, 'm')).toBe('0.25400 m');
    expect(describeMeasurement(line(10), MM_PER.in, 'ft')).toBe('0.83333 ft');
  });

  it('converts areas and radii by the right power', () => {
    expect(describeMeasurement({ type: 'area', exact: true, points: square }, MM_PER.cm, 'mm'))
      .toBe('10000.00 mm² · perimeter 400.00 mm');
    expect(describeMeasurement({ type: 'radius', exact: true, radius: 1, points: square }, MM_PER.in, 'mm'))
      .toBe('R 25.40 mm · Ø 50.80 mm');
  });

  it('resolves 0.01 mm in every unit', () => {
    for (const unit of UNIT_CHOICES) expect(10 ** -DECIMALS[unit] * MM_PER[unit]).toBeLessThanOrEqual(0.0100001);
  });

  it('keeps 0.01 mm far from the drawing origin', () => {
    expect(distance({ x: 5000000.12, y: -2000000.5 }, { x: 5000012.47, y: -2000000.5 })).toBeCloseTo(12.35, 6);
    expect(polygonArea(square.map(p => ({ x: p.x + 5e6, y: p.y + 5e6 })))).toBeCloseTo(100, 6);
  });

  it('marks approximate measurements and does not overstate them', () => {
    expect(describeMeasurement(line(56.004, false), 1, 'mm')).toBe('≈ 56.0 mm');
    expect(isExactSnap('end')).toBe(true);
    expect(isExactSnap('nearest')).toBe(false);
    expect(isExactSnap(undefined)).toBe(false);
  });

  it('shows nothing until the scale is known', () => {
    expect(describeMeasurement(line(10), null, 'mm')).toBe('');
  });

  it('gives the same answer from a calibration in any unit', () => {
    const a = { x: 0, y: 0 }, b = { x: 50, y: 0 };
    const viaMm = calibrationFrom(a, b, 254, 'mm'), viaIn = calibrationFrom(a, b, 10, 'in');
    expect(viaIn.mmPerUnit).toBeCloseTo(viaMm.mmPerUnit, 10);
    expect(describeMeasurement(line(100, false), viaIn.mmPerUnit, 'cm')).toBe('≈ 50.80 cm');
  });

  it('refuses a calibration that cannot give a scale', () => {
    expect(calibrationFrom({ x: 0, y: 0 }, { x: 0, y: 0 }, 5, 'mm')).toBeNull();
    expect(calibrationFrom({ x: 0, y: 0 }, { x: 1, y: 0 }, '', 'mm')).toBeNull();
  });

  it('reads units from the DXF header code', () => {
    expect(unitFromInsunits(4)).toBe('mm');
    expect(unitFromInsunits(0)).toBe('');
  });
});

const index = (entities, blocks = {}) => buildSnapIndex({ entities, blocks });

describe('snapping', () => {
  const lines = index([
    { type: 'LINE', layer: 'A', vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }] },
    { type: 'LINE', layer: 'B', vertices: [{ x: 3, y: -5 }, { x: 3, y: 5 }] },
  ]);

  it('prefers ends, then crossings, then anywhere on the line', () => {
    expect(findSnap(lines, { x: 9.8, y: 0.1 }, 0.5)).toMatchObject({ x: 10, y: 0, kind: 'end' });
    expect(findSnap(lines, { x: 3.1, y: 0.1 }, 0.5)).toMatchObject({ x: 3, y: 0, kind: 'intersection' });
    expect(findSnap(lines, { x: 7, y: 0.1 }, 0.5)).toMatchObject({ x: 7, y: 0, kind: 'nearest' });
    expect(findSnap(lines, { x: 7, y: 3 }, 0.5)).toBeNull();
  });

  it('ignores hidden layers', () => {
    expect(findSnap(lines, { x: 3.1, y: 0.1 }, 0.5, new Set(['B'])).kind).toBe('nearest');
  });

  it('places block contents with scale, rotation and inherited layer', () => {
    const idx = index(
      [{ type: 'INSERT', name: 'hole', layer: 'HOLES', position: { x: 100, y: 50 }, xScale: 2, yScale: 2, rotation: 90 }],
      { hole: { position: { x: 0, y: 0 }, entities: [{ type: 'CIRCLE', layer: '0', center: { x: 5, y: 0 }, radius: 1 }] } },
    );
    expect(idx.arcs[0].c.x).toBeCloseTo(100);
    expect(idx.arcs[0].c.y).toBeCloseTo(60);
    expect(idx.arcs[0].r).toBeCloseTo(2);
    expect(idx.arcs[0].layer).toBe('HOLES');
  });

  it('turns a polyline bulge into the right arc', () => {
    // Bulge 1 = a half circle, counter-clockwise from the first point: it dips below.
    const idx = index([{ type: 'LWPOLYLINE', vertices: [{ x: 0, y: 0, bulge: 1 }, { x: 10, y: 0 }] }]);
    expect(idx.arcs[0].r).toBeCloseTo(5);
    expect(findArc(idx, { x: 5, y: -5 }, 0.1)).toBeTruthy();
    expect(findArc(idx, { x: 5, y: 5 }, 0.1)).toBeNull();
  });

  it('mirrors arcs that are drawn from behind', () => {
    const idx = index([{ type: 'CIRCLE', center: { x: 4, y: 0 }, radius: 1, extrusionDirection: { x: 0, y: 0, z: -1 } }]);
    expect(idx.arcs[0].c.x).toBeCloseTo(-4);
  });

  it('works on geometry read by the real DXF parser', () => {
    const dxf = new DxfParser().parseSync([
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'ARC', '8', 'PART', '10', '0', '20', '0', '40', '10', '50', '0', '51', '90',
      '0', 'ENDSEC', '0', 'EOF',
    ].join('\n'));
    const idx = buildSnapIndex(dxf);
    const end = findSnap(idx, { x: 0.1, y: 10.1 }, 0.5);
    expect(end.kind).toBe('end');
    expect(end.y).toBeCloseTo(10);
    expect(findArc(idx, { x: -10, y: 0 }, 0.5)).toBeNull();
  });
});

describe('PDF and image view', () => {
  const size = { width: 200, height: 100 };

  it('maps screen points back to the same page point at any rotation', () => {
    for (const rotation of [0, 90, 180, 270]) {
      const view = fitView(size, { width: 800, height: 600 }, rotation);
      const back = toWorld(view, size, toScreen(view, size, { x: 30, y: 20 }));
      expect(back.x).toBeCloseTo(30);
      expect(back.y).toBeCloseTo(20);
    }
  });

  it('keeps the point under the cursor still while zooming', () => {
    const view = fitView(size, { width: 800, height: 600 });
    const at = { x: 123, y: 210 };
    const after = zoomAt(view, 3, at);
    expect(toWorld(after, size, at).x).toBeCloseTo(toWorld(view, size, at).x);
  });
});

describe('files and conversion', () => {
  it('recognises what can be opened', () => {
    expect(fileKind('Part A.DXF')).toBe('dxf');
    expect(fileKind('x.dwg')).toBe('dwg');
    expect(fileKind('x.exe')).toBe('');
  });
});

describe('who may manage drawings', () => {
  it('is the CAD Engineer only', () => {
    expect(canManageDrawings('cadeng')).toBe(true);
    expect(canManageDrawings('user', ['cadeng'])).toBe(true);
    for (const role of ['user', 'supervisor', 'director', 'systemadmin', 'useradmin', '', undefined]) expect(canManageDrawings(role)).toBe(false);
  });
});

describe('zoom speed', () => {
  it('is gentle by default and follows the setting', () => {
    expect(wheelFactor(-100, 0, 1)).toBeCloseTo(1.083, 2);
    expect(wheelFactor(-100, 0, 2)).toBeGreaterThan(wheelFactor(-100, 0, 1));
    expect(pinchFactor(100, 200, 1)).toBe(2);
    expect(pinchFactor(100, 200, 0.5)).toBeCloseTo(Math.SQRT2);
    expect(buttonFactor(1)).toBeCloseTo(1.2);
  });
});

describe('selectable text', () => {
  it('strips paragraph formatting codes', () => {
    expect(cleanText('{\\fArial|b0;Hole} %%c12 %%p0.1\\PSecond line')).toBe('Hole Ø12 ±0.1\nSecond line');
  });

  const item = { ...mtextBox({ text: 'BRACKET', height: 10, position: { x: 0, y: 100 }, attachmentPoint: 1 }), layer: 'NOTES' };
  const screen = p => p;

  it('finds text under a tap and inside a box, ignoring hidden layers', () => {
    expect(textAt([item], screen, { x: 5, y: 95 }, 4)).toHaveLength(1);
    expect(textAt([item], screen, { x: 500, y: 95 }, 4)).toHaveLength(0);
    expect(textInRect([item], screen, { x: -5, y: 80 }, { x: 60, y: 120 })).toHaveLength(1);
    expect(textInRect([item], screen, { x: -5, y: 80 }, { x: 60, y: 120 }, new Set(['NOTES']))).toHaveLength(0);
  });

  it('places block text where the block is placed', () => {
    const idx = index(
      [{ type: 'INSERT', name: 'tag', layer: 'L', position: { x: 100, y: 0 } }],
      { tag: { entities: [{ type: 'TEXT', layer: '0', text: 'A1', textHeight: 2, startPoint: { x: 0, y: 0 } }] } },
    );
    expect(idx.texts[0]).toMatchObject({ str: 'A1', layer: 'L' });
    expect(idx.texts[0].box[0].x).toBeCloseTo(100);
  });
});

describe('DWG upload', () => {
  const file = new File(['AC1032'], 'Bracket.DWG');

  it('returns a DXF file from the converter', async () => {
    const dxf = await dwgToDxf(file, async () => new Response('0\nEOF\n', { status: 200 }));
    expect(dxf.name).toBe('Bracket.dxf');
    expect(dxfName('a.b.dwg')).toBe('a.b.dxf');
  });

  it('says plainly when the converter is off or refuses the file', async () => {
    await expect(dwgToDxf(file, async () => { throw new TypeError('failed'); })).rejects.toThrow(/not running/);
    await expect(dwgToDxf(file, async () => new Response('This is not a DWG file.', { status: 415 }))).rejects.toThrow('not a DWG');
  });
});

describe('saving converted drawings', () => {
  const memory = () => {
    const map = new Map();
    return { map, get: async n => map.get(n), put: async r => { map.set(r.name, r); } };
  };
  let conversions = 0;
  const convert = async file => { conversions += 1; return new File(['dxf ' + conversions], dxfName(file.name)); };

  it('converts once, and again only when the DWG changes', async () => {
    const store = memory();
    const first = await openDwg(new File(['AC1032 a'], 'part.dwg'), { store, convert });
    const again = await openDwg(new File(['AC1032 a'], 'part.dwg'), { store, convert });
    expect([first.reused, again.reused, conversions]).toEqual([false, true, 1]);
    const revised = await openDwg(new File(['AC1032 b'], 'part.dwg'), { store, convert });
    expect([revised.reused, conversions, store.map.size]).toEqual([false, 2, 1]);
  });

  it('still opens the drawing when it cannot be saved', async () => {
    const store = { get: async () => { throw new Error('blocked'); }, put: async () => { throw new Error('full'); } };
    const result = await openDwg(new File(['AC1032'], 'part.dwg'), { store, convert });
    expect(result.saved).toBe(false);
    expect(result.file.name).toBe('part.dxf');
  });
});

describe('saved copies', () => {
  it('reach storage only as encrypted bytes, and read back intact', async () => {
    const map = new Map();
    const rows = {
      get: async id => map.get(id), put: async r => { map.set(r.id, r); },
      remove: async id => { map.delete(id); }, list: async () => [...map.values()],
    };
    const key = await newKey();
    const store = sealedStore(rows, async () => key);
    await store.put({ name: 'secret-chassis.dxf', key: 'f1', dxf: new Blob(['CHASSIS GEOMETRY']), savedAt: 1 });

    const [row] = [...map.values()];
    const raw = new TextDecoder().decode(row.dxf.data) + new TextDecoder().decode(row.name.data) + row.id;
    expect(raw).not.toMatch(/CHASSIS|chassis/);
    expect(key.extractable).toBe(false);

    expect(await store.list()).toEqual([{ name: 'secret-chassis.dxf', savedAt: 1 }]);
    const back = await store.get('secret-chassis.dxf');
    expect(back.key).toBe('f1');
    expect(await back.dxf.text()).toBe('CHASSIS GEOMETRY');
    await store.remove('secret-chassis.dxf');
    expect(map.size).toBe(0);
  });
});

describe('accuracy over long distances', () => {
  // Two upright edges exactly 13000 apart, a long way from the drawing origin.
  const X = 2500000.25, Y = -1750000.75;
  const upright = (x, layer) => ({ type: 'LINE', layer, vertices: [{ x, y: Y }, { x, y: Y + 5000 }] });
  const idx = index([upright(X, 'A'), upright(X + 13000, 'B')]);
  const pick = (x, y) => {
    const hit = findSnap(idx, { x, y }, 8);
    return hit ? { x: hit.x, y: hit.y, exact: isExactSnap(hit.kind), line: hit.line } : { x, y, exact: false };
  };
  const read = m => describeMeasurement({ type: 'distance', ...m }, 1, 'mm');

  it('reads 13000.00 between two parallel lines wherever they are picked', () => {
    const result = resolveDistance(pick(X + 3, Y + 1200), pick(X + 12996, Y + 1431));
    expect(read(result)).toBe('13000.00 mm');
    expect(result.exact).toBe(true);
  });

  it('reads 13000.00 from a corner to the far edge, square across', () => {
    const corner = pick(X + 2, Y + 2);
    const result = resolveDistance(corner, pick(X + 13001, Y + 40 + 0), 'free', 60);
    expect(read(result)).toBe('13000.00 mm');
  });

  it('takes only the horizontal part when asked', () => {
    const result = resolveDistance(pick(X + 1, Y + 700), pick(X + 13001, Y + 4100), 'horizontal');
    expect(read(result)).toBe('13000.00 mm');
  });

  it('still marks a free pick in open space as approximate', () => {
    const result = resolveDistance({ x: 0, y: 0, exact: false }, { x: 1296.2, y: 0, exact: false });
    expect(read(result)).toBe('≈ 1296.2 mm');
  });

  it('does not invent a gap between two picks on the same line', () => {
    const result = resolveDistance(pick(X + 1, Y + 1000), pick(X + 1, Y + 2600));
    expect(result.exact).toBe(false);
    expect(distance(...result.points)).toBeCloseTo(1600, 6);
  });

  it('does not treat slightly sloping lines as parallel', () => {
    const line = (x, lean) => ({ a: { x, y: 0 }, b: { x: x + lean, y: 1000 } });
    const result = resolveDistance(
      { x: 0, y: 100, exact: false, line: line(0, 0) }, { x: 500, y: 100, exact: false, line: line(500, 0.5) },
    );
    expect(result.exact).toBe(false);
  });

  it('snaps to the points a dimension measured between', () => {
    const dim = index([{
      type: 'DIMENSION', dimensionType: 32,
      linearOrAngularPoint1: { x: 10, y: 0 }, linearOrAngularPoint2: { x: 13010, y: 0 },
    }]);
    const a = findSnap(dim, { x: 12, y: 1 }, 5), b = findSnap(dim, { x: 13008, y: -1 }, 5);
    expect([a.kind, b.kind]).toEqual(['end', 'end']);
    expect(distance(a, b)).toBe(13000);
  });
});

describe('points too close to tell apart', () => {
  const two = index([{ type: 'POINT', position: { x: 0, y: 0 } }, { type: 'POINT', position: { x: 0.17, y: 0 } }]);

  it('is flagged when zoomed out and clear when zoomed in', () => {
    expect(findSnap(two, { x: 3, y: 1 }, 8).crowded).toBe(true);
    expect(findSnap(two, { x: 0.171, y: 0 }, 0.05)).toEqual({ x: 0.17, y: 0, kind: 'end' });
  });

  it('is not raised for a hole centre with its edge further off', () => {
    const hole = index([{ type: 'CIRCLE', center: { x: 0, y: 0 }, radius: 6 }]);
    expect(findSnap(hole, { x: 0.3, y: 0.2 }, 12)).toEqual({ x: 0, y: 0, kind: 'centre' });
  });

  it('does not take a line when two lie on top of each other on screen', () => {
    const line = x => ({ type: 'LINE', vertices: [{ x, y: -100 }, { x, y: 100 }] });
    const hit = findSnap(index([line(0), line(0.17)]), { x: 2, y: 30 }, 8);
    expect(hit.crowded).toBe(true);
    expect(hit.line).toBeUndefined();
  });
});

describe('calibration', () => {
  it('is for supervisors and above', () => {
    for (const role of ['supervisor', 'manager', 'director', 'systemadmin', 'useradmin']) expect(canCalibrateDrawings(role)).toBe(true);
    expect(canCalibrateDrawings('user')).toBe(false);
  });

  it('is saved per file and page, and survives damaged storage', () => {
    const map = new Map();
    const storage = { getItem: k => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); } };
    saveCalibration('file-a', 1, { mmPerUnit: 2.5 }, storage);
    saveCalibration('file-a', 2, { mmPerUnit: 4 }, storage);
    expect(loadCalibration('file-a', storage)).toEqual({ 1: { mmPerUnit: 2.5 }, 2: { mmPerUnit: 4 } });
    expect(loadCalibration('file-b', storage)).toEqual({});
    map.set('kmc_drawing_calibration', 'not json');
    expect(loadCalibration('file-a', storage)).toEqual({});
  });
});

describe('ortho', () => {
  const upright = { a: { x: 0, y: 0 }, b: { x: 0, y: 10 } };

  it('takes the larger direction, unless the line picked decides it', () => {
    expect(orthoDirection({ x: 0, y: 0 }, { x: 10, y: 3 })).toBe('horizontal');
    expect(orthoDirection({ x: 0, y: 0 }, { x: 3, y: 10 })).toBe('vertical');
    expect(orthoDirection({ x: 0, y: 0 }, { x: 3, y: 90, line: upright })).toBe('horizontal');
  });

  it('squares the next corner and keeps exactness honest', () => {
    expect(orthoPoint({ x: 1, y: 1, exact: true }, { x: 9, y: 2, exact: true })).toEqual({ x: 9, y: 1, exact: true });
    expect(orthoPoint({ x: 1, y: 1, exact: true }, { x: 2, y: 9, exact: false })).toEqual({ x: 1, y: 9, exact: false });
  });
});

describe('saved measurements', () => {
  const store = () => {
    const map = new Map();
    return { map, getItem: k => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); } };
  };
  const m = { type: 'distance', page: 0, exact: true, points: [{ x: 0, y: 0 }, { x: 1, y: 0 }] };

  it('are kept per person and per file', () => {
    const storage = store();
    saveAnnotations('file', 'op.one', { measurements: [m], fileUnit: 'mm' }, storage);
    expect(loadAnnotations('file', 'op.one', storage)).toEqual({ measurements: [m], fileUnit: 'mm' });
    expect(loadAnnotations('file', 'op.two', storage)).toBeNull();
    expect(loadAnnotations('other', 'op.one', storage)).toBeNull();
  });

  it('drop damaged entries and report a full store', () => {
    const storage = store();
    saveAnnotations('file', 'u', { measurements: [m, { type: 'distance', points: [] }, null] }, storage);
    expect(loadAnnotations('file', 'u', storage).measurements).toEqual([m]);
    expect(saveAnnotations('file', 'u', { measurements: [] }, { getItem: () => null, setItem: () => { throw new Error('full'); } })).toBe(false);
  });

  it('know when there is something unsaved', () => {
    expect(hasUnsaved({ measurements: [], savedJson: '[]' })).toBe(false);
    expect(hasUnsaved({ measurements: [m], savedJson: '[]' })).toBe(true);
  });
});

describe('package web server', () => {
  const root = 'tools/package';

  it('never serves anything outside its folder', () => {
    expect(resolveFile(root, '/../../package.json')).toBeNull();
    expect(resolveFile(root, '/%2e%2e/%2e%2e/package.json')).toBeNull();
    expect(resolveFile(root, '/missing.js')).toBeNull();
  });

  it('serves files, and the app page for app addresses', () => {
    expect(resolveFile(root, '/serve.mjs?v=1')).toMatch(/serve\.mjs$/);
    expect(resolveFile(root, '/drawings')).toMatch(/index\.html$/);
  });
});

describe('drawings for a running task', () => {
  const record = { projects: ['100 Bus Project'], models: ['12m KDC'], stations: ['W01-01', 'T01-07'] };
  const task = { project: '100 Bus Project', busModel: '12m KDC', stationCode: 'W01-01' };

  it('match project, bus model and station together', () => {
    expect(matchesTask(record, task)).toBe(true);
    expect(matchesTask(record, { ...task, project: 'Other' })).toBe(false);
    expect(matchesTask(record, { ...task, busModel: '7m EVS' })).toBe(false);
    expect(matchesTask(record, { ...task, stationCode: 'W01-02' })).toBe(false);
  });

  it('show for every model when none was chosen, and for jobs with no model', () => {
    expect(matchesTask({ ...record, models: [] }, { ...task, busModel: '7m EVS' })).toBe(true);
    expect(matchesTask(record, { ...task, busModel: '' })).toBe(true);
  });

  it('show on a project unit card, which carries the project as PU:<id> · <name>', () => {
    const unit = { project: 'PU:CHG-80 · 80 Charger Project', busModel: 'C6 180kW Dual GB/T', stationCode: 'DC01-01' };
    expect(matchesTask({ projects: ['80 Charger Project'], models: [], stations: ['DC01-01'] }, unit)).toBe(true);
    expect(matchesTask({ projects: ['Other'], models: [], stations: ['DC01-01'] }, unit)).toBe(false);
  });

  it('stay hidden until assigned', () => {
    expect(matchesTask({ projects: [], models: [], stations: ['W01-01'] }, task)).toBe(false);
  });
});

describe('library on this computer', () => {
  const rows = () => {
    const map = new Map();
    return { map, get: async id => map.get(id), put: async r => { map.set(r.id, r); }, remove: async id => { map.delete(id); }, list: async () => [...map.values()] };
  };

  it('keeps the assignment when a drawing is uploaded again, and stores nothing readable', async () => {
    const store = rows();
    const key = await newKey();
    const lib = localLibrary(store, async () => key);
    const first = await lib.add(new File(['SECRET GEOMETRY'], 'secret-part.dxf'), 'cad');
    await lib.update(first.id, { stations: ['W01-01'], projects: ['P'], measurements: [{ type: 'distance' }], name: 'hacked' });
    const second = await lib.add(new File(['SECRET GEOMETRY 2'], 'secret-part.dxf'), 'cad');
    expect(second).toMatchObject({ id: first.id, stations: ['W01-01'], measurements: [], name: 'secret-part.dxf' });
    expect(await (await lib.file(second)).text()).toBe('SECRET GEOMETRY 2');
    const [row] = [...store.map.values()];
    expect(new TextDecoder().decode(row.meta.data) + new TextDecoder().decode(row.data.data)).not.toMatch(/SECRET|secret/);
    await lib.remove(first.id);
    expect(await lib.list()).toEqual([]);
  });
});

describe('station choices', () => {
  it('offers bus stations, and a non-bus project its own', () => {
    const catalog = {
      projects: [{ name: 'Bus' }],
      projectProcesses: { P1: { id: 'P1', name: 'Kiosk', lines: [{ line: 'Paint Shop', stations: [{ code: 'KP-01', name: 'Spray' }] }] } },
    };
    expect(stationGroups(catalog, { projects: ['Bus'] }).flatMap(g => g.stations).length).toBeGreaterThan(20);
    expect(stationGroups(catalog, { projects: ['Kiosk'] })).toEqual([{ line: 'Kiosk: Paint Shop', stations: [{ code: 'KP-01', label: 'KP-01: Spray' }] }]);
  });
});

