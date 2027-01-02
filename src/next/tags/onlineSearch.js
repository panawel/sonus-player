// A song's details, asked of iTunes and, when it has none, of MusicBrainz. Only ever called by a click;
// sends the title and the artist. Pure: `fetch` is passed in. Results are offered, never put in the form.
import { dedupeSearchResults, SEARCH_FETCH_LIMIT } from '../../tagSearch.js';

const TIMEOUT_MS = 15_000;
const str = (v) => (v ? String(v) : '');
const year = (date) => (date ? date.slice(0, 4) : '');

const fromItunes = (r) => ({
  title: str(r.trackName), artist: str(r.artistName), album: str(r.collectionName), albumArtist: str(r.collectionArtistName), year: year(r.releaseDate), genre: str(r.primaryGenreName),
  trackNumber: str(r.trackNumber), trackTotal: str(r.trackCount), discNumber: str(r.discNumber), discTotal: str(r.discCount),
  artworkUrl: r.artworkUrl100 ? r.artworkUrl100.replace('100x100bb', '600x600bb') : null, source: 'iTunes',
});
const fromMusicBrainz = (r) => {
  const release = r.releases?.[0], medium = release?.media?.[0];
  return {
    title: str(r.title), artist: str(r['artist-credit']?.[0]?.artist?.name), album: str(release?.title), albumArtist: '', year: year(release?.date), genre: '',
    trackNumber: '', trackTotal: str(medium?.['track-count']), discNumber: str(medium?.position), discTotal: '',
    artworkUrl: release ? `https://coverartarchive.org/release/${release.id}/front-500` : null, source: 'MusicBrainz',
  };
};

// → { status, results }: 'found', 'none', 'offline' (neither answered) or 'cancelled'.
export async function searchOnline({ title, artist }, { version, signal, fetch = globalThis.fetch } = {}) {
  const ask = async (url, headers) => {
    const res = await fetch(url, { headers, signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(signal ? [signal] : [])]) });
    if (!res.ok) throw new Error(`Status ${res.status}`);
    return res.json();
  };
  const [t, a] = [title.trim(), artist.trim()];
  if (!t && !a) return { status: 'none', results: [] };
  const quoted = (s) => `"${s.replace(/["\\]/g, '\\$&')}"`;
  const places = [
    async () => (await ask(`https://itunes.apple.com/search?term=${encodeURIComponent([a, t].filter(Boolean).join(' '))}&entity=song&limit=${SEARCH_FETCH_LIMIT}`)).results?.map(fromItunes),
    async () => (await ask(`https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent([t && `recording:${quoted(t)}`, a && `artist:${quoted(a)}`].filter(Boolean).join(' AND '))}&limit=${SEARCH_FETCH_LIMIT}&fmt=json`, { 'User-Agent': `Sonus/${version} (sonus-player)` })).recordings?.map(fromMusicBrainz),
  ];
  let answered = false;
  for (const place of places) {
    try {
      const results = await place();
      answered = true;
      if (results?.length) return { status: 'found', results: dedupeSearchResults(results) };
    } catch { /* the next one */ }
    if (signal?.aborted) return { status: 'cancelled', results: [] };
  }
  return { status: answered ? 'none' : 'offline', results: [] };
}

// A cover as a data URL, or null.
export async function fetchCover(url, { signal, fetch = globalThis.fetch } = {}) {
  try {
    const res = await fetch(url, { signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(signal ? [signal] : [])]) });
    if (!res.ok) return null;
    const blob = await res.blob();
    return /^image\/(jpeg|png)$/.test(blob.type) ? await dataUrlOf(blob) : null;
  } catch { return null; }
}
export const dataUrlOf = (blob) => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => bad(r.error); r.readAsDataURL(blob); });
