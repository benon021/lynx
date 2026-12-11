import { create } from 'zustand';
import type { ArtistRef, HeaderInfo, Track } from '@/data/music/types';
import { ytAuthSnapshot } from '@/extension/useYtAuth';
import { remoteArtworkAtPixels } from '@/lib/artwork';
import { lookupLyrics } from '@/lyrics/repository';
import { trackLog } from '@/playback/trackLog';
import { botguard } from '@/playback/youtube/botguard';
import { getInnertube, getSignedInnertube } from '@/playback/youtube/innertube';
import { resolvePlayer, UnplayableError, usesWebPo } from '@/playback/youtube/resolver';
import {
  artworkStorageKey,
  deleteOfflineCollection,
  deleteOfflineTrack,
  getAllOfflineCollections,
  getAllOfflineMeta,
  hasOfflineArtwork,
  hydrateOfflineArtworks,
  putOfflineArtwork,
  putOfflineCollection,
  putOfflineLyrics,
  putOfflineTrack,
  type OfflineCollection,
  type OfflineTrackMeta,
} from './db';

export type DownloadQuality = 'fast' | 'high';

export interface DownloadJob {
  videoId: string;
  track: Track;
  status: 'queued' | 'downloading' | 'error';
  /** 0 to 1 */
  progress: number;
  receivedBytes: number;
  totalBytes: number;
  error: string | null;
}

interface OfflineState {
  ready: boolean;
  quality: DownloadQuality;
  tracks: Record<string, OfflineTrackMeta>;
  collections: Record<string, OfflineCollection>;
  jobs: Record<string, DownloadJob>;
  setQuality: (quality: DownloadQuality) => void;
}

const QUALITY_KEY = 'bitchord:download-quality';
/** 512 KiB chunks give smooth progress updates and fast resume on slow links. */
const CHUNK_BYTES = 512 * 1024;
const MAX_BYTES = 60 * 1024 * 1024;
const MAX_403_REFRESHES = 2;
const MAX_NET_RETRIES = 4;
/** Two tracks in parallel avoids choking slow internet connections. */
const CONCURRENCY = 2;

function loadQuality(): DownloadQuality {
  try {
    return localStorage.getItem(QUALITY_KEY) === 'fast' ? 'fast' : 'high';
  } catch {
    return 'high';
  }
}

export const useOffline = create<OfflineState>()((set) => ({
  ready: false,
  quality: loadQuality(),
  tracks: {},
  collections: {},
  jobs: {},
  setQuality: (quality) => {
    try {
      localStorage.setItem(QUALITY_KEY, quality);
    } catch {
      // Ignore storage errors.
    }
    set({ quality });
  },
}));

let hydrating: Promise<void> | null = null;

/** Loads saved metadata, collections, and cover artwork blobs on app startup. */
export function hydrateOffline(): Promise<void> {
  if (useOffline.getState().ready) return Promise.resolve();
  hydrating ??= (async () => {
    await hydrateOfflineArtworks();
    const [metas, cols] = await Promise.all([getAllOfflineMeta(), getAllOfflineCollections()]);
    const tracks: Record<string, OfflineTrackMeta> = {};
    for (const m of metas) tracks[m.videoId] = m;
    const collections: Record<string, OfflineCollection> = {};
    for (const c of cols) collections[c.id] = c;
    useOffline.setState({ ready: true, tracks, collections });
  })();
  return hydrating;
}

/** Fast synchronous check used by the player and track rows. */
export function isTrackDownloaded(videoId: string): boolean {
  return !!useOffline.getState().tracks[videoId];
}

export function collectionIdFor(kind: 'album' | 'playlist', sourceId: string): string {
  return `${kind}:${sourceId}`;
}

// ---- Queue & worker -----------------------------------------------------------------

const controllers = new Map<string, AbortController>();
const activeWorkers = new Set<string>();
const artworkInFlight = new Map<string, Promise<void>>();

function normalizeTrack(
  track: Track,
  opts?: { fallbackArtwork?: string | null | undefined; fallbackArtists?: ArtistRef[] | undefined; albumName?: string | null; albumId?: string | null },
): Track {
  return {
    ...track,
    thumbnail: track.thumbnail ?? opts?.fallbackArtwork ?? null,
    artists: track.artists.length ? track.artists : (opts?.fallbackArtists ?? []),
    album: track.album ?? (opts?.albumName ? { name: opts.albumName, id: opts.albumId ?? null } : null),
    unavailable: undefined,
  };
}

