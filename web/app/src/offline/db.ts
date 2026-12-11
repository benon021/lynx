import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { HeaderInfo, Track } from '@/data/music/types';
import type { LyricsResult } from '@/lyrics/repository';
import { registerOfflineArtworkBlob, unregisterOfflineArtworkKey } from '@/lib/artwork';

export interface OfflineTrackMeta {
  videoId: string;
  track: Track;
  mimeType: string;
  codec: 'Opus' | 'AAC';
  itag: number;
  bitrateKbps: number;
  sampleRateHz: number;
  sizeBytes: number;
  hasLyrics: boolean;
  lyricsLabel: string | null;
  artworkKey: string | null;
  downloadedAt: number;
}

export interface OfflineAudioRecord {
  videoId: string;
  bytes: ArrayBuffer;
  mimeType: string;
}

export interface OfflineCollection {
  /** e.g. `album:MPREb_...` or `playlist:VL...` or `spotify:...` */
  id: string;
  kind: 'album' | 'playlist';
  sourceId: string;
  info: HeaderInfo;
  trackIds: string[];
  artworkKey: string | null;
  savedAt: number;
}

export interface OfflineArtworkRecord {
  key: string;
  blob: Blob;
}

interface OfflineDB extends DBSchema {
  meta: { key: string; value: OfflineTrackMeta };
  audio: { key: string; value: OfflineAudioRecord };
  lyrics: { key: string; value: LyricsResult };
  collections: { key: string; value: OfflineCollection };
  artworks: { key: string; value: OfflineArtworkRecord };
}

let dbPromise: Promise<IDBPDatabase<OfflineDB>> | null = null;

function getDb(): Promise<IDBPDatabase<OfflineDB>> {
  dbPromise ??= openDB<OfflineDB>('bitchord-offline', 1, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio');
      if (!db.objectStoreNames.contains('lyrics')) db.createObjectStore('lyrics');
      if (!db.objectStoreNames.contains('collections')) db.createObjectStore('collections');
      if (!db.objectStoreNames.contains('artworks')) db.createObjectStore('artworks');
    },
  });
  return dbPromise;
}

/** Normalizes resizable googleusercontent URLs so all sizes of one cover share one stored blob. */
export function artworkStorageKey(url: string | null | undefined): string | null {
  if (!url || url.startsWith('blob:') || url.startsWith('data:')) return null;
  if (/googleusercontent\.com|ggpht\.com/.test(url)) {
    return url.replace(/=[^/=]*$/, '');
  }
  return url;
}

export async function getAllOfflineMeta(): Promise<OfflineTrackMeta[]> {
  try {
    const all = await (await getDb()).getAll('meta');
    return all.sort((a, b) => b.downloadedAt - a.downloadedAt);
  } catch {
    return [];
  }
}

export async function getOfflineMeta(videoId: string): Promise<OfflineTrackMeta | undefined> {
  try {
    return await (await getDb()).get('meta', videoId);
  } catch {
    return undefined;
  }
}

export async function getOfflineAudio(videoId: string): Promise<OfflineAudioRecord | undefined> {
  try {
    return await (await getDb()).get('audio', videoId);
  } catch {
    return undefined;
  }
}

export async function getOfflineLyrics(videoId: string): Promise<LyricsResult | undefined> {
  try {
    return await (await getDb()).get('lyrics', videoId);
  } catch {
    return undefined;
  }
}

export async function putOfflineTrack(
  meta: OfflineTrackMeta,
  audio: OfflineAudioRecord,
  lyrics: LyricsResult | null,
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['meta', 'audio', 'lyrics'], 'readwrite');
  await Promise.all([
    tx.objectStore('meta').put(meta, meta.videoId),
    tx.objectStore('audio').put(audio, audio.videoId),
    lyrics ? tx.objectStore('lyrics').put(lyrics, meta.videoId) : Promise.resolve(),
    tx.done,
  ]);
}

export async function putOfflineLyrics(videoId: string, lyrics: LyricsResult): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['meta', 'lyrics'], 'readwrite');
  const existing = await tx.objectStore('meta').get(videoId);
  await tx.objectStore('lyrics').put(lyrics, videoId);
  if (existing) {
    await tx.objectStore('meta').put(
      { ...existing, hasLyrics: true, lyricsLabel: lyrics.label },
      videoId,
    );
  }
  await tx.done;
}

export async function deleteOfflineTrack(videoId: string): Promise<void> {
  const db = await getDb();
  const existing = await db.get('meta', videoId);
  const tx = db.transaction(['meta', 'audio', 'lyrics'], 'readwrite');
  await Promise.all([
    tx.objectStore('meta').delete(videoId),
    tx.objectStore('audio').delete(videoId),
    tx.objectStore('lyrics').delete(videoId),
    tx.done,
  ]);
  if (existing?.artworkKey) await pruneArtworkIfUnused(existing.artworkKey);
}

export async function getAllOfflineCollections(): Promise<OfflineCollection[]> {
  try {
    const all = await (await getDb()).getAll('collections');
    return all.sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export async function getOfflineCollection(id: string): Promise<OfflineCollection | undefined> {
  try {
    return await (await getDb()).get('collections', id);
  } catch {
    return undefined;
  }
}

export async function putOfflineCollection(collection: OfflineCollection): Promise<void> {
  await (await getDb()).put('collections', collection, collection.id);
}

export async function deleteOfflineCollection(id: string): Promise<void> {
  const db = await getDb();
  const existing = await db.get('collections', id);
  await db.delete('collections', id);
  if (existing?.artworkKey) await pruneArtworkIfUnused(existing.artworkKey);
}

export async function hasOfflineArtwork(key: string): Promise<boolean> {
  try {
    return (await (await getDb()).getKey('artworks', key)) !== undefined;
  } catch {
    return false;
  }
}

export async function putOfflineArtwork(key: string, blob: Blob): Promise<void> {
  try {
    await (await getDb()).put('artworks', { key, blob }, key);
    registerOfflineArtworkBlob(key, blob);
  } catch {
    // Ignore quota errors; audio & lyrics still work.
  }
}

export async function hydrateOfflineArtworks(): Promise<void> {
  try {
    const all = await (await getDb()).getAll('artworks');
    for (const item of all) {
      registerOfflineArtworkBlob(item.key, item.blob);
    }
  } catch {
    // Ignore in environments without IndexedDB (e.g. unit tests).
  }
}

async function pruneArtworkIfUnused(artworkKey: string): Promise<void> {
  try {
    const db = await getDb();
    const [metas, collections] = await Promise.all([db.getAll('meta'), db.getAll('collections')]);
    const stillUsed =
      metas.some((m) => m.artworkKey === artworkKey) ||
      collections.some((c) => c.artworkKey === artworkKey);
    if (!stillUsed) {
      await db.delete('artworks', artworkKey);
      unregisterOfflineArtworkKey(artworkKey);
    }
  } catch {
    // Best-effort cleanup.
  }
}
