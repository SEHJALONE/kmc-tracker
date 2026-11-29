// Sends a DWG to the separate converter program running on this computer
// (tools/dwg-converter). No converter code is part of the website.

export const CONVERTER_URL = 'http://127.0.0.1:5199/convert';

export const dxfName = name => `${String(name).replace(/\.dwg$/i, '')}.dxf`;

export async function dwgToDxf(file, send = fetch) {
  let response;
  try {
    response = await send(CONVERTER_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
    });
  } catch {
    throw new Error('The DWG converter is not running on this computer (see tools/dwg-converter).');
  }
  if (!response.ok) throw new Error((await response.text()) || 'The drawing could not be converted.');
  return new File([await response.blob()], dxfName(file.name), { type: 'application/dxf' });
}
