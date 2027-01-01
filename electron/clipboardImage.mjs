// Copying and pasting a cover in the Tag Editor. Since Electron 44 the clipboard is
// asynchronous and carries typed items (`readImage()` / `writeImage()` are gone).
// Electron's own objects are passed in, so this stays testable without Electron.

const IMAGE_TYPES = ['image/png', 'image/jpeg'];

// The picture on the clipboard as a PNG data URL, or null when there is none.
export async function readClipboardImage({ clipboard, nativeImage }) {
  for (const item of await clipboard.read()) {
    const type = IMAGE_TYPES.find(t => item.types.includes(t));
    if (!type) continue;
    const blob = await item.getType(type);
    const img = nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()));
    if (!img.isEmpty()) return img.toDataURL();
  }
  return null;
}

// Puts a data URL's picture on the clipboard as PNG. False when it can't be decoded,
// and then the clipboard is left as it was.
export async function writeClipboardImage(dataUrl, { clipboard, ClipboardItem, nativeImage }) {
  const img = nativeImage.createFromDataURL(dataUrl);
  if (img.isEmpty()) return false;
  const png = new Blob([new Uint8Array(img.toPNG())], { type: 'image/png' });
  await clipboard.write([new ClipboardItem({ 'image/png': png })]);
  return true;
}
