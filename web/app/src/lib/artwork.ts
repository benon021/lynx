/**
 * The square sizes YouTube Music's own pages request. googleusercontent
 * resizes on demand, and answers bursts of uncached sizes with 429 (measured:
 * 68 of 73 artwork requests on Home refused when each asked for its exact
 * displayed size). Snapping to these keeps requests on cached variants.
 */
const SQUARE_SIZES = [60, 120, 226, 544, 1200];

const RESIZABLE = /googleusercontent\.com|ggpht\.com/;

/** Base key → local `blob:` ObjectURL for downloaded track & album covers. */
const offlineBlobs = new Map<string, string>();

function baseKey(url: string): string {
  return RESIZABLE.test(url) ? url.replace(/=[^/=]*$/, '') : url;
}

export function registerOfflineArtworkBlob(key: string, blob: Blob): void {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
  const prev = offlineBlobs.get(key);
  if (prev) URL.revokeObjectURL(prev);
  offlineBlobs.set(key, URL.createObjectURL(blob));
}

export function unregisterOfflineArtworkKey(key: string): void {
  const prev = offlineBlobs.get(key);
  if (prev) {
    URL.revokeObjectURL(prev);
    offlineBlobs.delete(key);
  }
}

export function offlineArtworkFor(url: string): string | null {
  if (!url || url.startsWith('blob:') || url.startsWith('data:')) return null;
  return offlineBlobs.get(baseKey(url)) ?? null;
}

/**
 * Asks YouTube's image CDN for a size close to what's displayed (prompt §3):
 * the smallest standard size at least as large as the rendered pixels.
 * When a cover has been saved offline in IndexedDB, its local `blob:` URL is
 * returned immediately (0 ms, works completely offline).
 */
export function sizedArtwork(url: string, cssPx: number, aspect = 1): string {
  const local = offlineArtworkFor(url);
  if (local) return local;
  if (!RESIZABLE.test(url) || Math.abs(aspect - 1) > 0.01) return url;
  const dpr = Math.min(typeof window === 'undefined' ? 2 : window.devicePixelRatio || 1, 3);
  const needed = cssPx * dpr;
  const size = SQUARE_SIZES.find((s) => s >= needed) ?? SQUARE_SIZES[SQUARE_SIZES.length - 1]!;
  return artworkAtPixels(url, size);
}

/** A square artwork at an exact pixel size (Media Session, canvases). */
export function artworkAtPixels(url: string, px: number): string {
  const local = offlineArtworkFor(url);
  if (local) return local;
  if (!RESIZABLE.test(url)) return url;
  return `${url.replace(/=[^/=]*$/, '')}=w${px}-h${px}-l90-rj`;
}

/** Network URL at [px], bypassing the offline blob map (used when downloading the cover). */
export function remoteArtworkAtPixels(url: string, px: number): string {
  if (!RESIZABLE.test(url)) return url;
  return `${url.replace(/=[^/=]*$/, '')}=w${px}-h${px}-l90-rj`;
}
