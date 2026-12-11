import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { best, queries, type MatchTarget } from '@/data/match/trackMatcher';
import { searchSongs } from '@/data/music/api';
import type { Track } from '@/data/music/types';
import { candidateOf } from '@/data/spotify/api';
import type { RecognizedSong } from './audd';

export interface RecognitionHistoryEntry {
  id: string;
  recognized: RecognizedSong;
  matchedTrack: Track | null;
  recognizedAt: number;
}

const MAX_HISTORY = 50;

interface RecognitionHistoryState {
  entries: RecognitionHistoryEntry[];
  addEntry: (recognized: RecognizedSong, matchedTrack: Track | null) => RecognitionHistoryEntry;
  updateMatch: (id: string, matchedTrack: Track | null) => void;
  removeEntry: (id: string) => void;
  clearHistory: () => void;
}

export const useRecognitionHistory = create<RecognitionHistoryState>()(
  persist(
    (set) => ({
      entries: [],
      addEntry: (recognized, matchedTrack) => {
        const entry: RecognitionHistoryEntry = {
          id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
          recognized,
          matchedTrack,
          recognizedAt: Date.now(),
        };
        set((s) => {
          // Deduplicate consecutive or previously saved identical song+artist.
          const filtered = s.entries.filter(
            (e) =>
              !(
                e.recognized.title.toLowerCase() === recognized.title.toLowerCase() &&
                e.recognized.artist.toLowerCase() === recognized.artist.toLowerCase()
              ),
          );
          return { entries: [entry, ...filtered].slice(0, MAX_HISTORY) };
        });
        return entry;
      },
      updateMatch: (id, matchedTrack) =>
        set((s) => ({
          entries: s.entries.map((e) => (e.id === id ? { ...e, matchedTrack } : e)),
        })),
      removeEntry: (id) =>
        set((s) => ({
          entries: s.entries.filter((e) => e.id !== id),
        })),
      clearHistory: () => set({ entries: [] }),
    }),
    { name: 'bitchord:recognition-history', version: 1 },
  ),
);

/**
 * Searches Lynx's YouTube Music catalogue for [song] and verifies the closest
 * matching recording with TrackMatcher. Returns null if no verified match
 * exists so Lynx never pretends an unplayable song is playable.
 */
export async function matchRecognizedToLynx(song: RecognizedSong): Promise<Track | null> {
  const target: MatchTarget = {
    title: song.title,
    artist: song.artist,
    durationSec: song.durationSec,
    album: song.album,
  };
  const searchTerms = queries(target);
  const terms = searchTerms.length ? searchTerms : [`${song.title} ${song.artist}`.trim()];

  for (const q of terms.slice(0, 2)) {
    const candidates = await searchSongs(q).catch(() => [] as Track[]);
    if (!candidates.length) continue;
    const match = best(
      candidates.map((c) => ({ ...candidateOf(c), track: c })),
      target,
    );
    if (match) {
      const t = match.track;
      return {
        ...t,
        thumbnail: t.thumbnail ?? song.artworkUrl,
        album: t.album ?? (song.album ? { name: song.album, id: null } : null),
      };
    }
  }
  return null;
}
