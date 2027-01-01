// Hearts: which songs, and since when (favourites.json). Not on the song objects, so that a heart
// draws its own row again and nothing else: a changed song made a new library, sorted all over again.
import { createStore, useStore } from './store.js';

/** path -> when it was hearted */
export const favouritesStore = createStore(new Map());

export const isFavourite = (path) => favouritesStore.get().has(path);
/** For one song: draws again only when its own heart changes. */
export const useFavourite = (path) => useStore(favouritesStore, (m) => m.has(path));
/** For a page of them, or many at once. */
export const useFavourites = () => useStore(favouritesStore);

/** The hearts with these changed: [path, when it was hearted, or null for none]. */
export function withHearts(hearts, changes) {
  const real = changes.filter(([p, at]) => (at === null ? hearts.has(p) : hearts.get(p) !== at));
  if (!real.length) return hearts;
  const next = new Map(hearts);
  for (const [p, at] of real) if (at === null) next.delete(p); else next.set(p, at);
  return next;
}
