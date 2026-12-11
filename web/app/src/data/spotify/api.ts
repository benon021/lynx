import type { SpotifyPlaylist, SpotifyTrack } from '@bitchord/shared/bridge';
import { best, type MatchCandidate } from '@/data/match/trackMatcher';
import { searchSongs } from '@/data/music/api';
import type { Track } from '@/data/music/types';
import { getBridge } from '@/extension/bridge';
import { getCachedMatch, putCachedMatch } from './matchCache';

/**
 * Spotify through the extension (prompt §7.1): the library, a playlist's
 * tracks, and matching each one to its YouTube Music song. Ports
 * SpotifyLibrary.kt's paging and SpotifyImporter.matchTrack.
 */

export const LIKED_ID = 'liked';

function bridge() {
  const b = getBridge();
  if (!b) throw new Error('The Lynx extension is not installed');
  return b;
}

/** Every playlist in the library, Liked Songs first, however many pages it takes. */
export async function fetchSpotifyPlaylists(): Promise<SpotifyPlaylist[]> {
  const out: SpotifyPlaylist[] = [];
  for (let offset = 0; ; ) {
    const page = await bridge().call('spotify.playlists', { offset }, { timeoutMs: 30_000 });
    out.push(...page.items);
    offset += page.raw;
    if (page.raw === 0 || offset >= page.total) break;
  }
  return out;
}

export function fetchSpotifyPlaylistInfo(playlistId: string) {
  return bridge().call('spotify.playlist', { playlistId }, { timeoutMs: 30_000 });
}

const PAGE_BATCH_SIZE = 4;

/** Every track of a playlist; [onPage] gets the running list after each batch, so a long one fills in quickly. */
export async function fetchSpotifyTracks(playlistId: string, onPage: (soFar: SpotifyTrack[], total: number) => void): Promise<SpotifyTrack[]> {
  const first = await bridge().call('spotify.tracks', { playlistId, offset: 0 }, { timeoutMs: 30_000 });
  const out: SpotifyTrack[] = [...first.items];
  onPage([...out], first.total);
  if (first.raw === 0 || first.raw >= first.total) return out;

  const pageSize = first.raw;
  const offsets: number[] = [];
  for (let offset = pageSize; offset < first.total; offset += pageSize) offsets.push(offset);

  for (let i = 0; i < offsets.length; i += PAGE_BATCH_SIZE) {
    const batch = offsets.slice(i, i + PAGE_BATCH_SIZE);
    const pages = await Promise.all(
      batch.map((offset) => bridge().call('spotify.tracks', { playlistId, offset }, { timeoutMs: 30_000 })),
    );
    let stopped = false;
    for (const page of pages) {
      out.push(...page.items);
      if (page.raw === 0) {
        stopped = true;
        break;
      }
    }
    onPage([...out], first.total);
    if (stopped) break;
  }
  return out;
}

/** A Spotify row as a list row, before its YouTube Music version is known. */
export function pendingTrack(track: SpotifyTrack, unavailable: 'matching' | 'missing' = 'matching'): Track {
  return {
    videoId: `spotify:${track.id}`,
    title: track.title,
    artists: track.artist ? track.artist.split(', ').map((name) => ({ name, id: null })) : [],
    album: track.album ? { name: track.album, id: null } : null,
    durationSec: track.durationMs > 0 ? Math.round(track.durationMs / 1000) : null,
    explicit: false,
    thumbnail: track.imageUrl,
    index: null,
    plays: null,
    unavailable,
  };
}

export function candidateOf(track: Track): MatchCandidate {
  return {
    title: track.title,
    artist: track.artists.map((a) => a.name).join(', '),
    durationSec: track.durationSec,
    album: track.album?.name ?? null,
    explicit: track.explicit,
  };
}

const matched = new Map<string, Track | null>();
const matchingInFlight = new Map<string, Promise<Track | null>>();

/**
 * The YouTube Music song that is [track], or null if there is none:
 * the best candidate by title, artist, length and album, and failing that
 * the search's first hit (SpotifyImporter.matchTrack).
 *
 * Results are cached in RAM and persisted in IndexedDB so revisiting a
 * playlist doesn't re-search every track from scratch.
 */
export async function matchToYouTube(track: SpotifyTrack): Promise<Track | null> {
  if (matched.has(track.id)) return matched.get(track.id)!;
  const existing = matchingInFlight.get(track.id);
  if (existing) return existing;

  const task = (async (): Promise<Track | null> => {
    const persisted = await getCachedMatch(track.id);
    if (persisted.hit) {
      const result = persisted.track && { ...persisted.track, thumbnail: persisted.track.thumbnail ?? track.imageUrl };
      matched.set(track.id, result);
      return result;
    }

    const query = [track.title, track.artist].filter((s) => s.trim()).join(' ');
    const candidates = await searchSongs(query);
    const target = {
      title: track.title,
      artist: track.artist,
      durationSec: track.durationMs > 0 ? Math.round(track.durationMs / 1000) : null,
      album: track.album,
    };
    const scored = best(candidates.map((c) => ({ ...candidateOf(c), track: c })), target);
    const found = scored?.track ?? candidates[0] ?? null;
    const result = found && { ...found, thumbnail: found.thumbnail ?? track.imageUrl };
    matched.set(track.id, result);
    void putCachedMatch(track.id, result);
    return result;
  })().finally(() => matchingInFlight.delete(track.id));

  matchingInFlight.set(track.id, task);
  return task;
}

// ---- Canvas (SpotifyCanvas / DesktopSpotifyCanvas) ---------------------------------

const canvases = new Map<string, string | null>();

/**
 * The looping clip Spotify shows behind [track], or null. The Spotify
 * counterpart is found with the same matcher, so a cover or a remix never
 * lends its canvas to the original.
 */
export async function fetchCanvas(track: { videoId: string; title: string; artist: string; durationSec: number }): Promise<string | null> {
  if (canvases.has(track.videoId)) return canvases.get(track.videoId)!;
  const hits = await bridge().call('spotify.searchTracks', { query: `${track.title} ${track.artist}` }, { timeoutMs: 20_000 });
  const pick = best(
    hits.map((h) => ({
      title: h.title,
      artist: h.artist,
      durationSec: h.durationMs > 0 ? Math.round(h.durationMs / 1000) : null,
      album: h.album,
      id: h.id,
    })),
    { title: track.title, artist: track.artist, durationSec: track.durationSec > 0 ? Math.round(track.durationSec) : null },
  );
  const url = pick ? (await bridge().call('spotify.canvas', { trackId: pick.id }, { timeoutMs: 20_000 })).url : null;
  canvases.set(track.videoId, url);
  if (canvases.size > 200) canvases.delete(canvases.keys().next().value!);
  return url;
}