export function downloadTrack(
  rawTrack: Track,
  opts?: { fallbackArtwork?: string | null | undefined; fallbackArtists?: ArtistRef[] | undefined; albumName?: string | null; albumId?: string | null },
): void {
  if (rawTrack.unavailable || !rawTrack.videoId || rawTrack.videoId.startsWith('spotify:')) return;
  const track = normalizeTrack(rawTrack, opts);
  const { tracks, jobs } = useOffline.getState();
  if (tracks[track.videoId]) return;
  const existing = jobs[track.videoId];
  if (existing && (existing.status === 'queued' || existing.status === 'downloading')) return;

  useOffline.setState((s) => ({
    jobs: {
      ...s.jobs,
      [track.videoId]: {
        videoId: track.videoId,
        track,
        status: 'queued',
        progress: 0,
        receivedBytes: 0,
        totalBytes: 0,
        error: null,
      },
    },
  }));
  pumpQueue();
}

export async function downloadCollection(params: {
  kind: 'album' | 'playlist';
  sourceId: string;
  info: HeaderInfo;
  tracks: Track[];
  fallbackArtwork?: string | null | undefined;
  fallbackArtists?: ArtistRef[] | undefined;
}): Promise<void> {
  const playable = params.tracks.filter((t) => !t.unavailable && t.videoId && !t.videoId.startsWith('spotify:'));
  if (!playable.length) return;

  const coverUrl = params.info.thumbnail ?? params.fallbackArtwork ?? playable[0]?.thumbnail ?? null;
  const artKey = artworkStorageKey(coverUrl);
  if (coverUrl && artKey) void ensureArtworkSaved(coverUrl, artKey);

  const id = collectionIdFor(params.kind, params.sourceId);
  const collection: OfflineCollection = {
    id,
    kind: params.kind,
    sourceId: params.sourceId,
    info: { ...params.info, thumbnail: coverUrl },
    trackIds: playable.map((t) => t.videoId),
    artworkKey: artKey,
    savedAt: Date.now(),
  };
  await putOfflineCollection(collection);
  useOffline.setState((s) => ({ collections: { ...s.collections, [id]: collection } }));

  for (const track of playable) {
    downloadTrack(track, {
      fallbackArtwork: coverUrl,
      fallbackArtists: params.fallbackArtists ?? params.info.artists,
      ...(params.kind === 'album' ? { albumName: params.info.title, albumId: params.sourceId } : {}),
    });
  }
}

export function cancelDownload(videoId: string): void {
  controllers.get(videoId)?.abort();
  controllers.delete(videoId);
  activeWorkers.delete(videoId);
  useOffline.setState((s) => {
    const next = { ...s.jobs };
    delete next[videoId];
    return { jobs: next };
  });
  pumpQueue();
}

export function cancelAllDownloads(): void {
  for (const ctrl of controllers.values()) ctrl.abort();
  controllers.clear();
  activeWorkers.clear();
  useOffline.setState({ jobs: {} });
}

export async function removeDownloadedTrack(videoId: string): Promise<void> {
  cancelDownload(videoId);
  await deleteOfflineTrack(videoId);
  useOffline.setState((s) => {
    const next = { ...s.tracks };
    delete next[videoId];
    return { tracks: next };
  });
}

export async function removeDownloadedCollection(id: string, deleteTracks = false): Promise<void> {
  const col = useOffline.getState().collections[id];
  await deleteOfflineCollection(id);
  useOffline.setState((s) => {
    const next = { ...s.collections };
    delete next[id];
    return { collections: next };
  });
  if (deleteTracks && col) {
    // Only delete tracks not referenced by another saved collection.
    const remaining = Object.values(useOffline.getState().collections);
    const shared = new Set(remaining.flatMap((c) => c.trackIds));
    for (const vid of col.trackIds) {
      if (!shared.has(vid)) await removeDownloadedTrack(vid);
    }
  }
}

export async function refreshOfflineLyrics(videoId: string): Promise<boolean> {
  const meta = useOffline.getState().tracks[videoId];
  if (!meta) return false;
  const found = await lookupLyrics({
    videoId,
    title: meta.track.title,
    artist: meta.track.artists.map((a) => a.name).join(', '),
    durationMs: Math.round((meta.track.durationSec ?? 0) * 1000),
    album: meta.track.album?.name ?? null,
  }).catch(() => null);
  if (!found) return false;
  await putOfflineLyrics(videoId, found);
  useOffline.setState((s) => {
    const current = s.tracks[videoId];
    if (!current) return s;
    return {
      tracks: {
        ...s.tracks,
        [videoId]: { ...current, hasLyrics: true, lyricsLabel: found.label },
      },
    };
  });
  return true;
}

