import { describe, it, expect } from 'vitest';
import { readClipboardImage, writeClipboardImage } from './clipboardImage.mjs';

class ClipboardItem {
  constructor(data) { this.data = data; this.types = Object.keys(data); }
  async getType(type) { return this.data[type]; }
}
const image = (text) => ({
  isEmpty: () => !text,
  toPNG: () => Buffer.from(text),
  toDataURL: () => `data:image/png;base64,${Buffer.from(text).toString('base64')}`,
});
const nativeImage = {
  createFromBuffer: (buf) => image(buf.toString()),
  createFromDataURL: (url) => image(Buffer.from(url.split(',')[1] || '', 'base64').toString()),
};
const fakeClipboard = (items = []) => ({
  items,
  async read() { return this.items; },
  async write(next) { this.items = next; },
});

describe('the cover on the clipboard', () => {
  it('comes back as it was copied', async () => {
    const clipboard = fakeClipboard();
    const url = image('cover').toDataURL();
    expect(await writeClipboardImage(url, { clipboard, ClipboardItem, nativeImage })).toBe(true);
    expect(await readClipboardImage({ clipboard, nativeImage })).toBe(url);
  });

  it('is read from a JPEG too, past items that hold no picture', async () => {
    const clipboard = fakeClipboard([
      new ClipboardItem({ 'text/plain': new Blob(['hello']) }),
      new ClipboardItem({ 'image/jpeg': new Blob(['photo']) }),
    ]);
    expect(await readClipboardImage({ clipboard, nativeImage })).toBe(image('photo').toDataURL());
  });

  it('is null when only text, or nothing, was copied', async () => {
    const text = fakeClipboard([new ClipboardItem({ 'text/plain': new Blob(['hello']) })]);
    expect(await readClipboardImage({ clipboard: text, nativeImage })).toBe(null);
    expect(await readClipboardImage({ clipboard: fakeClipboard(), nativeImage })).toBe(null);
  });

  it('leaves the clipboard alone when the cover cannot be decoded', async () => {
    const before = [new ClipboardItem({ 'text/plain': new Blob(['keep me']) })];
    const clipboard = fakeClipboard(before);
    expect(await writeClipboardImage('data:image/webp;base64,', { clipboard, ClipboardItem, nativeImage })).toBe(false);
    expect(clipboard.items).toBe(before);
  });
});
