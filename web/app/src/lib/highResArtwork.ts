import { useEffect, useState } from 'react';

const cache = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();

function cacheKey(title: string | undefined, artist: string | undefined): string {
  return `${(title ?? '').toLowerCase()}::${(artist ?? '').toLowerCase()}`;
}

async function fetchItunesArtwork(title: string, artist: string): Promise<string | null> {
  const key = cacheKey(title, artist);
  if (cache.has(key)) return cache.get(key) ?? null;
  const existing = inflight.get(key);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const term = encodeURIComponent(`${title} ${artist}`.trim());
      const res = await fetch(`https://itunes.apple.com/search?term=${term}&media=music&entity=song&limit=1`);
      if (!res.ok) {
        cache.set(key, null);
        return null;
      }
      const data = (await res.json()) as { results?: Array<{ artworkUrl100?: string }> };
      const raw = data.results?.[0]?.artworkUrl100;
      const hiRes = raw ? raw.replace(/100x100bb/i, '720x720bb') : null;
      cache.set(key, hiRes);
      return hiRes;
    } catch {
      cache.set(key, null);
      return null;
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, promise);
  return promise;
}

/**
 * Resolves 720x720 square album artwork from iTunes/Apple Music.
 * Waits for the lookup before falling back so the default YouTube thumbnail
 * does not flash briefly before the high-res cover appears.
 */
export function useHighResArtwork(
  title: string | undefined,
  artist: string | undefined,
  fallbackUrl: string | null | undefined,
): string | null {
  const key = cacheKey(title, artist);
  const [state, setState] = useState<{ key: string; url: string | null; done: boolean }>(() => {
    if (!title?.trim()) return { key, url: null, done: true };
    if (cache.has(key)) return { key, url: cache.get(key) ?? null, done: true };
    return { key, url: null, done: false };
  });

  useEffect(() => {
    let active = true;
    if (!title?.trim()) {
      setState({ key, url: null, done: true });
      return;
    }
    if (cache.has(key)) {
      setState({ key, url: cache.get(key) ?? null, done: true });
      return;
    }
    setState({ key, url: null, done: false });
    void fetchItunesArtwork(title, artist ?? '').then((url) => {
      if (active) setState({ key, url, done: true });
    });
    return () => {
      active = false;
    };
  }, [key, title, artist]);

  if (state.key !== key) return cache.has(key) ? (cache.get(key) ?? fallbackUrl ?? null) : null;
  if (!state.done) return null;
  return state.url ?? fallbackUrl ?? null;
}