function pumpQueue(): void {
  while (activeWorkers.size < CONCURRENCY) {
    const next = Object.values(useOffline.getState().jobs).find(
      (j) => j.status === 'queued' && !activeWorkers.has(j.videoId),
    );
    if (!next) return;
    activeWorkers.add(next.videoId);
    const controller = new AbortController();
    controllers.set(next.videoId, controller);
    void runDownload(next.track, controller.signal)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const message = error instanceof Error ? error.message : String(error);
        trackLog.w(`offline download failed: ${message}`, next.videoId);
        useOffline.setState((s) => {
          const cur = s.jobs[next.videoId];
          if (!cur) return s;
          return {
            jobs: {
              ...s.jobs,
              [next.videoId]: { ...cur, status: 'error', error: message },
            },
          };
        });
      })
      .finally(() => {
        controllers.delete(next.videoId);
        activeWorkers.delete(next.videoId);
        pumpQueue();
      });
  }
}

function updateJobProgress(videoId: string, receivedBytes: number, totalBytes: number): void {
  useOffline.setState((s) => {
    const cur = s.jobs[videoId];
    if (!cur) return s;
    const progress = totalBytes > 0 ? Math.min(0.99, receivedBytes / totalBytes) : 0.5;
    return {
      jobs: {
        ...s.jobs,
        [videoId]: { ...cur, status: 'downloading', receivedBytes, totalBytes, progress, error: null },
      },
    };
  });
}

