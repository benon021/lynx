import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Track } from '@/data/music/types';

interface StoredMatch {
  track: Track | null;
  at: number;
}

interface SpotifyMatchDB extends DBSchema {
  matches: { key: string; value: StoredMatch };
}

/** Matched songs stay valid for 30 days; misses are retried after 24 hours. */
const HIT_TTL_MS = 30 * 24 * 60 * 60_000;
const MISS_TTL_MS = 24 * 60 * 60_000;

let dbPromise: Promise<IDBPDatabase<SpotifyMatchDB>> | null = null;

function getDb(): Promise<IDBPDatabase<SpotifyMatchDB>> {
  dbPromise ??= openDB<SpotifyMatchDB>('bitchord-spotify-matches', 1, {
    upgrade(db) {
      db.createObjectStore('matches');
    },
  });
  return dbPromise;
}

/** Returns `{ hit: true, track }` when a fresh cached result exists, or `{ hit: false }`. */
export async function getCachedMatch(spotifyTrackId: string): Promise<{ hit: true; track: Track | null } | { hit: false }> {
  try {
    const entry = await (await getDb()).get('matches', spotifyTrackId);
    if (!entry) return { hit: false };
    const ttl = entry.track ? HIT_TTL_MS : MISS_TTL_MS;
    if (Date.now() - entry.at > ttl) return { hit: false };
    return { hit: true, track: entry.track };
  } catch {
    return { hit: false };
  }
}

export async function putCachedMatch(spotifyTrackId: string, track: Track | null): Promise<void> {
  try {
    await (await getDb()).put('matches', { track, at: Date.now() }, spotifyTrackId);
  } catch {
    // Ignore storage quota / private mode failures; in-memory Map still caches.
  }
}
