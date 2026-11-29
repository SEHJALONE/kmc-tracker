// Turns a picked PNG, JPEG or PDF into one small PNG of the signature: drawn on
// white, empty margins cut off, and small enough for one sheet cell.
import { SIGNATURE_MAX_CHARS } from '../data/signature';

export const SIGNATURE_ACCEPT = 'image/png,image/jpeg,application/pdf';
const MAX_FILE_BYTES = 5 * 1024 * 1024;

export function signatureFileKind(file) {
  const type = String(file?.type || '').toLowerCase(), name = String(file?.name || '').toLowerCase();
  if (type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (type === 'image/png' || type === 'image/jpeg' || /\.(png|jpe?g)$/.test(name)) return 'image';
  return '';
}

// Box around everything that is not (near) white in RGBA pixel data, or null
// for a blank page.
export function inkBounds(pixels, width, height, threshold = 235) {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (pixels[i] >= threshold && pixels[i + 1] >= threshold && pixels[i + 2] >= threshold) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < 0 ? null : { left, top, width: right - left + 1, height: bottom - top + 1 };
}

function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, ctx };
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const { canvas, ctx } = canvasOf(img.naturalWidth * scale, img.naturalHeight * scale);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This picture cannot be read here. Use a PNG, JPEG or PDF.')); };
    img.src = url;
  });
}

// The first page of the PDF. The reader is loaded only when someone picks one.
async function renderPdf(file) {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const page = await (await task.promise).getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 1600 / Math.max(base.width, base.height) });
    const { canvas, ctx } = canvasOf(viewport.width, viewport.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    return canvas;
  } catch {
    throw new Error('This PDF could not be read. Save the signature as a PNG or JPEG instead.');
  } finally {
    task.destroy();
  }
}

export async function signatureFromFile(file) {
  const kind = signatureFileKind(file);
  if (!kind) throw new Error('Choose a PNG, JPEG or PDF file.');
  if (file.size > MAX_FILE_BYTES) throw new Error('That file is over 5 MB. Choose a smaller one.');
  const source = kind === 'pdf' ? await renderPdf(file) : await loadImage(file);
  const data = source.getContext('2d').getImageData(0, 0, source.width, source.height).data;
  const box = inkBounds(data, source.width, source.height);
  if (!box) throw new Error('That file looks blank. Choose one that shows your signature.');

  let scale = Math.min(1, 480 / box.width, 200 / box.height);
  for (let tries = 0; tries < 6; tries++) {
    const pad = 6;
    const { canvas, ctx } = canvasOf(box.width * scale + pad * 2, box.height * scale + pad * 2);
    ctx.drawImage(source, box.left, box.top, box.width, box.height, pad, pad, canvas.width - pad * 2, canvas.height - pad * 2);
    const out = canvas.toDataURL('image/png');
    if (out.length <= SIGNATURE_MAX_CHARS) return out;
    scale *= 0.75;
  }
  throw new Error('That signature is too detailed to store. Use a plain pen-on-white picture.');
}
