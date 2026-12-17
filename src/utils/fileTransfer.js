// Files travel to the Apps Script gzipped and in base64 (as maintenance files
// and station drawings do), and come back the same way.
const through = (blob, stream) => new Response(blob.stream().pipeThrough(stream)).blob();

export async function gzipBase64(file) {
  const bytes = new Uint8Array(await (await through(file, new CompressionStream('gzip'))).arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

// Unzips what the server sent.
export const gunzipBase64 = data => through(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))]), new DecompressionStream('gzip'));

// Unzips what the server sent and saves it under `name`.
export async function saveGzipBase64(data, name) {
  const blob = await gunzipBase64(data);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
