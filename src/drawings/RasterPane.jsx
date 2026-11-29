import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { fitView, toScreen, toWorld, zoomAt } from './rasterView';
import { pdfTextBox } from './textItems';

// PDF pages and images. Only the visible part is drawn, at screen resolution, so
// a large sheet stays sharp when zoomed without needing a huge canvas.

async function loadPdf(url) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ url, isEvalSupported: false });
  const doc = await task.promise;
  return { doc, destroy: () => task.destroy() };
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ image, destroy: () => {} });
    image.onerror = () => reject(new Error('the image is damaged or not supported'));
    image.src = url;
  });
}

// PDF layers ("optional content"), when the file was made with them.
function pdfLayers(config) {
  const ids = [];
  const collect = entry => {
    if (typeof entry === 'string') ids.push(entry);
    else entry?.order?.forEach(collect);
  };
  config.getOrder()?.forEach(collect);
  return ids.map(id => {
    const group = config.getGroup(id);
    return { name: id, displayName: group?.name || id, visible: group?.visible !== false };
  });
}

const RasterPane = forwardRef(function RasterPane({ url, kind, page, background, onReady, onViewChange }, ref) {
  const hostRef = useRef(null);
  const canvasRef = useRef(null);
  const fileRef = useRef(null);     // {doc} or {image}
  const sourceRef = useRef(null);   // {size, page} or {size, image}
  const viewRef = useRef(null);
  const drawnRef = useRef(null);    // view the canvas pixels were drawn at
  const taskRef = useRef(null);
  const timerRef = useRef(0);
  const sizeRef = useRef('');
  const textsRef = useRef([]);
  const layersRef = useRef(null);   // the PDF's layer settings
  const [status, setStatus] = useState('Loading…');
  const [opened, setOpened] = useState(0);
  const callbacks = useRef({});
  callbacks.current = { onReady, onViewChange };

  const draw = useCallback(async () => {
    const host = hostRef.current, canvas = canvasRef.current, source = sourceRef.current, view = viewRef.current;
    if (!host || !canvas || !source || !view || !host.clientWidth) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = host.clientWidth, height = host.clientHeight;
    const off = document.createElement('canvas');
    off.width = Math.round(width * dpr);
    off.height = Math.round(height * dpr);
    const ctx = off.getContext('2d');
    try {
      if (source.page) {
        taskRef.current?.cancel();
        const viewport = source.page.getViewport({
          scale: view.scale, rotation: (source.page.rotate + view.rotation) % 360,
        });
        ctx.fillStyle = '#fff';
        ctx.fillRect(view.tx * dpr, view.ty * dpr, viewport.width * dpr, viewport.height * dpr);
        const task = source.page.render({
          canvas: off, viewport, background: 'rgba(0,0,0,0)',
          ...(layersRef.current && { optionalContentConfigPromise: Promise.resolve(layersRef.current) }),
          transform: [dpr, 0, 0, dpr, view.tx * dpr, view.ty * dpr],
        });
        taskRef.current = task;
        await task.promise;
      } else {
        const { width: w, height: h } = source.size;
        const o = toScreen(view, source.size, { x: 0, y: 0 });
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.translate(o.x, o.y);
        ctx.rotate((view.rotation * Math.PI) / 180);
        ctx.scale(view.scale, view.scale);
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(source.image, 0, 0, w, h);
      }
    } catch (err) {
      if (err?.name !== 'RenderingCancelledException') setStatus(`Could not draw: ${err?.message || err}`);
      return;
    }
    canvas.width = off.width;
    canvas.height = off.height;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    canvas.style.transform = '';
    canvas.getContext('2d').drawImage(off, 0, 0);
    drawnRef.current = view;
  }, []);

  // Move the existing picture at once, then redraw it sharply when things settle.
  const setView = useCallback(view => {
    viewRef.current = view;
    const drawn = drawnRef.current, canvas = canvasRef.current;
    if (canvas && drawn && drawn.rotation === view.rotation) {
      const k = view.scale / drawn.scale;
      canvas.style.transform = `translate(${view.tx - drawn.tx * k}px, ${view.ty - drawn.ty * k}px) scale(${k})`;
    }
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(draw, 120);
    callbacks.current.onViewChange?.();
  }, [draw]);

  const fit = useCallback((rotation = viewRef.current?.rotation || 0) => {
    const host = hostRef.current, source = sourceRef.current;
    if (!host?.clientWidth || !source) return;
    setView(fitView(source.size, { width: host.clientWidth, height: host.clientHeight }, rotation));
  }, [setView]);

  useEffect(() => {
    let gone = false;
    setStatus('Loading…');
    (kind === 'pdf' ? loadPdf(url) : loadImage(url)).then(file => {
      if (gone) { file.destroy(); return; }
      fileRef.current = file;
      setOpened(n => n + 1);
    }).catch(err => {
      if (!gone) setStatus(`Could not open this file: ${err?.message || err}`);
    });
    return () => {
      gone = true;
      clearTimeout(timerRef.current);
      taskRef.current?.cancel();
      fileRef.current?.destroy();
      fileRef.current = null;
      sourceRef.current = null;
      layersRef.current = null;
    };
  }, [url, kind]);

  useEffect(() => {
    const file = fileRef.current;
    if (!opened || !file) return undefined;
    let gone = false;
    textsRef.current = [];
    (async () => {
      let layers = [];
      if (kind === 'pdf') {
        const pdfPage = await file.doc.getPage(page);
        const vp = pdfPage.getViewport({ scale: 1 });
        if (gone) return;
        sourceRef.current = { size: { width: vp.width, height: vp.height }, page: pdfPage };
        layersRef.current = layersRef.current || await file.doc.getOptionalContentConfig();
        layers = pdfLayers(layersRef.current);
        const content = await pdfPage.getTextContent();
        if (gone) return;
        textsRef.current = content.items.map(item => pdfTextBox(item, vp)).filter(Boolean);
      } else {
        sourceRef.current = { size: { width: file.image.naturalWidth, height: file.image.naturalHeight }, image: file.image };
      }
      setStatus('');
      viewRef.current = null;
      drawnRef.current = null;
      fit(0);
      callbacks.current.onReady?.({ pages: kind === 'pdf' ? file.doc.numPages : 1, layers });
    })().catch(err => { if (!gone) setStatus(`Could not open this page: ${err?.message || err}`); });
    return () => { gone = true; };
  }, [opened, page, kind, fit]);

  // Refit when the pane really changes size (split view, full screen, tablet turned).
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      const host = hostRef.current;
      if (!host?.clientWidth) return; // hidden tab: keep the view it had
      const size = `${host.clientWidth}x${host.clientHeight}`;
      if (size !== sizeRef.current) {
        sizeRef.current = size;
        fit();
      }
    });
    observer.observe(hostRef.current);
    return () => observer.disconnect();
  }, [fit]);

  useImperativeHandle(ref, () => ({
    toWorld: p => (viewRef.current && sourceRef.current ? toWorld(viewRef.current, sourceRef.current.size, p) : null),
    toScreen: p => (viewRef.current && sourceRef.current ? toScreen(viewRef.current, sourceRef.current.size, p) : null),
    snap: () => null,
    arcAt: () => null,
    panBy(dx, dy) {
      const view = viewRef.current;
      if (view) setView({ ...view, tx: view.tx + dx, ty: view.ty + dy });
    },
    zoomAt(factor, at) {
      if (viewRef.current) setView(zoomAt(viewRef.current, factor, at));
    },
    texts: () => textsRef.current,
    fit: () => fit(),
    rotate: () => fit(((viewRef.current?.rotation || 0) + 90) % 360),
    showLayers(ids, show) {
      if (!layersRef.current) return;
      for (const id of ids) layersRef.current.setVisibility(id, show, false);
      draw();
    },
  }), [fit, setView, draw]);

  return (
    <>
      <div ref={hostRef} className={`dw-canvas-host dw-raster ${background}`}>
        <canvas ref={canvasRef} style={{ position: 'absolute', left: 0, top: 0, transformOrigin: '0 0' }} />
      </div>
      {status && <div className="dw-status">{status}</div>}
    </>
  );
});

export default RasterPane;
