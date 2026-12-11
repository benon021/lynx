import { beforeEach, describe, expect, it } from 'vitest';
import { RecognitionError, parseAuddResult, type RecognizedSong } from './audd';
import { downsampleLinear, encodeWav } from './audioCapture';
import { useRecognitionHistory } from './matchAndHistory';

describe('audioCapture helpers', () => {
  it('returns the same array when sample rates match or input is empty', () => {
    const empty = new Float32Array(0);
    expect(downsampleLinear(empty, 48_000, 16_000)).toBe(empty);

    const mono = new Float32Array([0.1, -0.2, 0.3]);
    expect(downsampleLinear(mono, 16_000, 16_000)).toBe(mono);
  });

  it('downsamples 48kHz audio to 16kHz using linear interpolation', () => {
    const input = new Float32Array(4800);
    for (let i = 0; i < input.length; i++) input[i] = Math.sin((i / 4800) * Math.PI * 2);

    const out = downsampleLinear(input, 48_000, 16_000);
    expect(out.length).toBe(1600);
    expect(out[0]).toBeCloseTo(0, 4);
  });

  it('encodes mono 16-bit PCM WAV with valid RIFF header', async () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1.5, -1.5]);
    const blob = encodeWav(samples, 16_000);

    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBe(44 + samples.length * 2);

    const view = new DataView(await blob.arrayBuffer());
    const tag = (offset: number) =>
      String.fromCharCode(
        view.getUint8(offset),
        view.getUint8(offset + 1),
        view.getUint8(offset + 2),
        view.getUint8(offset + 3),
      );
    expect(tag(0)).toBe('RIFF');
    expect(tag(8)).toBe('WAVE');
    expect(tag(12)).toBe('fmt ');
    expect(tag(36)).toBe('data');
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint16(34, true)).toBe(16); // 16-bit
    expect(view.getUint32(40, true)).toBe(samples.length * 2);
    // Clamped extrema
    expect(view.getInt16(44 + 6, true)).toBe(0x7fff);
    expect(view.getInt16(44 + 8, true)).toBe(-0x8000);
  });
});

describe('parseAuddResult', () => {
  it('parses a full AudD match and resolves Apple Music artwork template', () => {
    const parsed = parseAuddResult({
      status: 'success',
      result: {
        title: ' Blinding Lights ',
        artist: 'The Weeknd',
        album: 'After Hours',
        release_date: '2019-11-29',
        label: 'Republic Records',
        song_link: 'https://lis.tn/blinding-lights',
        apple_music: {
          artwork: { url: 'https://is1-ssl.mzstatic.com/image/thumb/{w}x{h}bb.jpg' },
          durationInMillis: 200_040,
        },
      },
    });

    expect(parsed).toEqual({
      title: 'Blinding Lights',
      artist: 'The Weeknd',
      album: 'After Hours',
      releaseDate: '2019-11-29',
      artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/600x600bb.jpg',
      durationSec: 200,
      songLink: 'https://lis.tn/blinding-lights',
      label: 'Republic Records',
    });
  });

  it('falls back to Spotify metadata and Unknown Artist when optional fields are missing', () => {
    const parsed = parseAuddResult({
      status: 'success',
      result: {
        title: 'Midnight Signal',
        spotify: {
          album: { name: 'Night Tapes', images: [{ url: 'https://i.scdn.co/image/abc' }] },
          duration_ms: 185_200,
        },
      },
    });

    expect(parsed).toMatchObject({
      title: 'Midnight Signal',
      artist: 'Unknown Artist',
      album: 'Night Tapes',
      artworkUrl: 'https://i.scdn.co/image/abc',
      durationSec: 185,
    });
  });

  it('returns null when no song is matched', () => {
    expect(parseAuddResult({ status: 'success', result: null })).toBeNull();
    expect(parseAuddResult({ status: 'success', result: { title: '   ' } })).toBeNull();
  });

  it('throws RecognitionError with guidance when free limit/token fails', () => {
    expect(() =>
      parseAuddResult({
        status: 'error',
        error: { error_code: 901, error_message: 'Authorization failed: daily limit reached' },
      }),
    ).toThrowError(RecognitionError);

    expect(() =>
      parseAuddResult({
        status: 'error',
        error: { error_code: 901, error_message: 'Authorization failed' },
      }),
    ).toThrow(/300 free scans/);
  });
});

describe('useRecognitionHistory', () => {
  const sampleA: RecognizedSong = {
    title: 'Starboy',
    artist: 'The Weeknd',
    album: 'Starboy',
    releaseDate: null,
    artworkUrl: null,
    durationSec: 230,
    songLink: null,
    label: null,
  };

  const sampleB: RecognizedSong = {
    ...sampleA,
    title: 'One More Time',
    artist: 'Daft Punk',
    album: 'Discovery',
  };

  beforeEach(() => {
    useRecognitionHistory.getState().clearHistory();
  });

  it('adds, deduplicates case-insensitively, removes, and clears entries', () => {
    const store = useRecognitionHistory.getState();
    store.addEntry(sampleA, null);
    const second = store.addEntry(sampleB, null);
    // Re-identifying Starboy in different casing moves it to the top without duplicating.
    const updated = store.addEntry({ ...sampleA, title: 'starboy', artist: 'the weeknd' }, null);

    let entries = useRecognitionHistory.getState().entries;
    expect(entries).toHaveLength(2);
    expect(entries[0]?.id).toBe(updated.id);
    expect(entries[1]?.id).toBe(second.id);

    useRecognitionHistory.getState().removeEntry(second.id);
    entries = useRecognitionHistory.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]?.id).toBe(updated.id);

    useRecognitionHistory.getState().clearHistory();
    expect(useRecognitionHistory.getState().entries).toHaveLength(0);
  });
});
