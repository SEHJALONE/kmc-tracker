import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { DxfViewer } from 'dxf-viewer';
// An openly licensed font (SIL OFL) that ships with pdfjs-dist. AutoCAD's own
// .shx fonts are not redistributable, so drawing text is shown in this one.
import fontUrl from 'pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf?url';
import { buildSnapIndex, findArc, findSnap } from './dxfSnap';
import { unitFromInsunits } from './geometry';

const BACKGROUNDS = { dark: 0x101318, light: 0xffffff };

function fitDrawing(viewer) {
  const b = viewer.GetBounds?.();
  if (!b) return;
  const o = viewer.GetOrigin();
  viewer.FitView(b.minX - o.x, b.maxX - o.x, b.minY - o.y, b.maxY - o.y);
  viewer.Render();
}

const DxfPane = forwardRef(function DxfPane({ url, background, onReady, onViewChange }, ref) {
  const hostRef = useRef(null);
  const viewerRef = useRef(null);
  const indexRef = useRef({ segments: [], arcs: [], points: [], texts: [], truncated: false });
  const hiddenRef = useRef(new Set());
  const [status, setStatus] = useState('Loading drawing…');
  const callbacks = useRef({});
  callbacks.current = { onReady, onViewChange };

  useEffect(() => {
    let gone = false;
    // A fresh element per load, so a viewer torn down mid-load cannot touch the next one.
    const host = document.createElement('div');
    host.style.cssText = 'width:100%;height:100%';
    hostRef.current.appendChild(host);
    const viewer = new DxfViewer(host, {
      autoResize: true,
      clearColor: new THREE.Color(BACKGROUNDS[background]),
      colorCorrection: true,
      retainParsedDxf: true,
      suppressPaperSpace: true,
    });
    if (!viewer.HasRenderer()) {
      setStatus('This device cannot draw DXF files (WebGL is unavailable). Open the PDF instead.');
      return () => host.remove();
    }
    viewerRef.current = viewer;
    const changed = () => callbacks.current.onViewChange?.();
    viewer.Subscribe('viewChanged', changed);

    // Fit again when the pane really changes size (split view, full screen).
    // Created after the viewer, so the viewer has already resized its canvas.
    let size = `${host.clientWidth}x${host.clientHeight}`;
    const observer = new ResizeObserver(() => {
      const next = `${host.clientWidth}x${host.clientHeight}`;
      if (!host.clientWidth || next === size) return; // hidden tab: keep the view
      size = next;
      requestAnimationFrame(() => { if (!gone) fitDrawing(viewer); });
    });
    observer.observe(host);

    viewer.Load({
      url,
      fonts: [fontUrl],
      workerFactory: () => new Worker(new URL('./dxf.worker.js', import.meta.url), { type: 'module' }),
    }).then(() => {
      if (gone) return;
      // The library's own controls are replaced by the shared touch gestures.
      viewer.controls?.dispose();
      viewer.controls = null;
      const dxf = viewer.GetDxf();
      indexRef.current = buildSnapIndex(dxf);
      const layers = Array.from(viewer.GetLayers(true));
      hiddenRef.current = new Set(layers.filter(l => !l.visible).map(l => l.name));
      setStatus(viewer.GetBounds() ? '' : 'This drawing has nothing in model space. Open the PDF instead.');
      callbacks.current.onReady?.({
        layers,
        unit: unitFromInsunits(dxf?.header?.$INSUNITS),
        snapLimited: indexRef.current.truncated,
      });
      changed();
    }).catch(err => {
      if (!gone) setStatus(`Could not open this DXF: ${err?.message || err}`);
    });

    return () => {
      gone = true;
      observer.disconnect();
      viewerRef.current = null;
      viewer.Destroy();
      host.remove();
    };
  // The background is applied by the effect below without reloading the file.
  }, [url]);

  useEffect(() => {
    viewerRef.current?.SetClearColor(BACKGROUNDS[background]);
  }, [background]);

  useImperativeHandle(ref, () => {
    const viewer = () => (viewerRef.current?.GetOrigin?.() ? viewerRef.current : null);
    const worldPerPixel = v => {
      const cam = v.GetCamera();
      return (cam.right - cam.left) / cam.zoom / (v.GetCanvas().clientWidth || 1);
    };
    return {
      toWorld(p) {
        const v = viewer();
        if (!v) return null;
        const s = v.CanvasToSceneCoord(p.x, p.y), o = v.GetOrigin();
        return { x: s.x + o.x, y: s.y + o.y };
      },
      toScreen(p) {
        const v = viewer();
        if (!v) return null;
        const o = v.GetOrigin();
        return v.SceneToCanvasCoord(p.x - o.x, p.y - o.y);
      },
      snap(world, pixels) {
        const v = viewer();
        return v ? findSnap(indexRef.current, world, pixels * worldPerPixel(v), hiddenRef.current) : null;
      },
      arcAt(world, pixels) {
        const v = viewer();
        return v ? findArc(indexRef.current, world, pixels * worldPerPixel(v), hiddenRef.current) : null;
      },
      panBy(dx, dy) {
        const v = viewer();
        if (!v) return;
        const cam = v.GetCamera(), k = worldPerPixel(v);
        v.SetView({ x: cam.position.x - dx * k, y: cam.position.y + dy * k }, (cam.right - cam.left) / cam.zoom);
        v.Render();
      },
      zoomAt(factor, at) {
        const v = viewer();
        if (!v) return;
        const cam = v.GetCamera();
        const width = (cam.right - cam.left) / cam.zoom;
        const b = v.GetBounds();
        const full = b ? Math.hypot(b.maxX - b.minX, b.maxY - b.minY) || 1 : 1;
        const next = Math.min(full * 20, Math.max(full * 1e-6, width / factor));
        const k = next / width;
        const still = v.CanvasToSceneCoord(at.x, at.y);
        v.SetView({ x: still.x + (cam.position.x - still.x) * k, y: still.y + (cam.position.y - still.y) * k }, next);
        v.Render();
      },
      texts: () => indexRef.current.texts,
      fit() {
        const v = viewer();
        if (v) fitDrawing(v);
      },
      rotate() {},
      showLayers(names, show) {
        const v = viewer();
        if (!v) return;
        for (const name of names) {
          v.ShowLayer(name, show);
          if (show) hiddenRef.current.delete(name); else hiddenRef.current.add(name);
        }
      },
    };
  }, []);

  return (
    <>
      <div ref={hostRef} className="dw-canvas-host" />
      {status && <div className="dw-status">{status}</div>}
    </>
  );
});

export default DxfPane;
