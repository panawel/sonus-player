// Now Playing's sharp covers, loaded AND decoded ahead of being shown.
//
// The library only carries a 300px thumbnail (sonus-thumb://), which looks soft at Now Playing's
// size. The real cover comes from the file (fs:readArtwork, a data URL); it is decoded here before
// anything shows it, so swapping it in never flashes, and a few are kept so that skipping back and
// forth, or to a prefetched next song, is instant. Pure apart from the injected loader/decoder.

export const COVER_CACHE_SIZE = 6;

// A cover that an <img> will show is decoded first (a 3000px one takes 36 MB decoded). `{ show: false }`
// asks only for the file's picture: the new design's moving picture decodes its own, smaller.
export function createCoverCache({ load, decode, size = COVER_CACHE_SIZE }) {
  const ready = new Map();     // filePath -> { url, decoded }, in LRU order
  const inflight = new Map();  // filePath -> Promise<entry|null>, one for reading and one for decoding

  const remember = (key, entry) => {
    ready.delete(key);
    ready.set(key, entry);
    while (ready.size > size) ready.delete(ready.keys().next().value);
  };
  const once = (name, work) => {
    if (!inflight.has(name)) inflight.set(name, work().finally(() => inflight.delete(name)));
    return inflight.get(name);
  };
  const read = (key) => (ready.has(key) ? Promise.resolve(ready.get(key)) : once(key, async () => {
    try {
      const url = (await load(key)) ?? null;
      const entry = { url, decoded: !url };
      remember(key, entry);
      return entry;
    } catch { return null; }
  }));

  const cache = {
    // The cover if it is ready now (refreshes its place), else undefined.
    peek(key, { show = true } = {}) {
      const entry = ready.get(key);
      if (!entry || (show && !entry.decoded)) return undefined;
      remember(key, entry);
      return entry.url;
    },
    // Resolves with the cover (or null when the file has none). Concurrent calls share one load.
    async get(key, { show = true } = {}) {
      const entry = await read(key);
      if (!entry) return null;
      if (show && !entry.decoded) await once(`${key}\ndecode`, async () => { try { await decode(entry.url); } catch { /* shown as it comes */ } entry.decoded = true; });
      if (ready.has(key)) remember(key, entry);
      return entry.url;
    },
    prefetch(keys, how) { for (const k of keys) if (k && !ready.has(k) && !inflight.has(k)) cache.get(k, how); },
    clear() { ready.clear(); },
  };
  return cache;
}

// A cover is identified by its file AND its thumbnail URL, so a changed cover (Tag Editor) is re-read.
export const coverKey = (filePath, thumb) => `${filePath}\n${thumb ?? ''}`;
const pathOf = (key) => key.split('\n')[0];

// The app's instance: covers come from the main process, decoded by the browser.
const decodeImage = (url) => { const img = new Image(); img.src = url; return img.decode().catch(() => {}); };
export const coverCache = createCoverCache({
  load: (key) => (window.electronAPI?.readArtwork ? window.electronAPI.readArtwork(pathOf(key)) : Promise.resolve(null)),
  decode: decodeImage,
});