async function ensureArtworkSaved(url: string, key: string): Promise<void> {
  if (await hasOfflineArtwork(key)) return;
  const existing = artworkInFlight.get(key);
  if (existing) return existing;
  const task = (async () => {
    try {
      const response = await fetch(remoteArtworkAtPixels(url, 544), {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      if (!response.ok) return;
      const blob = await response.blob();
      if (blob.size > 0) await putOfflineArtwork(key, blob);
    } catch {
      // Best-effort cover caching.
    }
  })().finally(() => artworkInFlight.delete(key));
  artworkInFlight.set(key, task);
  return task;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}

async function runDownload(track: Track, signal: AbortSignal): Promise<void> {
  const { videoId } = track;
  const quality = useOffline.getState().quality;
  updateJobProgress(videoId, 0, 0);

  const artKey = artworkStorageKey(track.thumbnail);
  const artworkPromise = track.thumbnail && artKey ? ensureArtworkSaved(track.thumbnail, artKey) : Promise.resolve();

  const lyricsPromise = lookupLyrics({
    videoId,
    title: track.title,
    artist: track.artists.map((a) => a.name).join(', '),
    durationMs: Math.round((track.durationSec ?? 0) * 1000),
    album: track.album?.name ?? null,
  }).catch(() => null);

  let source = await resolveDownloadSource(videoId, quality);
  if (signal.aborted) return;
  updateJobProgress(videoId, 0, source.total);

  const parts: Uint8Array[] = [];
  let at = 0;
  let refusals = 0;
  let netRetries = 0;

  for (;;) {
    if (signal.aborted) return;
    const { url, total } = source;
    const end = total ? Math.min(total, at + CHUNK_BYTES) - 1 : at + CHUNK_BYTES - 1;
    url.searchParams.set('range', `${at}-${end}`);

    let response: Response;
    try {
      response = await fetch(url, { signal, credentials: 'omit' });
    } catch (error) {
      if (signal.aborted) return;
      if (netRetries < MAX_NET_RETRIES) {
        netRetries++;
        await sleep(1000 * 2 ** (netRetries - 1), signal);
        continue;
      }
      throw error;
    }

    if (response.status === 403 && refusals < MAX_403_REFRESHES) {
      refusals++;
      source = await resolveDownloadSource(videoId, quality, source.itag);
      continue;
    }
    if (response.status >= 500 && netRetries < MAX_NET_RETRIES) {
      netRetries++;
      await sleep(1000 * 2 ** (netRetries - 1), signal);
      continue;
    }
    if (!response.ok) throw new Error(`Download failed (HTTP ${response.status})`);

    let part: Uint8Array;
    try {
      part = new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (signal.aborted) return;
      if (netRetries < MAX_NET_RETRIES) {
        netRetries++;
        await sleep(1000 * 2 ** (netRetries - 1), signal);
        continue;
      }
      throw error;
    }

    netRetries = 0;
    parts.push(part);
    at += part.byteLength;
    updateJobProgress(videoId, at, total);

    if (part.byteLength === 0 || (total ? at >= total : part.byteLength < CHUNK_BYTES) || at > MAX_BYTES) {
      break;
    }
  }

  if (signal.aborted) return;
  const out = new Uint8Array(at);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }

  const [lyrics] = await Promise.all([lyricsPromise, artworkPromise]);
  if (signal.aborted) return;

  const finalTrack: Track = {
    ...track,
    durationSec: track.durationSec || source.durationSec || null,
  };

  const meta: OfflineTrackMeta = {
    videoId,
    track: finalTrack,
    mimeType: source.mimeType,
    codec: source.codec,
    itag: source.itag,
    bitrateKbps: source.bitrateKbps,
    sampleRateHz: source.sampleRateHz,
    sizeBytes: out.byteLength,
    hasLyrics: !!lyrics,
    lyricsLabel: lyrics?.label ?? null,
    artworkKey: artKey,
    downloadedAt: Date.now(),
  };

  await putOfflineTrack(meta, { videoId, bytes: out.buffer, mimeType: source.mimeType }, lyrics);
  trackLog.i(
    `saved offline (${(out.byteLength / (1024 * 1024)).toFixed(1)} MB, ${source.bitrateKbps}kbps ${source.codec}${lyrics ? `, lyrics: ${lyrics.label}` : ''})`,
    videoId,
  );

  useOffline.setState((s) => {
    const jobs = { ...s.jobs };
    delete jobs[videoId];
    return {
      jobs,
      tracks: { ...s.tracks, [videoId]: meta },
    };
  });
}

interface DownloadSource {
  url: URL;
  total: number;
  itag: number;
  mimeType: string;
  codec: 'Opus' | 'AAC';
  bitrateKbps: number;
  sampleRateHz: number;
  durationSec: number;
}

function browserPlaysOpus(): boolean {
  if (typeof Audio === 'undefined') return true;
  try {
    return new Audio().canPlayType('audio/webm; codecs="opus"') !== '';
  } catch {
    return true;
  }
}

async function resolveDownloadSource(videoId: string, quality: DownloadQuality, wantedItag?: number): Promise<DownloadSource> {
  const { info, client, yt } = await resolveForDownload(videoId);
  const audio = (info.streaming_data?.adaptive_formats ?? []).filter(
    (f) => f.has_audio && !f.has_video && (f.url || f.signature_cipher || f.cipher) && !f.is_drc,
  );

  const opusOk = browserPlaysOpus();
  const pickFrom = (mime: string) => {
    const matching = audio.filter((f) => f.mime_type.startsWith(mime));
    matching.sort((a, b) => (quality === 'fast' ? a.bitrate - b.bitrate : b.bitrate - a.bitrate));
    return matching[0];
  };

  const format =
    (wantedItag !== undefined ? audio.find((f) => f.itag === wantedItag) : undefined) ??
    (opusOk ? pickFrom('audio/webm') : undefined) ??
    pickFrom('audio/mp4') ??
    pickFrom('audio/webm');

  if (!format) throw new Error('No downloadable audio stream available for this track');
  if (wantedItag !== undefined && format.itag !== wantedItag) {
    throw new Error('Stream format changed while resuming');
  }

  const url = new URL(await format.decipher(yt.session.player));
  if (usesWebPo(client)) {
    const pot = await botguard.mint(videoId);
    if (pot) url.searchParams.set('pot', pot);
  }

  const isWebm = format.mime_type.startsWith('audio/webm');
  return {
    url,
    total: format.content_length ?? 0,
    itag: format.itag,
    mimeType: isWebm ? 'audio/webm' : 'audio/mp4',
    codec: isWebm ? 'Opus' : 'AAC',
    bitrateKbps: Math.round((format.average_bitrate || format.bitrate || 128_000) / 1000),
    sampleRateHz: Number(format.audio_sample_rate) || 48_000,
    durationSec: info.basic_info.duration ?? 0,
  };
}

async function resolveForDownload(videoId: string) {
  try {
    return await resolvePlayer(await getInnertube(), videoId);
  } catch (error) {
    if (!(error instanceof UnplayableError && error.ageGated) || !ytAuthSnapshot().signedIn) throw error;
    return resolvePlayer(await getSignedInnertube(), videoId, new Set(), true);
  }
}
