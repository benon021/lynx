import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface RecognizedSong {
  title: string;
  artist: string;
  album: string | null;
  releaseDate: string | null;
  artworkUrl: string | null;
  durationSec: number | null;
  songLink: string | null;
  label: string | null;
}

interface RecognitionSettingsState {
  apiToken: string;
  setApiToken: (token: string) => void;
}

export const useRecognitionSettings = create<RecognitionSettingsState>()(
  persist(
    (set) => ({
      apiToken: '',
      setApiToken: (apiToken) => set({ apiToken: apiToken.trim() }),
    }),
    { name: 'bitchord:recognition-settings', version: 1 },
  ),
);

export class RecognitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RecognitionError';
  }
}

interface AuddArtwork {
  url?: string;
}

interface AuddResponse {
  status?: 'success' | 'error';
  error?: { error_code?: number; error_message?: string };
  result?: {
    artist?: string;
    title?: string;
    album?: string;
    release_date?: string;
    label?: string;
    song_link?: string;
    apple_music?: {
      artwork?: AuddArtwork;
      albumName?: string;
      durationInMillis?: number;
    };
    spotify?: {
      album?: { name?: string; images?: AuddArtwork[] };
      duration_ms?: number;
    };
  } | null;
}

const REQUEST_TIMEOUT_MS = 18_000;

export function parseAuddResult(payload: AuddResponse): RecognizedSong | null {
  if (payload.status === 'error') {
    const code = payload.error?.error_code;
    const msg = payload.error?.error_message ?? 'Recognition service rejected the request.';
    if (code === 901 || /limit|token|authorization/i.test(msg)) {
      throw new RecognitionError(
        `${msg} Add your free AudD API key (300 free scans) below to continue.`,
      );
    }
    throw new RecognitionError(msg);
  }

  const r = payload.result;
  if (!r || !r.title?.trim()) return null;

  const appleArt = r.apple_music?.artwork?.url
    ?.replace('{w}', '600')
    .replace('{h}', '600');
  const spotifyArt = r.spotify?.album?.images?.[0]?.url ?? null;
  const durationMs = r.apple_music?.durationInMillis ?? r.spotify?.duration_ms ?? null;

  return {
    title: r.title.trim(),
    artist: r.artist?.trim() || 'Unknown Artist',
    album: r.album?.trim() || r.apple_music?.albumName?.trim() || r.spotify?.album?.name?.trim() || null,
    releaseDate: r.release_date?.trim() || null,
    artworkUrl: appleArt ?? spotifyArt ?? null,
    durationSec: durationMs && durationMs > 0 ? Math.round(durationMs / 1000) : null,
    songLink: r.song_link?.trim() || null,
    label: r.label?.trim() || null,
  };
}

/**
 * Sends a captured WAV audio clip to AudD's recognition endpoint.
 * When no custom token is set, AudD's public `"test"` token is used.
 */
export async function identifyWithAudD(
  audioBlob: Blob,
  apiToken: string,
  signal?: AbortSignal,
): Promise<RecognizedSong | null> {
  const form = new FormData();
  form.append('api_token', apiToken.trim() || 'test');
  form.append('file', audioBlob, 'sample.wav');
  form.append('return', 'apple_music,spotify');

  const timeoutController = new AbortController();
  const timer = window.setTimeout(() => timeoutController.abort(), REQUEST_TIMEOUT_MS);
  const onAbort = () => timeoutController.abort();
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const response = await fetch('https://api.audd.io/', {
      method: 'POST',
      body: form,
      signal: timeoutController.signal,
    });
    if (!response.ok) {
      throw new RecognitionError(`Recognition request failed (HTTP ${response.status}).`);
    }
    const json = (await response.json()) as AuddResponse;
    return parseAuddResult(json);
  } catch (error) {
    if (error instanceof RecognitionError) throw error;
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new RecognitionError('Recognition timed out. Check your internet connection and try again.');
    }
    throw new RecognitionError('Network error while contacting the recognition service.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
